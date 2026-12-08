-- Consulta de margem liberada por estado e convênio, por promotora (docs/plano-diretor.md, seção 16.1 c).
-- A equipe ApoiarCred escolhe, na promotora (Administração › Parceiros), os convênios de margem que ela
-- pode consultar. O painel mostra só os estados e convênios liberados; o banco recusa qualquer consulta de
-- margem (individual, em lote ou pela API externa) em convênio não liberado.
-- As promotoras atuais ficam com todos os convênios do banco que já consultam; as novas começam sem nenhum.
-- Depende de upgrade_saque_promotora.sql.

begin;

create table if not exists apoiarcred_private.tenant_margem_convenios(
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 convenio text not null,
 created_at timestamptz not null default now(),
 primary key(tenant_id,convenio)
);
alter table apoiarcred_private.tenant_margem_convenios enable row level security;
revoke all on apoiarcred_private.tenant_margem_convenios from public,anon,authenticated;

-- Convênios de margem do catálogo e o banco de cada um.
create or replace function apoiarcred_private.margem_catalogo()
returns table(uf text,codigo text,nome text,provedor text) language sql stable security definer set search_path='' as $$
 select distinct on (c.codigo) c.uf,c.codigo,c.nome,
  case when 'consigx_margem'=any(c.servicos) then 'consigx' else 'amigoz' end
 from public.crm_catalogo_importacao c
 where c.servicos && array['consigx_margem','amigoz_margem']
 order by c.codigo,c.uf;
$$;
revoke all on function apoiarcred_private.margem_catalogo() from public,anon,authenticated;

-- Carga inicial: cada promotora atual recebe os convênios dos bancos de margem que já tem liberados.
insert into apoiarcred_private.tenant_margem_convenios(tenant_id,convenio)
select distinct g.tenant_id,c.codigo
from apoiarcred_private.tenant_grants g
join apoiarcred_private.margem_catalogo() c on
 (c.provedor='consigx' and g.permission_key in ('consulta.consigx.individual','consulta.consigx.campanha'))
 or (c.provedor='amigoz' and g.permission_key in ('consulta.amigoz.individual','consulta.amigoz.campanha'))
on conflict do nothing;

create or replace function apoiarcred_private.margem_convenio_liberado(p_user uuid,p_tenant uuid,p_convenio text)
returns boolean language sql stable security definer set search_path='' as $$
 select apoiarcred_private.is_admin(p_user) or exists(select 1 from apoiarcred_private.tenant_margem_convenios t
  where t.tenant_id=coalesce(p_tenant,apoiarcred_private.user_tenant(p_user)) and t.convenio=p_convenio);
$$;
revoke all on function apoiarcred_private.margem_convenio_liberado(uuid,uuid,text) from public,anon,authenticated;

-- Trava no banco: vale para todos os caminhos que criam consulta de margem.
create or replace function apoiarcred_private.guard_margem_convenio()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='amigoz_jobs' and coalesce(to_jsonb(new)->>'modo','') not in ('margem','ambos') then return new;end if;
 if new.convenio is null or new.user_id is null then return new;end if;
 if not apoiarcred_private.margem_convenio_liberado(new.user_id,new.tenant_id,new.convenio) then
  raise insufficient_privilege using message='Consulta de margem no convênio '||new.convenio||' não está liberada para esta promotora.';
 end if;
 return new;
end $$;
revoke all on function apoiarcred_private.guard_margem_convenio() from public,anon,authenticated;
drop trigger if exists b_guard_margem_convenio on public.tjba_jobs;
create trigger b_guard_margem_convenio before insert on public.tjba_jobs
 for each row execute function apoiarcred_private.guard_margem_convenio();
drop trigger if exists b_guard_margem_convenio on public.amigoz_jobs;
create trigger b_guard_margem_convenio before insert on public.amigoz_jobs
 for each row execute function apoiarcred_private.guard_margem_convenio();

-- Para o painel: convênios de margem liberados ao usuário (null = todos, equipe ApoiarCred).
create or replace function public.margem_convenios()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid();
begin
 if me is null then raise insufficient_privilege;end if;
 if apoiarcred_private.is_admin(me) then return null;end if;
 return coalesce((select jsonb_agg(t.convenio order by t.convenio) from apoiarcred_private.tenant_margem_convenios t
  where t.tenant_id=apoiarcred_private.user_tenant(me)),'[]'::jsonb);
end $$;
revoke all on function public.margem_convenios() from public,anon;
grant execute on function public.margem_convenios() to authenticated;

-- Administração › Parceiros: lê e grava os convênios de margem da promotora.
-- p_input: {"convenios":["tjba","amigoz_33",...]} (a lista completa; o que não vier deixa de ser liberado).
create or replace function public.admin_promotora_margem(p_tenant uuid,p_input jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); codes text[];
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
  perform 1 from apoiarcred_private.tenants where id=p_tenant for update;
  delete from apoiarcred_private.tenant_margem_convenios where tenant_id=p_tenant and convenio<>all(codes);
  insert into apoiarcred_private.tenant_margem_convenios(tenant_id,convenio) select p_tenant,x from unnest(codes) x on conflict do nothing;
  insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
  values(p_tenant,actor,'empresa.margem_convenios',jsonb_build_object('convenios',to_jsonb(codes)));
 end if;
 return jsonb_build_object(
  'consigx',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=p_tenant
    and g.permission_key in ('consulta.consigx.individual','consulta.consigx.campanha')),
  'amigoz',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=p_tenant
    and g.permission_key in ('consulta.amigoz.individual','consulta.amigoz.campanha')),
  'convenios',coalesce((select jsonb_agg(jsonb_build_object('uf',c.uf,'codigo',c.codigo,'nome',c.nome,'provedor',c.provedor,
    'liberado',exists(select 1 from apoiarcred_private.tenant_margem_convenios t where t.tenant_id=p_tenant and t.convenio=c.codigo))
    order by c.uf,c.nome) from apoiarcred_private.margem_catalogo() c),'[]'::jsonb));
end $$;
revoke all on function public.admin_promotora_margem(uuid,jsonb) from public,anon;
grant execute on function public.admin_promotora_margem(uuid,jsonb) to authenticated;

commit;
