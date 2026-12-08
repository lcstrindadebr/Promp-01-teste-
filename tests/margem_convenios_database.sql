-- Consulta de margem liberada por estado e convênio, por promotora: promotora nova sem nenhum convênio;
-- só a equipe ApoiarCred libera; o banco recusa consulta de margem em convênio não liberado.
begin;
create temporary table mc as select gen_random_uuid() dono,gen_random_uuid() adm,null::uuid t;
grant select on mc to authenticated;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@mc.invalid' from mc,unnest(array[dono,adm]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email,shared_quota,shared_daily_limit)
 select dono,'partner','Promotora MC',dono::text||'@mc.invalid',true,100 from mc
 union all select adm,'admin','Equipe',adm::text||'@mc.invalid',true,null from mc;
update mc set t=apoiarcred_private.user_tenant(dono);
-- A promotora tem a consulta de margem ConsigX (teto).
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
 select mc.t,p.key from mc cross join apoiarcred_private.permissions p where p.service='tjba_margem' on conflict do nothing;

do $$
declare f mc;
begin
 select * into f from mc;
 if exists(select 1 from apoiarcred_private.tenant_margem_convenios where tenant_id=f.t) then raise exception 'Promotora nova já veio com convênios';end if;
 if not exists(select 1 from pg_trigger where tgname='b_guard_margem_convenio' and tgrelid='public.amigoz_jobs'::regclass) then
  raise exception 'Margem Amigoz sem a trava';end if;
end $$;

set local role authenticated;
do $$
declare f mc; r jsonb; c jsonb;
begin
 select * into f from mc;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 if public.margem_convenios()<>'[]'::jsonb then raise exception 'Sem liberação, vê convênios: %',public.margem_convenios();end if;
 begin perform public.create_individual_consulta('{"cpf":"00000000191"}','tjba_margem','tjba');raise exception 'Consultou margem sem convênio liberado';
 exception when insufficient_privilege then if sqlerrm not like '%convênio tjba não está liberada%' then raise;end if;end;
 -- Parceiro não libera para si.
 begin perform public.admin_promotora_margem(f.t,'{"convenios":["tjba"]}');raise exception 'Parceiro liberou convênio';
 exception when insufficient_privilege then null;end;

 -- Equipe libera Tribunal da Bahia e um convênio Amigoz.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 if public.margem_convenios() is not null then raise exception 'Equipe deveria ver todos';end if;
 begin perform public.admin_promotora_margem(f.t,'{"convenios":["nao_existe"]}');raise exception 'Convênio desconhecido aceito';
 exception when sqlstate '22023' then null;end;
 begin perform public.admin_promotora_margem(f.t,'{"convenios":"tjba"}');raise exception 'Lista inválida aceita';
 exception when sqlstate '22023' then null;end;
 r:=public.admin_promotora_margem(f.t,'{"convenios":["tjba","amigoz_13","tjba"]}');
 if (r->>'consigx')::boolean is not true or (r->>'amigoz')::boolean then raise exception 'Bancos errados: %',r-'convenios';end if;
 if (select string_agg(x->>'codigo',',' order by x->>'codigo') from jsonb_array_elements(r->'convenios') x where (x->>'liberado')::boolean)<>'amigoz_13,tjba'
  then raise exception 'Liberados errados: %',r;end if;
 select x into c from jsonb_array_elements(r->'convenios') x where x->>'codigo'='saeb';
 if c->>'uf'<>'BA' or c->>'provedor'<>'consigx' or (c->>'liberado')::boolean then raise exception 'SAEB: %',c;end if;
 select x into c from jsonb_array_elements(r->'convenios') x where x->>'codigo'='amigoz_13';
 if c->>'provedor'<>'amigoz' then raise exception 'Amigoz: %',c;end if;

 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 if public.margem_convenios()<>'["amigoz_13","tjba"]'::jsonb then raise exception 'Convênios do usuário: %',public.margem_convenios();end if;
 perform public.create_individual_consulta('{"cpf":"00000000191"}','tjba_margem','tjba');
 begin perform public.create_individual_consulta('{"cpf":"00000000272"}','tjba_margem','saeb');raise exception 'Consultou SAEB não liberado';
 exception when insufficient_privilege then null;end;

 -- Tirar da lista deixa de liberar.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_promotora_margem(f.t,'{"convenios":["saeb"]}');
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 if public.margem_convenios()<>'["saeb"]'::jsonb then raise exception 'Depois de trocar: %',public.margem_convenios();end if;
 perform public.create_individual_consulta('{"cpf":"00000000272"}','tjba_margem','saeb');
 begin perform public.create_individual_consulta('{"cpf":"00000000353"}','tjba_margem','tjba');raise exception 'TJBA retirado continuou liberado';
 exception when insufficient_privilege then null;end;
end $$;
reset role;

do $$
declare f mc;
begin
 select * into f from mc;
 if (select count(*) from apoiarcred_private.tenant_audit where tenant_id=f.t and action='empresa.margem_convenios')<>2 then
  raise exception 'Auditoria da liberação';end if;
 -- A equipe consulta qualquer convênio, mesmo sem liberação na própria empresa.
 if not apoiarcred_private.margem_convenio_liberado(f.adm,null,'dpeba') then raise exception 'Equipe barrada';end if;
end $$;
rollback;
