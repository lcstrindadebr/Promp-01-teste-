-- Tabelas uniformes: banco, estado e convênio, produto, nome, taxa mensal e coeficiente, para qualquer banco.
-- Só a equipe altera; validações; banco liberado no convênio que recebe tabelas; Amigoz ganha a regra do convênio novo;
-- tabelas antigas apagadas; banco sem tabelas fica pendente.
begin;
update public.simuladores set ativo=true where codigo='aki_siape';
create temporary table bt as select gen_random_uuid() owner,gen_random_uuid() adm;
grant select on bt to authenticated;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@bt.invalid' from bt,unnest(array[owner,adm]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select owner,'partner','P',owner::text||'@bt.invalid' from bt
 union all select adm,'admin','Equipe',adm::text||'@bt.invalid' from bt;
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
 select m.tenant_id,p.key from apoiarcred_private.tenant_members m cross join apoiarcred_private.permissions p
 where m.user_id in (select owner from bt) and (p.key='modulo.saque' or p.key like 'simulador.%')
 on conflict do nothing;
-- Convênios do Saque liberados nas promotoras de teste (todos os que têm simulador).
insert into apoiarcred_private.tenant_saque_convenios(tenant_id,convenio)
 select distinct m.tenant_id,c.convenio from apoiarcred_private.tenant_members m cross join public.simulador_convenios c
 where m.user_id in (select owner from bt) on conflict do nothing;
insert into apoiarcred_private.tenant_provedor_api(tenant_id,provedor_id,credencial,configurado,teste_ok)
 select m.tenant_id,'amigoz','apoiarcred',true,true from apoiarcred_private.tenant_members m
 where m.user_id in (select owner from bt) on conflict do nothing;

do $$ begin
 if to_regclass('public.simulador_tabelas') is not null then raise exception 'Tabela antiga ainda existe';end if;
 if exists(select 1 from public.amigoz_model_versions v,jsonb_array_elements(v.config->'eligibilidade') r
  where v.id=(select max(id) from public.amigoz_model_versions) and r ? 'tabelas') then raise exception 'Tabelas antigas na configuração Amigoz';end if;
 if exists(select 1 from public.banco_tabelas) then raise exception 'Começou com tabelas';end if;
end $$;

set local role authenticated;
do $$
declare f bt; r jsonb; c jsonb; rule_count integer; tjba_uf text;
 ok jsonb:='[{"produto":"cartao_consignado_saque","nome":"Normal","taxa":2.5,"coeficiente":0.04},
  {"produto":"compra_divida","nome":"Normal","taxa":"1.8","coeficiente":"0.025"}]';
begin
 select * into f from bt;
 -- Sem tabelas: o banco fica pendente para a promotora.
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 select x into c from jsonb_array_elements(public.simuladores_config()) x where x->>'codigo'='aki_siape';
 if (c->>'pronto')::boolean or c->>'pendencia'<>'A ApoiarCred ainda não cadastrou as tabelas deste banco.' then raise exception 'Sem tabelas e pronto: %',c;end if;
 select x into c from jsonb_array_elements(public.simuladores_config()) x where x->>'codigo'='amigoz';
 if (c->>'pronto')::boolean then raise exception 'Amigoz sem tabelas e pronto: %',c;end if;
 -- Parceiro não altera.
 begin perform public.admin_banco_tabelas_salvar('aki_siape','amigoz_13',ok);raise exception 'Parceiro alterou tabelas';
 exception when insufficient_privilege then null;end;

 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 -- Validações.
 begin perform public.admin_banco_tabelas_salvar('aki_siape','amigoz_13','[{"produto":"compra_divida","nome":"x","taxa":2,"coeficiente":25}]');
  raise exception 'Coeficiente 25 aceito';
 exception when raise_exception then if sqlerrm not like 'Tabela 1:%' then raise;end if;end;
 begin perform public.admin_banco_tabelas_salvar('aki_siape','amigoz_13','[{"produto":"cartao_credito","nome":"x","taxa":2,"coeficiente":0.04}]');
  raise exception 'Produto antigo aceito';
 exception when raise_exception then if sqlerrm not like 'Tabela 1:%' then raise;end if;end;
 begin perform public.admin_banco_tabelas_salvar('aki_siape','amigoz_13','[{"produto":"compra_divida","nome":"x","taxa":0,"coeficiente":0.04}]');
  raise exception 'Taxa zero aceita';
 exception when raise_exception then if sqlerrm not like 'Tabela 1:%' then raise;end if;end;
 begin perform public.admin_banco_tabelas_salvar('aki_siape','amigoz_13','[{"produto":"compra_divida","nome":"x","taxa":"2,5","coeficiente":0.04}]');
  raise exception 'Vírgula aceita';
 exception when raise_exception then if sqlerrm not like 'Tabela 1:%' then raise;end if;end;
 begin perform public.admin_banco_tabelas_salvar('aki_siape','amigoz_13','[{"produto":"compra_divida","nome":"A","taxa":2,"coeficiente":0.04},{"produto":"compra_divida","nome":" a ","taxa":3,"coeficiente":0.05}]');
  raise exception 'Nome repetido aceito';
 exception when raise_exception then if sqlerrm not like '%mesmo nome%' then raise;end if;end;
 begin perform public.admin_banco_tabelas_salvar('aki_siape','nao_existe','[]');raise exception 'Convênio inexistente aceito';
 exception when raise_exception then if sqlerrm not like 'Convênio fora do catálogo%' then raise;end if;end;
 begin perform public.admin_banco_tabelas_salvar('nao_existe','amigoz_13','[]');raise exception 'Banco inexistente aceito';
 exception when raise_exception then if sqlerrm not like 'Banco não encontrado%' then raise;end if;end;

 -- Mesmo nome em produtos diferentes pode; o estado vem do catálogo.
 r:=public.admin_banco_tabelas_salvar('aki_siape','amigoz_13',ok);
 if jsonb_array_length(r)<>2 or r->0->>'uf'<>'BR' then raise exception 'Lista errada: %',r;end if;

 -- Banco liberado num convênio novo ao receber tabelas; o Amigoz ganha a regra do convênio.
 select uf into tjba_uf from public.crm_catalogo_importacao where codigo='tjba' limit 1;
 if apoiarcred_private.simulador_liberado('aki_siape',false,'tjba') then raise exception 'AKI já estava no TJBA';end if;
 perform public.admin_banco_tabelas_salvar('aki_siape','tjba','[{"produto":"emprestimo_novo","nome":"TJ","taxa":1.9,"coeficiente":0.03}]');
 if not apoiarcred_private.simulador_liberado('aki_siape',false,'tjba') then raise exception 'AKI não liberada no TJBA';end if;
 if (select x->>'uf' from jsonb_array_elements(public.banco_tabelas_listar('aki_siape')) x where x->>'convenio'='tjba')<>tjba_uf then raise exception 'Estado errado';end if;
 select jsonb_array_length(config->'eligibilidade') into rule_count from public.amigoz_model_versions order by id desc limit 1;
 perform public.admin_banco_tabelas_salvar('amigoz','tjba','[{"produto":"cartao_beneficio_saque","nome":"Amigoz TJ","taxa":3,"coeficiente":0.04}]');
 if (select jsonb_array_length(config->'eligibilidade') from public.amigoz_model_versions order by id desc limit 1)<>rule_count+1
  then raise exception 'Regra Amigoz do convênio novo não criada';end if;
 -- Salvar de novo não duplica a regra.
 perform public.admin_banco_tabelas_salvar('amigoz','tjba','[{"produto":"cartao_beneficio_saque","nome":"Amigoz TJ","taxa":3,"coeficiente":0.05}]');
 if (select jsonb_array_length(config->'eligibilidade') from public.amigoz_model_versions order by id desc limit 1)<>rule_count+1
  then raise exception 'Regra Amigoz duplicada';end if;

 -- A promotora simula com as tabelas do convênio e do produto: bruto = parcela ÷ coeficiente.
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 r:=public.simular_coeficientes('aki_siape','compra_divida',300,0,1000,null,'amigoz_13');
 if jsonb_array_length(r->'tabelas')<>1 or (r->'tabelas'->0->>'bruto')::numeric<>12000 or (r->'tabelas'->0->>'liberado')::numeric<>11000
  or (r->'tabelas'->0->>'taxa')::numeric<>1.8 then raise exception 'Simulação errada: %',r;end if;
 r:=public.simular_coeficientes('aki_siape','portabilidade',300,0,0,null,'amigoz_13');
 if jsonb_array_length(r->'tabelas')<>0 then raise exception 'Produto sem tabela devolveu tabelas';end if;
 if jsonb_array_length(public.banco_tabelas_listar('aki_siape'))<>3 then raise exception 'Promotora não vê as tabelas do banco liberado';end if;
 select x into c from jsonb_array_elements(public.simuladores_config()) x where x->>'codigo'='aki_siape';
 -- Na lista do painel só entram as tabelas dos convênios do Saque liberados na promotora.
 if not (c->>'pronto')::boolean or jsonb_array_length(c->'tabelas')<>2
  or exists(select 1 from jsonb_array_elements(c->'tabelas') t where t->>'convenio'<>'amigoz_13') then raise exception 'AKI não ficou pronta: %',c;end if;

 -- Lista vazia apaga as tabelas do convênio.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_banco_tabelas_salvar('aki_siape','amigoz_13','[]');
 if exists(select 1 from jsonb_array_elements(public.banco_tabelas_listar('aki_siape')) x where x->>'convenio'='amigoz_13') then raise exception 'Não apagou';end if;
end $$;
reset role;
-- Sem acesso direto à tabela: só pelas funções.
set local role authenticated;
do $$ begin
 perform 1 from public.banco_tabelas;raise exception 'Leitura direta permitida';
exception when insufficient_privilege then null;end $$;
reset role;
rollback;
