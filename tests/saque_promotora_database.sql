-- Fase 1b: Saque complementar e simuladores liberados por promotora; Amigoz só com a API pronta na promotora.
begin;
-- O simulador por tabela continua existindo; a AKI foi desligada em produção (agora é consulta por API).
update public.simuladores set ativo=true where codigo='aki_siape';
-- Tabelas uniformes: os dois bancos têm tabela no SIAPE.
insert into public.banco_tabelas(banco,uf,convenio,produto,nome,taxa,coeficiente) values
 ('aki_siape','BR','amigoz_13','cartao_consignado_saque','AKI teste',2.5,0.04),('amigoz','BR','amigoz_13','cartao_beneficio_saque','Amigoz teste',3,0.04);
create temporary table sp as select gen_random_uuid() dono,gen_random_uuid() colega,gen_random_uuid() adm,null::uuid t;
grant select on sp to authenticated;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@sp.invalid' from sp,unnest(array[dono,colega,adm]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email,shared_quota,shared_daily_limit)
 select dono,'partner','Promotora SP',dono::text||'@sp.invalid',true,100 from sp
 union all select adm,'admin','Equipe',adm::text||'@sp.invalid',true,null from sp;
update sp set t=apoiarcred_private.user_tenant(dono);
-- Colega na mesma promotora, como operador.
insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email)
 select m.tenant_id,sp.colega,r.id,'Colega',sp.colega::text||'@sp.invalid' from sp
 join apoiarcred_private.tenant_members m on m.user_id=sp.dono
 join apoiarcred_private.tenant_roles r on r.tenant_id=m.tenant_id and r.code='operador';
-- A promotora tem consulta Amigoz (teto), mas ainda não tem o Saque complementar.
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
 select m.tenant_id,p.key from sp join apoiarcred_private.tenant_members m on m.user_id=sp.dono
 cross join apoiarcred_private.permissions p where p.service='amigoz';

do $$
declare f sp; t uuid; ids text;
begin
 select * into f from sp;t:=f.t;
 -- Promotora nova não nasce com o módulo nem com simuladores.
 if exists(select 1 from apoiarcred_private.tenant_grants where tenant_id=t and (permission_key='modulo.saque' or permission_key like 'simulador.%'))
 then raise exception 'Promotora nova já veio com o Saque complementar';end if;
 -- Sem o módulo: nada de Saque no menu; a margem Amigoz também não aparece sem a API pronta.
 select string_agg(m->>'id',',' order by (m->>'ordem')::int) into ids from jsonb_array_elements(apoiarcred_private.access_for(f.dono)->'modulos') m;
 if ids is not null then raise exception 'Sem módulo e sem API, vê módulos %',ids;end if;
 -- Simulador novo cria a permissão e entra nos papéis.
 insert into public.simuladores(codigo,nome,banco,tipo,consultas_digimais,ordem) values('banco_teste','Banco Teste','Banco Teste','coeficiente',false,99);
 if not exists(select 1 from apoiarcred_private.permissions where key='simulador.banco_teste') then raise exception 'Permissão do simulador novo não criada';end if;
 if not exists(select 1 from apoiarcred_private.role_permissions rp join apoiarcred_private.tenant_roles r on r.id=rp.role_id
   where r.tenant_id=t and r.code='operador' and rp.permission_key='simulador.banco_teste') then raise exception 'Operador sem o simulador novo';end if;
end $$;

set local role authenticated;
do $$
declare f sp; r jsonb; c jsonb;
begin
 select * into f from sp;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 if public.simuladores_config()<>'[]'::jsonb then raise exception 'Sem módulo, vê simuladores: %',public.simuladores_config();end if;
 begin perform public.simular_coeficientes('aki_siape','cartao_consignado_saque',300,0,0,null,'amigoz_13');raise exception 'Simulou sem liberação';
 exception when insufficient_privilege then null;end;
 begin perform public.amigoz_simular_coeficientes('{"cpf":"00000000191","convenio":"amigoz_13"}',false);raise exception 'Simulou Amigoz sem liberação';
 exception when insufficient_privilege then null;end;
 -- Parceiro não libera nada para si.
 begin perform public.admin_promotora_modulos(f.t,'{"saque":true,"simuladores":["aki_siape"]}');raise exception 'Parceiro liberou módulo';
 exception when insufficient_privilege then null;end;

 -- Equipe libera o Saque só com a AKI.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 begin perform public.admin_promotora_modulos(f.t,'{"saque":true,"simuladores":["nao_existe"]}');raise exception 'Simulador desconhecido aceito';
 exception when sqlstate '22023' then null;end;
 r:=public.admin_promotora_modulos(f.t,'{"saque":true,"simuladores":["aki_siape"]}');
 if (r->>'saque')::boolean is not true or r->'amigoz'<>'null'::jsonb then raise exception 'Leitura errada: %',r;end if;
 select x into c from jsonb_array_elements(r->'simuladores') x where x->>'codigo'='amigoz';
 if (c->>'liberado')::boolean or c->>'pendencia' not like 'A API Amigoz%' then raise exception 'Amigoz na tela de parceiros: %',c;end if;

 -- Sem convênio do Saque liberado na promotora: o banco aparece com a pendência e recusa a simulação.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.simuladores_config();
 -- (a AKI continua pronta para as consultas Digi+, que não têm convênio)
 if r->0->'convenios'<>'[]' or r->0->'tabelas'<>'[]'
  then raise exception 'AKI sem convênio liberado: %',r;end if;
 begin perform public.simular_coeficientes('aki_siape','cartao_consignado_saque',300,0,0,null,'amigoz_13');raise exception 'Simulou convênio não liberado';
 exception when raise_exception then if sqlerrm not like '%não está disponível%' then raise;end if;end;
 -- Parceiro não libera para si; a equipe libera o SIAPE.
 begin perform public.admin_promotora_saque(f.t,'{"convenios":["amigoz_13"]}');raise exception 'Parceiro liberou convênio do Saque';
 exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 begin perform public.admin_promotora_saque(f.t,'{"convenios":["nao_existe"]}');raise exception 'Convênio sem simulador aceito';
 exception when sqlstate '22023' then null;end;
 r:=public.admin_promotora_saque(f.t,'{"convenios":["amigoz_13"]}');
 select x into c from jsonb_array_elements(r->'convenios') x where x->>'codigo'='amigoz_13';
 if (c->>'liberado')::boolean is not true or c->>'nome'<>'SIAPE' or not (c->'bancos' ? 'AKI Capital') or not (c->'bancos_liberados' ? 'AKI Capital')
  then raise exception 'SIAPE na tela de parceiros: %',c;end if;
 if (select count(*) from jsonb_array_elements(r->'convenios') x where (x->>'liberado')::boolean)<>1 then raise exception 'Liberados demais: %',r;end if;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.simuladores_config();
 if jsonb_array_length(r)<>1 or r->0->>'codigo'<>'aki_siape' or (r->0->>'pronto')::boolean is not true then raise exception 'Só AKI pronta: %',r;end if;
 if r->0->'convenios'<>'["amigoz_13"]' or exists(select 1 from jsonb_array_elements(r->0->'tabelas') t where t->>'convenio'<>'amigoz_13')
  then raise exception 'Convênios além do liberado: %',r->0->'convenios';end if;
 r:=public.simular_coeficientes('aki_siape','cartao_consignado_saque',300,0,0,null,'amigoz_13');
 if jsonb_array_length(r->'tabelas')=0 then raise exception 'AKI sem tabelas: %',r;end if;
 begin perform public.amigoz_simular_coeficientes('{"cpf":"00000000191","convenio":"amigoz_13"}',false);raise exception 'Simulou Amigoz não liberado';
 exception when insufficient_privilege then null;end;

 -- Amigoz liberado, mas sem API na promotora: aparece com a pendência e o servidor recusa.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_promotora_modulos(f.t,'{"saque":true,"simuladores":["aki_siape","amigoz"]}');
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 select x into c from jsonb_array_elements(public.simuladores_config()) x where x->>'codigo'='amigoz';
 if (c->>'pronto')::boolean or c->>'pendencia'<>'A API Amigoz não está configurada nesta promotora.' then raise exception 'Amigoz sem API: %',c;end if;
 begin perform public.amigoz_simular_coeficientes('{"cpf":"00000000191","convenio":"amigoz_13"}',false);raise exception 'Simulou Amigoz sem API';
 exception when raise_exception then if sqlerrm not like 'A API Amigoz%' then raise;end if;end;
end $$;
reset role;

do $$
declare f sp; ids text; banks text;
begin
 select * into f from sp;
 -- Módulo liberado sem banco com API pronto: o Saque aparece (para mostrar o que falta), sem o Amigoz.
 select string_agg(m->>'id',',' order by (m->>'ordem')::int) into ids from jsonb_array_elements(apoiarcred_private.access_for(f.dono)->'modulos') m;
 if ids is distinct from 'saque' then raise exception 'Com módulo e sem API, vê %',ids;end if;
 begin perform public.authorize_amigoz(f.dono,false);raise exception 'Consulta Amigoz sem API';
 exception when insufficient_privilege then if sqlerrm not like 'A API Amigoz%' then raise;end if;end;
end $$;

set local role authenticated;
do $$
declare f sp; r jsonb; c jsonb;
begin
 select * into f from sp;
 -- Equipe marca o uso da credencial ApoiarCred: Amigoz pronto.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 begin perform public.admin_promotora_modulos(f.t,'{"saque":true,"simuladores":["amigoz"],"amigoz_credencial":"outra"}');
  raise exception 'Credencial inválida aceita';
 exception when sqlstate '22023' then null;end;
 r:=public.admin_promotora_modulos(f.t,'{"saque":true,"simuladores":["aki_siape","amigoz"],"amigoz_credencial":"apoiarcred"}');
 if r->'amigoz'->>'credencial'<>'apoiarcred' then raise exception 'Credencial não gravada: %',r;end if;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 select x into c from jsonb_array_elements(public.simuladores_config()) x where x->>'codigo'='amigoz';
 if (c->>'pronto')::boolean is not true then raise exception 'Amigoz com API não ficou pronto: %',c;end if;
 begin perform public.amigoz_simular_coeficientes('{"cpf":"00000000191","convenio":"amigoz_13"}',false);
 exception when insufficient_privilege then raise exception 'Amigoz pronto recusado: %',sqlerrm;
  when others then if sqlerrm like 'A API Amigoz%' then raise;end if;end;
 -- O colega (operador) também vê; com exceção negando a AKI, só o Amigoz.
 perform set_config('request.jwt.claim.sub',f.colega::text,true);
 if jsonb_array_length(public.simuladores_config())<>2 then raise exception 'Operador não vê os dois simuladores';end if;
end $$;
reset role;

insert into apoiarcred_private.member_overrides(tenant_id,user_id,permission_key,allow)
 select apoiarcred_private.user_tenant(colega),colega,'simulador.aki_siape',false from sp;

set local role authenticated;
do $$
declare f sp; r jsonb;
begin
 select * into f from sp;
 perform set_config('request.jwt.claim.sub',f.colega::text,true);
 r:=public.simuladores_config();
 if jsonb_array_length(r)<>1 or r->0->>'codigo'<>'amigoz' then raise exception 'Exceção do usuário ignorada: %',r;end if;
 begin perform public.simular_coeficientes('aki_siape','cartao_consignado_saque',300,0,0,null,'amigoz_13');raise exception 'Exceção não recusou no servidor';
 exception when insufficient_privilege then null;end;
 -- Equipe retira o módulo: some tudo, inclusive para quem tinha.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_promotora_modulos(f.t,'{"saque":false,"simuladores":["amigoz"],"amigoz_credencial":null}');
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 if public.simuladores_config()<>'[]'::jsonb then raise exception 'Módulo retirado e ainda vê simuladores';end if;
end $$;
reset role;

do $$
declare f sp;
begin
 select * into f from sp;
 if exists(select 1 from apoiarcred_private.tenant_provedor_api where tenant_id=f.t)
 then raise exception 'Credencial ApoiarCred não saiu';end if;
 if not exists(select 1 from apoiarcred_private.tenant_audit where tenant_id=f.t and action='empresa.modulos')
 then raise exception 'Sem auditoria';end if;
end $$;
rollback;
