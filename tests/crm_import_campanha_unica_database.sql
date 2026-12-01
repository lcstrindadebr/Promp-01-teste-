-- Importação em partes: todas as partes vão para a mesma campanha (Digi+, ConsigX e Amigoz) quando o painel manda
-- p_campanha_id; repetir uma parte não duplica; sem p_campanha_id cada confirmação cria a sua (como antes);
-- outra conta não acrescenta clientes à campanha de alguém.
begin;
do $$
declare fixture uuid=gen_random_uuid();
begin
 insert into auth.users(id,aud,role,email) values(fixture,'authenticated','authenticated',fixture||'@cu.invalid');
 insert into apoiarcred_private.user_profiles(user_id,role,name,email) values(fixture,'admin','Fixture',fixture||'@cu.invalid');
 perform set_config('request.jwt.claim.sub',fixture::text,true);
end $$;
set local role authenticated;
do $$
declare first uuid=gen_random_uuid(); second uuid=gen_random_uuid(); third uuid=gen_random_uuid(); r jsonb;
 part1 jsonb='[{"cpf":"00000000101","nome":"A","telefone":"11999999999"},{"cpf":"00000000102","nome":"B","telefone":"11999999998"}]';
 part2 jsonb='[{"cpf":"00000000103","nome":"C","telefone":"11999999997"}]';
begin
 r=public.crm_confirm_import(first,'SP','amigoz_33',array['amigoz_saque','digimais_saldo'],part1,'base.csv',first);
 if (r->'campanhas'->0->>'id')::uuid<>first then raise exception 'Campanha Digi+ deve usar o id da primeira parte: %',r;end if;
 r=public.crm_confirm_import(second,'SP','amigoz_33',array['amigoz_saque','digimais_saldo'],part2,'base.csv',first);
 -- Repetir a segunda parte (resposta perdida) devolve o mesmo resultado, sem duplicar.
 if public.crm_confirm_import(second,'SP','amigoz_33',array['amigoz_saque','digimais_saldo'],part2,'base.csv',first)<>r then raise exception 'Retry mudou a resposta';end if;
 if (select count(*) from public.consulta_lotes where tipo='campanha')<>1 then raise exception 'Digi+ deve ter 1 campanha, tem %',(select count(*) from public.consulta_lotes where tipo='campanha');end if;
 if (select count(*) from public.consulta_jobs where lote_id=first)<>3 then raise exception 'Digi+ deve ter 3 consultas na campanha';end if;
 if (select count(distinct import_id) from public.amigoz_jobs)<>1 or (select count(*) from public.amigoz_jobs where import_id=first)<>3 then raise exception 'Amigoz deve ficar em um grupo só';end if;
 -- A lista de campanhas Amigoz mostra uma campanha com os 3 leads.
 r=public.crm_listar_campanhas_amigoz();
 if jsonb_array_length(r)<>1 or (r->0->>'leads')::int<>3 then raise exception 'Lista Amigoz: %',r;end if;
 -- ConsigX também em uma campanha.
 perform public.crm_confirm_import(third,'BA','tjba',array['consigx_margem'],part1,'cx.csv',third);
 perform public.crm_confirm_import(gen_random_uuid(),'BA','tjba',array['consigx_margem'],part2,'cx.csv',third);
 if (select count(*) from public.tjba_lotes where tipo='campanha')<>1 or (select count(*) from public.tjba_jobs where lote_id=third)<>3 then raise exception 'ConsigX deve ter 1 campanha com 3';end if;
 -- Sem p_campanha_id (API): cada confirmação cria a sua, como antes.
 perform public.crm_import_and_start(gen_random_uuid(),'SP','amigoz_33',array['digimais_saldo'],'[{"cpf":"00000000201","nome":"D","telefone":"11999999996"}]');
 if (select count(*) from public.consulta_lotes where tipo='campanha')<>2 then raise exception 'Sem p_campanha_id deve criar campanha nova';end if;
end $$;
reset role;
-- Outra conta não acrescenta à campanha de alguém.
do $$
declare fixture uuid=gen_random_uuid();
begin
 insert into auth.users(id,aud,role,email) values(fixture,'authenticated','authenticated',fixture||'@cu.invalid');
 insert into apoiarcred_private.user_profiles(user_id,role,name,email) values(fixture,'admin','Outro',fixture||'@cu.invalid');
 perform set_config('request.jwt.claim.sub',fixture::text,true);
end $$;
set local role authenticated;
do $$
declare target uuid;
begin
 reset role;
 select id into target from public.consulta_lotes where tipo='campanha' order by created_at limit 1;
 set local role authenticated;
 begin
  perform public.crm_confirm_import(gen_random_uuid(),'SP','amigoz_33',array['digimais_saldo'],'[{"cpf":"00000000301","nome":"E","telefone":"11999999995"}]','x.csv',target);
  raise exception 'Outra conta acrescentou à campanha';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
rollback;
