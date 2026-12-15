-- Higienização por CPF: permissão, API ligada, reserva e devolução de créditos, reaproveitamento,
-- lote pausado, robô (fila, tentativas), CRM só com selo Ótimo/Bom e visibilidade por usuário.
begin;
create temporary table hg as select gen_random_uuid() adm,gen_random_uuid() dono,gen_random_uuid() colega,null::uuid company,null::uuid lote,null::uuid c1;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@hg.invalid' from hg,unnest(array[adm,dono,colega]) x;
insert into apoiarcred_private.platform_admins(user_id) select adm from hg;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@hg.invalid' from hg;
update hg set company=apoiarcred_private.user_tenant(dono);
-- Colega na mesma empresa, papel operador (sem "ver toda a empresa").
insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email)
select company,colega,(select id from apoiarcred_private.tenant_roles r where r.tenant_id=hg.company and r.code='operador'),'C',colega::text||'@hg.invalid' from hg;

-- Gera CPFs válidos a partir de 9 dígitos.
create function pg_temp.cpf(base text) returns text language plpgsql as $$
declare s int:=0; d1 int; d2 int; i int;
begin
 for i in 1..9 loop s:=s+substr(base,i,1)::int*(11-i);end loop; d1:=case when s%11<2 then 0 else 11-s%11 end;
 s:=0; for i in 1..9 loop s:=s+substr(base,i,1)::int*(12-i);end loop; s:=s+d1*2; d2:=case when s%11<2 then 0 else 11-s%11 end;
 return base||d1||d2;
end $$;

do $$ declare f hg; r jsonb; j jsonb; a text=pg_temp.cpf('123456789'); b text=pg_temp.cpf('987654321'); c text=pg_temp.cpf('111222333');
 d text=pg_temp.cpf('044555666'); e text=pg_temp.cpf('777888999'); v uuid;
begin
 select * into f from hg;
 if not apoiarcred_private.cpf_valido('52998224725') or apoiarcred_private.cpf_valido('52998224724') or apoiarcred_private.cpf_valido('11111111111') then
  raise exception 'validação de CPF';end if;
 if not apoiarcred_private.cpf_valido(a) then raise exception 'gerador de CPF';end if;

 -- Desligada: o módulo não aparece e não aceita pedidos.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.higienizacao_info();
 if (r->>'disponivel')::boolean or not (r->>'pode')::boolean then raise exception 'info desligada: %',r;end if;
 begin perform public.higienizacao_solicitar(a);raise exception 'consultou desligada';exception when invalid_parameter_value then null;end;
 begin perform public.admin_higienizacao_config('{"ativo":true}');raise exception 'parceiro ligou';exception when insufficient_privilege then null;end;

 -- Equipe liga, preço por consulta abaixo de R$ 1 e empresa cobrada com 2 créditos.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 r:=public.admin_higienizacao_config('{"ativo":true,"ttl_dias":90}');
 if not (r->>'ativo')::boolean then raise exception 'não ligou';end if;
 begin perform public.admin_higienizacao_config('{"ttl_dias":0}');raise exception 'aceitou prazo zero';exception when invalid_parameter_value then null;end;
 r:=public.admin_cobranca_config('{"higienizacao":0.9}');
 if (r->'precos'->>'higienizacao')::numeric<>0.9 then raise exception 'preço: %',r->'precos';end if;
 begin perform public.admin_cobranca_config('{"digimais":0.9}');raise exception 'boleto abaixo de R$ 1';exception when invalid_parameter_value then null;end;
 perform public.admin_cobranca_config(null,f.company,true);
 r:=public.admin_cobranca_bonus(f.company,'higienizacao',2);
 if (select (x->>'higienizacao')::int from jsonb_array_elements(r->'empresas') x where x->>'tenant_id'=f.company::text)<>2 then raise exception 'bônus higienização';end if;

 -- Prévia: inválido, repetido, zeros perdidos na planilha, custo.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.higienizacao_previa(array[a,a,'123',b,ltrim(d,'0'),c]);
 if (r->>'total')::int<>6 or (r->>'invalidos')::int<>1 or (r->>'repetidos')::int<>1 or (r->>'novos')::int<>4 or (r->>'custo')::numeric<>3.6
  then raise exception 'prévia: %',r;end if;

 -- Sem créditos para 4: recusa e não cria nada.
 begin perform public.higienizacao_lote_criar('Base',array[a,b,c,d]);raise exception 'lote sem crédito';
 exception when invalid_parameter_value then null;end;
 if exists(select 1 from public.higienizacoes) or exists(select 1 from public.higienizacao_lotes) then raise exception 'sobrou lote sem crédito';end if;

 -- Avulsa: reserva 1.
 r:=public.higienizacao_solicitar(a);f.c1:=(r->>'id')::uuid;
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='higienizacao')<>1 then raise exception 'não reservou';end if;
 begin perform public.higienizacao_solicitar('12345678900');raise exception 'CPF inválido aceito';exception when invalid_parameter_value then null;end;

 -- Lote com 1 novo (b) e o CRM do dono tem o cliente b.
 insert into public.crm_cadastros(user_id,cpf,nome,telefone,ultima_atividade) values(f.dono,b,'Cliente B','1133334444',now());
 r:=public.higienizacao_lote_criar('Base dezembro',array[b]);f.lote:=(r->>'lote_id')::uuid;
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='higienizacao')<>0 then raise exception 'lote não reservou';end if;
 update hg set c1=f.c1,lote=f.lote;

 -- Lote pausado: robô pega só a avulsa.
 perform public.higienizacao_lote_pausar(f.lote,true);
 perform set_config('request.jwt.claim.sub','',true);
 j:=public.higienizacao_proximo(5);
 if jsonb_array_length(j)<>1 or j->0->>'cpf'<>a then raise exception 'próximo com lote pausado: %',j;end if;
 -- Avulsa sem dados: devolve 1 crédito.
 if not public.higienizacao_registrar(f.c1,'sem_dados',null,null) then raise exception 'registrar';end if;
 if public.higienizacao_registrar(f.c1,'concluido','{}',null) then raise exception 'registrou duas vezes';end if;
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='higienizacao')<>1 then raise exception 'não devolveu sem dados';end if;

 -- Lote retomado: erro temporário volta para a fila; depois conclui com telefone Bom (vai para o CRM).
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 perform public.higienizacao_lote_pausar(f.lote,false);
 perform set_config('request.jwt.claim.sub','',true);
 j:=public.higienizacao_proximo(5);select (j->0->>'id')::uuid into v;
 perform public.higienizacao_registrar(v,'fila',null,'Tempo esgotado');
 if (select status from public.higienizacoes where id=v)<>'fila' then raise exception 'não voltou para a fila';end if;
 j:=public.higienizacao_proximo(5);
 perform public.higienizacao_registrar(v,'concluido',jsonb_build_object('nome','Cliente B','telefones',jsonb_build_array(
   jsonb_build_object('numero','11987654321','selo','bom','score',70),jsonb_build_object('numero','1133334444','selo','descartar','score',10))),null);
 if (select telefone from public.crm_cadastros where user_id=f.dono and cpf=b)<>'11987654321' then raise exception 'CRM não recebeu o telefone';end if;
 if not (select no_crm from public.higienizacoes where id=v) then raise exception 'no_crm';end if;
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='higienizacao')<>1 then raise exception 'cobrança do lote errada';end if;

 -- Mesmo CPF de novo: reaproveita sem custo, inclusive com saldo zerado.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_cobranca_bonus(f.company,'higienizacao',-1);
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.higienizacao_solicitar(b);
 if (r->>'reaproveitados')::int<>1 or (r->>'novos')::int<>0 then raise exception 'não reaproveitou: %',r;end if;
 r:=public.higienizacao_detalhe((r->>'id')::uuid);
 if r->>'status'<>'concluido' or r->>'melhor_selo'<>'bom' or r->'resultado'->>'nome'<>'Cliente B' then raise exception 'detalhe: %',r;end if;

 -- Lista, lotes e lote.
 r:=public.higienizacao_lotes();
 if jsonb_array_length(r)<>1 or (r->0->>'bom')::int<>1 or (r->0->>'no_crm')::int<>1 or (r->0->>'pendentes')::int<>0 then raise exception 'lotes: %',r;end if;
 r:=public.higienizacao_lote(f.lote);
 if r->'itens'->0->>'melhor_telefone'<>'11987654321' or jsonb_array_length(r->'itens'->0->'outros')<>1 then raise exception 'lote: %',r;end if;
 if jsonb_array_length(public.higienizacao_listar())<>2 then raise exception 'listar';end if;
 -- Baixar o lote: todos os telefones e dados do titular, paginado.
 r:=public.higienizacao_lote_exportar(f.lote);
 if (r->>'total')::int<>1 or r->'itens'->0->>'cpf'<>b or jsonb_array_length(r->'itens'->0->'telefones')<>2
  or r->'itens'->0->'telefones'->0->>'selo'<>'bom' then raise exception 'exportar: %',r;end if;
 if jsonb_array_length(public.higienizacao_lote_exportar(f.lote,1)->'itens')<>0 then raise exception 'exportar paginou errado';end if;

 -- Selo Duvidoso não vai para o CRM.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_cobranca_config(null,f.company,false);
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 insert into public.crm_cadastros(user_id,cpf,nome,telefone,ultima_atividade) values(f.dono,c,'Cliente C','1122223333',now());
 r:=public.higienizacao_solicitar(c);v:=(r->>'id')::uuid;
 if (r->>'cobrados')::int<>0 then raise exception 'cobrou empresa não cobrada';end if;
 perform set_config('request.jwt.claim.sub','',true);
 perform public.higienizacao_proximo(5);
 perform public.higienizacao_registrar(v,'concluido',jsonb_build_object('nome','C','telefones',jsonb_build_array(jsonb_build_object('numero','11911112222','selo','duvidoso'))),null);
 if (select telefone from public.crm_cadastros where user_id=f.dono and cpf=c)<>'1122223333' then raise exception 'duvidoso foi para o CRM';end if;

 -- Parada há mais de 10 minutos: volta para a fila; na 3ª tentativa vira erro.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.higienizacao_solicitar(e);v:=(r->>'id')::uuid;
 perform set_config('request.jwt.claim.sub','',true);
 update public.higienizacoes set status='processando',iniciado_em=now()-interval '11 minutes',tentativas=3 where id=v;
 perform public.higienizacao_proximo(5);
 if (select status from public.higienizacoes where id=v)<>'erro' then raise exception 'parada não virou erro';end if;

 -- Colega (operador) não vê as consultas do dono.
 perform set_config('request.jwt.claim.sub',f.colega::text,true);
 if jsonb_array_length(public.higienizacao_listar())<>0 or jsonb_array_length(public.higienizacao_lotes())<>0 then raise exception 'colega viu';end if;
 begin perform public.higienizacao_detalhe(f.c1);raise exception 'colega abriu';exception when no_data_found then null;end;
 begin perform public.higienizacao_lote_exportar(f.lote);raise exception 'colega baixou';exception when no_data_found then null;end;

 -- Resultado vencido é apagado.
 update public.higienizacoes set expira_em=now()-interval '1 day' where cpf=b;
 perform set_config('request.jwt.claim.sub','',true);
 perform public.higienizacao_proximo(1);
 if exists(select 1 from public.higienizacoes where cpf=b and resultado is not null) then raise exception 'não apagou vencido';end if;

 -- Robô não roda como usuário.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
end $$;
set local role authenticated;
do $$ begin
 perform public.higienizacao_proximo(1);raise exception 'usuário chamou o robô';
exception when insufficient_privilege then null;end $$;
reset role;
rollback;
