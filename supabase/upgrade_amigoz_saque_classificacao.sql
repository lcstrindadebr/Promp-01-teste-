-- Campanhas Amigoz: "Com saque disponível" e "Sem oferta" são resultados diferentes e são contados e filtrados
-- separadamente (antes os dois entravam juntos em "Concluídas").
-- Com saque disponível: consulta concluída com ao menos uma oferta elegível ("Sim"), valor de saque > 0 e sem
-- erro informado pela Amigoz. Sem oferta: concluída sem nenhuma oferta assim.
-- public.com_saque(amigoz_jobs) é um campo calculado: o painel filtra por ele na API (com_saque=is.true).

begin;

create or replace function public.com_saque(public.amigoz_jobs)
returns boolean language sql immutable set search_path='' as $$
 select $1.status='concluida' and coalesce(jsonb_path_exists($1.resultado,
  '$.saque.dados.ofertas[*] ? (@.elegivel like_regex "^sim$" flag "i" && @.valor_saque_disponivel > 0 && !(@.erro_informado == true))'),false);
$$;
revoke all on function public.com_saque(public.amigoz_jobs) from public,anon;
grant execute on function public.com_saque(public.amigoz_jobs) to authenticated,service_role;

create or replace function public.crm_listar_campanhas_amigoz()
returns jsonb language sql stable security definer set search_path='' as $function$
 with filas as (
  select import_id,min(created_at) criado,count(*) leads,
   count(*) filter(where status in ('aguardando','processando')) pendentes,
   count(*) filter(where status='concluida') concluidas,
   count(*) filter(where public.com_saque(j)) com_saque,
   count(*) filter(where status='concluida' and not public.com_saque(j)) sem_oferta,
   count(*) filter(where status in ('erro','revisao')) atencao,
   min(modo) modo
  from public.amigoz_jobs j where user_id=auth.uid() group by import_id
 )
 select coalesce(jsonb_agg(to_jsonb(x) order by x.criado desc,x.id),'[]') from (
  select f.import_id id,coalesce(c.nome,i.nome_campanha_amigoz,i.arquivo,'Consulta Amigoz') nome,
   f.criado,f.leads,f.pendentes,f.concluidas,f.com_saque,f.sem_oferta,f.atencao,f.modo
  from filas f
  left join public.crm_campanhas_reuso c on c.id=f.import_id and c.user_id=auth.uid()
  left join public.crm_import_requests i on i.request_id=f.import_id and i.user_id=auth.uid()
  where c.id is not null or i.request_id is not null
  order by f.criado desc,f.import_id limit 50
 ) x;
$function$;

commit;
