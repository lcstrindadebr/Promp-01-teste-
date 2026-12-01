-- Campanha Amigoz: "com saque disponível" (oferta elegível com valor) e "sem oferta" contados e filtrados à parte.
begin;
do $$
declare fixture uuid=gen_random_uuid();
begin
 insert into auth.users(id,aud,role,email) values(fixture,'authenticated','authenticated',fixture||'@sq.invalid');
 insert into apoiarcred_private.user_profiles(user_id,role,name,email) values(fixture,'admin','Fixture',fixture||'@sq.invalid');
 perform set_config('request.jwt.claim.sub',fixture::text,true);
end $$;
set local role authenticated;
select public.crm_confirm_import('aaaaaaaa-0000-4000-8000-000000000001','SP','amigoz_33',array['amigoz_saque'],
 '[{"cpf":"00000000101"},{"cpf":"00000000102"},{"cpf":"00000000103"},{"cpf":"00000000104"},{"cpf":"00000000105"}]','b.csv','aaaaaaaa-0000-4000-8000-000000000001');
reset role;
update public.amigoz_jobs set status='concluida',resultado=case cpf
 when '00000000101' then '{"saque":{"status":"respondido","dados":{"ofertas":[{"elegivel":"Sim","valor_saque_disponivel":345.43,"erro_informado":false}]}}}'
 when '00000000102' then '{"saque":{"status":"respondido","dados":{"ofertas":[]}}}'
 when '00000000103' then '{"saque":{"status":"respondido","dados":{"ofertas":[{"elegivel":"Não","valor_saque_disponivel":0}]}}}'
 when '00000000104' then '{"saque":{"status":"respondido","dados":{"ofertas":[{"elegivel":"Sim","valor_saque_disponivel":100,"erro_informado":true}]}}}'
 end::jsonb where cpf in ('00000000101','00000000102','00000000103','00000000104');
set local role authenticated;
do $$
declare r jsonb; n integer;
begin
 r=public.crm_listar_campanhas_amigoz()->0;
 if (r->>'com_saque')::int<>1 or (r->>'sem_oferta')::int<>3 or (r->>'concluidas')::int<>4 or (r->>'pendentes')::int<>1 then raise exception 'Contagens erradas: %',r;end if;
 -- O mesmo critério no filtro (campo calculado usado pela API).
 select count(*) into n from public.amigoz_jobs j where public.com_saque(j);
 if n<>1 then raise exception 'com_saque filtrou %',n;end if;
 select count(*) into n from public.amigoz_jobs j where j.status='concluida' and not public.com_saque(j);
 if n<>3 then raise exception 'sem oferta filtrou %',n;end if;
end $$;
reset role;
rollback;
