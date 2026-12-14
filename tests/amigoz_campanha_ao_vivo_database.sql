-- Campanhas Amigoz ao vivo: quem está consultando agora, a posição na fila e quantas consultas vêm antes.
begin;
do $$
declare a uuid=gen_random_uuid(); b uuid=gen_random_uuid();
begin
 insert into auth.users(id,aud,role,email) values(a,'authenticated','authenticated',a||'@av.invalid'),(b,'authenticated','authenticated',b||'@av.invalid');
 insert into apoiarcred_private.user_profiles(user_id,role,name,email) values(a,'admin','A',a||'@av.invalid'),(b,'admin','B',b||'@av.invalid');
 create temporary table av(a uuid,b uuid) on commit drop; insert into av values(a,b);
 -- Outra empresa já tem uma campanha na fila antes: conta na posição, sem aparecer na lista.
 perform set_config('request.jwt.claim.sub',b::text,true);
end $$;
set local role authenticated;
do $$ begin
 perform public.amigoz_saque_lote('dddddddd-0000-4000-8000-000000000009','Outra empresa','[{"cpf":"00000000901"},{"cpf":"00000000902"}]','o.csv');
end $$;
reset role;
do $$ begin perform set_config('request.jwt.claim.sub',(select a::text from av),true);end $$;
set local role authenticated;
do $$ begin
 perform public.amigoz_saque_lote('dddddddd-0000-4000-8000-000000000001','Primeira','[{"cpf":"00000000101","nome":"Ana"},{"cpf":"00000000102"}]','1.csv');
 perform public.amigoz_saque_lote('dddddddd-0000-4000-8000-000000000002','Segunda','[{"cpf":"00000000201"},{"cpf":"00000000202"},{"cpf":"00000000203"}]','2.csv');
 perform public.amigoz_saque_lote('dddddddd-0000-4000-8000-000000000003','Pausada','[{"cpf":"00000000301"}]','3.csv');
end $$;
reset role;
-- A campanha da outra empresa terminou; a primeira está consultando a Ana; a terceira foi pausada.
update public.amigoz_jobs set status='nao_cliente',consultado_em=now() where import_id='dddddddd-0000-4000-8000-000000000009';
update public.amigoz_jobs set status='processando',locked_at=now() where import_id='dddddddd-0000-4000-8000-000000000001' and cpf='00000000101';
update public.amigoz_jobs set disponivel_em='infinity',message='Pausada pelo administrador.' where import_id='dddddddd-0000-4000-8000-000000000003';
set local role authenticated;
do $$
declare l jsonb=public.crm_listar_campanhas_amigoz(); p jsonb; s jsonb; z jsonb;
begin
 if exists(select 1 from jsonb_array_elements(l) x where x->>'id' like 'dddddddd-%9') then raise exception 'Mostrou campanha de outra empresa';end if;
 select x into p from jsonb_array_elements(l) x where x->>'id'='dddddddd-0000-4000-8000-000000000001';
 select x into s from jsonb_array_elements(l) x where x->>'id'='dddddddd-0000-4000-8000-000000000002';
 select x into z from jsonb_array_elements(l) x where x->>'id'='dddddddd-0000-4000-8000-000000000003';
 if p->'consultando'<>'[{"cpf":"00000000101","nome":"Ana"}]'::jsonb or (p->>'posicao')::int<>1 or (p->>'consultas_antes')::int<>0 then raise exception 'Primeira: %',p;end if;
 if s->'consultando'<>'[]'::jsonb or (s->>'posicao')::int<>2 or (s->>'consultas_antes')::int<>2 then raise exception 'Segunda: %',s;end if;
 if z->>'posicao' is not null or (z->>'adiadas')::int<>1 or (z->>'pendentes')::int<>1 then raise exception 'Pausada: %',z;end if;
end $$;
reset role;
do $$ begin
 if has_function_privilege('anon','public.crm_listar_campanhas_amigoz()','execute') then raise exception 'anon lista campanhas';end if;
end $$;
rollback;
