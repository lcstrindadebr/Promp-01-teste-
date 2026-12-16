-- MVP de cobrança: carteiras Digi+/Master por empresa, reserva/estorno do boleto, bônus e compra por Pix.
begin;
create temporary table cb as select gen_random_uuid() adm,gen_random_uuid() dono,null::uuid company,null::uuid p1,null::uuid p2,null::uuid p3;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@cb.invalid' from cb,unnest(array[adm,dono]) x;
insert into apoiarcred_private.platform_admins(user_id) select adm from cb;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@cb.invalid' from cb;
update cb set company=apoiarcred_private.user_tenant(dono);
do $$ declare f cb; r jsonb; g jsonb; begin
 select * into f from cb;
 -- Empresa não cobrada: pede boleto sem crédito, nada é movimentado.
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Ana','00000000191') returning id into f.p1;
 if exists(select 1 from apoiarcred_private.carteira_movimentos where tenant_id=f.company) then raise exception 'movimentou empresa não cobrada';end if;

 -- Parceiro não mexe na cobrança; vê o próprio resumo (não cobrado, administrador pode comprar).
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 begin perform public.admin_cobranca_resumo();raise exception 'parceiro leu a cobrança';exception when insufficient_privilege then null;end;
 begin perform public.admin_cobranca_bonus(f.company,'digimais',5);raise exception 'parceiro deu bônus';exception when insufficient_privilege then null;end;
 r:=public.creditos_resumo();
 if (r->>'cobrar')::boolean or not (r->>'pode_comprar')::boolean or jsonb_array_length(r->'carteiras')<>3 then raise exception 'resumo errado: %',r;end if;

 -- Equipe: preços padrão, liga a cobrança, bônus e retirada.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 r:=public.admin_cobranca_resumo();
 if (r->'precos'->>'digimais')::numeric<>50 or (r->'precos'->>'master')::numeric<>350 then raise exception 'preços padrão: %',r->'precos';end if;
 begin perform public.admin_cobranca_config('{"master":0}');raise exception 'aceitou preço zero';exception when invalid_parameter_value then null;end;
 perform public.admin_cobranca_config(null,f.company,true);
 perform public.admin_cobranca_bonus(f.company,'digimais',2,'Parceiro produtor');
 begin perform public.admin_cobranca_bonus(f.company,'digimais',-5);raise exception 'retirou além do saldo';exception when invalid_parameter_value then null;end;
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='digimais')<>2 then raise exception 'bônus não entrou';end if;

 -- Empresa cobrada: sem crédito Master, o pedido é recusado; Digi+ reserva 1.
 begin
  insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','master','Bia','00000000272');
  raise exception 'pediu Master sem crédito';
 exception when invalid_parameter_value then null;end;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Caio','00000000353') returning id into f.p2;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Davi','00000000434') returning id into f.p3;
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='digimais')<>0 then raise exception 'não reservou';end if;
 begin
  insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Eva','00000000515');
  raise exception 'pediu sem crédito';
 exception when invalid_parameter_value then null;end;
 -- Saldo (não boleto) nunca é cobrado.
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,convenio,valor_parcela) values(f.company,f.dono,'saldo','master','Fê','00000000604','GOV BA',100);

 -- Emitido mantém; recusado devolve; reaberto cobra de novo; cancelado devolve. Repetir não duplica.
 update public.pedidos set status='solicitado' where id=f.p2;
 update public.pedidos set status='emitido' where id=f.p2;
 update public.pedidos set status='recusado' where id=f.p3;
 update public.pedidos set status='erro' where id=f.p3;
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='digimais')<>1 then raise exception 'estorno errado';end if;
 update public.pedidos set status='aguardando' where id=f.p3;
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='digimais')<>0 then raise exception 'reabertura não cobrou';end if;
 delete from public.pedidos where id=f.p3;
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='digimais')<>1 then raise exception 'cancelamento não devolveu';end if;
 -- O pedido da época sem cobrança não gera estorno.
 update public.pedidos set status='erro' where id=f.p1;
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='digimais')<>1 then raise exception 'estornou pedido não cobrado';end if;

 -- Compra por Pix (VPS): só administrador; pede documento; crédito entra uma vez.
 begin perform public.cobranca_compra_iniciar(f.adm,'master',1);raise exception 'equipe sem empresa comprou';exception when insufficient_privilege then null;end;
 begin perform public.cobranca_compra_iniciar(f.dono,'master',1);raise exception 'comprou sem documento';exception when invalid_parameter_value then null;end;
 begin perform public.cobranca_compra_iniciar(f.dono,'master',1,'123');raise exception 'aceitou documento inválido';exception when invalid_parameter_value then null;end;
 g:=public.cobranca_compra_iniciar(f.dono,'master',2,'12.345.678/0001-95');
 if (g->>'valor')::numeric<>700 or g->>'documento'<>'12345678000195' or g->>'asaas_cliente' is not null then raise exception 'compra errada: %',g;end if;
 perform public.cobranca_cliente_salvar(f.company,'cus_1','sandbox');
 r:=public.cobranca_compra_registrar((g->>'pagamento_id')::uuid,'pay_1','sandbox','000201pix','aW1n',now()+interval '1 day');
 if r->>'status'<>'pendente' then raise exception 'registro errado: %',r;end if;
 if public.cobranca_pagamento_do_usuario(f.adm,(g->>'pagamento_id')::uuid) is not null then raise exception 'outro usuário viu a compra';end if;
 if public.cobranca_pagamento_do_usuario(f.dono,(g->>'pagamento_id')::uuid)->>'asaas_id'<>'pay_1' then raise exception 'dono não viu a compra';end if;
 if public.cobranca_pagamento_atualizar('pay_x','RECEIVED') is not null then raise exception 'pagamento desconhecido';end if;
 perform public.cobranca_pagamento_atualizar('pay_1','PENDING');
 perform public.cobranca_pagamento_atualizar('pay_1','RECEIVED',700,g->>'pagamento_id');
 perform public.cobranca_pagamento_atualizar('pay_1','CONFIRMED',700,g->>'pagamento_id');
 r:=public.cobranca_pagamento_atualizar('pay_1','RECEIVED',700,g->>'pagamento_id');
 if r->>'status'<>'pago' or (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='master')<>2 then raise exception 'crédito errado: %',r;end if;
 perform public.cobranca_pagamento_atualizar('pay_1','OVERDUE');
 if (select status from apoiarcred_private.cobranca_pagamentos where asaas_id='pay_1')<>'pago' then raise exception 'pago virou vencido';end if;
 perform public.cobranca_pagamento_atualizar('pay_1','REFUNDED');
 if (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='master')<>0 then raise exception 'estorno do Pix não retirou';end if;

 -- Resumo da empresa e extrato da equipe.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.creditos_resumo();
 if not (r->>'cobrar')::boolean or r->>'documento'<>'12345678000195' or jsonb_array_length(r->'movimentos')<8 or jsonb_array_length(r->'pagamentos')<>1 then raise exception 'resumo final: %',r;end if;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 r:=public.admin_cobranca_extrato(f.company);
 if jsonb_array_length(r->'movimentos')<8 then raise exception 'extrato: %',r;end if;
 r:=public.admin_cobranca_resumo();
 if not exists(select 1 from jsonb_array_elements(r->'empresas') e where e->>'tenant_id'=f.company::text and (e->>'cobrar')::boolean and (e->>'digimais')::int=1) then
  raise exception 'resumo admin: %',r;end if;
end $$;
-- Privilégios: funções da VPS fora do alcance do navegador.
do $$ begin
 if has_function_privilege('authenticated','public.cobranca_pagamento_atualizar(text,text,numeric,text)','execute') then raise exception 'navegador credita pagamento';end if;
 if has_function_privilege('authenticated','public.cobranca_compra_iniciar(uuid,text,integer,text)','execute') then raise exception 'navegador inicia compra';end if;
 if has_function_privilege('anon','public.creditos_resumo()','execute') then raise exception 'anônimo lê créditos';end if;
end $$;
rollback;
