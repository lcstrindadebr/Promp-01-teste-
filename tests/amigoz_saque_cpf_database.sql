-- Saque Amigoz só com o CPF: lote e individual sem convênio, executor antigo não pega saque,
-- "Não é cliente" é resultado e cada oferta entra no convênio dela no cadastro do cliente.
begin;
do $$
declare fixture uuid=gen_random_uuid();
begin
 insert into auth.users(id,aud,role,email) values(fixture,'authenticated','authenticated',fixture||'@sc.invalid');
 insert into apoiarcred_private.user_profiles(user_id,role,name,email) values(fixture,'admin','Fixture',fixture||'@sc.invalid');
 perform set_config('request.jwt.claim.sub',fixture::text,true);
end $$;
set local role authenticated;
do $$
declare r jsonb; n integer;
begin
 r:=public.amigoz_saque_lote('cccccccc-0000-4000-8000-000000000001','Lote CPF',
  '[{"cpf":"00000000201","nome":"Ana"},{"cpf":"00000000202"},{"cpf":"00000000201","nome":"Ana B"}]','l.csv');
 if (r->>'consultas')::int<>2 or (r->>'total')::int<>2 then raise exception 'Lote: %',r;end if;
 -- Mesma parte reenviada: não duplica.
 r:=public.amigoz_saque_lote('cccccccc-0000-4000-8000-000000000001','Lote CPF',
  '[{"cpf":"00000000201","nome":"Ana"},{"cpf":"00000000202"},{"cpf":"00000000201","nome":"Ana B"}]','l.csv');
 if (r->>'consultas')::int<>0 or (r->>'total')::int<>2 then raise exception 'Lote não idempotente: %',r;end if;
 if (select nome from public.amigoz_jobs where import_id='cccccccc-0000-4000-8000-000000000001' and cpf='00000000201')<>'Ana B' then
  raise exception 'Nome da última linha do CPF';end if;
 select count(*) into n from public.amigoz_jobs where import_id='cccccccc-0000-4000-8000-000000000001' and convenio is null and uf is null and modo='saque';
 if n<>2 then raise exception 'Jobs do lote: %',n;end if;
 begin
  perform public.amigoz_saque_lote(gen_random_uuid(),'Ruim','[{"cpf":"123"}]');
  raise exception 'CPF inválido aceito';
 exception when others then if sqlerrm like 'CPF inválido aceito' then raise; end if; end;
 -- Importação de base com saque marcado também não grava convênio no saque.
 perform public.crm_confirm_import('cccccccc-0000-4000-8000-000000000002','SP','amigoz_33',array['amigoz_saque'],'[{"cpf":"00000000203"}]','b.csv',null);
 if exists(select 1 from public.amigoz_jobs where cpf='00000000203' and convenio is not null) then raise exception 'Import gravou convênio no saque';end if;
 if not exists(select 1 from jsonb_array_elements(public.crm_listar_campanhas_amigoz()) x where x->>'id'='cccccccc-0000-4000-8000-000000000001') then
  raise exception 'Lote não aparece nas campanhas';end if;
end $$;
reset role;
set local role service_role;
do $$
declare j public.amigoz_jobs; k public.amigoz_jobs; n integer; uid uuid;
begin
 select count(*) into n from public.claim_amigoz_import_job();
 if n<>0 then raise exception 'Executor antigo pegou saque';end if;
 for i in 1..3 loop
  select * into j from public.claim_amigoz_import_job(2);
  if j.id is null then raise exception 'Claim v2 vazio';end if;
  if j.cpf='00000000201' then
   if not public.finish_amigoz_import_job(j.id,j.lease,'concluida',
    '{"saque":{"status":"respondido","dados":{"ofertas":[
      {"convenio":"amigoz_23","uf":"SP","convenio_nome":"GOVERNO DE SAO PAULO","numero_matricula":"77","elegivel":"Sim","valor_saque_disponivel":150},
      {"convenio":"amigoz_33","uf":"SP","convenio_nome":"PREFEITURA DE SAO PAULO","numero_matricula":"88","elegivel":"Não","valor_saque_disponivel":0},
      {"convenio_nome":"OUTRO","elegivel":"Sim","valor_saque_disponivel":10}]}}}','Consulta finalizada.') then raise exception 'Finish';end if;
   uid:=j.user_id;k:=j;
  elsif j.cpf='00000000202' then
   if not public.finish_amigoz_import_job(j.id,j.lease,'nao_cliente','{"saque":{"status":"erro","http_status":400,"detalhe":"Cliente não localizado"}}','Não é cliente da Amigoz.') then
    raise exception 'nao_cliente recusado';end if;
  else
   perform public.finish_amigoz_import_job(j.id,j.lease,'concluida','{"saque":{"status":"respondido","dados":{"ofertas":[]}}}','Consulta finalizada.');
  end if;
 end loop;
 if not exists(select 1 from public.crm_vinculos where user_id=uid and cpf='00000000201' and convenio='amigoz_23' and uf='SP' and matricula='77') then
  raise exception 'Vínculo do convênio da oferta não gravado';end if;
 if not exists(select 1 from public.crm_vinculos where user_id=uid and cpf='00000000201' and convenio='amigoz_33' and matricula='88') then
  raise exception 'Segundo convênio não gravado';end if;
 select * into k from public.amigoz_jobs where id=k.id;
 if not public.com_saque(k) then raise exception 'Deveria ter saque';end if;
end $$;
reset role;
set local role authenticated;
do $$
declare r jsonb;
begin
 select x into r from jsonb_array_elements(public.crm_listar_campanhas_amigoz()) x where x->>'id'='cccccccc-0000-4000-8000-000000000001';
 if (r->>'nao_cliente')::int<>1 or (r->>'com_saque')::int<>1 or (r->>'atencao')::int<>0 then raise exception 'Contagem: %',r;end if;
end $$;
reset role;
do $$
declare job public.amigoz_jobs;
begin
 -- Individual: saque ignora o convênio enviado; margem continua exigindo.
 job:=public.start_amigoz_individual(current_setting('request.jwt.claim.sub')::uuid,'00000000204','amigoz_33','SP','saque','9');
 if job.convenio is not null or job.uf is not null or job.numero_matricula is not null then raise exception 'Individual gravou convênio: %',to_jsonb(job);end if;
 begin
  perform public.start_amigoz_individual(current_setting('request.jwt.claim.sub')::uuid,'00000000205',null,null,'margem');
  raise exception 'Margem sem convênio aceita';
 exception when others then if sqlerrm like 'Margem sem convênio aceita' then raise; end if; end;
end $$;
rollback;
