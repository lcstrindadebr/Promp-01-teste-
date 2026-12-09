-- Convênios dos simuladores do Saque complementar liberados por promotora (docs/plano-diretor.md, seção 16.1 c).
-- A equipe ApoiarCred escolhe, em Administração › Parceiros, em quais convênios a promotora pode simular.
-- O painel mostra o botão Simular só nesses convênios e o banco recusa a simulação nos outros.
-- As promotoras atuais ficam com todos os convênios dos simuladores que já tinham; as novas começam sem nenhum.
-- Depende de upgrade_banco_tabelas.sql.

begin;

create table if not exists apoiarcred_private.tenant_saque_convenios(
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 convenio text not null,
 created_at timestamptz not null default now(),
 primary key(tenant_id,convenio)
);
alter table apoiarcred_private.tenant_saque_convenios enable row level security;
revoke all on apoiarcred_private.tenant_saque_convenios from public,anon,authenticated;

-- Carga inicial: cada promotora recebe os convênios dos simuladores que já tem liberados.
insert into apoiarcred_private.tenant_saque_convenios(tenant_id,convenio)
select distinct g.tenant_id,c.convenio
from apoiarcred_private.tenant_grants g
join public.simulador_convenios c on g.permission_key='simulador.'||c.simulador
on conflict do nothing;

-- Convênio liberado para a promotora de quem chama (equipe ApoiarCred e chamadas de serviço: todos).
create or replace function apoiarcred_private.saque_convenio_liberado(p_convenio text)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is null or apoiarcred_private.is_admin(auth.uid())
  or exists(select 1 from apoiarcred_private.tenant_saque_convenios t
   where t.tenant_id=apoiarcred_private.user_tenant(auth.uid()) and t.convenio=p_convenio);
$$;
revoke all on function apoiarcred_private.saque_convenio_liberado(text) from public,anon;
grant execute on function apoiarcred_private.saque_convenio_liberado(text) to authenticated;

-- Regra única dos simuladores: agora o convênio também precisa estar liberado na promotora.
create or replace function apoiarcred_private.simulador_liberado(p_simulador text,p_digimais boolean,p_convenio text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.simuladores s where s.codigo=p_simulador and s.ativo
  and ((coalesce(p_digimais,false) and s.consultas_digimais)
   or (exists(select 1 from public.simulador_convenios c where c.simulador=s.codigo and c.convenio=nullif(p_convenio,''))
    and apoiarcred_private.saque_convenio_liberado(p_convenio))));
$$;

-- Lista para o painel: convênios e tabelas só dos convênios liberados na promotora.
create or replace function public.simuladores_config()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('codigo',s.codigo,'nome',s.nome,'banco',s.banco,'tipo',s.tipo,
   'ativo',s.ativo,'consultas_digimais',s.consultas_digimais,
   'pronto',x.pendencia is null,'pendencia',x.pendencia,
   'convenios',coalesce((select jsonb_agg(c.convenio order by c.uf,c.convenio) from public.simulador_convenios c
     where c.simulador=s.codigo and apoiarcred_private.saque_convenio_liberado(c.convenio)),'[]'),
   'tabelas',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'nome',t.nome,'produto',t.produto,'taxa',t.taxa,
     'coeficiente',t.coeficiente,'convenio',t.convenio,'uf',t.uf) order by t.convenio,t.produto,t.ordem,t.taxa)
     from public.banco_tabelas t where t.banco=s.codigo and apoiarcred_private.saque_convenio_liberado(t.convenio)),'[]'))
  order by s.ordem,s.codigo),'[]')
 from public.simuladores s
 cross join lateral (select coalesce(apoiarcred_private.simulador_pendencia(apoiarcred_private.user_tenant(auth.uid()),s.codigo,
   apoiarcred_private.is_admin(auth.uid())),
   case when not s.consultas_digimais and not exists(select 1 from public.simulador_convenios c
     where c.simulador=s.codigo and apoiarcred_private.saque_convenio_liberado(c.convenio))
    then 'Nenhum convênio deste banco está liberado para a promotora.' end) pendencia) x
 where auth.uid() is not null and apoiarcred_private.simulador_do_usuario(auth.uid(),s.codigo);
$$;

-- Administração › Parceiros: lê e grava os convênios do Saque complementar da promotora.
-- p_input: {"convenios":["tjba",...]} (a lista completa; o que não vier deixa de ser liberado).
create or replace function public.admin_promotora_saque(p_tenant uuid,p_input jsonb default null)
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
  if exists(select 1 from unnest(codes) x where not exists(select 1 from public.simulador_convenios c where c.convenio=x)) then
   raise exception using errcode='22023',message='Convênio sem simulador.';end if;
  perform 1 from apoiarcred_private.tenants where id=p_tenant for update;
  delete from apoiarcred_private.tenant_saque_convenios where tenant_id=p_tenant and convenio<>all(codes);
  insert into apoiarcred_private.tenant_saque_convenios(tenant_id,convenio) select p_tenant,x from unnest(codes) x on conflict do nothing;
  insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
  values(p_tenant,actor,'empresa.saque_convenios',jsonb_build_object('convenios',to_jsonb(codes)));
 end if;
 return jsonb_build_object(
  'saque',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=p_tenant and g.permission_key='modulo.saque'),
  'convenios',coalesce((select jsonb_agg(jsonb_build_object('uf',x.uf,'codigo',x.convenio,'nome',x.nome,'bancos',x.bancos,
    'bancos_liberados',x.liberados,
    'liberado',exists(select 1 from apoiarcred_private.tenant_saque_convenios t where t.tenant_id=p_tenant and t.convenio=x.convenio))
    order by x.uf,x.nome) from (
     select c.convenio,min(c.uf) uf,coalesce(min(k.nome),c.convenio) nome,
      jsonb_agg(distinct s.banco) bancos,
      coalesce(jsonb_agg(distinct s.banco) filter (where exists(select 1 from apoiarcred_private.tenant_grants g
        where g.tenant_id=p_tenant and g.permission_key='simulador.'||s.codigo)),'[]') liberados
     from public.simulador_convenios c
     join public.simuladores s on s.codigo=c.simulador
     left join public.crm_catalogo_importacao k on k.codigo=c.convenio
     group by c.convenio) x),'[]'::jsonb));
end $$;
revoke all on function public.admin_promotora_saque(uuid,jsonb) from public,anon;
grant execute on function public.admin_promotora_saque(uuid,jsonb) to authenticated;

commit;
