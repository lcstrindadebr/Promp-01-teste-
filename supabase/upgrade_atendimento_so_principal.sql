-- Atendimento só na conta principal (ApoiarCred).
-- A permissão atendimento.atender só pode existir na empresa que tem um administrador da plataforma.
-- Antes, toda empresa nova recebia as permissões "sem serviço", e a atendimento.atender ia junto: o menu
-- Atendimento aparecia para parceiros (o banco já recusava abrir os pedidos, via pode_atender).
-- Agora: limpa o que foi dado por engano e um gatilho descarta a permissão em qualquer outra empresa,
-- seja na liberação da empresa, nos papéis ou nas exceções por usuário.
-- Depende de upgrade_atendimento_equipe.sql.

begin;

create or replace function apoiarcred_private.tenant_principal(p_tenant uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from apoiarcred_private.tenant_members m
  join apoiarcred_private.platform_admins a on a.user_id=m.user_id where m.tenant_id=p_tenant);
$$;
revoke all on function apoiarcred_private.tenant_principal(uuid) from public,anon,authenticated;

create or replace function apoiarcred_private.so_principal_atende() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_tenant uuid;
begin
 if new.permission_key<>'atendimento.atender' then return new;end if;
 if tg_table_name='role_permissions' then
  select r.tenant_id into v_tenant from apoiarcred_private.tenant_roles r where r.id=new.role_id;
 else v_tenant:=new.tenant_id;end if;
 if apoiarcred_private.tenant_principal(v_tenant) then return new;end if;
 return null;
end $$;
revoke all on function apoiarcred_private.so_principal_atende() from public,anon,authenticated;

drop trigger if exists so_principal_atende on apoiarcred_private.tenant_grants;
create trigger so_principal_atende before insert or update on apoiarcred_private.tenant_grants
 for each row execute function apoiarcred_private.so_principal_atende();
drop trigger if exists so_principal_atende on apoiarcred_private.role_permissions;
create trigger so_principal_atende before insert or update on apoiarcred_private.role_permissions
 for each row execute function apoiarcred_private.so_principal_atende();
drop trigger if exists so_principal_atende on apoiarcred_private.member_overrides;
create trigger so_principal_atende before insert or update on apoiarcred_private.member_overrides
 for each row execute function apoiarcred_private.so_principal_atende();

-- Limpa o que já foi dado a parceiros.
delete from apoiarcred_private.member_overrides o
 where o.permission_key='atendimento.atender' and not apoiarcred_private.tenant_principal(o.tenant_id);
delete from apoiarcred_private.role_permissions rp using apoiarcred_private.tenant_roles r
 where r.id=rp.role_id and rp.permission_key='atendimento.atender' and not apoiarcred_private.tenant_principal(r.tenant_id);
delete from apoiarcred_private.tenant_grants g
 where g.permission_key='atendimento.atender' and not apoiarcred_private.tenant_principal(g.tenant_id);

commit;
