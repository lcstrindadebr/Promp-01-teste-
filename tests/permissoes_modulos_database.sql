-- Acesso por usuário aos módulos: o que a empresa libera para cada usuário (papel + ajustes) decide
-- os módulos e bancos que aparecem para ele.
begin;
create temporary table pm as select gen_random_uuid() dono,gen_random_uuid() u,null::uuid company,null::uuid leitura,null::uuid operador;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@pm.invalid' from pm,unnest(array[dono,u]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@pm.invalid' from pm;
update pm set company=apoiarcred_private.user_tenant(dono);
update pm set leitura=(select id from apoiarcred_private.tenant_roles r where r.tenant_id=pm.company and r.code='leitura'),
 operador=(select id from apoiarcred_private.tenant_roles r where r.tenant_id=pm.company and r.code='operador');
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) select company,key from pm,apoiarcred_private.permissions on conflict do nothing;
insert into apoiarcred_private.tenant_provedor_api(tenant_id,provedor_id,configurado,teste_ok,credencial) select company,'amigoz',true,true,'apoiarcred' from pm
 on conflict (tenant_id,provedor_id) do update set configurado=true,teste_ok=true;
insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email) select company,u,leitura,'U','u@pm.invalid' from pm;

create function pg_temp.mods(p_keys text[],p_deny text[] default '{}',p_role text default 'leitura') returns text language plpgsql as $$
declare f pm; r text; begin
 select * into f from pm;
 update apoiarcred_private.tenant_members set role_id=case p_role when 'operador' then f.operador else f.leitura end where user_id=f.u;
 delete from apoiarcred_private.member_overrides where user_id=f.u;
 insert into apoiarcred_private.member_overrides(tenant_id,user_id,permission_key,allow)
  select f.company,f.u,k,true from unnest(p_keys) k union all select f.company,f.u,k,false from unnest(p_deny) k;
 select coalesce(string_agg(m->>'id'||':'||coalesce((select string_agg(p->>'id'||case when (p->>'individual')::boolean then '+i' else '' end||case when (p->>'lote')::boolean then '+l' else '' end,',' order by p->>'id')
   from jsonb_array_elements(m->'provedores') p),''),' ' order by m->>'id'),'') into r
  from jsonb_array_elements(apoiarcred_private.modules_for(f.u)) m;
 return r;
end $$;

do $$ declare got text; begin
 got:=pg_temp.mods('{}');if got<>'' then raise exception 'Leitura sem ajuste viu módulos: %',got;end if;
 got:=pg_temp.mods('{consulta.digimais.individual}');if got<>'saldo:digimais+i' then raise exception 'Digi+: %',got;end if;
 got:=pg_temp.mods('{consulta.master.individual,consulta.master.campanha}');if got<>'saldo:master+i+l' then raise exception 'Master: %',got;end if;
 got:=pg_temp.mods('{consulta.consigx.campanha}');if got<>'margem:consigx+l' then raise exception 'ConsigX: %',got;end if;
 got:=pg_temp.mods('{consulta.amigoz.individual}');if got<>'margem:amigoz+i' then raise exception 'Amigoz sem o módulo Saque: %',got;end if;
 got:=pg_temp.mods('{modulo.saque,consulta.amigoz.individual}');if got<>'margem:amigoz+i saque:amigoz+i' then raise exception 'Amigoz com Saque: %',got;end if;
 -- Só o módulo, sem nada para usar, não mostra uma página vazia.
 got:=pg_temp.mods('{modulo.saque}');if got<>'' then raise exception 'Saque vazio apareceu: %',got;end if;
 got:=pg_temp.mods('{modulo.saque,simulador.amigoz}');if got<>'saque:' then raise exception 'Saque só com simulador: %',got;end if;
 -- Operador (papel com tudo) com bloqueios: o que foi bloqueado some, o resto fica.
 got:=pg_temp.mods('{}','{consulta.amigoz.individual,consulta.amigoz.campanha,consulta.consigx.individual,consulta.consigx.campanha}','operador');
 if got<>'saldo:digimais+i+l,master+i+l saque:' then raise exception 'Operador com bloqueios: %',got;end if;
 got:=pg_temp.mods('{}','{modulo.saque}','operador');
 if got not like 'margem:%' or got like '%saque%' then raise exception 'Bloqueio do Saque: %',got;end if;
 -- API Amigoz da empresa fora do ar: some a consulta Amigoz (o Saque fica só com o simulador).
 update apoiarcred_private.tenant_provedor_api set teste_ok=false where tenant_id=(select company from pm) and provedor_id='amigoz';
 got:=pg_temp.mods('{modulo.saque,consulta.amigoz.individual,simulador.amigoz}');if got<>'saque:' then raise exception 'API fora do ar: %',got;end if;
 got:=pg_temp.mods('{modulo.saque,consulta.amigoz.individual}');if got<>'' then raise exception 'Saque sem API e sem simulador: %',got;end if;
end $$;
rollback;
