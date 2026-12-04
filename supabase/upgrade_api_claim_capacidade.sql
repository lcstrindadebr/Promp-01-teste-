-- Reserva da API Digi+: limite de concorrência por empresa avaliado antes de varrer a fila.
-- Antes, o limite (max_concurrency) era conferido linha a linha dentro da busca. Com a empresa no limite,
-- a busca percorria a fila inteira (uma contagem por linha) sem achar nada; com ~124 mil consultas na fila,
-- isso passava do statement_timeout (8 s) do PostgREST e a reserva em lote inteira falhava (HTTP 500),
-- parando a fila. Agora as empresas com vaga são calculadas uma vez e, se não houver nenhuma, a reserva
-- termina na hora.

begin;

do $$
declare def text; n integer;
 old_where text:=' join apoiarcred_private.digimais_preferences p on p.tenant_id=j.tenant_id
 where j.execution_mode=''api'' and j.status=''aguardando'' and not l.paused and not p.paused
 and apoiarcred_private.can_use_digimais_api(j.user_id)
 and (select count(*) from public.consulta_jobs r where r.tenant_id=j.tenant_id and r.execution_mode=''api'' and r.status=''processando'')<p.max_concurrency
';
 new_where text:='
 where j.execution_mode=''api'' and j.status=''aguardando'' and not l.paused
 and j.tenant_id=any(livres)
 and apoiarcred_private.can_use_digimais_api(j.user_id)
';
 old_head text:=' return query update public.consulta_jobs set status=''processando''';
 new_head text:=' -- Empresas com vaga, calculadas uma vez (não por linha da fila).
 select coalesce(array_agg(p.tenant_id),''{}'') into livres from apoiarcred_private.digimais_preferences p
 where not p.paused and (select count(*) from public.consulta_jobs r
  where r.tenant_id=p.tenant_id and r.execution_mode=''api'' and r.status=''processando'')<p.max_concurrency;
 if cardinality(livres)=0 then return;end if;
 return query update public.consulta_jobs set status=''processando''';
begin
 def:=pg_get_functiondef('public.claim_consulta_job_for_api(integer)'::regprocedure);
 n:=(length(def)-length(replace(def,old_where,'')))/length(old_where);
 if n<>1 then raise exception 'Busca de claim_consulta_job_for_api não encontrada (%)',n;end if;
 n:=(length(def)-length(replace(def,old_head,'')))/length(old_head);
 if n<>1 then raise exception 'Update de claim_consulta_job_for_api não encontrado (%)',n;end if;
 if position(E'AS $function$\nbegin' in def)=0 then raise exception 'Início de claim_consulta_job_for_api não encontrado';end if;
 def:=replace(def,old_where,new_where);
 def:=replace(def,old_head,new_head);
 def:=replace(def,E'AS $function$\nbegin',E'AS $function$\ndeclare livres uuid[];\nbegin');
 execute def;
end $$;

commit;
