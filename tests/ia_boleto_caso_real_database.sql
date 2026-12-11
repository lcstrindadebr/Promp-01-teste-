-- IA do boleto: conversas simultâneas, espera pelo atendente e validação com caso real.
begin;
create temporary table ic as select gen_random_uuid() adm,gen_random_uuid() dono,null::uuid company,null::uuid p1,null::uuid p2,null::uuid p3;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@ic.invalid' from ic,unnest(array[adm,dono]) x;
insert into apoiarcred_private.platform_admins(user_id) select adm from ic;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@ic.invalid' from ic;
update ic set company=apoiarcred_private.user_tenant(dono);
do $$ declare f ic; cfg jsonb; job jsonb; casos jsonb; conv uuid; r jsonb; seg timestamptz='2026-12-07 14:00:00-03'; sab timestamptz='2026-12-12 14:00:00-03'; begin
 select * into f from ic;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,dados)
  values(f.company,f.dono,'boleto','digimais','Ana','00000000191','71999990000','{"email":"ana@ic.invalid","data_nascimento":"1980-05-31","cep":"40000000","cidade":"Salvador"}') returning id into f.p1;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone)
  values(f.company,f.dono,'boleto','digimais','Bia','00000000272','71999990001') returning id into f.p2;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone)
  values(f.company,f.dono,'boleto','digimais','Caio','00000000353','71999990002') returning id into f.p3;

 -- Parceiro não usa a validação.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 begin perform public.admin_ia_boleto_casos();raise exception 'parceiro listou casos';exception when insufficient_privilege then null;end;
 begin perform public.admin_ia_boleto_validar(f.p1,'Oi');raise exception 'parceiro validou';exception when insufficient_privilege then null;end;
 begin perform public.admin_ia_boleto_acompanhar(f.p1);raise exception 'parceiro acompanhou';exception when insufficient_privilege then null;end;
 begin perform public.admin_ia_boleto_cancelar(f.p1);raise exception 'parceiro cancelou';exception when insufficient_privilege then null;end;

 -- Padrões: 9 simultâneas, 90 minutos; limites validados.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 cfg:=public.admin_ia_boleto_config(null);
 if (cfg->>'simultaneas')::int<>9 or (cfg->>'espera_atendente_min')::int<>90 then raise exception 'padrões errados: %',cfg;end if;
 begin perform public.admin_ia_boleto_config('{"simultaneas":10}');raise exception 'aceitou 10 simultâneas';exception when invalid_parameter_value then null;end;
 begin perform public.admin_ia_boleto_config('{"espera_atendente_min":181}');raise exception 'aceitou 181 min';exception when invalid_parameter_value then null;end;

 -- Casos: os três pedidos Digi+ aguardando, com dados das variáveis.
 casos:=public.admin_ia_boleto_casos();
 if jsonb_array_length(casos->'casos')<3 or casos->>'teste' is not null then raise exception 'casos errados: %',casos;end if;
 if not exists(select 1 from jsonb_array_elements(casos->'casos') c where c->>'id'=f.p1::text and c->>'data_nascimento'='1980-05-31' and c->>'email'='ana@ic.invalid' and c->'dados'->>'cep'='40000000') then
  raise exception 'caso sem variáveis';end if;
 begin perform public.admin_ia_boleto_validar(f.p1,'   ');raise exception 'validou sem prompt';exception when invalid_parameter_value then null;end;

 -- Teste com IA desligada e no sábado: o robô pega mesmo assim, com o prompt do teste.
 conv:=public.admin_ia_boleto_validar(f.p1,'Prompt do teste {{nome}}');
 if (select status from public.pedidos where id=f.p1)<>'solicitado' then raise exception 'pedido do teste não ficou solicitado';end if;
 begin perform public.admin_ia_boleto_validar(f.p2,'Outro');raise exception 'dois testes ao mesmo tempo';exception when invalid_parameter_value then null;end;
 if (public.admin_ia_boleto_casos()->>'teste')::uuid<>conv then raise exception 'teste ativo não aparece';end if;
 if public.admin_ia_boleto_acompanhar(conv)->>'situacao'<>'na_fila' then raise exception 'teste não ficou na fila';end if;
 job:=public.ia_boleto_proximo(sab);
 if (job->>'conversa_id')::uuid<>conv or job->>'prompt'<>'Prompt do teste {{nome}}' or not (job->>'teste')::boolean
    or (job->>'espera_atendente')::int<>5400 or job->'pedido'->>'id'<>f.p1::text then raise exception 'job do teste errado: %',job;end if;
 if public.ia_boleto_proximo(sab) is not null then raise exception 'pegou fila com IA desligada';end if;
 -- Robô grava o andamento; a equipe acompanha; o desfecho mexe no pedido real.
 perform public.ia_boleto_registrar(conv,'em_andamento','[{"de":"atendente","texto":"Olá"}]');
 r:=public.admin_ia_boleto_acompanhar(conv);
 if r->>'situacao'<>'em_andamento' or r->'mensagens'->0->>'texto'<>'Olá' or r->>'nome'<>'Ana' then raise exception 'acompanhar errado: %',r;end if;
 -- Cancelar: pedido volta, o robô não grava mais.
 if not public.admin_ia_boleto_cancelar(conv) then raise exception 'não cancelou';end if;
 if (select status from public.pedidos where id=f.p1)<>'aguardando' then raise exception 'pedido não voltou após cancelar';end if;
 if public.ia_boleto_registrar(conv,'em_andamento','[]') then raise exception 'robô gravou conversa cancelada';end if;
 if public.admin_ia_boleto_cancelar(conv) then raise exception 'cancelou duas vezes';end if;

 -- Teste até o fim: boleto enviado emite o pedido.
 conv:=public.admin_ia_boleto_validar(f.p2,'Teste 2');
 job:=public.ia_boleto_proximo(sab);
 perform public.ia_boleto_registrar(conv,'boleto_enviado','[]','ok');
 if (select status from public.pedidos where id=f.p2)<>'emitido' then raise exception 'teste não emitiu';end if;

 -- Limite de simultâneas: com 1, a segunda conversa espera.
 perform public.admin_ia_boleto_config('{"simultaneas":1,"ativo":true,"prompt":"Prompt da fila"}');
 job:=public.ia_boleto_proximo(seg);
 if job->'pedido'->>'id'<>f.p3::text or (job->>'teste')::boolean or job->>'prompt'<>'Prompt da fila' then raise exception 'fila errada: %',job;end if;
 update public.pedidos set status='aguardando' where id=f.p1;
 delete from public.ia_boleto_conversas where pedido_id=f.p1;
 if public.ia_boleto_proximo(seg) is not null then raise exception 'passou do limite de simultâneas';end if;
 -- Sem sinal há 10 minutos: falhou e libera a vaga.
 update public.ia_boleto_conversas set atualizado_em=now()-interval '11 minutes' where id=(job->>'conversa_id')::uuid;
 job:=public.ia_boleto_proximo(seg);
 if job->'pedido'->>'id'<>f.p1::text then raise exception 'vaga não liberou: %',job;end if;
 if (select status from public.pedidos where id=f.p3)<>'aguardando' then raise exception 'pedido parado não voltou';end if;
end $$;
do $$ begin
 if has_function_privilege('anon','public.admin_ia_boleto_validar(uuid,text)','execute') then raise exception 'anon valida';end if;
end $$;
rollback;
