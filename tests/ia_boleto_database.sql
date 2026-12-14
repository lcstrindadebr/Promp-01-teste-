-- IA do boleto Digi+: só a equipe configura; a fila da IA respeita ativo e horário; o desfecho volta ao pedido.
begin;
create temporary table ib as select gen_random_uuid() adm,gen_random_uuid() dono,null::uuid company,null::uuid p1,null::uuid p2,null::uuid p3;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@ib.invalid' from ib,unnest(array[adm,dono]) x;
insert into apoiarcred_private.platform_admins(user_id) select adm from ib;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@ib.invalid' from ib;
update ib set company=apoiarcred_private.user_tenant(dono);
do $$ declare f ib; cfg jsonb; job jsonb; ok boolean; seg timestamptz='2026-12-07 14:00:00-03'; sab timestamptz='2026-12-12 14:00:00-03'; begin
 select * into f from ib;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,dados)
  values(f.company,f.dono,'boleto','digimais','Ana','00000000191','71999990000','{"email":"ana@ib.invalid"}') returning id into f.p1;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone)
  values(f.company,f.dono,'boleto','digimais','Bia','00000000272','71999990001') returning id into f.p2;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone)
  values(f.company,f.dono,'boleto','master','Caio','00000000353','71999990002') returning id into f.p3;
 update ib set p1=f.p1,p2=f.p2,p3=f.p3;

 -- Parceiro não lê nem altera a configuração.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 begin perform public.admin_ia_boleto_config(null);raise exception 'parceiro leu a configuração';
 exception when insufficient_privilege then null;end;
 begin perform public.admin_ia_boleto_conversas(10);raise exception 'parceiro leu as conversas';
 exception when insufficient_privilege then null;end;

 -- Equipe: desativada por padrão; não ativa sem prompt; salva.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 cfg:=public.admin_ia_boleto_config(null);
 if (cfg->>'ativo')::boolean then raise exception 'IA começou ativa';end if;
 if public.ia_boleto_proximo(seg) is not null then raise exception 'IA inativa pegou pedido';end if;
 begin perform public.admin_ia_boleto_config('{"ativo":true,"prompt":""}');raise exception 'ativou sem prompt';
 exception when invalid_parameter_value then null;end;
 begin perform public.admin_ia_boleto_config('{"opcao_atendente":"(("}');raise exception 'aceitou expressão inválida';
 exception when invalid_parameter_value then null;end;
 begin perform public.admin_ia_boleto_config('{"ativo":true,"prompt":"   "}');raise exception 'ativou com prompt em branco';
 exception when invalid_parameter_value then null;end;
 -- Prompt curto é aceito: o sistema não impõe nada ao prompt.
 cfg:=public.admin_ia_boleto_config('{"ativo":true,"prompt":"Oi {{nome}}","max_turnos":12}');
 cfg:=public.admin_ia_boleto_config('{"ativo":true,"prompt":"Você pede a segunda via do boleto ao atendente.","max_turnos":12}');
 if not (cfg->>'ativo')::boolean or (cfg->>'max_turnos')::int<>12 or (cfg->>'fila')::int<2 then raise exception 'config não salvou: %',cfg;end if;

 -- Fora do horário (sábado / 20h) não pega pedido.
 if public.ia_boleto_proximo(sab) is not null then raise exception 'pegou no sábado';end if;
 if public.ia_boleto_proximo('2026-12-07 20:00:00-03') is not null then raise exception 'pegou às 20h';end if;

 -- No horário: o mais antigo do Digi+; nunca o Master.
 job:=public.ia_boleto_proximo(seg);
 if job->'pedido'->>'id'<>f.p1::text or job->'pedido'->>'email'<>'ana@ib.invalid' or job->>'prompt' not like 'Você pede%' then raise exception 'pedido errado: %',job;end if;
 if (select status from public.pedidos where id=f.p1)<>'solicitado' then raise exception 'pedido não ficou solicitado';end if;
 ok:=public.ia_boleto_registrar((job->>'conversa_id')::uuid,'em_andamento','[{"de":"atendente","texto":"Olá"}]');
 if not ok then raise exception 'andamento não gravou';end if;
 ok:=public.ia_boleto_registrar((job->>'conversa_id')::uuid,'boleto_enviado','[{"de":"atendente","texto":"Enviado"}]','Vencimento 15/12.');
 if (select status||'|'||(resultado->>'via')||'|'||(resultado->>'enviado_para') from public.pedidos where id=f.p1)<>'emitido|ia|ana@ib.invalid' then
  raise exception 'boleto não emitido: %',(select row_to_json(p) from public.pedidos p where id=f.p1);end if;
 if public.ia_boleto_registrar((job->>'conversa_id')::uuid,'falhou','[]') then raise exception 'regravou conversa encerrada';end if;

 -- Segundo pedido: IA pede humano → volta para a fila com observação, e a IA não pega de novo.
 job:=public.ia_boleto_proximo(seg);
 if job->'pedido'->>'id'<>f.p2::text then raise exception 'segundo pedido errado: %',job;end if;
 perform public.ia_boleto_registrar((job->>'conversa_id')::uuid,'encaminhar_humano','[]','Atendente pediu documento.');
 if (select status||'|'||observacao from public.pedidos where id=f.p2)<>'aguardando|IA: Atendente pediu documento.' then raise exception 'não voltou para a fila';end if;
 if public.ia_boleto_proximo(seg) is not null then raise exception 'IA pegou pedido de novo';end if;

 -- Conversa parada há mais de 30 minutos: falhou e o pedido volta para a equipe.
 update public.pedidos set status='aguardando' where id=f.p1; -- simula outro pedido em aberto
 delete from public.ia_boleto_conversas where pedido_id=f.p1;
 job:=public.ia_boleto_proximo(seg);
 update public.ia_boleto_conversas set atualizado_em=now()-interval '1 hour' where id=(job->>'conversa_id')::uuid;
 perform public.ia_boleto_proximo(seg);
 if (select situacao from public.ia_boleto_conversas where id=(job->>'conversa_id')::uuid)<>'falhou'
    or (select status from public.pedidos where id=f.p1)<>'aguardando' then raise exception 'conversa parada não liberou o pedido';end if;

 -- Histórico para a equipe.
 if jsonb_array_length(public.admin_ia_boleto_conversas(10))<2 then raise exception 'histórico incompleto';end if;
end $$;
-- Ninguém além do robô chama as funções do robô.
do $$ begin
 if has_function_privilege('authenticated','public.ia_boleto_proximo(timestamptz)','execute')
  or has_function_privilege('authenticated','public.ia_boleto_registrar(uuid,text,jsonb,text,text,jsonb)','execute')
  or has_table_privilege('authenticated','public.ia_boleto_conversas','select') then raise exception 'funções do robô expostas';end if;
end $$;
rollback;
