-- Saldo em reais: recarga por Pix de qualquer valor, uso por boleto e higienização, devolução e proteção contra fraude.
begin;
create temporary table sr as select gen_random_uuid() adm,gen_random_uuid() dono,gen_random_uuid() outro,null::uuid company,null::uuid company2,null::uuid p1,null::uuid p2;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@sr.invalid' from sr,unnest(array[adm,dono,outro]) x;
insert into apoiarcred_private.platform_admins(user_id) select adm from sr;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select x,'partner','P',x::text||'@sr.invalid' from sr,unnest(array[dono,outro]) x;
update sr set company=apoiarcred_private.user_tenant(dono),company2=apoiarcred_private.user_tenant(outro);
do $$ declare f sr; r jsonb; g jsonb; g2 jsonb; begin
 select * into f from sr;
 if f.company=f.company2 then raise exception 'fixture: mesma empresa';end if;
 -- Empresa não cobrada não recarrega.
 begin perform public.cobranca_recarga_iniciar(f.dono,100,'12345678000195');raise exception 'recarregou sem cobrança';exception when invalid_parameter_value then null;end;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_cobranca_config(null,f.company,true);
 perform public.admin_cobranca_config(null,f.company2,true);
 -- Valores fora da faixa ou com mais de 2 casas são recusados; sem empresa também.
 begin perform public.cobranca_recarga_iniciar(f.dono,4.99,'12345678000195');raise exception 'aceitou < 5';exception when invalid_parameter_value then null;end;
 begin perform public.cobranca_recarga_iniciar(f.dono,50000.01,'12345678000195');raise exception 'aceitou > 50000';exception when invalid_parameter_value then null;end;
 begin perform public.cobranca_recarga_iniciar(f.dono,10.555,'12345678000195');raise exception 'aceitou 3 casas';exception when invalid_parameter_value then null;end;
 begin perform public.cobranca_recarga_iniciar(f.adm,100,'12345678000195');raise exception 'equipe sem empresa recarregou';exception when insufficient_privilege then null;end;
 -- Recarga de R$ 425,50: a empresa é a do usuário, nunca escolhida pelo navegador.
 g:=public.cobranca_recarga_iniciar(f.dono,425.50,'12.345.678/0001-95');
 if (g->>'tenant_id')::uuid<>f.company or (g->>'valor')::numeric<>425.50 or (g->>'quantidade')::int<>42550 or g->>'provedor'<>'saldo' then raise exception 'recarga: %',g;end if;
 perform public.cobranca_compra_registrar((g->>'pagamento_id')::uuid,'pay_r1','sandbox','000201pix','aW1n',now()+interval '1 day');
 -- Outra empresa não enxerga a recarga.
 if public.cobranca_pagamento_do_usuario(f.outro,(g->>'pagamento_id')::uuid) is not null then raise exception 'outra empresa viu a recarga';end if;
 -- Fraude: Asaas confirma valor diferente ou referência de outra cobrança -> nada entra.
 g2:=public.cobranca_recarga_iniciar(f.outro,10,'98765432100');
 perform public.cobranca_compra_registrar((g2->>'pagamento_id')::uuid,'pay_r2','sandbox','000201pix','aW1n',now()+interval '1 day');
 r:=public.cobranca_pagamento_atualizar('pay_r2','RECEIVED',425.50,g->>'pagamento_id');
 if r->>'status'<>'divergente' or apoiarcred_private.saldo_reais(f.company2)<>0 or apoiarcred_private.saldo_reais(f.company)<>0 then raise exception 'referência trocada creditou: %',r;end if;
 r:=public.cobranca_pagamento_atualizar('pay_r1','RECEIVED',5,g->>'pagamento_id');
 if r->>'status'<>'divergente' or apoiarcred_private.saldo_reais(f.company)<>0 then raise exception 'valor menor creditou: %',r;end if;
 r:=public.cobranca_pagamento_atualizar('pay_r1','RECEIVED',null,null);
 if apoiarcred_private.saldo_reais(f.company)<>0 then raise exception 'sem conferência creditou';end if;
 -- Divergente não vira pago depois.
 r:=public.cobranca_pagamento_atualizar('pay_r1','RECEIVED',425.50,g->>'pagamento_id');
 if r->>'status'<>'divergente' or apoiarcred_private.saldo_reais(f.company)<>0 then raise exception 'divergente creditou depois: %',r;end if;
 -- Recarga correta: entra uma única vez, mesmo com webhook repetido.
 g:=public.cobranca_recarga_iniciar(f.dono,425.50);
 perform public.cobranca_compra_registrar((g->>'pagamento_id')::uuid,'pay_r3','sandbox','000201pix','aW1n',now()+interval '1 day');
 perform public.cobranca_pagamento_atualizar('pay_r3','RECEIVED',425.50,g->>'pagamento_id');
 perform public.cobranca_pagamento_atualizar('pay_r3','CONFIRMED',425.50,g->>'pagamento_id');
 perform public.cobranca_pagamento_atualizar('pay_r3','RECEIVED',425.50,g->>'pagamento_id');
 if apoiarcred_private.saldo_reais(f.company)<>425.50 then raise exception 'recarga entrou errado: %',apoiarcred_private.saldo_reais(f.company);end if;
 if apoiarcred_private.saldo_reais(f.company2)<>0 then raise exception 'recarga foi para outra empresa';end if;

 -- Bônus de 1 boleto Digi+ é usado antes do saldo.
 perform public.admin_cobranca_bonus(f.company,'digimais',1,'Bônus');
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Ana','00000000191') returning id into f.p1;
 if apoiarcred_private.saldo_reais(f.company)<>425.50 or (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='digimais')<>0 then raise exception 'não usou o bônus primeiro';end if;
 -- Depois, o saldo: Master R$ 350 fica retido quando entra em atendimento -> sobra 75,50.
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','master','Bia','00000000272') returning id into f.p2;
 if apoiarcred_private.saldo_reais(f.company)<>425.50 then raise exception 'Master na fila reteve';end if;
 update public.pedidos set status='solicitado' where id=f.p2;
 if apoiarcred_private.saldo_reais(f.company)<>75.50 then raise exception 'Master não descontou: %',apoiarcred_private.saldo_reais(f.company);end if;
 -- Sem saldo para outro Master: recusa com mensagem de recarga.
 begin insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','master','Caio','00000000353');raise exception 'pediu sem saldo';
 exception when invalid_parameter_value then if sqlerrm not like 'Saldo insuficiente: custa R$ 350,00 e o saldo é R$ 75,50.%' then raise;end if;end;
 -- Recusado devolve em reais; reaberto cobra de novo; cancelado devolve. Bônus volta como crédito.
 update public.pedidos set status='recusado' where id=f.p2;
 if apoiarcred_private.saldo_reais(f.company)<>425.50 then raise exception 'recusa não devolveu reais';end if;
 update public.pedidos set status='aguardando' where id=f.p2;
 if apoiarcred_private.saldo_reais(f.company)<>425.50 then raise exception 'voltar para a fila reteve';end if;
 update public.pedidos set status='solicitado' where id=f.p2;
 if apoiarcred_private.saldo_reais(f.company)<>75.50 then raise exception 'atendimento não reteve';end if;
 delete from public.pedidos where id=f.p2;
 if apoiarcred_private.saldo_reais(f.company)<>425.50 then raise exception 'cancelamento não devolveu';end if;
 update public.pedidos set status='erro' where id=f.p1;
 if apoiarcred_private.saldo_reais(f.company)<>425.50 or (select saldo from apoiarcred_private.carteiras where tenant_id=f.company and provedor='digimais')<>1 then raise exception 'bônus não voltou como crédito';end if;

 -- Higienização em reais (outra empresa): cobra o preço e devolve se vier sem dados.
 g2:=public.cobranca_recarga_iniciar(f.outro,10);
 perform public.cobranca_compra_registrar((g2->>'pagamento_id')::uuid,'pay_r4','sandbox','000201pix','aW1n',now()+interval '1 day');
 perform public.cobranca_pagamento_atualizar('pay_r4','RECEIVED',10,g2->>'pagamento_id');
 r:=apoiarcred_private.hig_criar(f.outro,f.company2,array['52998224725'],null);
 if apoiarcred_private.saldo_reais(f.company2)<>10-apoiarcred_private.cobranca_preco(f.company2,'higienizacao') then raise exception 'higienização não descontou: %',apoiarcred_private.saldo_reais(f.company2);end if;
 update public.higienizacoes set status='processando',iniciado_em=now(),tentativas=1 where id=(r->>'id')::uuid;
 if not public.higienizacao_registrar((r->>'id')::uuid,'sem_dados',null,null) then raise exception 'registrar higienização';end if;
 if apoiarcred_private.saldo_reais(f.company2)<>10 then raise exception 'higienização sem dados não devolveu: %',apoiarcred_private.saldo_reais(f.company2);end if;

 -- Painel: saldo no cabeçalho e no resumo, só da própria empresa.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.saldo_empresa();
 if not (r->>'cobrar')::boolean or (r->>'saldo')::numeric<>425.50 then raise exception 'saldo_empresa: %',r;end if;
 r:=public.creditos_resumo();
 if (r->>'saldo_reais')::numeric<>425.50 or not (r->>'pode_recarregar')::boolean then raise exception 'creditos_resumo: %',r;end if;
 perform set_config('request.jwt.claim.sub',f.outro::text,true);
 if (public.saldo_empresa()->>'saldo')::numeric<>10 then raise exception 'outra empresa vê o saldo errado';end if;

 -- Estorno do Pix retira o valor mesmo já usado: saldo fica negativo e bloqueia.
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','master','Davi','00000000434') returning id into f.p2;
 update public.pedidos set status='solicitado' where id=f.p2;
 perform public.cobranca_pagamento_atualizar('pay_r3','REFUNDED',425.50,g->>'pagamento_id');
 if apoiarcred_private.saldo_reais(f.company)<>-350 then raise exception 'estorno: %',apoiarcred_private.saldo_reais(f.company);end if;
 begin insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Eva','00000000515');
  insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Fê','00000000604');raise exception 'usou saldo negativo';
 exception when invalid_parameter_value then null;end;
end $$;
-- O navegador não inicia recarga, não confirma pagamento e não mexe nas carteiras.
do $$ begin
 if has_function_privilege('authenticated','public.cobranca_recarga_iniciar(uuid,numeric,text)','execute') then raise exception 'navegador inicia recarga';end if;
 if has_function_privilege('authenticated','public.cobranca_pagamento_atualizar(text,text,numeric,text)','execute') then raise exception 'navegador confirma pagamento';end if;
 if has_function_privilege('authenticated','apoiarcred_private.carteira_mover(uuid,text,text,integer,uuid,uuid,text,uuid,boolean,integer)','execute') then raise exception 'navegador move carteira';end if;
 if has_function_privilege('authenticated','apoiarcred_private.cobrar_uso(uuid,text,text,integer,uuid,text,uuid,boolean)','execute') then raise exception 'navegador cobra uso';end if;
 if has_function_privilege('anon','public.saldo_empresa()','execute') then raise exception 'anônimo lê saldo';end if;
 if has_table_privilege('authenticated','apoiarcred_private.carteiras','update') then raise exception 'navegador altera carteira';end if;
end $$;
rollback;
