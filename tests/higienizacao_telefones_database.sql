-- Telefone da higienização nas exportações das campanhas: mais recente com telefone, por CPF,
-- respeitando quem pode ver (o próprio usuário; colega operador não vê os do dono).
begin;
create temporary table ht as select gen_random_uuid() dono,gen_random_uuid() colega,gen_random_uuid() outro,null::uuid company;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@ht.invalid' from ht,unnest(array[dono,colega,outro]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@ht.invalid' from ht;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select outro,'partner','O',outro::text||'@ht.invalid' from ht;
update ht set company=apoiarcred_private.user_tenant(dono);
insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email)
select company,colega,(select id from apoiarcred_private.tenant_roles r where r.tenant_id=ht.company and r.code='operador'),'C',colega::text||'@ht.invalid' from ht;

insert into public.higienizacoes(tenant_id,user_id,cpf,status,melhor_telefone,melhor_selo,concluido_em)
select company,dono,'00000000191','concluido','71988887777','bom',now()-interval '3 days' from ht union all
select company,dono,'00000000191','concluido','71999990000','otimo',now()-interval '1 day' from ht union all
select company,dono,'00000000191','sem_dados',null,null,now() from ht union all
select company,dono,'52998224725','concluido','7133334444','descartar',now() from ht union all
select apoiarcred_private.user_tenant(outro),outro,'11144477735','concluido','11912345678','otimo',now() from ht;

do $$ declare f ht; r jsonb;
begin
 select * into f from ht;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.higienizacao_telefones(array['000.000.001-91','52998224725','11144477735','abc',null]);
 if r->'00000000191'->>'telefone'<>'71999990000' or r->'00000000191'->>'selo'<>'otimo' then raise exception 'mais recente: %',r;end if;
 if r->'52998224725'->>'selo'<>'descartar' then raise exception 'selo descartar: %',r;end if;
 if r ? '11144477735' then raise exception 'viu outra empresa: %',r;end if;
 -- CPF sem zeros à esquerda (planilha) também encontra.
 if not public.higienizacao_telefones(array['191']) ? '00000000191' then raise exception 'zeros à esquerda';end if;
 -- Colega operador não vê as do dono.
 perform set_config('request.jwt.claim.sub',f.colega::text,true);
 if public.higienizacao_telefones(array['00000000191'])<>'{}'::jsonb then raise exception 'colega viu';end if;
 perform set_config('request.jwt.claim.sub','',true);
 begin perform public.higienizacao_telefones(array['00000000191']);raise exception 'anônimo';exception when insufficient_privilege then null;end;
end $$;
rollback;
