-- ConsigX Prefeituras (saec.consigx.com.br): Camaçari, Feira de Santana e Salvador.
-- Mesmo fluxo de consulta do Governo da Bahia; o robô escolhe o portal pelo código.
insert into public.crm_catalogo_importacao(uf,codigo,nome,servicos)
select 'BA',v.codigo,v.nome,array['consigx_margem']
from (values ('pm_camacari','Prefeitura de Camaçari'),
             ('pm_feira_santana','Prefeitura de Feira de Santana'),
             ('pm_salvador','Prefeitura de Salvador')) v(codigo,nome)
where not exists(select 1 from public.crm_catalogo_importacao c where c.codigo=v.codigo);

alter table public.tjba_lotes drop constraint if exists tjba_lotes_convenio_check;
alter table public.tjba_lotes add constraint tjba_lotes_convenio_check check(convenio in ('tjba','dpeba','embasa','saeb','suprev','pm_camacari','pm_feira_santana','pm_salvador'));
alter table public.tjba_jobs drop constraint if exists tjba_jobs_convenio_check;
alter table public.tjba_jobs add constraint tjba_jobs_convenio_check check(convenio in ('tjba','dpeba','embasa','saeb','suprev','pm_camacari','pm_feira_santana','pm_salvador'));
alter table public.consigx_horarios drop constraint if exists consigx_horarios_convenio_check;
alter table public.consigx_horarios add constraint consigx_horarios_convenio_check check(convenio in ('tjba','dpeba','embasa','saeb','suprev','pm_camacari','pm_feira_santana','pm_salvador'));

-- Funções com a lista fixa de convênios ConsigX (campanhas e API): acrescenta as prefeituras.
do $$
declare f record; def text;
begin
 for f in select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where p.prokind='f' and n.nspname in ('public','apoiarcred_private') and p.proname in ('save_consigx_campaign_batch','api_route_legacy')
 loop
  def:=pg_get_functiondef(f.oid);
  if position('pm_camacari' in def)>0 then continue; end if;
  def:=replace(def,$q$'saeb','suprev')$q$,$q$'saeb','suprev','pm_camacari','pm_feira_santana','pm_salvador')$q$);
  def:=replace(def,'"saeb","suprev"]','"saeb","suprev","pm_camacari","pm_feira_santana","pm_salvador"]');
  execute def;
 end loop;
end $$;
