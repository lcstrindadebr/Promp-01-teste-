-- Fila Amigoz: consulta adiada não é pega antes da hora, conta tentativas; "Refazer com falha" só na própria conta.
begin;
do $$
declare fixture uuid=gen_random_uuid(); other uuid=gen_random_uuid();
begin
 insert into auth.users(id,aud,role,email) values(fixture,'authenticated','authenticated',fixture||'@rt.invalid'),(other,'authenticated','authenticated',other||'@rt.invalid');
 insert into apoiarcred_private.user_profiles(user_id,role,name,email) values(fixture,'admin','Fixture',fixture||'@rt.invalid'),(other,'admin','Outro',other||'@rt.invalid');
 perform set_config('request.jwt.claim.sub',fixture::text,true);
 perform set_config('test.other',other::text,true);
end $$;
set local role authenticated;
select public.crm_confirm_import('bbbbbbbb-0000-4000-8000-000000000001','SP','amigoz_33',array['amigoz_saque'],
 '[{"cpf":"00000000101"},{"cpf":"00000000102"}]','r.csv','bbbbbbbb-0000-4000-8000-000000000001');
reset role;
set local role service_role;
do $$
declare j public.amigoz_jobs; k public.amigoz_jobs; n integer;
begin
 select * into j from public.claim_amigoz_import_job(2);
 if j.id is null then raise exception 'Nada na fila';end if;
 if not public.adiar_amigoz_import_job(j.id,j.lease,1800,'Nova tentativa em 30 minutos.','{"saque":{"status":"erro","http_status":400}}') then raise exception 'Adiar falhou';end if;
 select * into k from public.amigoz_jobs where id=j.id;
 if k.status<>'aguardando' or k.tentativas<>1 or k.disponivel_em<now()+interval '29 minutes' or k.lease is not null then raise exception 'Adiada errada: %',to_jsonb(k);end if;
 -- Lease antigo não adia de novo.
 if public.adiar_amigoz_import_job(j.id,j.lease,10,'x',null) then raise exception 'Lease antigo aceito';end if;
 -- A adiada não é pega antes da hora: vem a segunda.
 select * into k from public.claim_amigoz_import_job(2);
 if k.id is null or k.id=j.id then raise exception 'Pegou a adiada antes da hora: %',k.cpf;end if;
 perform public.finish_amigoz_import_job(k.id,k.lease,'erro','{"saque":{"status":"erro","http_status":400}}','Falha');
 select count(*) into n from public.claim_amigoz_import_job(2);
 if n<>0 then raise exception 'Fila deveria estar vazia até a hora da nova tentativa';end if;
 -- Chegou a hora: volta a ser pega, com a contagem de tentativas.
 update public.amigoz_jobs set disponivel_em=now()-interval '1 second' where id=j.id;
 select * into k from public.claim_amigoz_import_job(2);
 if k.id<>j.id or k.tentativas<>1 then raise exception 'Nova tentativa: %',to_jsonb(k);end if;
 perform public.finish_amigoz_import_job(k.id,k.lease,'erro','{"saque":{"status":"erro","http_status":400}}','Falha');
end $$;
reset role;
-- Outra conta não refaz a campanha.
do $$ begin perform set_config('request.jwt.claim.sub',current_setting('test.other'),true); end $$;
set local role authenticated;
do $$ begin if public.crm_refazer_falhas_amigoz('bbbbbbbb-0000-4000-8000-000000000001')<>0 then raise exception 'Outra conta refez';end if; end $$;
reset role;
do $$ begin perform set_config('request.jwt.claim.sub',(select user_id::text from public.amigoz_jobs where import_id='bbbbbbbb-0000-4000-8000-000000000001' limit 1),true); end $$;
set local role authenticated;
do $$
declare n integer;
begin
 n=public.crm_refazer_falhas_amigoz('bbbbbbbb-0000-4000-8000-000000000001');
 if n<>2 then raise exception 'Refez %',n;end if;
 select count(*) into n from public.amigoz_jobs where import_id='bbbbbbbb-0000-4000-8000-000000000001' and status='aguardando' and tentativas=0 and resultado is null;
 if n<>2 then raise exception 'Não voltaram à fila limpas: %',n;end if;
end $$;
reset role;
rollback;
