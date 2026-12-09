-- Saque complementar Amigoz só com o CPF (individual e lote).
-- - A chamada à Amigoz leva só o CPF; o convênio e a matrícula vêm na resposta, em cada oferta.
--   amigoz_jobs.convenio/uf ficam vazios no saque (a margem continua exigindo o convênio).
-- - "Cliente não localizado" é resultado: status nao_cliente (Não é cliente), não erro.
-- - O cadastro do cliente (vínculos e resumo) usa o convênio de cada oferta.
-- - Executor da VPS: claim_amigoz_import_job(p_versao). A versão antiga (sem parâmetro) não pega consultas de
--   saque, para nenhum saque ser feito pelo código que filtrava as ofertas por convênio.

begin;

alter table public.amigoz_jobs alter column convenio drop not null, alter column uf drop not null;
alter table public.amigoz_jobs drop constraint if exists amigoz_jobs_convenio_margem;
alter table public.amigoz_jobs add constraint amigoz_jobs_convenio_margem
 check(modo='saque' or (convenio is not null and uf is not null)) not valid;
alter table public.amigoz_jobs validate constraint amigoz_jobs_convenio_margem;
alter table public.amigoz_jobs drop constraint if exists amigoz_jobs_status_check;
alter table public.amigoz_jobs add constraint amigoz_jobs_status_check
 check(status in ('aguardando','processando','concluida','nao_cliente','erro','revisao'));

create or replace function public.finish_amigoz_import_job(p_id uuid,p_lease uuid,p_status text,p_resultado jsonb,p_message text)
returns boolean language plpgsql set search_path='' as $$
begin
 if p_status not in ('concluida','nao_cliente','erro','revisao') then raise exception 'Status inválido';end if;
 update public.amigoz_jobs set status=p_status,resultado=p_resultado,message=p_message,consultado_em=now()
 where id=p_id and lease=p_lease and status='processando';
 return found;
end $$;

drop function if exists public.claim_amigoz_import_job();
create or replace function public.claim_amigoz_import_job(p_versao integer default 1)
returns setof public.amigoz_jobs language plpgsql set search_path='' as $$
declare job public.amigoz_jobs;
begin
 -- A lost process may have called the provider: do not blindly repeat that charge.
 update public.amigoz_jobs set status='revisao',message='Execução interrompida durante reinício. Confira antes de repetir.',consultado_em=now()
 where status='processando' and locked_at<now()-interval '10 minutes';
 -- Versão 1 (executor antigo) filtrava as ofertas de saque pelo convênio: só pega margem.
 select * into job from public.amigoz_jobs where status='aguardando' and (disponivel_em is null or disponivel_em<=now())
  and (coalesce(p_versao,1)>=2 or modo='margem')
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
revoke all on function public.claim_amigoz_import_job(integer) from public,anon,authenticated;
grant execute on function public.claim_amigoz_import_job(integer) to service_role;

create or replace function public.start_amigoz_individual(p_actor uuid,p_cpf text,p_convenio text,p_uf text,p_modo text,p_matricula text default null)
returns public.amigoz_jobs language plpgsql set search_path='' as $$
declare job public.amigoz_jobs;
begin
 if p_cpf is null or p_cpf!~'^[0-9]{11}$' or p_modo is null or p_modo not in ('saque','margem','ambos') then raise exception 'Consulta inválida';end if;
 -- Saque: só o CPF; o convênio vem na resposta da Amigoz.
 if p_modo='saque' then p_convenio:=null;p_uf:=null;p_matricula:=null;
 elsif p_convenio is null or (not exists(select 1 from public.crm_catalogo_importacao where codigo=p_convenio and uf=p_uf) and p_uf<>'BR') then
  raise exception 'Convênio inválido';
 end if;
 perform public.authorize_amigoz(p_actor,true);
 insert into public.crm_cadastros(user_id,cpf,ultima_atividade) values(p_actor,p_cpf,now())
 on conflict(user_id,cpf) do update set ultima_atividade=excluded.ultima_atividade;
 insert into public.amigoz_jobs(user_id,cpf,convenio,uf,modo,numero_matricula,import_id,status,lease,locked_at,message)
 values(p_actor,p_cpf,p_convenio,p_uf,p_modo,nullif(p_matricula,''),gen_random_uuid(),'processando',gen_random_uuid(),now(),'Consultando…') returning * into job;
 return job;
end $$;

-- Importação de base com "Saque Amigoz" marcado: a consulta de saque também vai sem convênio.
do $$
declare def text; old text:='values(uid,row->>''cpf'',row->>''nome'',row->>''telefone'',p_convenio,p_uf,mode,';
begin
 def:=pg_get_functiondef('apoiarcred_private.crm_import_and_start(uuid,text,text,text[],jsonb,uuid)'::regprocedure);
 if position(old in def)>0 then
  def:=replace(def,old,'values(uid,row->>''cpf'',row->>''nome'',row->>''telefone'',case when mode=''saque'' then null else p_convenio end,case when mode=''saque'' then null else p_uf end,mode,');
  execute def;
 end if;
end $$;

-- Lote de saque: só CPFs (nome e telefone opcionais). O painel envia em partes com o mesmo p_lote;
-- reenviar uma parte não duplica (um CPF por lote) nem consome cota de novo.
-- p_rows: [{"cpf":"00000000000","nome":"...","telefone":"..."}]
drop function if exists public.amigoz_saque_lote(uuid,text,jsonb,text);
create or replace function public.amigoz_saque_lote(p_lote uuid,p_nome text,p_rows jsonb,p_arquivo text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid=auth.uid(); item record; added integer:=0;
begin
 if uid is null or p_lote is null then raise insufficient_privilege;end if;
 if not (apoiarcred_private.has_permission(uid,'clientes.importar') or apoiarcred_private.is_admin(uid)) then
  raise insufficient_privilege using message='Seu papel na empresa não permite criar consultas em lote.';
 end if;
 if nullif(btrim(p_nome),'') is null or length(p_nome)>160 then raise exception 'Informe o nome do lote (até 160 caracteres).';end if;
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)=0 then raise exception 'Envie ao menos um CPF.';end if;
 if jsonb_array_length(p_rows)>2000 then raise exception 'Envie até 2.000 CPFs por parte.';end if;
 if exists(select 1 from jsonb_array_elements(p_rows) x where coalesce(x->>'cpf','')!~'^[0-9]{11}$') then
  raise exception 'Há CPF inválido na planilha.';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text||p_lote::text,0));
 insert into public.crm_import_requests(user_id,request_id,fingerprint,response,arquivo,nome_campanha_amigoz)
 values(uid,p_lote,md5('amigoz_saque_lote'||p_lote::text),jsonb_build_object('id',p_lote,'status','concluida','servico','amigoz_saque'),left(p_arquivo,255),btrim(p_nome))
 on conflict do nothing;
 if (select count(*) from public.amigoz_jobs where user_id=uid and import_id=p_lote)+jsonb_array_length(p_rows)>20000+2000 then
  raise exception 'Até 20.000 CPFs por lote.';end if;
 for item in select distinct on (x->>'cpf') x->>'cpf' cpf,nullif(btrim(x->>'nome'),'') nome,nullif(regexp_replace(coalesce(x->>'telefone',''),'\D','','g'),'') telefone
  from jsonb_array_elements(p_rows) with ordinality r(x,ord) order by x->>'cpf',ord desc loop
  continue when exists(select 1 from public.amigoz_jobs where user_id=uid and import_id=p_lote and cpf=item.cpf);
  perform public.authorize_amigoz(uid,true);
  insert into public.crm_cadastros(user_id,cpf,ultima_atividade) values(uid,item.cpf,now())
  on conflict(user_id,cpf) do update set ultima_atividade=excluded.ultima_atividade;
  insert into public.amigoz_jobs(user_id,cpf,nome,telefone,convenio,uf,modo,import_id)
  values(uid,item.cpf,left(item.nome,160),case when item.telefone~'^[0-9]{10,13}$' then item.telefone end,null,null,'saque',p_lote);
  added:=added+1;
 end loop;
 return jsonb_build_object('id',p_lote,'consultas',added,
  'total',(select count(*) from public.amigoz_jobs where user_id=uid and import_id=p_lote));
end $$;
revoke all on function public.amigoz_saque_lote(uuid,text,jsonb,text) from public,anon;
grant execute on function public.amigoz_saque_lote(uuid,text,jsonb,text) to authenticated;

create or replace function public.crm_listar_campanhas_amigoz()
returns jsonb language sql stable security definer set search_path='' as $function$
 with filas as (
  select import_id,min(created_at) criado,count(*) leads,
   count(*) filter(where status in ('aguardando','processando')) pendentes,
   count(*) filter(where status='concluida') concluidas,
   count(*) filter(where public.com_saque(j)) com_saque,
   count(*) filter(where status='concluida' and not public.com_saque(j)) sem_oferta,
   count(*) filter(where status='nao_cliente') nao_cliente,
   count(*) filter(where status in ('erro','revisao')) atencao,
   min(modo) modo
  from public.amigoz_jobs j where user_id=auth.uid() group by import_id
 )
 select coalesce(jsonb_agg(to_jsonb(x) order by x.criado desc,x.id),'[]') from (
  select f.import_id id,coalesce(c.nome,i.nome_campanha_amigoz,i.arquivo,'Consulta Amigoz') nome,
   f.criado,f.leads,f.pendentes,f.concluidas,f.com_saque,f.sem_oferta,f.nao_cliente,f.atencao,f.modo
  from filas f
  left join public.crm_campanhas_reuso c on c.id=f.import_id and c.user_id=auth.uid()
  left join public.crm_import_requests i on i.request_id=f.import_id and i.user_id=auth.uid()
  where c.id is not null or i.request_id is not null
  order by f.criado desc,f.import_id limit 50
 ) x;
$function$;

-- Cadastro do cliente: no saque, cada oferta entra no convênio dela (o da resposta da Amigoz).
create or replace function apoiarcred_private.crm_enriquecer_consulta()
returns trigger language plpgsql security definer set search_path='' as $function$
declare item jsonb; dados jsonb; grupo record; momento timestamptz:=coalesce(new.consultado_em,new.created_at);
begin
 if tg_table_name='consulta_jobs' then
  if new.status in ('concluida','nao_cliente') then
   perform apoiarcred_private.crm_consolidar(new.user_id,new.cpf,'digimais',momento,
    jsonb_build_object('status',new.status,'saldo',new.saldo_liquidacao,'parcela',new.valor_parcela),
    case when new.status='concluida' then 'recompra' end);
  end if;
  return new;
 end if;
 if new.resultado->'margem'->>'status'='respondido' then
  dados:=new.resultado->'margem'->'dados';
  if jsonb_typeof(dados)='array' then
   for item in select value from jsonb_array_elements(dados) loop
    if nullif(btrim(item->>'numeroMatricula'),'') is not null then
     insert into public.crm_vinculos(user_id,cpf,uf,convenio,matricula,fonte,confirmado_em)
     values(new.user_id,new.cpf,new.uf,new.convenio,btrim(item->>'numeroMatricula'),'amigoz',momento)
     on conflict(user_id,cpf,uf,convenio,matricula) do update set fonte='amigoz',confirmado_em=excluded.confirmado_em
     where crm_vinculos.confirmado_em<=excluded.confirmado_em;
    end if;
   end loop;
   perform apoiarcred_private.crm_consolidar(new.user_id,new.cpf,'amigoz_margem_'||new.convenio,momento,dados,null);
  end if;
 end if;
 if new.resultado->'saque'->>'status'='respondido' then
  dados:=new.resultado->'saque'->'dados'->'ofertas';
  if jsonb_typeof(dados)='array' then
   for item in select value from jsonb_array_elements(dados) loop
    if item->>'erro_informado' is distinct from 'true'
       and coalesce(item->>'convenio',new.convenio) is not null and coalesce(item->>'uf',new.uf) is not null
       and nullif(btrim(coalesce(item->>'numeroMatricula',item->>'numero_matricula')),'') is not null then
     insert into public.crm_vinculos(user_id,cpf,uf,convenio,matricula,fonte,confirmado_em)
     values(new.user_id,new.cpf,coalesce(item->>'uf',new.uf),coalesce(item->>'convenio',new.convenio),
            btrim(coalesce(item->>'numeroMatricula',item->>'numero_matricula')),'amigoz',momento)
     on conflict(user_id,cpf,uf,convenio,matricula) do update set fonte='amigoz',confirmado_em=excluded.confirmado_em
     where crm_vinculos.confirmado_em<=excluded.confirmado_em;
    end if;
   end loop;
   -- Um resumo por convênio (amigoz_saque_<convênio>); oferta sem convênio do catálogo: amigoz_saque_outros.
   for grupo in select coalesce(x->>'convenio',new.convenio,'outros') conv,jsonb_agg(x) ofertas
    from jsonb_array_elements(dados) x group by 1 loop
    perform apoiarcred_private.crm_consolidar(new.user_id,new.cpf,'amigoz_saque_'||grupo.conv,momento,grupo.ofertas,
     case when exists(select 1 from jsonb_array_elements(grupo.ofertas) x
      where lower(x->>'elegivel')='sim' and x->>'erro_informado' is distinct from 'true'
        and case when jsonb_typeof(x->'valor_saque_disponivel')='number'
                 then (x->>'valor_saque_disponivel')::numeric>0 else false end)
     then 'saque' end);
   end loop;
  end if;
 end if;
 return new;
end $function$;

-- Histórico: recusas "Cliente não localizado" passam a ser "Não é cliente".
update public.amigoz_jobs set status='nao_cliente',message='Não é cliente da Amigoz.'
where status='erro' and modo='saque' and resultado->'saque'->>'status'='erro'
 and (resultado->'saque'->>'detalhe') ~* '(cliente|cpf)[^.]{0,40}n[ãa]o (localizad|encontrad|identificad|cadastrad)';

commit;
