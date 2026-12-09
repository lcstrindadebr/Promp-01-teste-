-- Configurações › Integrações: um bloco por banco contratado, e o novo teste da credencial Amigoz própria.
begin;
create temporary table ba as select gen_random_uuid() dono,null::uuid t;
insert into auth.users(id,aud,role,email) select dono,'authenticated','authenticated',dono::text||'@ba.invalid' from ba;
insert into apoiarcred_private.user_profiles(user_id,role,name,email,shared_quota,shared_daily_limit)
 select dono,'partner','Promotora BA',dono::text||'@ba.invalid',true,100 from ba;
update ba set t=apoiarcred_private.user_tenant(dono);
-- Contratou Digi+ e ConsigX (2 robôs, um login ativo e outro desligado); não contratou Master.
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
 select ba.t,k from ba,unnest(array['consulta.digimais.individual','consulta.consigx.campanha','consulta.amigoz.individual']) k on conflict do nothing;
delete from apoiarcred_private.tenant_grants g using ba where g.tenant_id=ba.t and g.permission_key like 'consulta.master.%';
update apoiarcred_private.tenants set consigx_robos=2 from ba where id=ba.t;
insert into apoiarcred_private.consigx_logins(tenant_id,apelido,username,secret_id,enabled,convenios)
 select t,'Governo','gov',gen_random_uuid(),true,array['tjba'] from ba union all select t,'Prefeitura','pref',gen_random_uuid(),false,array['saeb'] from ba;

do $$
declare f ba; r jsonb; b jsonb;
begin
 select * into f from ba;
 r:=public.tenant_integracoes_contexto(f.dono);
 if (select string_agg(x->>'id',',' order by n) from jsonb_array_elements(r->'bancos') with ordinality e(x,n))<>'digimais,master,consigx,amigoz,aki'
  then raise exception 'Bancos: %',r->'bancos';end if;
 select x into b from jsonb_array_elements(r->'bancos') x where x->>'id'='digimais';
 if not (b->>'liberado')::boolean or b->>'acesso'<>'apoiarcred' then raise exception 'Digi+: %',b;end if;
 select x into b from jsonb_array_elements(r->'bancos') x where x->>'id'='master';
 if (b->>'liberado')::boolean then raise exception 'Master não contratado aparece liberado';end if;
 select x into b from jsonb_array_elements(r->'bancos') x where x->>'id'='consigx';
 if not (b->>'liberado')::boolean or (b->>'robos')::int<>2 or (b->>'logins')::int<>2 or (b->>'logins_ativos')::int<>1 then raise exception 'ConsigX: %',b;end if;
 select x into b from jsonb_array_elements(r->'bancos') x where x->>'id'='amigoz';
 if not (b->>'liberado')::boolean or b->>'acesso'<>'nenhum' then raise exception 'Amigoz sem credencial: %',b;end if;

 -- Credencial própria testada; um novo teste que falha fica registrado e tira a API do ar até passar.
 perform public.tenant_integracao_registrar(f.dono,'amigoz','propria');
 if not apoiarcred_private.api_pronta(f.t,'amigoz') then raise exception 'Credencial própria não ficou pronta';end if;
 r:=public.tenant_integracao_registrar(f.dono,'amigoz','falhou');
 if (r->'amigoz'->>'teste_ok')::boolean or r->'amigoz'->>'credencial'<>'propria' then raise exception 'Falha não registrada: %',r->'amigoz';end if;
 if apoiarcred_private.api_pronta(f.t,'amigoz') then raise exception 'API com teste falho continuou pronta';end if;
 perform public.tenant_integracao_registrar(f.dono,'amigoz','propria');
 if not apoiarcred_private.api_pronta(f.t,'amigoz') then raise exception 'Novo teste bom não voltou';end if;
 begin perform public.tenant_integracao_registrar(f.dono,'amigoz','outro');raise exception 'Estado inválido aceito';
 exception when sqlstate '22023' then null;end;
end $$;
rollback;
