-- Atendimento em Kanban: um pedido em atendimento pode voltar para a fila (arrastado de "Em atendimento"
-- para "Na fila", ou pelo botão "Devolver à fila"). Volta como estava ao chegar: sem atendente.
-- A revisão pedida ao usuário continua valendo. Não devolve enquanto a IA do boleto conversa no pedido.
-- Depende de upgrade_atendimento_equipe.sql e upgrade_ia_boleto.sql.

begin;

create or replace function public.atendimento_devolver(p_id uuid)
returns public.pedidos language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); v_row public.pedidos;
begin
 if not apoiarcred_private.pode_atender(me) then raise insufficient_privilege;end if;
 select * into v_row from public.pedidos p where p.id=p_id for update;
 if not found then raise no_data_found using message='Pedido não encontrado.';end if;
 if v_row.status='aguardando' then return v_row;end if;
 if v_row.status not in ('processando','solicitado') then raise invalid_parameter_value using message='Este pedido já foi respondido.';end if;
 if exists(select 1 from public.ia_boleto_conversas v where v.pedido_id=p_id and v.situacao in ('na_fila','em_andamento')) then
  raise invalid_parameter_value using message='A IA do boleto está atendendo este pedido. Aguarde ela terminar.';
 end if;
 update public.pedidos p set status='aguardando',atendente_id=null,assumido_em=null
 where p.id=p_id returning * into v_row;
 return v_row;
end $$;
revoke all on function public.atendimento_devolver(uuid) from public,anon;
grant execute on function public.atendimento_devolver(uuid) to authenticated;

commit;
