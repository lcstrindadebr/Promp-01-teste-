-- Campanhas Amigoz ao vivo: como nas outras consultas em lote, o painel mostra quem está sendo consultado
-- agora ("Consultando: nome · CPF"), a posição da campanha na fila e quantas consultas vêm antes dela.
-- A fila da Amigoz é uma só (claim_amigoz_import_job pega a consulta mais antiga de todas as empresas),
-- então a posição conta as campanhas com consultas pendentes de todas, sem expor nada delas.
-- Consultas com disponivel_em no futuro (pausa ou nova tentativa agendada) não contam como fila agora.
-- Requer upgrade_amigoz_saque_classificacao.sql (public.com_saque).

create or replace function public.crm_listar_campanhas_amigoz()
returns jsonb language sql stable security definer set search_path='' as $$
 with filas as (
  select import_id,min(created_at) criado,count(*) leads,
   count(*) filter(where status in ('aguardando','processando')) pendentes,
   count(*) filter(where status='concluida') concluidas,
   count(*) filter(where public.com_saque(j)) com_saque,
   count(*) filter(where status='concluida' and not public.com_saque(j)) sem_oferta,
   count(*) filter(where status='nao_cliente') nao_cliente,
   count(*) filter(where status in ('erro','revisao')) atencao,
   count(*) filter(where status='aguardando' and disponivel_em>now()) adiadas,
   min(modo) modo
  from public.amigoz_jobs j where user_id=auth.uid() group by import_id
 ),
 -- A fila de todas as empresas, por campanha: a ordem é a da consulta pendente mais antiga.
 pend as (
  select import_id,min(created_at) primeiro,count(*) n
  from public.amigoz_jobs
  where status='processando' or (status='aguardando' and (disponivel_em is null or disponivel_em<=now()))
  group by import_id
 ),
 ordem as (
  select import_id,row_number() over(order by primeiro,import_id) posicao,
   coalesce(sum(n) over(order by primeiro,import_id rows between unbounded preceding and 1 preceding),0) antes
  from pend
 )
 select coalesce(jsonb_agg(to_jsonb(x) order by x.criado desc,x.id),'[]') from (
  select f.import_id id,coalesce(c.nome,i.nome_campanha_amigoz,i.arquivo,'Consulta Amigoz') nome,
   f.criado,f.leads,f.pendentes,f.concluidas,f.com_saque,f.sem_oferta,f.nao_cliente,f.atencao,f.modo,f.adiadas,
   o.posicao,o.antes consultas_antes,
   coalesce((select jsonb_agg(jsonb_build_object('nome',j.nome,'cpf',j.cpf) order by j.locked_at)
    from public.amigoz_jobs j where j.user_id=auth.uid() and j.import_id=f.import_id and j.status='processando'),'[]') consultando
  from filas f
  left join public.crm_campanhas_reuso c on c.id=f.import_id and c.user_id=auth.uid()
  left join public.crm_import_requests i on i.request_id=f.import_id and i.user_id=auth.uid()
  left join ordem o on o.import_id=f.import_id
  where c.id is not null or i.request_id is not null
  order by f.criado desc,f.import_id limit 50
 ) x;
$$;
revoke all on function public.crm_listar_campanhas_amigoz() from public,anon;
grant execute on function public.crm_listar_campanhas_amigoz() to authenticated;
