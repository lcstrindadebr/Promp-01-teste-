-- Pedidos atendidos por uma pessoa: saldo no Master e boleto depois do saldo (Digi+ e Master).
begin;
create temporary table at as select gen_random_uuid() owner,gen_random_uuid() colega,gen_random_uuid() outro,
 gen_random_uuid() admin,gen_random_uuid() lot,null::uuid job,null::uuid master,null::uuid boleto;
grant select,update on at to authenticated;
insert into auth.users(id,aud,role,email) select u,'authenticated','authenticated',u::text||'@at.invalid' from at,unnest(array[owner,colega,outro,admin]) u;
insert into apoiarcred_private.user_profiles(user_id,role,name,email)
 select u,'partner','P',u::text||'@at.invalid' from at,unnest(array[owner,colega,outro]) u
 union all select admin,'admin','Equipe',admin::text||'@at.invalid' from at;
-- O colega entra na empresa do dono como operador (vê só o que criou).
do $$ declare f at; company uuid; role uuid; begin
 select * into f from at;
 company:=apoiarcred_private.user_tenant(f.owner);
 delete from apoiarcred_private.tenant_members where user_id=f.colega;
 select id into role from apoiarcred_private.tenant_roles where tenant_id=company and code='operador';
 insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email) values(company,f.colega,role,'Colega','c@at.invalid');
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
  select company,k from unnest(array['consulta.digimais.individual','consulta.master.individual','boleto.solicitar']) k on conflict do nothing;
 insert into apoiarcred_private.role_permissions(role_id,permission_key)
  select r.id,k from apoiarcred_private.tenant_roles r,unnest(array['consulta.digimais.individual','consulta.master.individual','boleto.solicitar']) k
  where r.tenant_id=company and r.code in ('administrador','operador') on conflict do nothing;
end $$;

-- O Master aparece no módulo de saldo para quem tem a permissão.
do $$ declare f at; mods jsonb; begin
 select * into f from at;
 mods:=apoiarcred_private.modules_for(f.colega);
 if not exists(select 1 from jsonb_array_elements(mods) m,jsonb_array_elements(m->'provedores') p
  where m->>'id'='saldo' and p->>'id'='master' and (p->>'individual')::boolean and not (p->>'lote')::boolean)
 then raise exception 'Master não aparece no saldo: %',mods;end if;
 if not apoiarcred_private.configured_permission(f.colega,'boleto.solicitar') then raise exception 'Operador sem boleto';end if;
end $$;

-- Uma consulta Digi+ com saldo e outra sem saldo, do colega.
alter table public.consulta_jobs disable trigger guard_partner_job;
alter table public.consulta_lotes disable trigger guard_partner_lot;
insert into public.consulta_lotes(id,user_id,nome,tipo) select lot,colega,'Individual','individual' from at;
with j as (insert into public.consulta_jobs(lote_id,user_id,nome,cpf,telefone,status,saldo_liquidacao,valor_parcela,consultado_em)
 select lot,colega,'Maria','00000000191','11999999999','concluida',12345.67,456.78,now() from at returning id)
update at set job=(select id from j);
insert into public.consulta_jobs(lote_id,user_id,nome,cpf,telefone,status,saldo_liquidacao,consultado_em)
 select lot,colega,'João','00000000272','11999999999','saldo_indisponivel',0,now() from at;

set local role authenticated;
do $$ declare f at; p public.pedidos; begin
 select * into f from at;
 perform set_config('request.jwt.claim.sub',f.colega::text,true);
 -- Master exige convênio e parcela.
 begin perform public.pedido_saldo_master('Ana','00000000353','',300);raise exception 'Sem convênio passou';
 exception when invalid_parameter_value then null;end;
 begin perform public.pedido_saldo_master('Ana','00000000353','INSS',0);raise exception 'Sem parcela passou';
 exception when invalid_parameter_value then null;end;
 p:=public.pedido_saldo_master('Ana','353','Governo da Bahia',321.5,'(71) 98888-7777','Cliente quer quitar');
 if p.cpf<>'00000000353' or p.status<>'aguardando' or p.convenio<>'Governo da Bahia' or p.valor_parcela<>321.50 or p.telefone<>'71988887777'
 then raise exception 'Pedido Master errado: %',to_jsonb(p);end if;
 update at set master=p.id;
 begin perform public.pedido_saldo_master('Ana','00000000353','Governo da Bahia',321.5);raise exception 'Pedido repetido passou';
 exception when unique_violation then null;end;
 -- Boleto do Digi+: só para consulta com saldo, uma vez.
 begin perform public.pedido_boleto(p_consulta=>(select id from public.consulta_jobs where cpf='00000000272' and user_id=f.colega));
  raise exception 'Boleto sem saldo passou';
 exception when invalid_parameter_value then null;end;
 p:=public.pedido_boleto(p_consulta=>f.job,p_produto=>'cartao_consignado',p_dados=>'{"nome":"Ana Souza","convenio":"Governo da Bahia","data_nascimento":"1970-05-10","telefone":"71988887777","email":"ana@exemplo.com","cep":"40000-000","logradouro":"Rua A","numero":"10","bairro":"Centro","cidade":"Salvador","uf":"ba","valor_parcela":"350,00"}');
 if p.modulo<>'boleto' or p.provedor<>'digimais' or p.saldo_referencia<>12345.67 or p.cpf<>'00000000191' then raise exception 'Boleto Digi+ errado: %',to_jsonb(p);end if;
 update at set boleto=p.id;
 begin perform public.pedido_boleto(p_consulta=>f.job);raise exception 'Boleto repetido passou';
 exception when unique_violation then null;end;
 -- Boleto do Master só depois do saldo encontrado.
 begin perform public.pedido_boleto(p_pedido=>(select master from at));raise exception 'Boleto antes do saldo passou';
 exception when invalid_parameter_value then null;end;
 -- O usuário não atende.
 begin perform public.atendimento_listar();raise exception 'Usuário viu a fila de atendimento';
 exception when insufficient_privilege then null;end;
 if (select count(*) from public.pedidos)<>2 then raise exception 'Colega deveria ver os 2 pedidos';end if;
 -- Outra empresa não vê nem usa a consulta.
 perform set_config('request.jwt.claim.sub',f.outro::text,true);
 if exists(select 1 from public.pedidos) then raise exception 'Outra empresa vê pedidos';end if;
 begin perform public.pedido_boleto(p_consulta=>f.job);raise exception 'Outra empresa pediu boleto';
 exception when insufficient_privilege or no_data_found then null;end;
end $$;

-- Equipe ApoiarCred atende.
do $$ declare f at; p public.pedidos; fila jsonb; begin
 select * into f from at;
 perform set_config('request.jwt.claim.sub',f.admin::text,true);
 fila:=public.atendimento_listar();
 if jsonb_array_length(fila)<2 or not exists(select 1 from jsonb_array_elements(fila) x where x->>'id'=f.master::text and x->>'empresa' is not null)
 then raise exception 'Fila errada: %',fila;end if;
 p:=public.atendimento_assumir(f.master);
 if p.status<>'processando' or p.atendente_id<>f.admin then raise exception 'Assumir errado: %',to_jsonb(p);end if;
 begin perform public.atendimento_responder(f.master,'concluida','{"valor_parcela":"321.5"}');raise exception 'Concluída sem saldo passou';
 exception when invalid_parameter_value then null;end;
 begin perform public.atendimento_responder(f.master,'processando');raise exception 'Resultado não final passou';
 exception when invalid_parameter_value then null;end;
 begin perform public.atendimento_responder(f.master,'concluida','{"saldo_liquidacao":"8000.4"}');raise exception 'Master sem as caixas passou';
 exception when invalid_parameter_value then null;end;
 p:=public.atendimento_responder(f.master,'concluida','{"saldo_liquidacao":"8000.4","total_parcelas":"72","lixo":"x","fatura_enquadrada":false,"saldo_credor":true}','Saldo confirmado no Master');
 if p.resultado<>'{"saldo_liquidacao":8000.40,"valor_parcela":321.50,"total_parcelas":72,"fatura_enquadrada":false,"saldo_credor":true}'::jsonb or p.respondido_em is null
 then raise exception 'Resposta Master errada: %',p.resultado;end if;
 begin perform public.atendimento_responder(f.master,'erro');raise exception 'Responder de novo passou';
 exception when invalid_parameter_value then null;end;
 -- Boleto Digi+: linha digitável, valor e vencimento obrigatórios.
 begin perform public.atendimento_responder(f.boleto,'emitido','{"valor":"12345.67","vencimento":"2026-12-20"}');raise exception 'Boleto sem linha passou';
 exception when invalid_parameter_value then null;end;
 p:=public.atendimento_responder(f.boleto,'emitido','{"linha_digitavel":"23793.38128 60000.000003 00000.000400 1 84340000012345","valor":"12345.67","vencimento":"2026-12-20","link":"javascript:alert(1)"}');
 if p.status<>'emitido' or p.resultado->>'linha_digitavel'<>'23793381286000000000300000000400184340000012345' or p.resultado ? 'link'
 then raise exception 'Boleto emitido errado: %',p.resultado;end if;
end $$;

-- Depois do saldo no Master, o boleto pode ser pedido; cancelar só enquanto está na fila.
do $$ declare f at; p public.pedidos; begin
 select * into f from at;
 perform set_config('request.jwt.claim.sub',f.colega::text,true);
 p:=public.pedido_boleto(p_pedido=>f.master,p_observacao=>'Enviar ao cliente',p_produto=>'cartao_beneficio');
 if p.provedor<>'master' or p.saldo_referencia<>8000.40 or p.convenio<>'Governo da Bahia' or p.valor_parcela<>321.50
 then raise exception 'Boleto Master errado: %',to_jsonb(p);end if;
 perform public.pedido_cancelar(p.id);
 if exists(select 1 from public.pedidos where id=p.id) then raise exception 'Cancelamento falhou';end if;
 begin perform public.pedido_cancelar(f.boleto);raise exception 'Cancelou boleto já emitido';
 exception when invalid_parameter_value then null;end;
 -- O dono (administrador da empresa) vê os pedidos do colega.
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 if (select count(*) from public.pedidos)<>2 then raise exception 'Administrador da empresa deveria ver os pedidos';end if;
 -- Ninguém grava direto na tabela.
 begin insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(gen_random_uuid(),f.owner,'boleto','digimais','X','00000000191');
  raise exception 'Insert direto passou';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
-- Status fora do catálogo do módulo é recusado.
do $$ begin
 begin update public.pedidos set status='emitido' where modulo='saldo';raise exception 'Status inválido passou';
 exception when check_violation then null;end;
end $$;
rollback;
