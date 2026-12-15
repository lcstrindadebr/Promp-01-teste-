-- Margem ConsigX: consulta pelo CPF ou pela matrícula (15/12).
-- Quem não tem o CPF informa a matrícula; o robô pesquisa por ela no portal e, ao concluir,
-- grava o CPF que o portal mostrou. Com CPF informado, nada muda (a matrícula é ignorada).
-- Seguro para reexecutar.

alter table public.tjba_jobs add column if not exists matricula_busca text;
alter table public.tjba_jobs drop constraint if exists tjba_jobs_matricula_busca_check;
alter table public.tjba_jobs add constraint tjba_jobs_matricula_busca_check
 check (matricula_busca is null or matricula_busca ~ '^[0-9A-Z]{1,30}$');
-- CPF vazio só enquanto a consulta for pela matrícula.
alter table public.tjba_jobs drop constraint if exists tjba_jobs_cpf_check;
alter table public.tjba_jobs add constraint tjba_jobs_cpf_check
 check (cpf ~ '^[0-9]{11}$' or (cpf='' and matricula_busca is not null));
grant insert(matricula_busca) on public.tjba_jobs to authenticated;
-- Sem repetição na campanha: CPF entre as consultas por CPF, matrícula entre as por matrícula.
-- (A consulta pela matrícula recebe o CPF depois; ele pode coincidir com outra linha sem conflito.)
create unique index if not exists tjba_jobs_lote_cpf_unico on public.tjba_jobs(lote_id,cpf) where matricula_busca is null;
create unique index if not exists tjba_jobs_lote_matricula_unica on public.tjba_jobs(lote_id,matricula_busca) where matricula_busca is not null;
drop index if exists public.tjba_jobs_lote_cpf_unique;

-- Lê CPF, matrícula e nome de um item enviado pelo painel.
create or replace function apoiarcred_private.consigx_busca(p_item jsonb,out cpf text,out matricula text,out nome text)
language plpgsql immutable set search_path='' as $$
begin
 cpf:=coalesce(btrim(p_item->>'cpf'),'');
 matricula:=nullif(upper(regexp_replace(coalesce(p_item->>'matricula',''),'[^0-9A-Za-z]','','g')),'');
 if cpf='' and matricula is null then raise exception 'Informe o CPF ou a matrícula.' using errcode='22023';end if;
 if cpf<>'' then matricula:=null;
 elsif length(matricula)>30 then raise exception 'A matrícula deve ter até 30 letras ou números.' using errcode='22023';end if;
 nome:=coalesce(nullif(btrim(p_item->>'nome'),''),case when cpf<>'' then 'CPF '||cpf else 'Matrícula '||matricula end);
end $$;
revoke all on function apoiarcred_private.consigx_busca(jsonb) from public,anon;
grant execute on function apoiarcred_private.consigx_busca(jsonb) to authenticated,service_role;

do $patch$
declare def text;
begin
 -- Consulta individual.
 def:=pg_get_functiondef('public.create_individual_consulta(jsonb,text,text)'::regprocedure);
 if position('consigx_busca' in def)=0 then
  if position($o$insert into public.tjba_jobs(user_id,lote_id,nome,cpf,telefone) values(auth.uid(),cid,coalesce(nullif(btrim(p_item->>'nome'),''),'CPF '||(p_item->>'cpf')),p_item->>'cpf',coalesce(p_item->>'telefone','')) returning id into jid;$o$ in def)=0 then
   raise exception 'create_individual_consulta mudou; revise o patch.';end if;
  execute replace(def,
   $o$insert into public.tjba_jobs(user_id,lote_id,nome,cpf,telefone) values(auth.uid(),cid,coalesce(nullif(btrim(p_item->>'nome'),''),'CPF '||(p_item->>'cpf')),p_item->>'cpf',coalesce(p_item->>'telefone','')) returning id into jid;$o$,
   $n$insert into public.tjba_jobs(user_id,lote_id,nome,cpf,telefone,matricula_busca) select auth.uid(),cid,b.nome,b.cpf,coalesce(p_item->>'telefone',''),b.matricula from apoiarcred_private.consigx_busca(p_item) b returning id into jid;$n$);
 end if;

 -- Campanha em uma parte.
 def:=pg_get_functiondef('public.create_consigx_campaign(text,jsonb,text)'::regprocedure);
 if position('consigx_busca' in def)=0 then
  if position($o$if exists(select 1 from jsonb_to_recordset(p_items) x(cpf text) group by cpf having count(*)>1) then raise exception 'Há CPFs duplicados.';end if;$o$ in def)=0
   or position($o$insert into public.tjba_jobs(lote_id,user_id,nome,cpf,telefone) select cid,auth.uid(),coalesce(nullif(btrim(x.item->>'nome'),''),'CPF '||(x.item->>'cpf')),x.item->>'cpf',coalesce(x.item->>'telefone','') from jsonb_array_elements(p_items) with ordinality x(item,position) order by x.position;$o$ in def)=0 then
   raise exception 'create_consigx_campaign mudou; revise o patch.';end if;
  def:=replace(def,
   $o$if exists(select 1 from jsonb_to_recordset(p_items) x(cpf text) group by cpf having count(*)>1) then raise exception 'Há CPFs duplicados.';end if;$o$,
   $n$if exists(select 1 from jsonb_array_elements(p_items) x(item),apoiarcred_private.consigx_busca(x.item) b group by b.cpf,b.matricula having count(*)>1) then raise exception 'Há CPFs ou matrículas duplicados.';end if;$n$);
  execute replace(def,
   $o$insert into public.tjba_jobs(lote_id,user_id,nome,cpf,telefone) select cid,auth.uid(),coalesce(nullif(btrim(x.item->>'nome'),''),'CPF '||(x.item->>'cpf')),x.item->>'cpf',coalesce(x.item->>'telefone','') from jsonb_array_elements(p_items) with ordinality x(item,position) order by x.position;$o$,
   $n$insert into public.tjba_jobs(lote_id,user_id,nome,cpf,telefone,matricula_busca) select cid,auth.uid(),b.nome,b.cpf,coalesce(x.item->>'telefone',''),b.matricula from jsonb_array_elements(p_items) with ordinality x(item,position) cross join lateral apoiarcred_private.consigx_busca(x.item) b order by x.position;$n$);
 end if;

 -- Campanha grande, enviada em partes.
 def:=pg_get_functiondef('public.save_consigx_campaign_batch(uuid,text,text,integer,jsonb)'::regprocedure);
 if position('consigx_busca' in def)=0 then
  if position($o$if exists(select 1 from jsonb_array_elements(p_items) x(item) group by x.item->>'cpf' having count(*)>1) then
  raise exception 'Há CPFs duplicados.';end if;$o$ in def)=0
   or position($o$insert into public.tjba_jobs(lote_id,user_id,nome,cpf,telefone)
  select p_id,actor,coalesce(nullif(btrim(x.item->>'nome'),''),'CPF '||(x.item->>'cpf')),x.item->>'cpf',coalesce(x.item->>'telefone','')
  from jsonb_array_elements(p_items) with ordinality x(item,position)
  where not exists(select 1 from public.tjba_jobs j where j.lote_id=p_id and j.cpf=x.item->>'cpf')
  order by x.position;$o$ in def)=0 then
   raise exception 'save_consigx_campaign_batch mudou; revise o patch.';end if;
  def:=replace(def,
   $o$if exists(select 1 from jsonb_array_elements(p_items) x(item) group by x.item->>'cpf' having count(*)>1) then
  raise exception 'Há CPFs duplicados.';end if;$o$,
   $n$if exists(select 1 from jsonb_array_elements(p_items) x(item),apoiarcred_private.consigx_busca(x.item) b group by b.cpf,b.matricula having count(*)>1) then
  raise exception 'Há CPFs ou matrículas duplicados.';end if;$n$);
  execute replace(def,
   $o$insert into public.tjba_jobs(lote_id,user_id,nome,cpf,telefone)
  select p_id,actor,coalesce(nullif(btrim(x.item->>'nome'),''),'CPF '||(x.item->>'cpf')),x.item->>'cpf',coalesce(x.item->>'telefone','')
  from jsonb_array_elements(p_items) with ordinality x(item,position)
  where not exists(select 1 from public.tjba_jobs j where j.lote_id=p_id and j.cpf=x.item->>'cpf')
  order by x.position;$o$,
   $n$insert into public.tjba_jobs(lote_id,user_id,nome,cpf,telefone,matricula_busca)
  select p_id,actor,b.nome,b.cpf,coalesce(x.item->>'telefone',''),b.matricula
  from jsonb_array_elements(p_items) with ordinality x(item,position) cross join lateral apoiarcred_private.consigx_busca(x.item) b
  where not exists(select 1 from public.tjba_jobs j where j.lote_id=p_id
   and case when b.cpf<>'' then j.cpf=b.cpf and j.matricula_busca is null else j.matricula_busca=b.matricula end)
  order by x.position;$n$);
 end if;

 -- CRM: sem CPF ainda não há cadastro; o nome provisório "Matrícula ..." não vira nome do cliente.
 def:=pg_get_functiondef('apoiarcred_private.crm_sync_job()'::regprocedure);
 if position('Matrícula %' in def)=0 then
  if position($o$  if nome_real in ('CPF ' || new.cpf, 'Cliente TJBA') then nome_real := null; end if;$o$ in def)=0 then
   raise exception 'crm_sync_job mudou; revise o patch.';end if;
  execute replace(def,
   $o$  if nome_real in ('CPF ' || new.cpf, 'Cliente TJBA') then nome_real := null; end if;$o$,
   $n$  if new.cpf !~ '^[0-9]{11}$' then return new; end if;
  if nome_real in ('CPF ' || new.cpf, 'Cliente TJBA') or nome_real like 'Matrícula %' then nome_real := null; end if;$n$);
 end if;
 def:=pg_get_functiondef('apoiarcred_private.crm_consolidar_margem_consigx()'::regprocedure);
 if position('^[0-9]{11}$' in def)=0 then
  if position($o$ if new.status in ('concluida','nao_encontrado') then$o$ in def)=0 then
   raise exception 'crm_consolidar_margem_consigx mudou; revise o patch.';end if;
  execute replace(def,$o$ if new.status in ('concluida','nao_encontrado') then$o$,
   $n$ if new.status in ('concluida','nao_encontrado') and new.cpf ~ '^[0-9]{11}$' then$n$);
 end if;

 -- Painel: a matrícula pesquisada aparece enquanto a consulta não termina.
 def:=pg_get_functiondef('public.painel_consultas_sync(text,text,text,text)'::regprocedure);
 if position('matricula_busca' in def)=0 then
  if position($o$'matricula',r.matricula,'tipo_servidor'$o$ in def)=0 then
   raise exception 'painel_consultas_sync mudou; revise o patch.';end if;
  execute replace(def,$o$'matricula',r.matricula,'tipo_servidor'$o$,$n$'matricula',r.matricula,'matricula_busca',r.matricula_busca,'tipo_servidor'$n$);
 end if;
end $patch$;
