-- Meus robôs também para a equipe ApoiarCred: os robôs do admin (tjba_robot_credentials, por slot) viram robôs
-- da empresa do admin, na ConsigX e nos convênios ConsigX liberados para ela; a reserva usa os robôs da empresa
-- para todos (admin incluído) e só cai no acesso antigo quando a empresa ainda não tem nenhum robô configurado.
-- Depois de upgrade_consigx_logins_uf.sql.
begin;
do $$
declare r record; codes text[]; n int;
begin
 for r in select x.tenant_id,x.slot,x.username,x.enabled,v.decrypted_secret senha
  from apoiarcred_private.tjba_robot_credentials x join vault.decrypted_secrets v on v.id=x.secret_id
  where x.tenant_id is not null
   and not exists(select 1 from apoiarcred_private.consigx_logins g where g.tenant_id=x.tenant_id and lower(btrim(g.username))=lower(btrim(x.username)))
  order by x.tenant_id,x.slot loop
  select array_agg(codigo) into codes from apoiarcred_private.consigx_convenios_liberados(r.tenant_id);
  if codes is null then continue;end if;
  insert into apoiarcred_private.consigx_logins(tenant_id,apelido,username,secret_id,enabled,convenios)
  values(r.tenant_id,'Robô '||r.slot,btrim(r.username),vault.create_secret(r.senha,'apoiarcred-consigx-'||gen_random_uuid()),r.enabled,codes);
  select count(*) into n from apoiarcred_private.consigx_logins where tenant_id=r.tenant_id;
  update apoiarcred_private.tenants set consigx_robos=greatest(consigx_robos,least(n,20)) where id=r.tenant_id;
 end loop;
end $$;

create or replace function apoiarcred_private.claim_consigx_for_robot(p_slot integer)
returns setof public.tjba_jobs language plpgsql security definer set search_path='' as $$
declare selected_lot uuid; selected_login uuid;
begin
 if p_slot is not null and p_slot not between 1 and 4 then raise exception 'Robô inválido.';end if;
 perform 1 from apoiarcred_private.queue_maintenance where id for share;
 if exists(select 1 from apoiarcred_private.queue_maintenance where id and paused_until>clock_timestamp()) then return;end if;
 -- Serialize reservations, while actual portal work runs in parallel across logins.
 if not pg_try_advisory_xact_lock(763211,1) then return;end if;
 select l.id,login.login_id into selected_lot,selected_login
 from public.tjba_lotes l
 join lateral (
  -- Promotora com logins cadastrados: um login contratado, ativo, que atende o convênio.
  select g.id login_id,g.username,g.created_at ordem
  from apoiarcred_private.consigx_logins_contratados(l.tenant_id) g
  where l.convenio=any(g.convenios)
  union all
  -- Equipe ApoiarCred (login por robô) e promotoras ainda com o acesso único antigo.
  select null,a.username,'-infinity'::timestamptz
  from apoiarcred_private.tjba_robot_login(l.user_id,p_slot) a
  where a.enabled and not exists(select 1 from apoiarcred_private.consigx_logins g where g.tenant_id=l.tenant_id)
 ) login on not exists(
  select 1 from public.tjba_jobs running
  left join apoiarcred_private.consigx_logins rg on rg.id=running.login_id
  left join lateral apoiarcred_private.tjba_robot_login(running.user_id,running.robot_slot) other on running.login_id is null
  where running.status='processando'
  and (lower(btrim(coalesce(rg.username,other.username)))=lower(btrim(login.username))
       or (running.tenant_id=l.tenant_id and coalesce(rg.username,other.username) is null)))
 where not l.paused and apoiarcred_private.consigx_aberto(l.convenio)
 and exists(select 1 from public.tjba_jobs j where j.lote_id=l.id and j.status='aguardando')
 order by l.created_at,l.id,login.ordem limit 1 for share of l;
 if selected_lot is null then return;end if;
 return query update public.tjba_jobs set status='processando',locked_at=now(),attempts=attempts+1,robot_slot=p_slot,login_id=selected_login
 where id=(select j.id from public.tjba_jobs j where j.lote_id=selected_lot and j.status='aguardando' order by j.queue_order for update skip locked limit 1)
 returning *;
end $$;

-- Senha do login da consulta, só para o robô.
notify pgrst,'reload schema';
commit;
