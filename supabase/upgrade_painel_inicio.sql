-- Início (plataforma modular): números da carteira (CRM) e gráficos.
-- - carteira: clientes, oportunidades por situação e novas nos últimos 7 dias;
-- - funil: oportunidades abertas por etapa, na ordem do funil;
-- - consultas por dia: consultas terminadas nos últimos N dias (7 a 31), por estado comum
--   (positivo, neutro, atenção, bloqueio), somando todos os módulos.
-- Mesmo escopo de painel_resumo: a empresa inteira para quem vê a empresa, senão só o próprio usuário.
-- Depende de upgrade_modulos.sql (estado comum de cada resultado).

begin;

create or replace function public.painel_inicio(p_dias integer default 14)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare tenant uuid; me uuid=auth.uid(); all_company boolean;
 dias integer=least(greatest(coalesce(p_dias,14),7),31);
 hoje date=apoiarcred_private.today_sp(); inicio date; desde timestamptz;
 carteira jsonb; funil jsonb; serie jsonb;
begin
 if me is null then raise insufficient_privilege;end if;
 tenant:=apoiarcred_private.current_tenant();
 all_company:=apoiarcred_private.current_sees_company();
 inicio:=hoje-(dias-1);
 desde:=inicio::timestamp at time zone 'America/Sao_Paulo';

 with ops as (
  select o.created_at,e.nome,e.posicao,
   coalesce(e.tipo,case when o.etapa in ('ganho','perdido') then o.etapa else 'aberta' end) tipo
  from public.crm_oportunidades o
  left join lateral (select x.nome,x.posicao,x.tipo from public.crm_etapas x
    where x.tenant_id=o.tenant_id and (x.id=o.etapa_id or o.etapa_id is null and x.codigo=o.etapa)
    order by (x.id=o.etapa_id) desc limit 1) e on true
  where o.tenant_id=tenant and (all_company or o.user_id=me)
 )
 select jsonb_build_object(
   'clientes',(select count(*) from public.crm_cadastros c where c.tenant_id=tenant and (all_company or c.user_id=me)),
   'abertas',count(*) filter (where tipo not in ('ganho','perdido')),
   'ganhas',count(*) filter (where tipo='ganho'),
   'perdidas',count(*) filter (where tipo='perdido'),
   'total',count(*),
   'novas_7d',count(*) filter (where created_at>=(hoje-6)::timestamp at time zone 'America/Sao_Paulo')),
  coalesce((select jsonb_agg(jsonb_build_object('etapa',f.nome,'n',f.n) order by f.posicao,f.nome)
   from (select nome,min(posicao) posicao,count(*) n from ops where tipo not in ('ganho','perdido') and nome is not null group by nome) f),'[]')
 into carteira,funil from ops;

 with feitos as (
  select 'saldo'::text modulo,j.status codigo,j.consultado_em em from public.consulta_jobs j
   where j.tenant_id=tenant and (all_company or j.user_id=me)
    and coalesce(j.consultado_em,j.created_at)>=desde and j.consultado_em>=desde
  union all
  select 'margem',j.status,j.consultado_em from public.tjba_jobs j
   where j.tenant_id=tenant and (all_company or j.user_id=me)
    and coalesce(j.consultado_em,j.created_at)>=desde and j.consultado_em>=desde
  union all
  select case when j.modo='margem' then 'margem' else 'saque' end,
   case when j.status='concluida' and j.modo<>'margem' then case when public.com_saque(j) then 'com_saque' else 'sem_oferta' end
    else j.status end,j.consultado_em
   from public.amigoz_jobs j
   where j.tenant_id=tenant and (all_company or j.user_id=me) and j.consultado_em>=desde
 ),
 contagem as (
  select (f.em at time zone 'America/Sao_Paulo')::date dia,coalesce(r.estado,'atencao') estado,count(*) n
  from feitos f left join apoiarcred_private.modulo_resultados r on r.modulo_id=f.modulo and r.codigo=f.codigo
  where coalesce(r.estado,'atencao') not in ('fila','andamento')
  group by 1,2
 )
 select jsonb_agg(jsonb_build_object('dia',d.dia,
   'positivo',coalesce((select n from contagem c where c.dia=d.dia and c.estado='positivo'),0),
   'neutro',coalesce((select n from contagem c where c.dia=d.dia and c.estado='neutro'),0),
   'atencao',coalesce((select n from contagem c where c.dia=d.dia and c.estado='atencao'),0),
   'bloqueio',coalesce((select n from contagem c where c.dia=d.dia and c.estado='bloqueio'),0)) order by d.dia)
 into serie
 from generate_series(inicio,hoje,interval '1 day') g(x),lateral (select g.x::date dia) d;

 return jsonb_build_object('dias',dias,'carteira',carteira,'funil',funil,'consultas_por_dia',serie);
end $$;
revoke all on function public.painel_inicio(integer) from public,anon;
grant execute on function public.painel_inicio(integer) to authenticated;

commit;
