-- Bancos e tabelas por empresa: o parceiro cria o próprio banco e as tabelas; outra empresa não vê;
-- a equipe ApoiarCred não altera o banco do parceiro; o simulador do parceiro calcula com as tabelas dele.
begin;
create temporary table bt as select gen_random_uuid() dono,gen_random_uuid() outro,gen_random_uuid() op,null::uuid company,null::text banco,null::text conv;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@bt.invalid' from bt,unnest(array[dono,outro,op]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select x,'partner','P',x::text||'@bt.invalid' from bt,unnest(array[dono,outro]) x;
update bt set company=apoiarcred_private.user_tenant(dono),conv=(select codigo from public.crm_catalogo_importacao order by codigo limit 1);
insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email)
 select company,op,(select id from apoiarcred_private.tenant_roles r where r.tenant_id=bt.company and r.code='operador'),'O','o@bt.invalid' from bt;
do $$ declare f bt; code text; cfg jsonb; ok boolean; r jsonb; begin
 select * into f from bt;
 if f.conv is null then raise exception 'catálogo vazio no teste';end if;
 -- Administrador do parceiro cria o banco.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 code:=public.tenant_banco_salvar(null,'Banco Parceiro');
 update bt set banco=code;
 cfg:=public.simuladores_config();
 if not exists(select 1 from jsonb_array_elements(cfg) x where x->>'codigo'=code and (x->>'editavel')::boolean and (x->>'proprio')::boolean) then
  raise exception 'Dono não vê o banco como editável: %',cfg;end if;
 if (select x->>'pendencia' from jsonb_array_elements(cfg) x where x->>'codigo'=code) not like 'Cadastre as tabelas%' then
  raise exception 'Pendência errada sem tabelas';end if;
 perform public.admin_banco_tabelas_salvar(code,f.conv,'[{"produto":"cartao_consignado_saque","nome":"T1","taxa":1.85,"coeficiente":0.05}]');
 -- Nome repetido na empresa é recusado.
 begin perform public.tenant_banco_salvar(null,'banco parceiro');raise exception 'aceitou nome repetido';
 exception when unique_violation then null;end;

 -- Operador do parceiro: vê, não altera.
 perform set_config('request.jwt.claim.sub',f.op::text,true);
 begin perform public.admin_banco_tabelas_salvar(code,f.conv,'[]');raise exception 'operador alterou tabelas';
 exception when insufficient_privilege then null;end;

 -- Outra empresa não vê nem altera.
 perform set_config('request.jwt.claim.sub',f.outro::text,true);
 if exists(select 1 from jsonb_array_elements(public.simuladores_config()) x where x->>'codigo'=code) then raise exception 'outra empresa vê o banco';end if;
 begin perform public.admin_banco_tabelas_salvar(code,f.conv,'[]');raise exception 'outra empresa alterou tabelas';
 exception when insufficient_privilege then null;end;
 begin perform public.tenant_banco_excluir(code);raise exception 'outra empresa excluiu o banco';
 exception when insufficient_privilege then null;end;

 -- Sem o módulo Saque, o dono já simula pelas tabelas do próprio banco (o módulo é só para a consulta).
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 perform apoiarcred_private.exigir_simulador_tabela(code);
 -- Com o módulo Saque, o dono simula com as tabelas do próprio banco (sem simulador.<codigo> nem liberação de convênio).
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(f.company,'modulo.saque') on conflict do nothing;
 insert into apoiarcred_private.role_permissions(role_id,permission_key)
  select id,'modulo.saque' from apoiarcred_private.tenant_roles where tenant_id=f.company and tenant_roles.code in ('administrador','operador') on conflict do nothing;
 perform set_config('request.jwt.claim.sub',f.op::text,true);
 cfg:=public.simuladores_config();
 if (select (x->>'editavel')::boolean from jsonb_array_elements(cfg) x where x->>'codigo'=code) is not false then
  raise exception 'Operador com Saque vê o banco como editável ou não vê: %',cfg;end if;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 if not exists(select 1 from jsonb_array_elements(apoiarcred_private.modules_for(f.dono)) m where m->>'id'='saque') then
  raise exception 'Saque não aparece com banco próprio';end if;
 perform apoiarcred_private.exigir_simulador(code);
 if not apoiarcred_private.simulador_liberado(code,false,f.conv) then raise exception 'banco próprio não liberado no convênio com tabelas';end if;
 -- Renomear e excluir.
 perform public.tenant_banco_salvar(code,'Banco Parceiro 2',false);
 if (select nome from public.simuladores where codigo=code)<>'Banco Parceiro 2' then raise exception 'não renomeou';end if;
 perform public.tenant_banco_excluir(code);
 if exists(select 1 from public.banco_tabelas where banco=code) then raise exception 'tabelas ficaram após excluir';end if;
 -- O banco próprio não criou permissão simulador.<codigo>.
 if exists(select 1 from apoiarcred_private.permissions where key='simulador.'||code) then raise exception 'criou simulador.%',code;end if;
end $$;

select 'PASS bancos_tenant';
rollback;
