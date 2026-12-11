-- IA do boleto: conversas simultâneas, espera longa pelo atendente e validação com caso real.
-- · Até 9 conversas ao mesmo tempo (cada uma com o seu Chromium no robô); o banco controla o limite.
-- · O atendente do Digi+ pode levar até 1h30 para entrar: a espera é configurável (5 a 180 minutos).
--   Enquanto espera, o robô renova a conversa (atualizado_em); conversa sem sinal há 10 minutos = robô
--   reiniciado: falhou, e o pedido volta para a equipe.
-- · Validação com caso real (Administração › IA do boleto): a equipe escolhe um pedido de boleto Digi+ do
--   Atendimento e escreve um prompt só para o teste. O robô pega o teste antes da fila, mesmo com a IA
--   desligada ou fora do horário, e a equipe acompanha a conversa em tempo real (e pode cancelar).

-- 1. Configuração.
alter table apoiarcred_private.ia_boleto_config
 add column if not exists simultaneas integer not null default 9 check(simultaneas between 1 and 9),
 add column if not exists espera_atendente_min integer not null default 90 check(espera_atendente_min between 5 and 180);

-- 2. Conversas: teste com caso real, fila do teste e cancelamento.
alter table public.ia_boleto_conversas
 add column if not exists teste boolean not null default false,
 add column if not exists prompt_teste text check(length(prompt_teste)<=20000),
 add column if not exists iniciado_por uuid references auth.users(id) on delete set null;
alter table public.ia_boleto_conversas drop constraint if exists ia_boleto_conversas_situacao_check;
alter table public.ia_boleto_conversas add constraint ia_boleto_conversas_situacao_check
 check(situacao in ('na_fila','em_andamento','boleto_enviado','encaminhar_humano','encerrado','falhou','cancelado'));
create index if not exists ia_boleto_conversas_abertas on public.ia_boleto_conversas(situacao) where situacao in ('na_fila','em_andamento');

-- 3. Administração: configuração (com conversas simultâneas e espera pelo atendente).
create or replace function public.admin_ia_boleto_config(p_input jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); c apoiarcred_private.ia_boleto_config; n integer;
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 if p_input is not null then
  if jsonb_typeof(p_input)<>'object' then raise invalid_parameter_value using message='Configuração inválida.';end if;
  select * into c from apoiarcred_private.ia_boleto_config where id for update;
  if p_input ? 'prompt' then
   if jsonb_typeof(p_input->'prompt')<>'string' or length(p_input->>'prompt')>20000 then
    raise invalid_parameter_value using message='O prompt pode ter até 20.000 caracteres.';end if;
   c.prompt:=p_input->>'prompt';
  end if;
  if p_input ? 'ativo' then
   if jsonb_typeof(p_input->'ativo')<>'boolean' then raise invalid_parameter_value using message='Situação inválida.';end if;
   c.ativo:=(p_input->>'ativo')::boolean;
  end if;
  if p_input ? 'opcao_atendente' then
   if jsonb_typeof(p_input->'opcao_atendente')<>'string' or length(btrim(p_input->>'opcao_atendente')) not between 1 and 300 then
    raise invalid_parameter_value using message='Informe o texto da opção do atendente.';end if;
   begin perform ''~(p_input->>'opcao_atendente');
   exception when others then raise invalid_parameter_value using message='Texto da opção do atendente inválido.';end;
   c.opcao_atendente:=btrim(p_input->>'opcao_atendente');
  end if;
  if p_input ? 'max_turnos' then
   begin n:=(p_input->>'max_turnos')::integer;exception when others then n:=null;end;
   if n is null or n not between 2 and 60 then raise invalid_parameter_value using message='Informe de 2 a 60 mensagens.';end if;
   c.max_turnos:=n;
  end if;
  if p_input ? 'simultaneas' then
   begin n:=(p_input->>'simultaneas')::integer;exception when others then n:=null;end;
   if n is null or n not between 1 and 9 then raise invalid_parameter_value using message='Informe de 1 a 9 conversas simultâneas.';end if;
   c.simultaneas:=n;
  end if;
  if p_input ? 'espera_atendente_min' then
   begin n:=(p_input->>'espera_atendente_min')::integer;exception when others then n:=null;end;
   if n is null or n not between 5 and 180 then raise invalid_parameter_value using message='Informe de 5 a 180 minutos de espera pelo atendente.';end if;
   c.espera_atendente_min:=n;
  end if;
  if c.ativo and btrim(c.prompt)='' then
   raise invalid_parameter_value using message='Escreva o prompt antes de ativar a IA.';end if;
  update apoiarcred_private.ia_boleto_config x set prompt=c.prompt,ativo=c.ativo,opcao_atendente=c.opcao_atendente,
   max_turnos=c.max_turnos,simultaneas=c.simultaneas,espera_atendente_min=c.espera_atendente_min,
   atualizado_em=now(),atualizado_por=me where x.id;
 end if;
 select * into c from apoiarcred_private.ia_boleto_config where id;
 return jsonb_build_object('prompt',c.prompt,'ativo',c.ativo,'opcao_atendente',c.opcao_atendente,'max_turnos',c.max_turnos,
  'simultaneas',c.simultaneas,'espera_atendente_min',c.espera_atendente_min,
  'hora_inicio',c.hora_inicio,'hora_fim',c.hora_fim,'atualizado_em',c.atualizado_em,
  'em_andamento',(select count(*) from public.ia_boleto_conversas v where v.situacao='em_andamento'),
  'fila',(select count(*) from public.pedidos p where p.modulo='boleto' and p.provedor='digimais' and p.status='aguardando'
           and not exists(select 1 from public.ia_boleto_conversas v where v.pedido_id=p.id)));
end $$;
revoke all on function public.admin_ia_boleto_config(jsonb) from public,anon;
grant execute on function public.admin_ia_boleto_config(jsonb) to authenticated;

-- 4. Validação com caso real: pedidos de boleto Digi+ do Atendimento e o teste em andamento.
create or replace function public.admin_ia_boleto_casos()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return jsonb_build_object(
  'teste',(select v.id from public.ia_boleto_conversas v where v.teste and v.situacao in ('na_fila','em_andamento')
           order by v.iniciado_em desc limit 1),
  'casos',coalesce((select jsonb_agg(x order by x.created_at) from (
   select p.id,p.nome,p.cpf,p.telefone,p.convenio,p.valor_parcela,p.created_at,t.name as empresa,
    p.dados->>'email' as email,p.dados->>'produto' as produto,p.dados->>'data_nascimento' as data_nascimento,
    (select v.situacao from public.ia_boleto_conversas v where v.pedido_id=p.id order by v.iniciado_em desc limit 1) as ultima_ia
   from public.pedidos p left join apoiarcred_private.tenants t on t.id=p.tenant_id
   where p.modulo='boleto' and p.provedor='digimais' and p.status='aguardando' and p.atendente_id is null and p.telefone is not null
   order by p.created_at limit 200) x),'[]'::jsonb));
end $$;
revoke all on function public.admin_ia_boleto_casos() from public,anon;
grant execute on function public.admin_ia_boleto_casos() to authenticated;

create or replace function public.admin_ia_boleto_validar(p_pedido uuid,p_prompt text)
returns uuid language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); p public.pedidos; v_id uuid;
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 if p_prompt is null or btrim(p_prompt)='' or length(p_prompt)>20000 then
  raise invalid_parameter_value using message='Escreva o prompt do teste (até 20.000 caracteres).';end if;
 perform pg_advisory_xact_lock(hashtext('apoiarcred.ia_boleto_proximo'));
 if exists(select 1 from public.ia_boleto_conversas v where v.teste and v.situacao in ('na_fila','em_andamento')) then
  raise invalid_parameter_value using message='Já existe um teste com caso real em andamento. Aguarde terminar ou cancele.';end if;
 select * into p from public.pedidos x where x.id=p_pedido for update;
 if not found or p.modulo<>'boleto' or p.provedor<>'digimais' or p.telefone is null then
  raise invalid_parameter_value using message='Escolha um pedido de boleto Digi+ com telefone.';end if;
 if p.status<>'aguardando' or p.atendente_id is not null then
  raise invalid_parameter_value using message='Este pedido já está com a equipe ou foi respondido. Atualize a lista.';end if;
 update public.pedidos x set status='solicitado',assumido_em=now() where x.id=p.id;
 insert into public.ia_boleto_conversas(pedido_id,situacao,teste,prompt_teste,iniciado_por,mensagens)
 values(p.id,'na_fila',true,p_prompt,me,jsonb_build_array(jsonb_build_object('de','sistema','texto','Teste na fila do robô.',
  'em',extract(epoch from now())))) returning id into v_id;
 return v_id;
end $$;
revoke all on function public.admin_ia_boleto_validar(uuid,text) from public,anon;
grant execute on function public.admin_ia_boleto_validar(uuid,text) to authenticated;

-- Acompanhar em tempo real (o painel consulta a cada poucos segundos).
create or replace function public.admin_ia_boleto_acompanhar(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return (select jsonb_build_object('id',v.id,'situacao',v.situacao,'mensagens',v.mensagens,'observacao',v.observacao,
   'iniciado_em',v.iniciado_em,'atualizado_em',v.atualizado_em,'finalizado_em',v.finalizado_em,'teste',v.teste,
   'nome',p.nome,'pedido_status',p.status,'empresa',t.name)
  from public.ia_boleto_conversas v join public.pedidos p on p.id=v.pedido_id
  left join apoiarcred_private.tenants t on t.id=p.tenant_id where v.id=p_conversa);
end $$;
revoke all on function public.admin_ia_boleto_acompanhar(uuid) from public,anon;
grant execute on function public.admin_ia_boleto_acompanhar(uuid) to authenticated;

-- Cancelar o teste: o robô percebe no próximo registro, fecha o chat, e o pedido volta para a equipe.
create or replace function public.admin_ia_boleto_cancelar(p_conversa uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare v public.ia_boleto_conversas;
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 select * into v from public.ia_boleto_conversas x where x.id=p_conversa for update;
 if not found or v.situacao not in ('na_fila','em_andamento') then return false;end if;
 update public.ia_boleto_conversas x set situacao='cancelado',finalizado_em=now(),atualizado_em=now(),
  observacao=coalesce(x.observacao,'Cancelado pela equipe.') where x.id=v.id;
 update public.pedidos x set status='aguardando',assumido_em=null
 where x.id=v.pedido_id and x.status='solicitado' and x.atendente_id is null;
 return true;
end $$;
revoke all on function public.admin_ia_boleto_cancelar(uuid) from public,anon;
grant execute on function public.admin_ia_boleto_cancelar(uuid) to authenticated;

-- 5. Robô: próximo trabalho. Teste com caso real primeiro; depois a fila (IA ativa e no horário).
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
  select * into p from public.pedidos x
  where x.modulo='boleto' and x.provedor='digimais' and x.status='aguardando' and x.telefone is not null
    and not exists(select 1 from public.ia_boleto_conversas v where v.pedido_id=x.id)
  order by x.created_at limit 1 for update skip locked;
  if not found then return null;end if;
  update public.pedidos x set status='solicitado',assumido_em=now() where x.id=p.id;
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

-- 6. Histórico: marca as conversas de teste com caso real.
create or replace function public.admin_ia_boleto_conversas(p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(x order by x.iniciado_em desc) from (
  select v.id,v.pedido_id,v.situacao,v.mensagens,v.observacao,v.iniciado_em,v.finalizado_em,v.teste,
   p.nome,p.status as pedido_status,t.name as empresa
  from public.ia_boleto_conversas v join public.pedidos p on p.id=v.pedido_id
  left join apoiarcred_private.tenants t on t.id=p.tenant_id
  order by v.iniciado_em desc limit least(greatest(coalesce(p_limit,30),1),100)) x),'[]'::jsonb);
end $$;
revoke all on function public.admin_ia_boleto_conversas(integer) from public,anon;
grant execute on function public.admin_ia_boleto_conversas(integer) to authenticated;
