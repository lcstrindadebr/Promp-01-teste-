-- Boleto com saldo retido: retém ao pedir, vira compra quando emitido, libera quando recusado/erro/cancelado.
begin;
create temporary table rs as select gen_random_uuid() adm,gen_random_uuid() dono,null::uuid company,null::uuid p1,null::uuid p2;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@rs.invalid' from rs,unnest(array[adm,dono]) x;
insert into apoiarcred_private.platform_admins(user_id) select adm from rs;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@rs.invalid' from rs;
update rs set company=apoiarcred_private.user_tenant(dono);
do $$ declare f rs; g jsonb; r jsonb;
 tipos text; begin
 select * into f from rs;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_cobranca_config(null,f.company,true);
 -- Sem saldo depositado: não pede boleto.
 begin insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','master','Ana','00000000191');raise exception 'pediu sem saldo';
 exception when invalid_parameter_value then if sqlerrm not like 'Saldo insuficiente%' then raise;end if;end;
 -- Recarga de R$ 1.000.
 g:=public.cobranca_recarga_iniciar(f.dono,1000,'12345678000195');
 perform public.cobranca_compra_registrar((g->>'pagamento_id')::uuid,'pay_rs1','sandbox','000201pix','aW1n',now()+interval '1 day');
 perform public.cobranca_pagamento_atualizar('pay_rs1','RECEIVED',1000,g->>'pagamento_id');
 -- Pedido Master (R$ 350): fica retido, sai do disponível, ainda não é compra.
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','master','Ana','00000000191') returning id into f.p1;
 if apoiarcred_private.saldo_reais(f.company)<>650 or apoiarcred_private.saldo_retido(f.company)<>350 then
  raise exception 'reserva: disponível % retido %',apoiarcred_private.saldo_reais(f.company),apoiarcred_private.saldo_retido(f.company);end if;
 if not exists(select 1 from apoiarcred_private.carteira_movimentos where pedido_id=f.p1 and tipo='reserva' and quantidade=-35000) then raise exception 'sem movimento de reserva';end if;
 -- Em atendimento: continua retido.
 update public.pedidos set status='solicitado' where id=f.p1;
 if apoiarcred_private.saldo_retido(f.company)<>350 or apoiarcred_private.saldo_reais(f.company)<>650 then raise exception 'em atendimento mudou a reserva';end if;
 -- Emitido: a reserva vira a compra do boleto.
 update public.pedidos set status='emitido' where id=f.p1;
 select string_agg(tipo,',') into tipos from apoiarcred_private.carteira_movimentos where pedido_id=f.p1;
 if tipos<>'boleto' or apoiarcred_private.saldo_retido(f.company)<>0 or apoiarcred_private.saldo_reais(f.company)<>650 then
  raise exception 'emitido: tipos % retido %',tipos,apoiarcred_private.saldo_retido(f.company);end if;
 update public.pedidos set status='vencido' where id=f.p1;
 if apoiarcred_private.saldo_reais(f.company)<>650 then raise exception 'vencido devolveu';end if;
 -- Recusado: libera a reserva.
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','master','Bia','00000000272') returning id into f.p2;
 if apoiarcred_private.saldo_reais(f.company)<>300 or apoiarcred_private.saldo_retido(f.company)<>350 then raise exception 'segunda reserva';end if;
 update public.pedidos set status='recusado' where id=f.p2;
 if apoiarcred_private.saldo_reais(f.company)<>650 or apoiarcred_private.saldo_retido(f.company)<>0 then raise exception 'recusa não liberou';end if;
 -- Reaberto: retém de novo; emitido: compra.
 update public.pedidos set status='aguardando' where id=f.p2;
 if apoiarcred_private.saldo_reais(f.company)<>300 or apoiarcred_private.saldo_retido(f.company)<>350 then raise exception 'reabertura não reteve';end if;
 update public.pedidos set status='emitido' where id=f.p2;
 if apoiarcred_private.saldo_reais(f.company)<>300 or apoiarcred_private.saldo_retido(f.company)<>0 then raise exception 'reaberto emitido';end if;
 -- Cancelado antes de emitir: libera.
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Caio','00000000353') returning id into f.p1;
 delete from public.pedidos where id=f.p1;
 if apoiarcred_private.saldo_reais(f.company)<>300 or apoiarcred_private.saldo_retido(f.company)<>0 then raise exception 'cancelamento não liberou';end if;
 -- Sem saldo para outro Master (disponível R$ 300): recusa.
 begin insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','master','Eva','00000000515');raise exception 'pediu sem saldo suficiente';
 exception when invalid_parameter_value then null;end;
 -- Painel mostra disponível e retido.
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Davi','00000000434');
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.saldo_empresa();
 if (r->>'saldo')::numeric<>300-apoiarcred_private.cobranca_preco(f.company,'digimais') or (r->>'retido')::numeric<>apoiarcred_private.cobranca_preco(f.company,'digimais') then raise exception 'saldo_empresa: %',r;end if;
 r:=public.creditos_resumo();
 if (r->>'saldo_retido')::numeric<>apoiarcred_private.cobranca_preco(f.company,'digimais') then raise exception 'creditos_resumo retido: %',r;end if;
end $$;
rollback;
