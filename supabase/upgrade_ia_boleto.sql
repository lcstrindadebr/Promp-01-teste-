-- Fase 8 · Boleto Digi+ pela IA (docs/plano-diretor.md, seção 14).
-- O menu do chat não emite o boleto. O robô (Chromium) faz o caminho até pedir o atendente e, daí em
-- diante, uma IA conversa com o atendente humano do Digi+ para solicitar o boleto. O prompt da IA é
-- definido pela equipe ApoiarCred em Administração › IA do boleto (com chat de teste).
-- Pedido em conversa: status 'solicitado'. Boleto confirmado: 'emitido' (enviado ao e-mail do cliente).
-- Qualquer outro desfecho devolve o pedido para a fila do atendimento humano ('aguardando').

-- 1. Configuração única.
create table if not exists apoiarcred_private.ia_boleto_config(
 id boolean primary key default true check(id),
 prompt text not null default '' check(length(prompt)<=20000),
 ativo boolean not null default false,
 opcao_atendente text not null default '(falar|conversar).*(atendente|especialista|humano)|atendente|especialista|outros assuntos|outras op'
  check(length(opcao_atendente) between 1 and 300),
 max_turnos integer not null default 20 check(max_turnos between 2 and 60),
 hora_inicio integer not null default 8 check(hora_inicio between 0 and 23),
 hora_fim integer not null default 18 check(hora_fim between 1 and 24),
 atualizado_em timestamptz not null default now(),
 atualizado_por uuid references auth.users(id) on delete set null,
 check(hora_inicio<hora_fim)
);
insert into apoiarcred_private.ia_boleto_config(id) values(true) on conflict do nothing;

-- 2. Conversas da IA com o atendente (uma por tentativa; o pedido não volta para a IA depois de uma tentativa).
create table if not exists public.ia_boleto_conversas(
 id uuid primary key default gen_random_uuid(),
 pedido_id uuid not null references public.pedidos(id) on delete cascade,
 situacao text not null default 'em_andamento'
  check(situacao in ('em_andamento','boleto_enviado','encaminhar_humano','encerrado','falhou')),
 mensagens jsonb not null default '[]'::jsonb check(jsonb_typeof(mensagens)='array'),
 observacao text check(length(observacao)<=1000),
 iniciado_em timestamptz not null default now(),
 atualizado_em timestamptz not null default now(),
 finalizado_em timestamptz
);
create index if not exists ia_boleto_conversas_pedido on public.ia_boleto_conversas(pedido_id);
create index if not exists ia_boleto_conversas_recentes on public.ia_boleto_conversas(iniciado_em desc);
alter table public.ia_boleto_conversas enable row level security;
revoke all on public.ia_boleto_conversas from anon,authenticated;

-- 3. Administração: ler e salvar a configuração (só a equipe ApoiarCred).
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
  if c.ativo and length(btrim(c.prompt))<20 then
   raise invalid_parameter_value using message='Escreva o prompt antes de ativar a IA.';end if;
  update apoiarcred_private.ia_boleto_config x set prompt=c.prompt,ativo=c.ativo,opcao_atendente=c.opcao_atendente,
   max_turnos=c.max_turnos,atualizado_em=now(),atualizado_por=me where x.id;
 end if;
 select * into c from apoiarcred_private.ia_boleto_config where id;
 return jsonb_build_object('prompt',c.prompt,'ativo',c.ativo,'opcao_atendente',c.opcao_atendente,'max_turnos',c.max_turnos,
  'hora_inicio',c.hora_inicio,'hora_fim',c.hora_fim,'atualizado_em',c.atualizado_em,
  'fila',(select count(*) from public.pedidos p where p.modulo='boleto' and p.provedor='digimais' and p.status='aguardando'
           and not exists(select 1 from public.ia_boleto_conversas v where v.pedido_id=p.id)));
end $$;
revoke all on function public.admin_ia_boleto_config(jsonb) from public,anon;
grant execute on function public.admin_ia_boleto_config(jsonb) to authenticated;

-- 4. Administração: últimas conversas.
create or replace function public.admin_ia_boleto_conversas(p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(x order by x.iniciado_em desc) from (
  select v.id,v.pedido_id,v.situacao,v.mensagens,v.observacao,v.iniciado_em,v.finalizado_em,
   p.nome,p.status as pedido_status,t.name as empresa
  from public.ia_boleto_conversas v join public.pedidos p on p.id=v.pedido_id
  left join apoiarcred_private.tenants t on t.id=p.tenant_id
  order by v.iniciado_em desc limit least(greatest(coalesce(p_limit,30),1),100)) x),'[]'::jsonb);
end $$;
revoke all on function public.admin_ia_boleto_conversas(integer) from public,anon;
grant execute on function public.admin_ia_boleto_conversas(integer) to authenticated;

-- 5. Robô (service role): próximo pedido de boleto Digi+ para a IA.
-- Só com a IA ativa e no horário do especialista (segunda a sexta, horário de Brasília).
-- Conversa parada há mais de 30 minutos (robô reiniciado): falhou, e o pedido volta para a equipe.
create or replace function public.ia_boleto_proximo(p_agora timestamptz default now())
returns jsonb language plpgsql security definer set search_path='' as $$
declare c apoiarcred_private.ia_boleto_config; p public.pedidos; v_id uuid; agora timestamp=(coalesce(p_agora,now()) at time zone 'America/Sao_Paulo');
begin
 with paradas as(
  update public.ia_boleto_conversas v set situacao='falhou',finalizado_em=now(),atualizado_em=now(),
   observacao=coalesce(v.observacao,'Conversa interrompida (robô reiniciado ou sem resposta).')
  where v.situacao='em_andamento' and v.atualizado_em<now()-interval '30 minutes' returning v.pedido_id)
 update public.pedidos x set status='aguardando',assumido_em=null
 where x.id in(select pedido_id from paradas) and x.status='solicitado' and x.atendente_id is null;

 select * into c from apoiarcred_private.ia_boleto_config where id;
 if not c.ativo or length(btrim(c.prompt))<20 or extract(isodow from agora)>5
    or extract(hour from agora)<c.hora_inicio or extract(hour from agora)>=c.hora_fim then return null;end if;
 select * into p from public.pedidos x
 where x.modulo='boleto' and x.provedor='digimais' and x.status='aguardando' and x.telefone is not null
   and not exists(select 1 from public.ia_boleto_conversas v where v.pedido_id=x.id)
 order by x.created_at limit 1 for update skip locked;
 if not found then return null;end if;
 update public.pedidos x set status='solicitado',assumido_em=now() where x.id=p.id;
 insert into public.ia_boleto_conversas(pedido_id) values(p.id) returning id into v_id;
 return jsonb_build_object('conversa_id',v_id,'prompt',c.prompt,'opcao_atendente',c.opcao_atendente,'max_turnos',c.max_turnos,
  'pedido',jsonb_build_object('id',p.id,'nome',p.nome,'cpf',p.cpf,'telefone',p.telefone,'convenio',p.convenio,
   'valor_parcela',p.valor_parcela,'saldo_referencia',p.saldo_referencia,'observacao',p.observacao,
   'produto',p.dados->>'produto','email',p.dados->>'email','dados',p.dados));
end $$;
revoke all on function public.ia_boleto_proximo(timestamptz) from public,anon,authenticated;
grant execute on function public.ia_boleto_proximo(timestamptz) to service_role;

-- 6. Robô (service role): grava o andamento e, no fim, o desfecho do pedido.
create or replace function public.ia_boleto_registrar(p_conversa uuid,p_situacao text,p_mensagens jsonb,p_observacao text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare v public.ia_boleto_conversas; p public.pedidos; obs text=left(nullif(btrim(coalesce(p_observacao,'')),''),1000);
begin
 if p_situacao not in ('em_andamento','boleto_enviado','encaminhar_humano','encerrado','falhou') then
  raise invalid_parameter_value using message='Situação inválida.';end if;
 if jsonb_typeof(p_mensagens)<>'array' or jsonb_array_length(p_mensagens)>200 then
  raise invalid_parameter_value using message='Mensagens inválidas.';end if;
 select * into v from public.ia_boleto_conversas x where x.id=p_conversa for update;
 if not found or v.situacao<>'em_andamento' then return false;end if;
 update public.ia_boleto_conversas x set situacao=p_situacao,mensagens=p_mensagens,observacao=coalesce(obs,x.observacao),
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
 else
  update public.pedidos x set status='aguardando',assumido_em=null,
   observacao=left(coalesce(x.observacao||' · ','')||'IA: '||coalesce(obs,case p_situacao when 'encaminhar_humano' then 'pediu atendimento da equipe.'
    when 'encerrado' then 'atendimento encerrado sem boleto.' else 'não concluiu a conversa.' end),500)
  where x.id=p.id;
 end if;
 return true;
end $$;
revoke all on function public.ia_boleto_registrar(uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.ia_boleto_registrar(uuid,text,jsonb,text) to service_role;
