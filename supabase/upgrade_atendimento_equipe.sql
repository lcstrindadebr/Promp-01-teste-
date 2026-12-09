-- Atendimento para a equipe ApoiarCred: além do administrador da plataforma, usuários da empresa ApoiarCred
-- com a permissão atendimento.atender veem e respondem os pedidos dos parceiros.
-- A permissão só vale na empresa que tem um administrador da plataforma (a ApoiarCred); dada por engano a um
-- parceiro, não abre nada.
-- Depende de upgrade_atendimento.sql, upgrade_boleto_entrega.sql e upgrade_atendimento_revisao.sql.

begin;

insert into apoiarcred_private.permissions(key,description)
values('atendimento.atender','Atendimento: ver e responder os pedidos dos parceiros (equipe ApoiarCred)')
on conflict (key) do update set description=excluded.description;

create or replace function apoiarcred_private.pode_atender(uid uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select uid is not null and (apoiarcred_private.is_admin(uid) or (
  apoiarcred_private.has_permission(uid,'atendimento.atender')
  and exists(select 1 from apoiarcred_private.tenant_members m
   join apoiarcred_private.tenant_members e on e.tenant_id=m.tenant_id
   join apoiarcred_private.platform_admins a on a.user_id=e.user_id
   where m.user_id=uid)));
$$;
revoke all on function apoiarcred_private.pode_atender(uuid) from public,anon;
grant execute on function apoiarcred_private.pode_atender(uuid) to authenticated;

-- A empresa ApoiarCred passa a poder dar a permissão; o papel Administrador já vem com ela.
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
select distinct m.tenant_id,'atendimento.atender' from apoiarcred_private.tenant_members m
 join apoiarcred_private.platform_admins a on a.user_id=m.user_id
on conflict do nothing;
insert into apoiarcred_private.role_permissions(role_id,permission_key)
select r.id,'atendimento.atender' from apoiarcred_private.tenant_roles r
 where r.code='administrador' and r.tenant_id in (select m.tenant_id from apoiarcred_private.tenant_members m join apoiarcred_private.platform_admins a on a.user_id=m.user_id)
on conflict do nothing;

-- As funções do Atendimento e o anexo do boleto passam a aceitar a equipe.
do $$ declare f text; def text; begin
 foreach f in array array['public.atendimento_listar(boolean)','public.atendimento_assumir(uuid)',
  'public.atendimento_responder(uuid,text,jsonb,text)','public.atendimento_pedir_revisao(uuid,text,text)',
  'apoiarcred_private.boleto_arquivo(text,boolean)'] loop
  def:=pg_get_functiondef(f::regprocedure);
  def:=replace(replace(def,'apoiarcred_private.is_admin(me)','apoiarcred_private.pode_atender(me)'),
   'apoiarcred_private.is_admin(auth.uid())','apoiarcred_private.pode_atender(auth.uid())');
  if def like '%is_admin(%' then raise exception 'Sobrou is_admin em %',f;end if;
  execute def;
 end loop;
end $$;

commit;
