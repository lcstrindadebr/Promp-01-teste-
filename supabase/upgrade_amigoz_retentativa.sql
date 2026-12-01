-- Fila Amigoz: nova tentativa automática e "Refazer com falha".
-- - Recusa passageira (excesso de consultas ou instabilidade): a consulta volta para a fila e a VPS espera
--   30 s, 60 s ... até 10 min antes de seguir (no máximo 5 repetições por consulta).
-- - Recusa 400 sem motivo de limite: uma nova tentativa automática 30 minutos depois, fora da sequência em que
--   foi recusada. Se recusar de novo, fica como erro.
-- - "Refazer com falha" no detalhe da campanha devolve à fila as consultas com erro ou em revisão.

begin;

alter table public.amigoz_jobs add column if not exists tentativas integer not null default 0;
alter table public.amigoz_jobs add column if not exists disponivel_em timestamptz;

create or replace function public.claim_amigoz_import_job() returns setof public.amigoz_jobs language plpgsql security invoker set search_path='' as $$
declare job public.amigoz_jobs;
begin
 -- A lost process may have called the provider: do not blindly repeat that charge.
 update public.amigoz_jobs set status='revisao',message='Execução interrompida durante reinício. Confira antes de repetir.',consultado_em=now()
 where status='processando' and locked_at<now()-interval '10 minutes';
 select * into job from public.amigoz_jobs where status='aguardando' and (disponivel_em is null or disponivel_em<=now())
 order by created_at,id for update skip locked limit 1;
 if not found then return;end if;
 begin
  perform public.authorize_amigoz(job.user_id,false);
 exception when insufficient_privilege then
  update public.amigoz_jobs set status='revisao',message='Acesso Amigoz revogado ou teste encerrado.',consultado_em=now() where id=job.id;
  return;
 end;
 return query update public.amigoz_jobs set status='processando',locked_at=now(),lease=gen_random_uuid(),message='Consultando…' where id=job.id returning *;
end $$;
revoke all on function public.claim_amigoz_import_job() from public,anon,authenticated;
grant execute on function public.claim_amigoz_import_job() to service_role;

-- A VPS devolve a consulta para a fila, para depois de p_segundos.
create or replace function public.adiar_amigoz_import_job(p_id uuid,p_lease uuid,p_segundos integer,p_message text,p_resultado jsonb)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
 update public.amigoz_jobs set status='aguardando',tentativas=tentativas+1,
  disponivel_em=now()+make_interval(secs=>least(greatest(coalesce(p_segundos,0),0),86400)),
  lease=null,locked_at=null,message=left(p_message,300),resultado=p_resultado,consultado_em=now()
 where id=p_id and lease=p_lease and status='processando';
 return found;
end $$;
revoke all on function public.adiar_amigoz_import_job(uuid,uuid,integer,text,jsonb) from public,anon,authenticated;
grant execute on function public.adiar_amigoz_import_job(uuid,uuid,integer,text,jsonb) to service_role;

-- Painel: devolve à fila as consultas com erro ou em revisão de uma campanha da própria conta.
create or replace function public.crm_refazer_falhas_amigoz(p_import_id uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare total integer;
begin
 if auth.uid() is null then raise insufficient_privilege using message='Entre novamente para continuar.';end if;
 update public.amigoz_jobs set status='aguardando',tentativas=0,disponivel_em=null,lease=null,locked_at=null,
  message='Na fila para nova consulta.',resultado=null,consultado_em=null
 where import_id=p_import_id and user_id=auth.uid() and status in ('erro','revisao');
 get diagnostics total=row_count;
 return total;
end $$;
revoke all on function public.crm_refazer_falhas_amigoz(uuid) from public,anon;
grant execute on function public.crm_refazer_falhas_amigoz(uuid) to authenticated,service_role;

commit;
