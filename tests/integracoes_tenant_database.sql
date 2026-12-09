-- Integrações por empresa, limite de usuários e marcação das consultas individuais Amigoz.
begin;
create temporary table it as select gen_random_uuid() dono,gen_random_uuid() op,gen_random_uuid() extra,gen_random_uuid() adm,null::uuid t;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@it.invalid' from it,unnest(array[dono,op,extra,adm]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email,shared_quota,shared_daily_limit)
 select dono,'partner','Promotora IT',dono::text||'@it.invalid',true,100 from it
 union all select adm,'admin','Equipe',adm::text||'@it.invalid',true,null from it;
update it set t=apoiarcred_private.user_tenant(dono);
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
 select it.t,p.key from it cross join apoiarcred_private.permissions p where p.service='amigoz' on conflict do nothing;

do $$
declare f it; r jsonb; op_role uuid;
begin
 select * into f from it;
 select id into op_role from apoiarcred_private.tenant_roles where tenant_id=f.t and code='operador';
 -- Limite: 2 usuários ativos. O dono já é um; o operador entra; o terceiro é recusado.
 r:=public.admin_tenant_limites(f.adm,f.dono,2,true);
 if (r->0->>'max_usuarios')::int<>2 or (r->0->>'usuarios_ativos')::int<>1 then raise exception 'Limite não gravado: %',r;end if;
 insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email) values(f.t,f.op,op_role,'Op','op@it.invalid');
 begin
  insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email) values(f.t,f.extra,op_role,'Extra','x@it.invalid');
  raise exception 'Passou do limite de usuários';
 exception when check_violation then null;
 end;
 -- Inativo entra; reativar acima do limite é recusado.
 insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email,active) values(f.t,f.extra,op_role,'Extra','x@it.invalid',false);
 begin
  update apoiarcred_private.tenant_members set active=true where user_id=f.extra;
  raise exception 'Reativou acima do limite';
 exception when check_violation then null;
 end;
 -- A tela de usuários mostra o limite.
 r:=public.tenant_users_manage(f.dono,'check','{}');
 if (r->>'max_usuarios')::int<>2 or (r->>'usuarios_ativos')::int<>2 then raise exception 'check sem limite: %',r;end if;
 -- Só a equipe ApoiarCred altera o limite.
 begin perform public.admin_tenant_limites(f.dono,f.dono,50,true);raise exception 'Parceiro alterou o próprio limite';
 exception when insufficient_privilege then null;end;
 -- Sem limite: reativa.
 perform public.admin_tenant_limites(f.adm,f.dono,null,true);
 update apoiarcred_private.tenant_members set active=true where user_id=f.extra;

 -- Integrações: só o administrador da empresa grava a própria API.
 r:=public.tenant_integracoes_contexto(f.op);
 if (r->>'pode_configurar')::boolean then raise exception 'Operador pode configurar integrações';end if;
 begin perform public.tenant_integracao_registrar(f.op,'amigoz','propria');raise exception 'Operador gravou integração';
 exception when insufficient_privilege then null;end;
 r:=public.tenant_integracao_registrar(f.dono,'amigoz','propria');
 if r->'amigoz'->>'credencial'<>'propria' or not (r->'amigoz'->>'liberado')::boolean then raise exception 'Própria não gravada: %',r;end if;
 if not apoiarcred_private.api_pronta(f.t,'amigoz') then raise exception 'API própria não ficou pronta';end if;
 if public.amigoz_credencial(null,f.op)->>'credencial'<>'propria' then raise exception 'Colega não usa a credencial da empresa';end if;
 if public.amigoz_credencial(f.t)->>'credencial'<>'propria' then raise exception 'Fila não usa a credencial da empresa';end if;
 -- A equipe salvando a tela de Parceiros com "própria" não troca a credencial.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 r:=public.admin_promotora_modulos(f.t,'{"saque":false,"simuladores":[],"amigoz_credencial":"propria"}');
 if r->'amigoz'->>'credencial'<>'propria' then raise exception 'Equipe sobrescreveu a credencial própria: %',r;end if;
 -- Remover volta ao estado sem API.
 perform public.tenant_integracao_registrar(f.dono,'amigoz','removida');
 if apoiarcred_private.api_pronta(f.t,'amigoz') then raise exception 'Removida continua pronta';end if;
 if public.amigoz_credencial(f.t)->>'credencial' is not null then raise exception 'Credencial ficou após remover';end if;
end $$;

-- Consulta individual Amigoz fica marcada como individual.
do $$
declare f it; j public.amigoz_jobs;
begin
 select * into f from it;
 perform public.tenant_integracao_registrar(f.dono,'amigoz','propria');
 j:=public.start_amigoz_individual(f.dono,'52998224725',null,null,'saque');
 if not j.individual then raise exception 'Consulta individual sem a marca';end if;
end $$;
rollback;
