-- IA do boleto: a IA identifica sozinha quando o pedido precisa de correção do cliente (e-mail incorreto,
-- endereço incorreto…) e marca a revisão no pedido, como o atendente faz no Atendimento. O cliente é avisado,
-- corrige a proposta, e a IA tenta de novo sozinha.
-- Depende de upgrade_atendimento_revisao.sql e upgrade_ia_boleto_caso_real.sql.

-- 1. Novo motivo de revisão: e-mail incorreto (também para o atendente).
alter table public.pedidos drop constraint if exists pedidos_revisao_motivo_check;
alter table public.pedidos add constraint pedidos_revisao_motivo_check
 check(revisao_motivo in ('email','endereco','contrato','telefone','dados_cliente','protocolo','documento','outro'));
do $$ declare f text; velho text=$q$('endereco','contrato','telefone','dados_cliente','protocolo','documento','outro')$q$;
begin
 select pg_get_functiondef('public.atendimento_pedir_revisao(uuid,text,text)'::regprocedure) into f;
 if position(velho in f)>0 then execute replace(f,velho,$q$('email','endereco','contrato','telefone','dados_cliente','protocolo','documento','outro')$q$);end if;
end $$;

-- 2. Conversas: situação "revisao" e o motivo.
alter table public.ia_boleto_conversas add column if not exists motivo text
 check(motivo in ('email','endereco','contrato','telefone','dados_cliente','documento','outro'));
alter table public.ia_boleto_conversas drop constraint if exists ia_boleto_conversas_situacao_check;
alter table public.ia_boleto_conversas add constraint ia_boleto_conversas_situacao_check
 check(situacao in ('na_fila','em_andamento','boleto_enviado','revisao','encaminhar_humano','encerrado','falhou','cancelado'));

-- 3. Robô: grava o andamento e o desfecho (agora com revisão e motivo).
drop function if exists public.ia_boleto_registrar(uuid,text,jsonb,text);
create or replace function public.ia_boleto_registrar(p_conversa uuid,p_situacao text,p_mensagens jsonb,
 p_observacao text default null,p_motivo text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare v public.ia_boleto_conversas; p public.pedidos; obs text=left(nullif(btrim(coalesce(p_observacao,'')),''),1000);
 mot text=case when p_situacao='revisao' then coalesce(p_motivo,'outro') end;
begin
 if p_situacao not in ('em_andamento','boleto_enviado','revisao','encaminhar_humano','encerrado','falhou') then
  raise invalid_parameter_value using message='Situação inválida.';end if;
 if mot is not null and mot not in ('email','endereco','contrato','telefone','dados_cliente','documento','outro') then mot:='outro';end if;
 if jsonb_typeof(p_mensagens)<>'array' or jsonb_array_length(p_mensagens)>200 then
  raise invalid_parameter_value using message='Mensagens inválidas.';end if;
 select * into v from public.ia_boleto_conversas x where x.id=p_conversa for update;
 if not found or v.situacao<>'em_andamento' then return false;end if;
 update public.ia_boleto_conversas x set situacao=p_situacao,mensagens=p_mensagens,observacao=coalesce(obs,x.observacao),motivo=mot,
  atualizado_em=now(),finalizado_em=case when p_situacao<>'em_andamento' then now() end where x.id=v.id;
 if p_situacao='em_andamento' then return true;end if;
 select * into p from public.pedidos x where x.id=v.pedido_id for update;
 -- Um atendente da equipe já respondeu ou assumiu: não mexe no pedido.
 if p.status<>'solicitado' or p.atendente_id is not null then return true;end if;
 if p_situacao='boleto_enviado' then
  update public.pedidos x set status='emitido',respondido_em=now(),
   resultado=jsonb_strip_nulls(jsonb_build_object('enviado_para',nullif(x.dados->>'email',''),'via','ia')),
   resposta=left('Boleto solicitado ao Digi+ pela IA e enviado ao e-mail do cliente.'||coalesce(' '||obs,''),1000)
  where x.id=p.id;
 elsif p_situacao='revisao' then
  -- Como o atendente faz: o pedido espera a correção do cliente (aviso ao entrar). Corrigido, a IA tenta de novo.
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
revoke all on function public.ia_boleto_registrar(uuid,text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.ia_boleto_registrar(uuid,text,jsonb,text,text) to service_role;

-- 4. Robô: próximo trabalho (inclui o pedido corrigido pelo cliente depois de uma revisão da IA).
create or replace function public.ia_boleto_proximo(p_agora timestamptz default now())
returns jsonb language plpgsql security definer set search_path='' as $$
declare c apoiarcred_private.ia_boleto_config; p public.pedidos; q public.ia_boleto_conversas; v_id uuid;
 agora timestamp=(coalesce(p_agora,now()) at time zone 'America/Sao_Paulo');
begin
 perform pg_advisory_xact_lock(hashtext('apoiarcred.ia_boleto_proximo'));
 -- Sem sinal do robô há 10 minutos (ele renova a conversa enquanto espera): falhou, pedido volta para a equipe.
 with paradas as(
  update public.ia_boleto_conversas v set situacao='falhou',finalizado_em=now(),atualizado_em=now(),
   observacao=coalesce(v.observacao,'Conversa interrompida (robô reiniciado ou sem resposta).')
  where v.situacao='em_andamento' and v.atualizado_em<now()-interval '10 minutes' returning v.pedido_id)
 update public.pedidos x set status='aguardando',assumido_em=null
 where x.id in(select pedido_id from paradas) and x.status='solicitado' and x.atendente_id is null;

 select * into c from apoiarcred_private.ia_boleto_config where id;
 if (select count(*) from public.ia_boleto_conversas x where x.situacao='em_andamento')>=c.simultaneas then return null;end if;

 select * into q from public.ia_boleto_conversas x where x.situacao='na_fila' order by x.iniciado_em limit 1 for update skip locked;
 if found then
  select * into p from public.pedidos x where x.id=q.pedido_id;
  update public.ia_boleto_conversas x set situacao='em_andamento',atualizado_em=now(),
   mensagens=x.mensagens||jsonb_build_array(jsonb_build_object('de','sistema','texto','Robô iniciou o teste.','em',extract(epoch from now())))
  where x.id=q.id;
  v_id:=q.id;
 else
  if not c.ativo or btrim(c.prompt)='' or extract(isodow from agora)>5
     or extract(hour from agora)<c.hora_inicio or extract(hour from agora)>=c.hora_fim then return null;end if;
  -- Pedido novo (nunca passou pela IA) ou pedido que a IA mandou para revisão e o cliente já corrigiu.
  select * into p from public.pedidos x
  where x.modulo='boleto' and x.provedor='digimais' and x.telefone is not null
    and ((x.status='aguardando' and not exists(select 1 from public.ia_boleto_conversas v where v.pedido_id=x.id))
      or (x.status='solicitado' and x.atendente_id is null and x.revisao_respondida_em is not null
          and (select v.situacao from public.ia_boleto_conversas v where v.pedido_id=x.id order by v.iniciado_em desc limit 1)='revisao'))
  order by x.created_at limit 1 for update skip locked;
  if not found then return null;end if;
  -- Retomada depois da correção do cliente: a revisão está resolvida.
  update public.pedidos x set status='solicitado',assumido_em=now(),
   revisao_motivo=case when x.status='solicitado' then null else x.revisao_motivo end,
   revisao_detalhe=case when x.status='solicitado' then null else x.revisao_detalhe end,
   revisao_pedida_em=case when x.status='solicitado' then null else x.revisao_pedida_em end,
   revisao_respondida_em=case when x.status='solicitado' then null else x.revisao_respondida_em end,
   revisao_resposta=case when x.status='solicitado' then null else x.revisao_resposta end
  where x.id=p.id;
  insert into public.ia_boleto_conversas(pedido_id) values(p.id) returning id into v_id;
 end if;
 return jsonb_build_object('conversa_id',v_id,'teste',coalesce(q.teste,false),'prompt',coalesce(q.prompt_teste,c.prompt),
  'opcao_atendente',c.opcao_atendente,'max_turnos',c.max_turnos,'espera_atendente',c.espera_atendente_min*60,
  'pedido',jsonb_build_object('id',p.id,'nome',p.nome,'cpf',p.cpf,'telefone',p.telefone,'convenio',p.convenio,
   'valor_parcela',p.valor_parcela,'saldo_referencia',p.saldo_referencia,'observacao',p.observacao,
   'produto',p.dados->>'produto','email',p.dados->>'email','dados',p.dados));
end $$;
revoke all on function public.ia_boleto_proximo(timestamptz) from public,anon,authenticated;
grant execute on function public.ia_boleto_proximo(timestamptz) to service_role;

-- 5. Histórico e acompanhamento mostram o motivo.
create or replace function public.admin_ia_boleto_conversas(p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(x order by x.iniciado_em desc) from (
  select v.id,v.pedido_id,v.situacao,v.mensagens,v.observacao,v.iniciado_em,v.finalizado_em,v.teste,v.motivo,
   p.nome,p.status as pedido_status,t.name as empresa
  from public.ia_boleto_conversas v join public.pedidos p on p.id=v.pedido_id
  left join apoiarcred_private.tenants t on t.id=p.tenant_id
  order by v.iniciado_em desc limit least(greatest(coalesce(p_limit,30),1),100)) x),'[]'::jsonb);
end $$;
revoke all on function public.admin_ia_boleto_conversas(integer) from public,anon;
grant execute on function public.admin_ia_boleto_conversas(integer) to authenticated;

create or replace function public.admin_ia_boleto_acompanhar(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return (select jsonb_build_object('id',v.id,'situacao',v.situacao,'mensagens',v.mensagens,'observacao',v.observacao,
   'iniciado_em',v.iniciado_em,'atualizado_em',v.atualizado_em,'finalizado_em',v.finalizado_em,'teste',v.teste,'motivo',v.motivo,
   'nome',p.nome,'pedido_status',p.status,'empresa',t.name)
  from public.ia_boleto_conversas v join public.pedidos p on p.id=v.pedido_id
  left join apoiarcred_private.tenants t on t.id=p.tenant_id where v.id=p_conversa);
end $$;
revoke all on function public.admin_ia_boleto_acompanhar(uuid) from public,anon;
grant execute on function public.admin_ia_boleto_acompanhar(uuid) to authenticated;

