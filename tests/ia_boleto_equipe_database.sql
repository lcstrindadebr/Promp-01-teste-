-- Atendimento: dados adicionais do cliente; IA do boleto: a equipe assume a conversa com o Digi+.
begin;
create temporary table eq as select gen_random_uuid() adm,gen_random_uuid() adm2,gen_random_uuid() dono,null::uuid company,null::uuid p1,null::uuid p2,null::uuid p3;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@eq.invalid' from eq,unnest(array[adm,adm2,dono]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select adm,'admin','Lucas',adm::text||'@eq.invalid' from eq
 union all select adm2,'admin','Paula',adm2::text||'@eq.invalid' from eq
 union all select dono,'partner','P',dono::text||'@eq.invalid' from eq;
insert into apoiarcred_private.platform_admins(user_id) select adm from eq union all select adm2 from eq on conflict do nothing;
update eq set company=apoiarcred_private.user_tenant(dono);
do $$ declare f eq; p public.pedidos; job jsonb; casos jsonb; conv uuid; r jsonb; c jsonb; sab timestamptz='2026-12-12 14:00:00-03'; begin
 select * into f from eq;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,dados)
  values(f.company,f.dono,'boleto','digimais','Ana','00000000191','71999990000','{"email":"ana@eq.invalid"}') returning id into f.p1;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone)
  values(f.company,f.dono,'boleto','digimais','Bia','00000000272','71999990001') returning id into f.p2;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,convenio,valor_parcela)
  values(f.company,f.dono,'saldo','master','Caio','00000000353','Prefeitura',200) returning id into f.p3;

 -- 1. Dados adicionais: o parceiro não altera; a equipe acrescenta, limpa e valida.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 begin perform public.atendimento_adicionais(f.p1,'{"nome_mae":"X"}');raise exception 'parceiro acrescentou';exception when insufficient_privilege then null;end;
 begin perform public.admin_ia_boleto_assumir(gen_random_uuid());raise exception 'parceiro assumiu';exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 p:=public.atendimento_adicionais(f.p1,'{"nome_mae":"  Maria   da Silva ","nome_pai":"","email_2":"ana2@eq.invalid","telefone_2":"(71) 98888-7777","endereco_2":"Rua B, 2 - Salvador/BA"}');
 if p.adicionais<>'{"nome_mae":"Maria da Silva","email_2":"ana2@eq.invalid","telefone_2":"71988887777","endereco_2":"Rua B, 2 - Salvador/BA"}'::jsonb then
  raise exception 'adicionais errados: %',p.adicionais;end if;
 -- Saldo também aceita (qualquer pedido aberto).
 p:=public.atendimento_adicionais(f.p3,'{"informacoes_adicionais":"Cliente pediu contato à tarde."}');
 if p.adicionais->>'informacoes_adicionais'<>'Cliente pediu contato à tarde.' then raise exception 'saldo sem adicionais';end if;
 begin perform public.atendimento_adicionais(f.p1,'{"cpf_mae":"1"}');raise exception 'aceitou campo desconhecido';exception when invalid_parameter_value then null;end;
 begin perform public.atendimento_adicionais(f.p1,'{"email_2":"sem-arroba"}');raise exception 'aceitou e-mail inválido';exception when invalid_parameter_value then null;end;
 begin perform public.atendimento_adicionais(f.p1,'{"telefone_2":"1234"}');raise exception 'aceitou telefone curto';exception when invalid_parameter_value then null;end;
 begin perform public.atendimento_adicionais(f.p1,'{"nome_mae":3}');raise exception 'aceitou número';exception when invalid_parameter_value then null;end;
 begin perform public.atendimento_adicionais(f.p1,jsonb_build_object('nome_pai',repeat('a',161)));raise exception 'aceitou nome longo';exception when invalid_parameter_value then null;end;
 update public.pedidos set status='emitido' where id=f.p2;
 begin perform public.atendimento_adicionais(f.p2,'{"nome_mae":"X"}');raise exception 'alterou pedido respondido';exception when invalid_parameter_value then null;end;
 update public.pedidos set status='aguardando' where id=f.p2;
 -- Listagem do Atendimento e casos da IA trazem os adicionais.
 if not exists(select 1 from jsonb_array_elements(public.atendimento_listar(true)) x where x->>'id'=f.p1::text and x->'adicionais'->>'nome_mae'='Maria da Silva') then
  raise exception 'listagem sem adicionais';end if;
 casos:=public.admin_ia_boleto_casos();
 if not exists(select 1 from jsonb_array_elements(casos->'casos') x where x->>'id'=f.p1::text and x->'adicionais'->>'email_2'='ana2@eq.invalid') then
  raise exception 'casos sem adicionais';end if;

 -- 2. Equipe assume a conversa real.
 conv:=public.admin_ia_boleto_validar(f.p1,'Prompt {{nome_mae}}');
 begin perform public.admin_ia_boleto_assumir(conv);raise exception 'assumiu na fila';exception when invalid_parameter_value then null;end;
 job:=public.ia_boleto_proximo(sab);
 if job->'pedido'->'adicionais'->>'nome_mae'<>'Maria da Silva' then raise exception 'job sem adicionais: %',job;end if;
 c:=public.ia_boleto_controle(conv);
 if not (c->>'aberta')::boolean or (c->>'equipe')::boolean or jsonb_array_length(c->'saida')<>0 then raise exception 'controle inicial errado: %',c;end if;
 begin perform public.admin_ia_boleto_enviar(conv,'Oi');raise exception 'escreveu sem assumir';exception when invalid_parameter_value then null;end;
 begin perform public.admin_ia_boleto_finalizar(conv,'boleto_enviado');raise exception 'finalizou sem assumir';exception when invalid_parameter_value then null;end;
 r:=public.admin_ia_boleto_assumir(conv);
 if not (r->>'equipe')::boolean or r->>'equipe_nome'<>'Lucas' or not (r->>'equipe_eu')::boolean then raise exception 'assumir errado: %',r;end if;
 begin perform public.admin_ia_boleto_enviar(conv,'   ');raise exception 'enviou vazio';exception when invalid_parameter_value then null;end;
 r:=public.admin_ia_boleto_enviar(conv,'  O nome da mãe é Maria da Silva. ');
 r:=public.admin_ia_boleto_enviar(conv,'Pode enviar o boleto?');
 if jsonb_array_length(r->'pendentes')<>2 or r->'pendentes'->0->>'texto'<>'O nome da mãe é Maria da Silva.' or r->'pendentes'->0->>'por'<>'Lucas' then
  raise exception 'pendentes errados: %',r;end if;
 -- Outra pessoa da equipe vê quem assumiu (não é ela).
 perform set_config('request.jwt.claim.sub',f.adm2::text,true);
 r:=public.admin_ia_boleto_acompanhar(conv);
 if (r->>'equipe_eu')::boolean or r->>'equipe_nome'<>'Lucas' then raise exception 'acompanhar de outra pessoa errado: %',r;end if;
 if not exists(select 1 from jsonb_array_elements(public.admin_ia_boleto_conversas(5)) x where x->>'id'=conv::text and (x->>'equipe')::boolean) then
  raise exception 'histórico não mostra a equipe';end if;
 -- O robô pega as mensagens uma vez só, com os adicionais atuais.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.atendimento_adicionais(f.p1,'{"nome_mae":"Maria da Silva","nome_pai":"João"}');
 c:=public.ia_boleto_controle(conv);
 if not (c->>'equipe')::boolean or jsonb_array_length(c->'saida')<>2 or c->'adicionais'->>'nome_pai'<>'João' or c->>'equipe_nome'<>'Lucas' then
  raise exception 'controle com equipe errado: %',c;end if;
 if jsonb_array_length(public.ia_boleto_controle(conv)->'saida')<>0 then raise exception 'entregou a mesma mensagem duas vezes';end if;
 -- Limite de mensagens esperando o robô.
 for i in 1..10 loop perform public.admin_ia_boleto_enviar(conv,'m'||i);end loop;
 begin perform public.admin_ia_boleto_enviar(conv,'m11');raise exception 'passou de 10 pendentes';exception when invalid_parameter_value then null;end;
 -- Devolver para a IA descarta o que não foi enviado.
 r:=public.admin_ia_boleto_assumir(conv,false);
 if (r->>'equipe')::boolean or jsonb_array_length(r->'pendentes')<>0 then raise exception 'devolver errado: %',r;end if;
 if (public.ia_boleto_controle(conv)->>'equipe')::boolean then raise exception 'robô ainda vê equipe';end if;
 -- Assume de novo e confirma o boleto: pedido emitido pela equipe; o robô vê a conversa fechada.
 perform public.admin_ia_boleto_assumir(conv);
 perform public.ia_boleto_registrar(conv,'em_andamento','[{"de":"atendente","texto":"Enviado!"}]');
 r:=public.admin_ia_boleto_finalizar(conv,'boleto_enviado');
 if r->>'situacao'<>'boleto_enviado' or r->'mensagens'->-1->>'texto' not like 'Lucas confirmou o boleto%' or r->'mensagens'->0->>'texto'<>'Enviado!' then
  raise exception 'finalizar errado: %',r;end if;
 select * into p from public.pedidos where id=f.p1;
 if p.status<>'emitido' or p.resultado->>'via'<>'equipe' or p.resposta not like 'Boleto solicitado ao Digi+ pela equipe (Lucas)%' then
  raise exception 'pedido não emitido pela equipe: % % %',p.status,p.resultado,p.resposta;end if;
 if (public.ia_boleto_controle(conv)->>'aberta')::boolean then raise exception 'robô vê conversa finalizada aberta';end if;
 if public.ia_boleto_registrar(conv,'em_andamento','[]') then raise exception 'robô gravou depois do fim';end if;
 begin perform public.admin_ia_boleto_enviar(conv,'Oi');raise exception 'escreveu na conversa encerrada';exception when invalid_parameter_value then null;end;
 begin perform public.admin_ia_boleto_assumir(conv);raise exception 'assumiu conversa encerrada';exception when invalid_parameter_value then null;end;

 -- Encerrar e devolver à equipe: pedido volta para a fila do Atendimento.
 conv:=public.admin_ia_boleto_validar(f.p2,'Teste');
 job:=public.ia_boleto_proximo(sab);
 perform public.admin_ia_boleto_assumir(conv);
 begin perform public.admin_ia_boleto_finalizar(conv,'falhou');raise exception 'aceitou desfecho inválido';exception when invalid_parameter_value then null;end;
 r:=public.admin_ia_boleto_finalizar(conv,'encaminhar_humano','Atendente pediu documento.');
 select * into p from public.pedidos where id=f.p2;
 if r->>'situacao'<>'encaminhar_humano' or p.status<>'aguardando' or p.observacao not like '%Atendente pediu documento.%' then
  raise exception 'devolver à equipe errado: % %',r,p;end if;
end $$;
do $$ begin
 if has_function_privilege('authenticated','public.ia_boleto_controle(uuid)','execute') then raise exception 'usuário lê controle do robô';end if;
 if has_function_privilege('anon','public.admin_ia_boleto_enviar(uuid,text)','execute') then raise exception 'anon envia';end if;
 if has_function_privilege('anon','public.atendimento_adicionais(uuid,jsonb)','execute') then raise exception 'anon acrescenta';end if;
end $$;
rollback;
