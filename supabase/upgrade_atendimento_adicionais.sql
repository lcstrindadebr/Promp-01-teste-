-- Atendimento: dados adicionais do cliente.
-- Além dos dados que a promotora envia no pedido (saldo ou boleto), o atendente da equipe pode acrescentar
-- outros que o banco costuma pedir: nome da mãe e do pai, segundo e-mail, segundo telefone, segundo endereço
-- e outras informações. Ficam em pedidos.adicionais e entram no prompt da IA do boleto pelas variáveis
-- {{nome_mae}}, {{nome_pai}}, {{email_2}}, {{telefone_2}}, {{endereco_2}} e {{informacoes_adicionais}}.
-- A IA recebe os dados no início da conversa e de novo a cada poucos segundos (ia_boleto_controle), então o
-- que o atendente acrescenta com a conversa em andamento já vale para a próxima resposta.

alter table public.pedidos add column if not exists adicionais jsonb not null default '{}'::jsonb;
do $$ begin
 alter table public.pedidos add constraint pedidos_adicionais_objeto check(jsonb_typeof(adicionais)='object');
exception when duplicate_object then null;end $$;

-- Salva os dados adicionais (substitui o conjunto inteiro; campo vazio sai). Só a equipe de atendimento,
-- com o pedido ainda aberto (na fila, em atendimento ou com a IA).
create or replace function public.atendimento_adicionais(p_id uuid,p_dados jsonb)
returns public.pedidos language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); v_row public.pedidos; d jsonb=coalesce(p_dados,'{}'::jsonb); clean jsonb='{}'::jsonb; k text; v text;
 limites constant jsonb='{"nome_mae":160,"nome_pai":160,"email_2":160,"telefone_2":20,"endereco_2":300,"informacoes_adicionais":1000}';
begin
 if not apoiarcred_private.pode_atender(me) then raise insufficient_privilege;end if;
 if jsonb_typeof(d)<>'object' then raise invalid_parameter_value using message='Dados adicionais inválidos.';end if;
 for k in select jsonb_object_keys(d) loop
  if not limites ? k then raise invalid_parameter_value using message='Campo desconhecido: '||k||'.';end if;
  if jsonb_typeof(d->k) not in ('string','null') then raise invalid_parameter_value using message='Dados adicionais inválidos.';end if;
  v:=nullif(regexp_replace(btrim(coalesce(d->>k,'')),'[\r\t ]+',' ','g'),'');
  if v is null then continue;end if;
  if length(v)>(limites->>k)::int then
   raise invalid_parameter_value using message='O campo '||k||' pode ter até '||(limites->>k)||' caracteres.';end if;
  if k='email_2' and v!~'^[^@\s]+@[^@\s]+\.[^@\s]+$' then
   raise invalid_parameter_value using message='Informe um e-mail válido no segundo e-mail.';end if;
  if k='telefone_2' then
   v:=regexp_replace(v,'\D','','g');
   if v!~'^\d{10,13}$' then raise invalid_parameter_value using message='O segundo telefone precisa ter DDD (10 a 13 dígitos).';end if;
  end if;
  clean:=clean||jsonb_build_object(k,v);
 end loop;
 select * into v_row from public.pedidos p where p.id=p_id for update;
 if not found then raise no_data_found using message='Pedido não encontrado.';end if;
 if v_row.status not in ('aguardando','processando','solicitado') then
  raise invalid_parameter_value using message='Este pedido já foi respondido.';end if;
 update public.pedidos p set adicionais=clean,updated_at=now() where p.id=p_id returning * into v_row;
 return v_row;
end $$;
revoke all on function public.atendimento_adicionais(uuid,jsonb) from public,anon;
grant execute on function public.atendimento_adicionais(uuid,jsonb) to authenticated;

-- Casos reais da IA do boleto: a prévia do prompt também mostra os dados adicionais.
create or replace function public.admin_ia_boleto_casos()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return jsonb_build_object(
  'teste',(select v.id from public.ia_boleto_conversas v where v.teste and v.situacao in ('na_fila','em_andamento')
           order by v.iniciado_em desc limit 1),
  'casos',coalesce((select jsonb_agg(x order by x.created_at) from (
   select p.id,p.nome,p.cpf,p.telefone,p.convenio,p.valor_parcela,p.created_at,t.name as empresa,
    p.dados->>'email' as email,p.dados,p.adicionais,p.dados->>'produto' as produto,p.dados->>'data_nascimento' as data_nascimento,
    (select v.situacao from public.ia_boleto_conversas v where v.pedido_id=p.id order by v.iniciado_em desc limit 1) as ultima_ia
   from public.pedidos p left join apoiarcred_private.tenants t on t.id=p.tenant_id
   where p.modulo='boleto' and p.provedor='digimais' and p.status='aguardando' and p.atendente_id is null and p.telefone is not null
   order by p.created_at limit 200) x),'[]'::jsonb));
end $$;
revoke all on function public.admin_ia_boleto_casos() from public,anon;
grant execute on function public.admin_ia_boleto_casos() to authenticated;

-- Robô: o pedido entregue à IA leva os dados adicionais (igual à versão de upgrade_ia_boleto_caso_real/revisao,
-- com 'adicionais' no pedido).
create or replace function public.ia_boleto_proximo(p_agora timestamptz default now())
returns jsonb language plpgsql security definer set search_path='' as $$
declare c apoiarcred_private.ia_boleto_config; p public.pedidos; q public.ia_boleto_conversas; v_id uuid;
 agora timestamp=(coalesce(p_agora,now()) at time zone 'America/Sao_Paulo');
begin
 perform pg_advisory_xact_lock(hashtext('apoiarcred.ia_boleto_proximo'));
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
  where x.modulo='boleto' and x.provedor='digimais' and x.telefone is not null
    and ((x.status='aguardando' and not exists(select 1 from public.ia_boleto_conversas v where v.pedido_id=x.id))
      or (x.status='solicitado' and x.atendente_id is null and x.revisao_respondida_em is not null
          and (select v.situacao from public.ia_boleto_conversas v where v.pedido_id=x.id order by v.iniciado_em desc limit 1)='revisao'))
  order by x.created_at limit 1 for update skip locked;
  if not found then return null;end if;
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
   'produto',p.dados->>'produto','email',p.dados->>'email','dados',p.dados,'adicionais',p.adicionais));
end $$;
revoke all on function public.ia_boleto_proximo(timestamptz) from public,anon,authenticated;
grant execute on function public.ia_boleto_proximo(timestamptz) to service_role;
