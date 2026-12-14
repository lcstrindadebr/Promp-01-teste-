-- IA do boleto: valor e vencimento do boleto informados pelo atendente do Digi+.
-- Com vencimento à frente, o Digi+ costuma cobrar um valor diferente do saldo de referência. A IA devolve
-- o valor e o vencimento ditos pelo atendente; o robô os envia em p_boleto e o pedido emitido guarda
-- resultado.valor e resultado.vencimento, como no atendimento manual (upgrade_boleto_entrega.sql).
-- Requer upgrade_ia_boleto_revisao.sql. Sem p_boleto, o comportamento é o de antes.

drop function if exists public.ia_boleto_registrar(uuid,text,jsonb,text,text);
create or replace function public.ia_boleto_registrar(p_conversa uuid,p_situacao text,p_mensagens jsonb,
 p_observacao text default null,p_motivo text default null,p_boleto jsonb default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare v public.ia_boleto_conversas; p public.pedidos; obs text=left(nullif(btrim(coalesce(p_observacao,'')),''),1000);
 mot text=case when p_situacao='revisao' then coalesce(p_motivo,'outro') end; valor numeric; venc date; extra jsonb='{}'::jsonb;
begin
 if p_situacao not in ('em_andamento','boleto_enviado','revisao','encaminhar_humano','encerrado','falhou') then
  raise invalid_parameter_value using message='Situação inválida.';end if;
 if mot is not null and mot not in ('email','endereco','contrato','telefone','dados_cliente','documento','outro') then mot:='outro';end if;
 if jsonb_typeof(p_mensagens)<>'array' or jsonb_array_length(p_mensagens)>200 then
  raise invalid_parameter_value using message='Mensagens inválidas.';end if;
 -- Valor e vencimento: o que não for válido fica de fora (o desfecho não depende deles).
 if jsonb_typeof(p_boleto)='object' then
  begin valor:=round((p_boleto->>'valor')::numeric,2);exception when others then valor:=null;end;
  begin venc:=(p_boleto->>'vencimento')::date;exception when others then venc:=null;end;
  if valor is not null and valor>0 and valor<10000000 then extra:=extra||jsonb_build_object('valor',valor);end if;
  if venc is not null and venc between current_date-30 and current_date+180 then extra:=extra||jsonb_build_object('vencimento',venc);end if;
 end if;
 select * into v from public.ia_boleto_conversas x where x.id=p_conversa for update;
 if not found or v.situacao<>'em_andamento' then return false;end if;
 update public.ia_boleto_conversas x set situacao=p_situacao,mensagens=p_mensagens,observacao=coalesce(obs,x.observacao),motivo=mot,
  atualizado_em=now(),finalizado_em=case when p_situacao<>'em_andamento' then now() end where x.id=v.id;
 if p_situacao='em_andamento' then return true;end if;
 select * into p from public.pedidos x where x.id=v.pedido_id for update;
 if p.status<>'solicitado' or p.atendente_id is not null then return true;end if;
 if p_situacao='boleto_enviado' then
  update public.pedidos x set status='emitido',respondido_em=now(),
   resultado=jsonb_strip_nulls(jsonb_build_object('enviado_para',nullif(x.dados->>'email',''),'via','ia'))||extra,
   resposta=left('Boleto solicitado ao Digi+ pela IA e enviado ao e-mail do cliente.'||coalesce(' '||obs,''),1000)
  where x.id=p.id;
 elsif p_situacao='revisao' then
  update public.pedidos x set revisao_motivo=mot,revisao_pedida_em=now(),revisao_por=null,
   revisao_respondida_em=null,revisao_resposta=null,
   revisao_detalhe=left(coalesce(obs,case mot when 'email' then 'O e-mail informado não confere no Digi+. Corrija o e-mail do cliente.'
    when 'endereco' then 'O endereço não confere no Digi+. Corrija o endereço do cliente.'
    else 'O Digi+ não aceitou os dados do cliente. Confira a proposta.' end),500),
   observacao=left(coalesce(x.observacao||' · ','')||'IA: pediu correção do cliente.',500)
  where x.id=p.id;
 else
  update public.pedidos x set status='aguardando',assumido_em=null,
   observacao=left(coalesce(x.observacao||' · ','')||'IA: '||coalesce(obs,case p_situacao when 'encaminhar_humano' then 'pediu atendimento da equipe.'
    when 'encerrado' then 'atendimento encerrado sem boleto.' else 'não concluiu a conversa.' end),500)
  where x.id=p.id;
 end if;
 return true;
end $$;
revoke all on function public.ia_boleto_registrar(uuid,text,jsonb,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.ia_boleto_registrar(uuid,text,jsonb,text,text,jsonb) to service_role;
