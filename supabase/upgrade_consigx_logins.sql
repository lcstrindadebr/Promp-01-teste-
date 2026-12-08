-- ConsigX: um robô por login na consignatária (docs/plano-diretor.md, seção 16.1 c).
-- Um mesmo login do ConsigX atende vários convênios (ex.: Governo da Bahia, TJBA, EMBASA, SAEB e SUPREV);
-- outros convênios (ex.: prefeituras) usam outro login. A promotora contrata um robô por login:
-- • a equipe ApoiarCred define quantos robôs ConsigX a promotora contratou (tenants.consigx_robos);
-- • quem cuida dos acessos da promotora cadastra os logins (até o número contratado) e marca os
--   convênios que cada login atende, entre os convênios de margem liberados para a promotora;
-- • a fila escolhe, para cada consulta, um login da promotora que atende o convênio e não está em uso
--   (um login consulta um CPF por vez). O robô recebe a senha do login da consulta.
-- Promotoras ainda sem login cadastrado continuam com o acesso único antigo (tjba_credentials).
-- Depende de upgrade_margem_convenios.sql.

begin;

alter table apoiarcred_private.tenants add column if not exists consigx_robos smallint not null default 0
 check(consigx_robos between 0 and 20);

create table if not exists apoiarcred_private.consigx_logins(
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 apelido text not null check(length(btrim(apelido)) between 1 and 80),
 username text not null check(length(btrim(username)) between 1 and 160),
 secret_id uuid not null,
 enabled boolean not null default true,
 convenios text[] not null check(cardinality(convenios) between 1 and 200),
 created_at timestamptz not null default clock_timestamp(),
 updated_at timestamptz not null default clock_timestamp()
);
create unique index if not exists consigx_logins_usuario on apoiarcred_private.consigx_logins(tenant_id,lower(btrim(username)));
alter table apoiarcred_private.consigx_logins enable row level security;
revoke all on apoiarcred_private.consigx_logins from public,anon,authenticated,service_role;
drop trigger if exists cleanup_consigx_login_secret on apoiarcred_private.consigx_logins;
create trigger cleanup_consigx_login_secret after delete on apoiarcred_private.consigx_logins
 for each row execute function apoiarcred_private.cleanup_tjba_secret();

alter table public.tjba_jobs add column if not exists login_id uuid references apoiarcred_private.consigx_logins(id) on delete set null;
create index if not exists tjba_jobs_login_running on public.tjba_jobs(login_id) where status='processando';

-- Convênios de margem do ConsigX liberados para a promotora.
create or replace function apoiarcred_private.consigx_convenios_liberados(p_tenant uuid)
returns table(codigo text,nome text) language sql stable security definer set search_path='' as $$
 select c.codigo,min(c.nome) from apoiarcred_private.margem_catalogo() c
 join apoiarcred_private.tenant_margem_convenios t on t.tenant_id=p_tenant and t.convenio=c.codigo
 where c.provedor='consigx' group by c.codigo order by min(c.nome);
$$;
revoke all on function apoiarcred_private.consigx_convenios_liberados(uuid) from public,anon,authenticated;

-- Logins que valem pelo contrato: os mais antigos ativos, até o número de robôs contratados.
create or replace function apoiarcred_private.consigx_logins_contratados(p_tenant uuid)
returns setof apoiarcred_private.consigx_logins language sql stable security definer set search_path='' as $$
 select g.* from apoiarcred_private.consigx_logins g
 where g.tenant_id=p_tenant and g.enabled
 order by g.created_at,g.id
 limit (select t.consigx_robos from apoiarcred_private.tenants t where t.id=p_tenant);
$$;
revoke all on function apoiarcred_private.consigx_logins_contratados(uuid) from public,anon,authenticated;

-- Carga inicial: o acesso único de cada promotora vira o primeiro login, com os convênios liberados.
do $$
declare c record; codes text[];
begin
 for c in select x.tenant_id,x.username,x.enabled,v.decrypted_secret senha
  from apoiarcred_private.tjba_credentials x join vault.decrypted_secrets v on v.id=x.secret_id
  where x.tenant_id is not null
   and not exists(select 1 from apoiarcred_private.consigx_logins g where g.tenant_id=x.tenant_id) loop
  select array_agg(codigo) into codes from apoiarcred_private.consigx_convenios_liberados(c.tenant_id);
  if codes is null then continue;end if;
  insert into apoiarcred_private.consigx_logins(tenant_id,apelido,username,secret_id,enabled,convenios)
  values(c.tenant_id,'Login principal',btrim(c.username),vault.create_secret(c.senha,'apoiarcred-consigx-'||gen_random_uuid()),c.enabled,codes);
  update apoiarcred_private.tenants set consigx_robos=greatest(consigx_robos,1) where id=c.tenant_id;
 end loop;
end $$;

-- Fila: cada login consulta um CPF por vez; a consulta vai para um login livre que atende o convênio.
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
  where l.convenio=any(g.convenios) and not apoiarcred_private.is_admin(l.user_id)
  union all
  -- Equipe ApoiarCred (login por robô) e promotoras ainda com o acesso único antigo.
  select null,a.username,'-infinity'::timestamptz
  from apoiarcred_private.tjba_robot_login(l.user_id,p_slot) a
  where a.enabled and (apoiarcred_private.is_admin(l.user_id)
   or not exists(select 1 from apoiarcred_private.consigx_logins g where g.tenant_id=l.tenant_id))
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
create or replace function apoiarcred_private.get_consigx_job_credentials(p_job uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
begin
 if (auth.jwt()->>'role') is distinct from 'service_role' then raise insufficient_privilege using message='Acesso exclusivo do robô.';end if;
 return (select jsonb_build_object('username',g.username,'password',v.decrypted_secret,'enabled',g.enabled,'revision',g.updated_at)
  from public.tjba_jobs j join apoiarcred_private.consigx_logins g on g.id=j.login_id
  join vault.decrypted_secrets v on v.id=g.secret_id where j.id=p_job);
end $$;
revoke all on function apoiarcred_private.get_consigx_job_credentials(uuid) from public,anon,authenticated;
grant execute on function apoiarcred_private.get_consigx_job_credentials(uuid) to service_role;
create or replace function public.get_consigx_job_credentials(p_job uuid)
returns jsonb language sql security invoker set search_path='' as $$select apoiarcred_private.get_consigx_job_credentials(p_job);$$;
revoke all on function public.get_consigx_job_credentials(uuid) from public,anon,authenticated;
grant execute on function public.get_consigx_job_credentials(uuid) to service_role;

-- Estado para o painel (sem senhas).
create or replace function apoiarcred_private.consigx_logins_estado(p_tenant uuid,p_editar boolean)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'contratados',(select t.consigx_robos from apoiarcred_private.tenants t where t.id=p_tenant),
  'pode_editar',p_editar,
  'logins',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'apelido',g.apelido,'usuario',g.username,'ativo',g.enabled,
    'convenios',to_jsonb(g.convenios),'atualizado_em',g.updated_at,
    'no_contrato',exists(select 1 from apoiarcred_private.consigx_logins_contratados(p_tenant) k where k.id=g.id),
    'em_uso',exists(select 1 from public.tjba_jobs j where j.login_id=g.id and j.status='processando'))
    order by g.created_at,g.id) from apoiarcred_private.consigx_logins g where g.tenant_id=p_tenant),'[]'::jsonb),
  'convenios',coalesce((select jsonb_agg(jsonb_build_object('codigo',c.codigo,'nome',c.nome,
    'atendido',exists(select 1 from apoiarcred_private.consigx_logins_contratados(p_tenant) k where c.codigo=any(k.convenios))))
    from apoiarcred_private.consigx_convenios_liberados(p_tenant) c),'[]'::jsonb),
  'acesso_antigo',exists(select 1 from apoiarcred_private.tjba_credentials x where x.tenant_id=p_tenant and x.enabled));
$$;
revoke all on function apoiarcred_private.consigx_logins_estado(uuid,boolean) from public,anon,authenticated;

-- Logins da própria promotora: listar, salvar e remover.
create or replace function public.consigx_logins(p_input jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; editor boolean; acao text; v_id uuid; atual apoiarcred_private.consigx_logins;
 v_apelido text; v_usuario text; v_senha text; v_ativo boolean; codes text[]; bad text;
begin
 if me is null then raise insufficient_privilege using message='Entre na sua conta.';end if;
 company:=apoiarcred_private.user_tenant(me);
 if company is null then raise insufficient_privilege using message='Conta sem promotora.';end if;
 editor:=apoiarcred_private.has_permission(me,'acesso.portais') or apoiarcred_private.is_admin(me);
 if p_input is null then return apoiarcred_private.consigx_logins_estado(company,editor);end if;
 if not editor then raise insufficient_privilege using message='Apenas quem cuida dos acessos da promotora pode alterar os logins do ConsigX.';end if;
 if jsonb_typeof(p_input) is distinct from 'object' then raise invalid_parameter_value using message='Pedido inválido.';end if;
 acao:=p_input->>'acao';
 begin v_id:=nullif(p_input->>'id','')::uuid;exception when others then raise invalid_parameter_value using message='Login inválido.';end;
 perform pg_advisory_xact_lock(hashtextextended(company::text||':consigx-logins',0));
 if v_id is not null then
  select * into atual from apoiarcred_private.consigx_logins where id=v_id and tenant_id=company for update;
  if not found then raise no_data_found using message='Login não encontrado.';end if;
 end if;
 if acao='remover' then
  if v_id is null then raise invalid_parameter_value using message='Login inválido.';end if;
  if exists(select 1 from public.tjba_jobs j where j.login_id=v_id and j.status='processando') then
   raise invalid_parameter_value using message='Este login está consultando agora. Espere a consulta terminar para remover.';end if;
  delete from apoiarcred_private.consigx_logins where id=v_id;
  insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
  values(company,me,'consigx.login_removido',jsonb_build_object('login',v_id,'usuario',atual.username));
  return apoiarcred_private.consigx_logins_estado(company,editor);
 end if;
 if acao is distinct from 'salvar' then raise invalid_parameter_value using message='Ação inválida.';end if;
 v_apelido:=btrim(regexp_replace(coalesce(p_input->>'apelido',''),'\s+',' ','g'));
 v_usuario:=btrim(coalesce(p_input->>'usuario',''));
 v_senha:=coalesce(p_input->>'senha','');
 v_ativo:=coalesce((p_input->>'ativo')::boolean,true);
 if length(v_apelido) not between 1 and 80 then raise invalid_parameter_value using message='Dê um nome ao login (ex.: Governo da Bahia).';end if;
 if length(v_usuario) not between 1 and 160 then raise invalid_parameter_value using message='Informe o usuário do ConsigX.';end if;
 if length(v_senha)>512 then raise invalid_parameter_value using message='Senha inválida.';end if;
 if v_senha='' and (v_id is null or lower(atual.username)<>lower(v_usuario)) then
  raise invalid_parameter_value using message='Informe a senha desse usuário do ConsigX.';end if;
 if jsonb_typeof(p_input->'convenios') is distinct from 'array' then raise invalid_parameter_value using message='Marque os convênios que este login atende.';end if;
 select coalesce(array_agg(distinct x),'{}') into codes from jsonb_array_elements_text(p_input->'convenios') x;
 if cardinality(codes)=0 then raise invalid_parameter_value using message='Marque os convênios que este login atende.';end if;
 select x into bad from unnest(codes) x where not exists(select 1 from apoiarcred_private.consigx_convenios_liberados(company) c where c.codigo=x) limit 1;
 if bad is not null then raise invalid_parameter_value using message='O convênio '||bad||' não está liberado para a promotora.';end if;
 if exists(select 1 from apoiarcred_private.consigx_logins g where g.tenant_id=company and lower(btrim(g.username))=lower(v_usuario) and g.id is distinct from v_id) then
  raise unique_violation using message='Este usuário do ConsigX já está cadastrado.';end if;
 if v_id is null then
  if (select count(*) from apoiarcred_private.consigx_logins g where g.tenant_id=company)>=(select t.consigx_robos from apoiarcred_private.tenants t where t.id=company) then
   raise insufficient_privilege using message='Cada login do ConsigX usa um robô, e todos os robôs contratados já têm login. Fale com a ApoiarCred para contratar outro robô.';end if;
  insert into apoiarcred_private.consigx_logins(tenant_id,apelido,username,secret_id,enabled,convenios)
  values(company,v_apelido,v_usuario,vault.create_secret(v_senha,'apoiarcred-consigx-'||gen_random_uuid()),v_ativo,codes) returning id into v_id;
 else
  if v_senha<>'' then perform vault.update_secret(atual.secret_id,v_senha);end if;
  update apoiarcred_private.consigx_logins set apelido=v_apelido,username=v_usuario,enabled=v_ativo,convenios=codes,updated_at=clock_timestamp()
  where id=v_id;
 end if;
 insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
 values(company,me,'consigx.login_salvo',jsonb_build_object('login',v_id,'apelido',v_apelido,'usuario',v_usuario,'ativo',v_ativo,
  'convenios',to_jsonb(codes),'senha_alterada',v_senha<>''));
 return apoiarcred_private.consigx_logins_estado(company,editor);
end $$;
revoke all on function public.consigx_logins(jsonb) from public,anon;
grant execute on function public.consigx_logins(jsonb) to authenticated;

-- Tela de Parceiros: a equipe define quantos robôs ConsigX a promotora contratou.
create or replace function public.admin_promotora_margem(p_tenant uuid,p_input jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); codes text[]; robos integer;
begin
 if not apoiarcred_private.is_admin(actor) then raise insufficient_privilege;end if;
 if not exists(select 1 from apoiarcred_private.tenants where id=p_tenant) then
  raise exception using errcode='22023',message='Promotora não encontrada.';end if;
 if p_input is not null then
  if jsonb_typeof(p_input->'convenios') is distinct from 'array' then
   raise exception using errcode='22023',message='Liberação inválida.';end if;
  select coalesce(array_agg(distinct value),'{}') into codes from jsonb_array_elements_text(p_input->'convenios');
  if exists(select 1 from unnest(codes) x where not exists(select 1 from apoiarcred_private.margem_catalogo() c where c.codigo=x)) then
   raise exception using errcode='22023',message='Convênio de margem desconhecido.';end if;
  if p_input ? 'consigx_robos' then
   begin robos:=(p_input->>'consigx_robos')::integer;exception when others then robos:=-1;end;
   if robos is null or robos not between 0 and 20 then
    raise exception using errcode='22023',message='Informe de 0 a 20 robôs do ConsigX.';end if;
  end if;
  perform 1 from apoiarcred_private.tenants where id=p_tenant for update;
  delete from apoiarcred_private.tenant_margem_convenios where tenant_id=p_tenant and convenio<>all(codes);
  insert into apoiarcred_private.tenant_margem_convenios(tenant_id,convenio) select p_tenant,x from unnest(codes) x on conflict do nothing;
  if robos is not null then update apoiarcred_private.tenants set consigx_robos=robos where id=p_tenant;end if;
  insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
  values(p_tenant,actor,'empresa.margem_convenios',jsonb_strip_nulls(jsonb_build_object('convenios',to_jsonb(codes),'consigx_robos',robos)));
 end if;
 return jsonb_build_object(
  'consigx',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=p_tenant
    and g.permission_key in ('consulta.consigx.individual','consulta.consigx.campanha')),
  'amigoz',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=p_tenant
    and g.permission_key in ('consulta.amigoz.individual','consulta.amigoz.campanha')),
  'convenios',coalesce((select jsonb_agg(jsonb_build_object('uf',c.uf,'codigo',c.codigo,'nome',c.nome,'provedor',c.provedor,
    'liberado',exists(select 1 from apoiarcred_private.tenant_margem_convenios t where t.tenant_id=p_tenant and t.convenio=c.codigo))
    order by c.uf,c.nome) from apoiarcred_private.margem_catalogo() c),'[]'::jsonb),
  'consigx_robos',(select t.consigx_robos from apoiarcred_private.tenants t where t.id=p_tenant),
  'consigx_logins',coalesce((select jsonb_agg(jsonb_build_object('apelido',g.apelido,'usuario',g.username,'ativo',g.enabled,
    'convenios',to_jsonb(g.convenios)) order by g.created_at,g.id) from apoiarcred_private.consigx_logins g where g.tenant_id=p_tenant),'[]'::jsonb));
end $$;
revoke all on function public.admin_promotora_margem(uuid,jsonb) from public,anon;
grant execute on function public.admin_promotora_margem(uuid,jsonb) to authenticated;

notify pgrst,'reload schema';
commit;
