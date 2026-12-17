-- Boleto com saldo retido (17/12).
-- Ao pedir o boleto, o valor fica retido (movimento "reserva"): sai do saldo disponível, mas ainda não é uma compra.
-- Quando o boleto é emitido, a reserva vira a compra do boleto. Se o boleto for recusado, der erro ou o pedido
-- for cancelado, a reserva é liberada e o valor volta ao saldo. Sem saldo (ou créditos de bônus), não pede.
-- Seguro para rodar de novo.
begin;

alter table apoiarcred_private.carteira_movimentos drop constraint if exists carteira_movimentos_tipo_check;
alter table apoiarcred_private.carteira_movimentos add constraint carteira_movimentos_tipo_check
 check(tipo in ('compra','bonus','ajuste','boleto','estorno','compra_estornada','consulta','recarga','recarga_estornada','reserva'));

-- Unidades ainda cobradas (ou retidas) por um pedido/lote.
create or replace function apoiarcred_private.uso_cobrado(p_ref uuid,p_provedor text) returns integer
language sql stable security definer set search_path='' as $$
 select coalesce(-sum(case when m.provedor='saldo' then coalesce(m.unidades,0) else m.quantidade end),0)::integer
 from apoiarcred_private.carteira_movimentos m
 where m.pedido_id=p_ref and (m.provedor=p_provedor or (m.provedor='saldo' and m.unidades is not null))
  and m.tipo in ('boleto','consulta','estorno','reserva');
$$;
revoke all on function apoiarcred_private.uso_cobrado(uuid,text) from public,anon,authenticated;

create or replace function apoiarcred_private.devolver_uso(p_tenant uuid,p_provedor text,p_ref uuid,p_unidades integer,p_descricao text)
returns void language plpgsql security definer set search_path='' as $$
declare ru integer; rc integer; cu integer; r integer; cents integer;
begin
 if p_unidades<=0 then return;end if;
 select coalesce(-sum(m.unidades),0),coalesce(-sum(m.quantidade),0) into ru,rc from apoiarcred_private.carteira_movimentos m
  where m.pedido_id=p_ref and m.provedor='saldo' and m.unidades is not null and m.tipo in ('boleto','consulta','estorno','reserva');
 select coalesce(-sum(m.quantidade),0) into cu from apoiarcred_private.carteira_movimentos m
  where m.pedido_id=p_ref and m.provedor=p_provedor and m.tipo in ('boleto','consulta','estorno','reserva');
 r:=least(p_unidades,greatest(ru,0));
 if r>0 then
  cents:=case when r=ru then rc else round(rc::numeric*r/ru) end;
  if cents>0 then perform apoiarcred_private.carteira_mover(p_tenant,'saldo','estorno',cents,p_ref,null,p_descricao,null,false,r);end if;
 end if;
 if least(p_unidades-r,greatest(cu,0))>0 then
  perform apoiarcred_private.carteira_mover(p_tenant,p_provedor,'estorno',least(p_unidades-r,cu),p_ref,null,p_descricao);
 end if;
end $$;
revoke all on function apoiarcred_private.devolver_uso(uuid,text,uuid,integer,text) from public,anon,authenticated;

-- Boleto: retém ao pedir, vira compra quando emitido, libera quando recusado/erro/cancelado.
create or replace function apoiarcred_private.pedido_boleto_cobranca() returns trigger
language plpgsql security definer set search_path='' as $$
declare r public.pedidos; cobrado integer; devido integer; nome text; concluido boolean;
begin
 r:=case when tg_op='DELETE' then old else new end;
 if r.modulo<>'boleto' or r.provedor not in ('digimais','master') then return null;end if;
 nome:=case r.provedor when 'digimais' then 'Digi+' else 'Master' end;
 concluido:=tg_op<>'DELETE' and r.status in ('emitido','vencido');
 if tg_op='INSERT' then
  if not coalesce((select t.cobrar from apoiarcred_private.cobranca_tenants t where t.tenant_id=r.tenant_id),false) then return null;end if;
  if not apoiarcred_private.cobrar_uso(r.tenant_id,r.provedor,case when concluido then 'boleto' else 'reserva' end,1,r.id,
   case when concluido then 'Boleto '||nome||' · ' else 'Saldo retido · boleto '||nome||' · ' end||coalesce(r.nome,''),r.user_id,true) then
   raise invalid_parameter_value using message=apoiarcred_private.saldo_insuficiente(r.tenant_id,r.provedor,1);
  end if;
  return null;
 end if;
 if not exists(select 1 from apoiarcred_private.tenants t where t.id=r.tenant_id) then return null;end if;
 if not exists(select 1 from apoiarcred_private.carteira_movimentos m where m.pedido_id=r.id and m.tipo in ('boleto','reserva')) then return null;end if;
 cobrado:=apoiarcred_private.uso_cobrado(r.id,r.provedor);
 devido:=case when tg_op='DELETE' or r.status in ('recusado','erro') then 0 else 1 end;
 if devido<cobrado then
  perform apoiarcred_private.devolver_uso(r.tenant_id,r.provedor,r.id,cobrado-devido,
   'Saldo liberado · '||case when tg_op='DELETE' then 'pedido cancelado' when r.status='recusado' then 'boleto recusado' else 'boleto com erro' end||' · '||coalesce(r.nome,''));
 elsif devido>cobrado then
  perform apoiarcred_private.cobrar_uso(r.tenant_id,r.provedor,'reserva',devido-cobrado,r.id,'Saldo retido · boleto '||nome||' reaberto · '||coalesce(r.nome,''),null,false);
 end if;
 -- Emitido: a reserva vira a compra do boleto. Voltou para a fila: volta a ser reserva.
 if tg_op<>'DELETE' and devido>0 then
  update apoiarcred_private.carteira_movimentos m
   set tipo=case when concluido then 'boleto' else 'reserva' end,
       descricao=left(case when concluido then 'Boleto '||nome||' emitido · ' else 'Saldo retido · boleto '||nome||' · ' end||coalesce(r.nome,''),300)
   where m.pedido_id=r.id and m.tipo=case when concluido then 'reserva' else 'boleto' end;
 end if;
 return null;
end $$;

-- Saldo retido (reais) em boletos ainda não emitidos.
create or replace function apoiarcred_private.saldo_retido(p_tenant uuid) returns numeric
language sql stable security definer set search_path='' as $$
 select greatest(coalesce(-sum(m.quantidade),0),0)/100.0 from apoiarcred_private.carteira_movimentos m
 where m.tenant_id=p_tenant and m.provedor='saldo' and m.tipo in ('reserva','estorno')
  and exists(select 1 from apoiarcred_private.carteira_movimentos x where x.pedido_id=m.pedido_id and x.tipo='reserva');
$$;
revoke all on function apoiarcred_private.saldo_retido(uuid) from public,anon,authenticated;

create or replace function public.saldo_empresa() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; cobrar boolean;
begin
 if me is null then raise insufficient_privilege;end if;
 select m.tenant_id into company from apoiarcred_private.tenant_members m join apoiarcred_private.tenants t on t.id=m.tenant_id
  where m.user_id=me and m.active and t.active;
 if company is null then return jsonb_build_object('cobrar',false);end if;
 cobrar:=coalesce((select t.cobrar or coalesce(t.hig_cobrar,false) from apoiarcred_private.cobranca_tenants t where t.tenant_id=company),false);
 return jsonb_build_object('cobrar',cobrar,'saldo',apoiarcred_private.saldo_reais(company),'retido',apoiarcred_private.saldo_retido(company),
  'documento',(select t.documento is not null from apoiarcred_private.cobranca_tenants t where t.tenant_id=company));
end $$;
revoke all on function public.saldo_empresa() from public,anon;
grant execute on function public.saldo_empresa() to authenticated;

do $$
declare def text;
begin
 def:=pg_get_functiondef('public.creditos_resumo()'::regprocedure);
 if position('''saldo_retido''' in def)=0 then
  if position('''saldo_reais'',apoiarcred_private.saldo_reais(company),' in def)=0 then raise exception 'creditos_resumo mudou; revise a migração';end if;
  execute replace(def,'''saldo_reais'',apoiarcred_private.saldo_reais(company),',
   '''saldo_reais'',apoiarcred_private.saldo_reais(company),''saldo_retido'',apoiarcred_private.saldo_retido(company),');
 end if;
end $$;

commit;
