-- IA do boleto: a equipe assume a conversa com o atendente do Digi+.
-- Com a conversa em andamento, alguém da equipe ApoiarCred clica em "Assumir conversa": a IA para de
-- responder e as mensagens que a pessoa escreve no painel vão para o chat real (o robô as envia).
-- "Devolver para a IA" volta ao normal. "Boleto confirmado" ou "Encerrar e devolver à equipe" dão o
-- desfecho do pedido, como faria a IA (ia_boleto_registrar), e o robô fecha o chat.
-- Requer upgrade_atendimento_adicionais.sql (pedidos.adicionais).

alter table public.ia_boleto_conversas
 add column if not exists equipe_id uuid references auth.users(id) on delete set null,
 add column if not exists equipe_em timestamptz,
 add column if not exists saida jsonb not null default '[]'::jsonb;
do $$ begin
 alter table public.ia_boleto_conversas add constraint ia_boleto_conversas_saida_lista check(jsonb_typeof(saida)='array');
exception when duplicate_object then null;end $$;

create or replace function apoiarcred_private.nome_usuario(p_user uuid)
returns text language sql stable security definer set search_path='' as $$
 select coalesce((select coalesce(nullif(btrim(a.name),''),a.email) from apoiarcred_private.user_profiles a where a.user_id=p_user),
  (select u.email from auth.users u where u.id=p_user),'Equipe')
$$;
revoke all on function apoiarcred_private.nome_usuario(uuid) from public,anon,authenticated;

-- Acompanhamento: também quem assumiu e as mensagens da equipe que o robô ainda vai enviar.
create or replace function public.admin_ia_boleto_acompanhar(p_conversa uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return (select jsonb_build_object('id',v.id,'situacao',v.situacao,'mensagens',v.mensagens,'observacao',v.observacao,
   'iniciado_em',v.iniciado_em,'atualizado_em',v.atualizado_em,'finalizado_em',v.finalizado_em,'teste',v.teste,'motivo',v.motivo,
   'nome',p.nome,'pedido_status',p.status,'empresa',t.name,'pedido_id',p.id,
   'equipe',v.equipe_id is not null,'equipe_nome',case when v.equipe_id is not null then apoiarcred_private.nome_usuario(v.equipe_id) end,
   'equipe_eu',v.equipe_id=auth.uid(),'equipe_em',v.equipe_em,'pendentes',v.saida)
  from public.ia_boleto_conversas v join public.pedidos p on p.id=v.pedido_id
  left join apoiarcred_private.tenants t on t.id=p.tenant_id where v.id=p_conversa);
end $$;
revoke all on function public.admin_ia_boleto_acompanhar(uuid) from public,anon;
grant execute on function public.admin_ia_boleto_acompanhar(uuid) to authenticated;

-- Histórico: conversas em andamento aparecem com quem está nelas (IA ou equipe).
create or replace function public.admin_ia_boleto_conversas(p_limit integer default 30)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(x order by x.iniciado_em desc) from (
  select v.id,v.pedido_id,v.situacao,v.mensagens,v.observacao,v.iniciado_em,v.finalizado_em,v.teste,v.motivo,
   p.nome,p.status as pedido_status,t.name as empresa,v.equipe_id is not null as equipe,
   case when v.equipe_id is not null then apoiarcred_private.nome_usuario(v.equipe_id) end as equipe_nome
  from public.ia_boleto_conversas v join public.pedidos p on p.id=v.pedido_id
  left join apoiarcred_private.tenants t on t.id=p.tenant_id
  order by v.iniciado_em desc limit least(greatest(coalesce(p_limit,30),1),100)) x),'[]'::jsonb);
end $$;
revoke all on function public.admin_ia_boleto_conversas(integer) from public,anon;
grant execute on function public.admin_ia_boleto_conversas(integer) to authenticated;

-- Assumir (true) ou devolver para a IA (false). Só com o chat aberto pelo robô (em andamento).
-- Outra pessoa da equipe pode assumir no lugar de quem já assumiu. A nota "X assumiu" no histórico é escrita
-- pelo robô ao perceber a troca (ia_boleto_controle), porque ele regrava as mensagens a cada andamento.
create or replace function public.admin_ia_boleto_assumir(p_conversa uuid,p_assumir boolean default true)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); v public.ia_boleto_conversas;
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 select * into v from public.ia_boleto_conversas x where x.id=p_conversa for update;
 if not found then raise no_data_found using message='Conversa não encontrada.';end if;
 if v.situacao<>'em_andamento' then
  raise invalid_parameter_value using message=case when v.situacao='na_fila' then 'Aguarde o robô abrir o chat do Digi+.'
   else 'Esta conversa já terminou.' end;end if;
 if coalesce(p_assumir,true) then
  update public.ia_boleto_conversas x set equipe_id=me,equipe_em=now() where x.id=v.id;
 else
  -- Mensagens da equipe ainda não enviadas são descartadas: a IA volta a responder.
  update public.ia_boleto_conversas x set equipe_id=null,equipe_em=null,saida='[]'::jsonb where x.id=v.id;
 end if;
 return public.admin_ia_boleto_acompanhar(p_conversa);
end $$;
revoke all on function public.admin_ia_boleto_assumir(uuid,boolean) from public,anon;
grant execute on function public.admin_ia_boleto_assumir(uuid,boolean) to authenticated;

-- Mensagem da equipe para o atendente do Digi+: entra na fila de saída; o robô envia em poucos segundos.
create or replace function public.admin_ia_boleto_enviar(p_conversa uuid,p_texto text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); v public.ia_boleto_conversas; t text=btrim(coalesce(p_texto,''));
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 if t='' or length(t)>2000 then raise invalid_parameter_value using message='Escreva a mensagem (até 2.000 caracteres).';end if;
 select * into v from public.ia_boleto_conversas x where x.id=p_conversa for update;
 if not found then raise no_data_found using message='Conversa não encontrada.';end if;
 if v.situacao<>'em_andamento' then raise invalid_parameter_value using message='Esta conversa já terminou.';end if;
 if v.equipe_id is null then raise invalid_parameter_value using message='Assuma a conversa antes de escrever.';end if;
 if jsonb_array_length(v.saida)>=10 then
  raise invalid_parameter_value using message='Aguarde o robô enviar as mensagens anteriores.';end if;
 update public.ia_boleto_conversas x set equipe_id=me,
  saida=x.saida||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'texto',t,'em',extract(epoch from now()),
   'por',apoiarcred_private.nome_usuario(me)))
 where x.id=v.id;
 return public.admin_ia_boleto_acompanhar(p_conversa);
end $$;
revoke all on function public.admin_ia_boleto_enviar(uuid,text) from public,anon;
grant execute on function public.admin_ia_boleto_enviar(uuid,text) to authenticated;

-- Desfecho dado pela equipe: boleto confirmado (pedido emitido) ou devolver o pedido à fila do Atendimento.
-- Usa a mesma regra da IA (ia_boleto_registrar); o robô vê a conversa encerrada e fecha o chat.
create or replace function public.admin_ia_boleto_finalizar(p_conversa uuid,p_situacao text,p_observacao text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); v public.ia_boleto_conversas; quem text; obs text=left(nullif(btrim(coalesce(p_observacao,'')),''),500);
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 if p_situacao not in ('boleto_enviado','encaminhar_humano') then raise invalid_parameter_value using message='Desfecho inválido.';end if;
 select * into v from public.ia_boleto_conversas x where x.id=p_conversa for update;
 if not found then raise no_data_found using message='Conversa não encontrada.';end if;
 if v.situacao<>'em_andamento' then raise invalid_parameter_value using message='Esta conversa já terminou.';end if;
 if v.equipe_id is null then raise invalid_parameter_value using message='Assuma a conversa antes de encerrar.';end if;
 quem:=apoiarcred_private.nome_usuario(me);
 perform public.ia_boleto_registrar(v.id,p_situacao,
  v.mensagens||jsonb_build_array(jsonb_build_object('de','sistema','em',extract(epoch from now()),
   'texto',quem||case p_situacao when 'boleto_enviado' then ' confirmou o boleto e encerrou a conversa.'
    else ' encerrou a conversa e devolveu o pedido à equipe.' end)),
  coalesce(obs,case p_situacao when 'boleto_enviado' then 'Boleto confirmado pela equipe ('||quem||') na conversa com o Digi+.'
   else 'Conversa encerrada pela equipe ('||quem||').' end));
 if p_situacao='boleto_enviado' then
  update public.pedidos x set resultado=x.resultado||jsonb_build_object('via','equipe'),
   resposta=left('Boleto solicitado ao Digi+ pela equipe ('||quem||') e enviado ao e-mail do cliente.'||coalesce(' '||obs,''),1000)
  where x.id=v.pedido_id and x.status='emitido' and x.resultado->>'via'='ia';
 end if;
 return public.admin_ia_boleto_acompanhar(p_conversa);
end $$;
revoke all on function public.admin_ia_boleto_finalizar(uuid,text,text) from public,anon;
grant execute on function public.admin_ia_boleto_finalizar(uuid,text,text) to authenticated;

-- Robô (service role), a cada poucos segundos: a conversa continua aberta? A equipe assumiu? Entrega
-- (e tira da fila) as mensagens da equipe para enviar e os dados adicionais atuais do pedido.
create or replace function public.ia_boleto_controle(p_conversa uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare v public.ia_boleto_conversas; adicionais jsonb;
begin
 select * into v from public.ia_boleto_conversas x where x.id=p_conversa for update;
 if not found or v.situacao<>'em_andamento' then return jsonb_build_object('aberta',false);end if;
 if jsonb_array_length(v.saida)>0 then update public.ia_boleto_conversas x set saida='[]'::jsonb where x.id=v.id;end if;
 select p.adicionais into adicionais from public.pedidos p where p.id=v.pedido_id;
 return jsonb_build_object('aberta',true,'equipe',v.equipe_id is not null,
  'equipe_nome',case when v.equipe_id is not null then apoiarcred_private.nome_usuario(v.equipe_id) end,
  'saida',v.saida,'adicionais',coalesce(adicionais,'{}'::jsonb));
end $$;
revoke all on function public.ia_boleto_controle(uuid) from public,anon,authenticated;
grant execute on function public.ia_boleto_controle(uuid) to service_role;
