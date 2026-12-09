-- Atendimento: o atendente marca um pedido que precisa de ação do usuário (ex.: endereço incorreto).
-- O pedido continua aberto; o usuário é avisado ao entrar, corrige os dados (ou responde) e o pedido volta
-- ao atendente com a etiqueta "Usuário respondeu". Pedido com revisão pendente = revisao_motivo preenchido
-- e revisao_respondida_em vazio, enquanto estiver aberto.
-- Depende de upgrade_atendimento.sql e upgrade_boleto_campos.sql.

begin;

alter table public.pedidos
 add column if not exists revisao_motivo text check(revisao_motivo in ('endereco','contrato','telefone','dados_cliente','protocolo','documento','outro')),
 add column if not exists revisao_detalhe text check(length(revisao_detalhe)<=500),
 add column if not exists revisao_pedida_em timestamptz,
 add column if not exists revisao_por uuid references auth.users(id) on delete set null,
 add column if not exists revisao_respondida_em timestamptz,
 add column if not exists revisao_resposta text check(length(revisao_resposta)<=1000);
create index if not exists pedidos_revisao_pendente on public.pedidos(tenant_id,revisao_pedida_em)
 where revisao_motivo is not null and revisao_respondida_em is null;

-- Equipe: pede a revisão (motivo e o que o usuário precisa fazer) ou retira o pedido (p_motivo nulo).
create or replace function public.atendimento_pedir_revisao(p_id uuid,p_motivo text,p_detalhe text default null)
returns public.pedidos language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); v_row public.pedidos; v_det text=nullif(btrim(coalesce(p_detalhe,'')),'');
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 select * into v_row from public.pedidos where id=p_id for update;
 if not found then raise no_data_found using message='Pedido não encontrado.';end if;
 if v_row.status not in ('aguardando','processando','solicitado') then
  raise invalid_parameter_value using message='Este pedido já foi respondido.';end if;
 if p_motivo is null then
  update public.pedidos set revisao_motivo=null,revisao_detalhe=null,revisao_pedida_em=null,revisao_por=null,
   revisao_respondida_em=null,revisao_resposta=null where id=p_id returning * into v_row;
  return v_row;
 end if;
 if p_motivo not in ('endereco','contrato','telefone','dados_cliente','protocolo','documento','outro') then
  raise invalid_parameter_value using message='Motivo inválido.';end if;
 if p_motivo='outro' and v_det is null then raise invalid_parameter_value using message='Descreva o que o usuário precisa fazer.';end if;
 if length(v_det)>500 then raise invalid_parameter_value using message='Use até 500 caracteres.';end if;
 update public.pedidos set revisao_motivo=p_motivo,revisao_detalhe=v_det,revisao_pedida_em=now(),revisao_por=me,
  revisao_respondida_em=null,revisao_resposta=null,
  -- Quem pediu a revisão fica com o pedido (sai da fila de novos).
  status=case when status='aguardando' then case modulo when 'boleto' then 'solicitado' else 'processando' end else status end,
  atendente_id=coalesce(atendente_id,me),assumido_em=coalesce(assumido_em,now())
 where id=p_id returning * into v_row;
 return v_row;
end $$;
revoke all on function public.atendimento_pedir_revisao(uuid,text,text) from public,anon;
grant execute on function public.atendimento_pedir_revisao(uuid,text,text) to authenticated;

-- Pedidos visíveis ao usuário (os próprios; a empresa inteira para quem vê a empresa).
create or replace function apoiarcred_private.pedido_do_usuario(p public.pedidos)
returns boolean language sql stable security definer set search_path='' as $$
 select auth.uid() is not null and p.tenant_id=apoiarcred_private.current_tenant()
  and (p.user_id=auth.uid() or apoiarcred_private.current_sees_company());
$$;
revoke all on function apoiarcred_private.pedido_do_usuario(public.pedidos) from public,anon;
grant execute on function apoiarcred_private.pedido_do_usuario(public.pedidos) to authenticated;

-- Para o aviso ao entrar: os pedidos que esperam uma ação do usuário.
create or replace function public.pedidos_revisao_pendentes()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',p.id,'modulo',p.modulo,'provedor',p.provedor,'nome',p.nome,
   'motivo',p.revisao_motivo,'detalhe',p.revisao_detalhe,'pedida_em',p.revisao_pedida_em) order by p.revisao_pedida_em),'[]'::jsonb)
 from public.pedidos p
 where p.revisao_motivo is not null and p.revisao_respondida_em is null
  and p.status in ('aguardando','processando','solicitado') and apoiarcred_private.pedido_do_usuario(p);
$$;
revoke all on function public.pedidos_revisao_pendentes() from public,anon;
grant execute on function public.pedidos_revisao_pendentes() to authenticated;

-- Usuário: corrige qualquer dado da proposta (não o CPF) e/ou responde ao atendente. Só os campos dos formulários.
create or replace function public.pedido_revisao_responder(p_id uuid,p_resposta text default null,p_dados jsonb default '{}'::jsonb)
returns public.pedidos language plpgsql security definer set search_path='' as $$
declare v_row public.pedidos; d jsonb=coalesce(p_dados,'{}'::jsonb); v_resp text=nullif(btrim(coalesce(p_resposta,'')),'');
 k text; v text; clean jsonb='{}'::jsonb; v_num numeric; v_fone text;
begin
 if auth.uid() is null then raise insufficient_privilege;end if;
 select * into v_row from public.pedidos where id=p_id for update;
 if not found or not apoiarcred_private.pedido_do_usuario(v_row) then raise no_data_found using message='Pedido não encontrado.';end if;
 if v_row.revisao_motivo is null or v_row.revisao_respondida_em is not null or v_row.status not in ('aguardando','processando','solicitado') then
  raise invalid_parameter_value using message='Este pedido não está esperando uma revisão sua.';end if;
 if jsonb_typeof(d)<>'object' then raise invalid_parameter_value using message='Dados inválidos.';end if;
 for k,v in select key,btrim(value) from jsonb_each_text(d) loop
  if k not in ('nome','convenio','data_nascimento','telefone','email','valor_parcela','cep','logradouro','numero',
   'complemento','bairro','cidade','uf','protocolo','produto') then raise invalid_parameter_value using message='Campo não pode ser alterado: '||k;end if;
  if k='complemento' and v='' then clean:=clean||jsonb_build_object(k,'');continue;end if;
  if v='' or length(v)>160 then raise invalid_parameter_value using message='Preencha o campo '||k||' (até 160 caracteres).';end if;
  if k='cep' then v:=regexp_replace(v,'\D','','g');if v!~'^[0-9]{8}$' then raise invalid_parameter_value using message='CEP inválido.';end if;end if;
  if k='produto' and v not in ('cartao_consignado','cartao_beneficio') then raise invalid_parameter_value using message='Produto inválido.';end if;
  if k='uf' then v:=upper(v);if v!~'^[A-Z]{2}$' then raise invalid_parameter_value using message='UF inválida.';end if;end if;
  if k='email' then v:=lower(v);if v!~'^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise invalid_parameter_value using message='E-mail inválido.';end if;end if;
  if k='telefone' then v_fone:=regexp_replace(v,'\D','','g');if v_fone!~'^[0-9]{10,13}$' then raise invalid_parameter_value using message='Telefone inválido.';end if;v:=v_fone;end if;
  if k='valor_parcela' then
   begin v_num:=replace(replace(v,'.',''),',','.')::numeric;exception when others then v_num:=null;end;
   if v_num is null or v_num<=0 then raise invalid_parameter_value using message='Valor da parcela inválido.';end if;
   clean:=clean||jsonb_build_object(k,round(v_num,2));continue;
  end if;
  if k='data_nascimento' then
   begin perform v::date;exception when others then raise invalid_parameter_value using message='Data de nascimento inválida.';end;
  end if;
  clean:=clean||jsonb_build_object(k,v);
 end loop;
 if v_resp is null and clean='{}'::jsonb then raise invalid_parameter_value using message='Corrija os dados ou escreva uma resposta ao atendente.';end if;
 if length(v_resp)>1000 then raise invalid_parameter_value using message='Use até 1000 caracteres na resposta.';end if;
 update public.pedidos set dados=dados||(clean-'produto'),
  nome=coalesce(clean->>'nome',nome),convenio=coalesce(clean->>'convenio',convenio),telefone=coalesce(clean->>'telefone',telefone),
  valor_parcela=coalesce((clean->>'valor_parcela')::numeric,valor_parcela),produto=coalesce(clean->>'produto',produto),
  revisao_respondida_em=now(),revisao_resposta=v_resp
 where id=p_id returning * into v_row;
 return v_row;
end $$;
revoke all on function public.pedido_revisao_responder(uuid,text,jsonb) from public,anon;
grant execute on function public.pedido_revisao_responder(uuid,text,jsonb) to authenticated;

commit;
