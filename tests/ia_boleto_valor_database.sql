-- IA do boleto: o valor e o vencimento informados pelo atendente do Digi+ vão para o pedido emitido.
begin;
create temporary table iv as select gen_random_uuid() adm,gen_random_uuid() dono,null::uuid company,null::uuid p1,null::uuid p2;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@iv.invalid' from iv,unnest(array[adm,dono]) x;
insert into apoiarcred_private.platform_admins(user_id) select adm from iv;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@iv.invalid' from iv;
update iv set company=apoiarcred_private.user_tenant(dono);
do $$ declare f iv; job jsonb; r jsonb; seg timestamptz='2026-12-07 14:00:00-03'; begin
 select * into f from iv;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,dados,saldo_referencia)
  values(f.company,f.dono,'boleto','digimais','Ana','00000000191','71999990000','{"email":"ana@iv.invalid"}',5357.55) returning id into f.p1;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,dados)
  values(f.company,f.dono,'boleto','digimais','Bia','00000000272','71999990001','{"email":"bia@iv.invalid"}') returning id into f.p2;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_ia_boleto_config('{"ativo":true,"prompt":"Você pede o boleto."}');

 -- Valor e vencimento válidos: ficam no resultado, como no atendimento manual.
 job:=public.ia_boleto_proximo(seg);
 if job->'pedido'->>'id'<>f.p1::text then raise exception 'pedido errado: %',job;end if;
 if not public.ia_boleto_registrar((job->>'conversa_id')::uuid,'boleto_enviado','[]','Vence 17/12.',null,
   jsonb_build_object('valor',5398.7,'vencimento',current_date+3)) then raise exception 'não gravou';end if;
 select resultado into r from public.pedidos where id=f.p1;
 if (select status from public.pedidos where id=f.p1)<>'emitido' or r->>'via'<>'ia' or r->>'enviado_para'<>'ana@iv.invalid'
  or (r->>'valor')::numeric<>5398.70 or (r->>'vencimento')::date<>current_date+3 then raise exception 'resultado errado: %',r;end if;

 -- Valor e vencimento inválidos ficam de fora; o boleto é confirmado do mesmo jeito.
 job:=public.ia_boleto_proximo(seg);
 perform public.ia_boleto_registrar((job->>'conversa_id')::uuid,'boleto_enviado','[]',null,null,'{"valor":"abc","vencimento":"1999-01-01"}');
 select resultado into r from public.pedidos where id=f.p2;
 if (select status from public.pedidos where id=f.p2)<>'emitido' or r ? 'valor' or r ? 'vencimento' then raise exception 'aceitou inválido: %',r;end if;
end $$;
do $$ begin
 if has_function_privilege('authenticated','public.ia_boleto_registrar(uuid,text,jsonb,text,text,jsonb)','execute')
  or has_function_privilege('anon','public.ia_boleto_registrar(uuid,text,jsonb,text,text,jsonb)','execute') then raise exception 'função do robô exposta';end if;
end $$;
rollback;
