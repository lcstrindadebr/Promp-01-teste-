-- Atendimento só na conta principal: parceiro novo não recebe atendimento.atender (nem pela empresa, nem pelos
-- papéis, nem por exceção de usuário); a empresa ApoiarCred continua recebendo.
begin;
create temporary table sp as select gen_random_uuid() plat,gen_random_uuid() parc;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@sp.invalid' from sp,unnest(array[plat,parc]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select plat,'admin','Plat',plat::text||'@sp.invalid' from sp
 union all select parc,'partner','Parc',parc::text||'@sp.invalid' from sp;
insert into apoiarcred_private.platform_admins(user_id) select plat from sp on conflict do nothing;
do $$ declare f sp; casa uuid; outra uuid; begin
 select * into f from sp;
 casa:=apoiarcred_private.user_tenant(f.plat);outra:=apoiarcred_private.user_tenant(f.parc);
 if casa is null or outra is null then raise exception 'sem empresa';end if;
 -- Tentativas de dar a permissão ao parceiro são descartadas.
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(outra,'atendimento.atender') on conflict do nothing;
 insert into apoiarcred_private.role_permissions(role_id,permission_key)
  select r.id,'atendimento.atender' from apoiarcred_private.tenant_roles r where r.tenant_id=outra on conflict do nothing;
 insert into apoiarcred_private.member_overrides(tenant_id,user_id,permission_key,allow) values(outra,f.parc,'atendimento.atender',true) on conflict do nothing;
 if exists(select 1 from apoiarcred_private.tenant_grants where tenant_id=outra and permission_key='atendimento.atender')
  or exists(select 1 from apoiarcred_private.role_permissions rp join apoiarcred_private.tenant_roles r on r.id=rp.role_id where r.tenant_id=outra and rp.permission_key='atendimento.atender')
  or exists(select 1 from apoiarcred_private.member_overrides where tenant_id=outra and permission_key='atendimento.atender') then
  raise exception 'parceiro recebeu atendimento.atender';end if;
 if exists(select 1 from apoiarcred_private.effective_permissions where user_id=f.parc and permission_key='atendimento.atender') then
  raise exception 'parceiro tem atendimento.atender efetivo';end if;
 -- Outras permissões do parceiro continuam entrando.
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(outra,'boleto.solicitar') on conflict do nothing;
 if not exists(select 1 from apoiarcred_private.tenant_grants where tenant_id=outra and permission_key='boleto.solicitar') then raise exception 'bloqueou outra permissão';end if;
 -- A empresa ApoiarCred recebe normalmente.
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(casa,'atendimento.atender') on conflict do nothing;
 if not exists(select 1 from apoiarcred_private.tenant_grants where tenant_id=casa and permission_key='atendimento.atender') then raise exception 'principal sem atendimento';end if;
end $$;
rollback;
