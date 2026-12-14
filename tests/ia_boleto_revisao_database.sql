-- IA do boleto: revisão automática (e-mail incorreto…), correção do cliente e nova tentativa da IA.
begin;
create temporary table ir as select gen_random_uuid() adm,gen_random_uuid() dono,null::uuid company,null::uuid p1,null::uuid p2;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@ir.invalid' from ir,unnest(array[adm,dono]) x;
insert into apoiarcred_private.platform_admins(user_id) select adm from ir;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@ir.invalid' from ir;
update ir set company=apoiarcred_private.user_tenant(dono);
do $$ declare f ir; job jsonb; conv uuid; pend jsonb; seg timestamptz='2026-12-07 14:00:00-03'; begin
 select * into f from ir;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,dados)
  values(f.company,f.dono,'boleto','digimais','Ana','00000000191','71999990000','{"email":"errado@ir.invalid"}') returning id into f.p1;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone)
  values(f.company,f.dono,'boleto','digimais','Bia','00000000272','71999990001') returning id into f.p2;

 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_ia_boleto_config('{"ativo":true,"prompt":"Peça o boleto."}');
 job:=public.ia_boleto_proximo(seg);conv:=(job->>'conversa_id')::uuid;
 if job->'pedido'->>'id'<>f.p1::text then raise exception 'pedido errado';end if;

 -- A IA identifica: e-mail não confere → revisão no pedido, pedido continua aberto sem atendente.
 if not public.ia_boleto_registrar(conv,'revisao','[]','O atendente disse que o e-mail não confere e não temos outro.','email') then raise exception 'não gravou revisão';end if;
 if (select status||'|'||revisao_motivo||'|'||coalesce(atendente_id::text,'-') from public.pedidos where id=f.p1)<>'solicitado|email|-' then
  raise exception 'revisão não marcada: %',(select row_to_json(p) from public.pedidos p where id=f.p1);end if;
 if (select motivo from public.ia_boleto_conversas where id=conv)<>'email' then raise exception 'motivo não gravado na conversa';end if;
 if (select revisao_detalhe from public.pedidos where id=f.p1) not like 'O atendente disse%' then raise exception 'detalhe errado';end if;

 -- O cliente vê o aviso; a IA não pega de novo antes da correção (vai para o segundo pedido).
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 pend:=public.pedidos_revisao_pendentes();
 if not exists(select 1 from jsonb_array_elements(pend) e where e->>'id'=f.p1::text and e->>'motivo'='email') then raise exception 'cliente não foi avisado: %',pend;end if;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 job:=public.ia_boleto_proximo(seg);
 if job->'pedido'->>'id'<>f.p2::text then raise exception 'pegou o pedido em revisão: %',job;end if;
 perform public.ia_boleto_registrar((job->>'conversa_id')::uuid,'revisao','[]',null,'xyz');
 if (select revisao_motivo||'|'||revisao_detalhe from public.pedidos where id=f.p2)<>'outro|O Digi+ não aceitou os dados do cliente. Confira a proposta.' then
  raise exception 'motivo desconhecido não virou outro';end if;
 if public.ia_boleto_proximo(seg) is not null then raise exception 'pegou pedido sem correção';end if;

 -- Cliente corrige o e-mail → a IA tenta de novo, com o e-mail novo.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 perform public.pedido_revisao_responder(f.p1,null,'{"email":"certo@ir.invalid"}');
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 job:=public.ia_boleto_proximo(seg);
 if job->'pedido'->>'id'<>f.p1::text or job->'pedido'->>'email'<>'certo@ir.invalid' then raise exception 'IA não tentou de novo: %',job;end if;
 if public.ia_boleto_proximo(seg) is not null then raise exception 'pegou o mesmo pedido duas vezes';end if;
 perform public.ia_boleto_registrar((job->>'conversa_id')::uuid,'boleto_enviado','[]','ok');
 if (select status from public.pedidos where id=f.p1)<>'emitido' then raise exception 'segunda tentativa não emitiu';end if;

 -- Atendente também pode marcar e-mail incorreto.
 perform public.atendimento_pedir_revisao(f.p2,'email','Confira o e-mail.');
 if (select revisao_motivo from public.pedidos where id=f.p2)<>'email' then raise exception 'atendente não marcou e-mail';end if;
 if public.admin_ia_boleto_conversas(10)->0->>'motivo' is null and public.admin_ia_boleto_conversas(10)->1->>'motivo' is null then raise exception 'histórico sem motivo';end if;
end $$;
do $$ begin
 if has_function_privilege('authenticated','public.ia_boleto_registrar(uuid,text,jsonb,text,text,jsonb)','execute') then raise exception 'registrar exposto';end if;
end $$;
rollback;
