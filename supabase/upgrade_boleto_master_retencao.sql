-- Boleto Master: retém só quando entra em atendimento e cobra só quando é respondido (30/12).
-- - Novo (aguardando): nada é retido; só confere se a empresa tem saldo para pedir.
-- - Em atendimento (solicitado): o valor fica retido. Sem saldo nessa hora, o atendimento não começa.
-- - Emitido: a reserva vira a compra. Recusado, erro, cancelado ou devolvido à fila: libera.
-- - Digi+ segue como antes (retém ao pedir).
-- Também libera o que já estava retido em boletos Master que ainda estão na fila.
-- Seguro para rodar de novo.
begin;

create or replace function apoiarcred_private.pedido_boleto_cobranca() returns trigger
language plpgsql security definer set search_path='' as $$
declare r public.pedidos; cobrado integer; devido integer; nome text; concluido boolean; cobra boolean; master boolean;
begin
 r:=case when tg_op='DELETE' then old else new end;
 if r.modulo<>'boleto' or r.provedor not in ('digimais','master') then return null;end if;
 master:=r.provedor='master';
 nome:=case when master then 'Master' else 'Digi+' end;
 concluido:=tg_op<>'DELETE' and r.status in ('emitido','vencido');
 cobra:=coalesce((select t.cobrar from apoiarcred_private.cobranca_tenants t where t.tenant_id=r.tenant_id),false);
 if tg_op='INSERT' then
  if not cobra then return null;end if;
  -- Master na fila: não retém, mas só pede quem tem saldo.
  if master and r.status='aguardando' then
   if apoiarcred_private.unidades_disponiveis(r.tenant_id,r.provedor)<1 then
    raise invalid_parameter_value using message=apoiarcred_private.saldo_insuficiente(r.tenant_id,r.provedor,1);
   end if;
   return null;
  end if;
  if not apoiarcred_private.cobrar_uso(r.tenant_id,r.provedor,case when concluido then 'boleto' else 'reserva' end,1,r.id,
   case when concluido then 'Boleto '||nome||' · ' else 'Saldo retido · boleto '||nome||' · ' end||coalesce(r.nome,''),r.user_id,true) then
   raise invalid_parameter_value using message=apoiarcred_private.saldo_insuficiente(r.tenant_id,r.provedor,1);
  end if;
  return null;
 end if;
 if not exists(select 1 from apoiarcred_private.tenants t where t.id=r.tenant_id) then return null;end if;
 if not exists(select 1 from apoiarcred_private.carteira_movimentos m where m.pedido_id=r.id and m.tipo in ('boleto','reserva','estorno'))
  and (tg_op='DELETE' or not cobra or not master) then return null;end if;
 cobrado:=apoiarcred_private.uso_cobrado(r.id,r.provedor);
 devido:=case when tg_op='DELETE' or r.status in ('recusado','erro') then 0
  when master and r.status not in ('solicitado','processando','emitido','vencido') then 0 else 1 end;
 if devido<cobrado then
  perform apoiarcred_private.devolver_uso(r.tenant_id,r.provedor,r.id,cobrado-devido,
   'Saldo liberado · '||case when tg_op='DELETE' then 'pedido cancelado' when r.status='recusado' then 'boleto recusado'
    when r.status='erro' then 'boleto com erro' else 'boleto voltou para a fila' end||' · '||coalesce(r.nome,''));
 elsif devido>cobrado then
  if not apoiarcred_private.cobrar_uso(r.tenant_id,r.provedor,case when concluido then 'boleto' else 'reserva' end,devido-cobrado,r.id,
   case when concluido then 'Boleto '||nome||' · ' else 'Saldo retido · boleto '||nome||' em atendimento · ' end||coalesce(r.nome,''),null,master) then
   raise invalid_parameter_value using message='A empresa não tem saldo para este boleto: '
    ||apoiarcred_private.brl(apoiarcred_private.cobranca_preco(r.tenant_id,r.provedor))||' e o saldo é '
    ||apoiarcred_private.brl(apoiarcred_private.saldo_reais(r.tenant_id))||'. Ela precisa fazer uma recarga antes do atendimento.';
  end if;
 end if;
 -- Emitido: a reserva vira a compra do boleto. Voltou para atendimento: volta a ser reserva.
 if tg_op<>'DELETE' and devido>0 then
  update apoiarcred_private.carteira_movimentos m
   set tipo=case when concluido then 'boleto' else 'reserva' end,
       descricao=left(case when concluido then 'Boleto '||nome||' emitido · ' else 'Saldo retido · boleto '||nome||' em atendimento · ' end||coalesce(r.nome,''),300)
   where m.pedido_id=r.id and m.tipo=case when concluido then 'reserva' else 'boleto' end;
 end if;
 return null;
end $$;

-- Libera o que ficou retido em boletos Master que ainda estão na fila.
do $$
declare p record; n integer;
begin
 for p in select x.id,x.tenant_id,x.nome from public.pedidos x
  where x.modulo='boleto' and x.provedor='master' and x.status='aguardando'
   and exists(select 1 from apoiarcred_private.carteira_movimentos m where m.pedido_id=x.id and m.tipo='reserva')
 loop
  n:=apoiarcred_private.uso_cobrado(p.id,'master');
  if n>0 then
   perform apoiarcred_private.devolver_uso(p.tenant_id,'master',p.id,n,'Saldo liberado · boleto ainda na fila · '||coalesce(p.nome,''));
  end if;
 end loop;
end $$;

commit;
