-- ConsigX Prefeituras: Camaçari, Feira de Santana e Salvador viram convênios do catálogo e da fila.
begin;
do $$
declare d text;
begin
 if (select count(*) from apoiarcred_private.margem_catalogo() where codigo in ('pm_camacari','pm_feira_santana','pm_salvador') and uf='BA' and provedor='consigx')<>3 then
  raise exception 'Prefeituras fora do catálogo de margem ConsigX';end if;
 select pg_get_constraintdef(oid) into d from pg_constraint where conname='tjba_jobs_convenio_check';
 if position('pm_salvador' in d)=0 then raise exception 'tjba_jobs não aceita prefeitura';end if;
 select pg_get_constraintdef(oid) into d from pg_constraint where conname='tjba_lotes_convenio_check';
 if position('pm_feira_santana' in d)=0 then raise exception 'tjba_lotes não aceita prefeitura';end if;
 select pg_get_functiondef('public.save_consigx_campaign_batch'::regproc) into d;
 if position('pm_camacari' in d)=0 then raise exception 'Campanha ConsigX não aceita prefeitura';end if;
 -- Rodar a migração de novo não duplica nada.
 if (select count(*) from public.crm_catalogo_importacao where codigo='pm_camacari')<>1 then raise exception 'Catálogo duplicado';end if;
end $$;
rollback;
