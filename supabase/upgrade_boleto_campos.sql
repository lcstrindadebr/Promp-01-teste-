-- Fase 8 · Solicitação de boleto com os campos de cada banco (docs/plano-diretor.md, seção 3.2).
-- • Nos dois bancos, primeiro o produto: cartão consignado ou cartão benefício.
-- • Digi+: nome completo, CPF, convênio, data de nascimento, telefone e os dados do contrato Digi+
--   (e-mail, endereço completo com CEP e valor da parcela do cartão), todos obrigatórios.
-- • Master: nome, CPF e convênio; com a fatura enquadrada, o número do protocolo do 0800 Master
--   (0800 88 10011) é obrigatório.
-- • Saldo Master: quem responde no Atendimento informa "Fatura enquadrada" e "Saldo credor" (sim/não).
-- Um cliente por vez (sem boleto em lote). Depende de upgrade_atendimento.sql.

begin;

alter table public.pedidos add column if not exists produto text
 check(produto in ('cartao_consignado','cartao_beneficio'));
alter table public.pedidos add column if not exists dados jsonb not null default '{}'::jsonb
 check(jsonb_typeof(dados)='object');

-- O pedido de boleto passa a receber o produto e os dados do formulário.
drop function if exists public.pedido_boleto(uuid,uuid,text);
create or replace function public.pedido_boleto(p_consulta uuid default null,p_pedido uuid default null,p_observacao text default null,
 p_produto text default null,p_dados jsonb default '{}'::jsonb)
returns public.pedidos language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; sees boolean; job public.consulta_jobs; origem public.pedidos; v_row public.pedidos;
 d jsonb=coalesce(p_dados,'{}'::jsonb); v_nome text; v_conv text; v_fone text; v_parc numeric; v_nasc date; v_email text;
 v_cep text; v_uf text; v_prot text; v_enq boolean; v_dados jsonb; v_obs text=nullif(btrim(coalesce(p_observacao,'')),'');
 txt text;
begin
 if me is null then raise insufficient_privilege;end if;
 if not apoiarcred_private.has_permission(me,'boleto.solicitar') then
  raise insufficient_privilege using message='Solicitação de boleto não liberada para este usuário.';
 end if;
 if (p_consulta is null)=(p_pedido is null) then raise invalid_parameter_value using message='Informe a consulta de saldo de origem.';end if;
 if jsonb_typeof(d)<>'object' then raise invalid_parameter_value using message='Dados do pedido inválidos.';end if;
 company:=apoiarcred_private.user_tenant(me);
 sees:=apoiarcred_private.has_permission(me,'dados.ver_empresa');

 -- Origem: consulta Digi+ com saldo ou pedido de saldo Master concluído (como antes).
 if p_consulta is not null then
  select * into job from public.consulta_jobs j where j.id=p_consulta and j.tenant_id=company and (sees or j.user_id=me);
  if not found then raise no_data_found using message='Consulta não encontrada.';end if;
  if job.status<>'concluida' or coalesce(job.saldo_liquidacao,0)<=0 then
   raise invalid_parameter_value using message='O boleto só pode ser pedido para uma consulta com saldo.';
  end if;
  if exists(select 1 from public.pedidos p where p.origem_consulta=job.id and p.status in ('aguardando','solicitado','emitido')) then
   raise unique_violation using message='Já existe um boleto pedido para esta consulta.';
  end if;
 else
  select * into origem from public.pedidos p where p.id=p_pedido and p.tenant_id=company and (sees or p.user_id=me);
  if not found then raise no_data_found using message='Pedido não encontrado.';end if;
  if origem.modulo<>'saldo' or origem.status<>'concluida' then
   raise invalid_parameter_value using message='O boleto só pode ser pedido para um saldo encontrado.';
  end if;
  if exists(select 1 from public.pedidos p where p.origem_pedido=origem.id and p.status in ('aguardando','solicitado','emitido')) then
   raise unique_violation using message='Já existe um boleto pedido para este saldo.';
  end if;
 end if;

 if p_produto is null or p_produto not in ('cartao_consignado','cartao_beneficio') then
  raise invalid_parameter_value using message='Escolha o produto: cartão consignado ou cartão benefício.';
 end if;
 v_nome:=regexp_replace(btrim(coalesce(d->>'nome',job.nome,origem.nome,'')),'\s+',' ','g');
 v_conv:=btrim(coalesce(d->>'convenio',origem.convenio,''));
 if length(v_conv) not between 1 and 120 then raise invalid_parameter_value using message='Informe o convênio do cliente.';end if;

 if p_consulta is not null then
  -- Digi+: todos os campos obrigatórios; os do contrato devem ser iguais aos do contrato no Digi+.
  if length(v_nome) not between 5 and 160 or v_nome!~'\S+ \S+' then raise invalid_parameter_value using message='Informe o nome completo do cliente.';end if;
  begin v_nasc:=nullif(d->>'data_nascimento','')::date;exception when others then v_nasc:=null;end;
  if v_nasc is null or v_nasc>current_date-interval '18 years' or v_nasc<current_date-interval '110 years' then
   raise invalid_parameter_value using message='Informe a data de nascimento do cliente.';end if;
  v_fone:=regexp_replace(coalesce(d->>'telefone',job.telefone,''),'\D','','g');
  if v_fone!~'^[0-9]{10,13}$' then raise invalid_parameter_value using message='Informe o telefone com DDD.';end if;
  v_email:=lower(btrim(coalesce(d->>'email','')));
  if length(v_email)>160 or v_email!~'^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise invalid_parameter_value using message='Informe o e-mail usado no contrato Digi+.';end if;
  v_cep:=regexp_replace(coalesce(d->>'cep',''),'\D','','g');
  if v_cep!~'^[0-9]{8}$' then raise invalid_parameter_value using message='Informe o CEP com 8 números.';end if;
  foreach txt in array array['logradouro','numero','bairro','cidade'] loop
   if length(btrim(coalesce(d->>txt,''))) not between 1 and 160 then
    raise invalid_parameter_value using message='Informe o endereço completo do contrato ('||case txt when 'logradouro' then 'rua' when 'numero' then 'número' else txt end||').';
   end if;
  end loop;
  if length(coalesce(d->>'complemento',''))>80 then raise invalid_parameter_value using message='Complemento muito longo.';end if;
  v_uf:=upper(btrim(coalesce(d->>'uf','')));
  if v_uf not in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO') then
   raise invalid_parameter_value using message='Informe o estado (UF) do endereço.';end if;
  begin v_parc:=nullif(replace(d->>'valor_parcela',',','.'),'')::numeric;exception when others then v_parc:=null;end;
  if v_parc is null or v_parc<=0 or v_parc>=1000000 then raise invalid_parameter_value using message='Informe o valor da parcela do cartão.';end if;
  v_dados:=jsonb_build_object('data_nascimento',v_nasc,'email',v_email,'cep',v_cep,
   'logradouro',btrim(d->>'logradouro'),'numero',btrim(d->>'numero'),'complemento',nullif(btrim(coalesce(d->>'complemento','')),''),
   'bairro',btrim(d->>'bairro'),'cidade',btrim(d->>'cidade'),'uf',v_uf);
  insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,convenio,valor_parcela,saldo_referencia,origem_consulta,
   observacao,produto,dados)
  values(company,me,'boleto','digimais',v_nome,job.cpf,v_fone,v_conv,round(v_parc,2),job.saldo_liquidacao,job.id,v_obs,p_produto,v_dados)
  returning * into v_row;
 else
  -- Master: nome, CPF e convênio; com a fatura enquadrada, o protocolo do 0800 Master é obrigatório.
  if length(v_nome) not between 1 and 160 then raise invalid_parameter_value using message='Informe o nome do cliente.';end if;
  v_enq:=case jsonb_typeof(origem.resultado->'fatura_enquadrada') when 'boolean' then (origem.resultado->>'fatura_enquadrada')::boolean end;
  v_prot:=nullif(btrim(coalesce(d->>'protocolo','')),'');
  if v_prot is not null and v_prot!~'^[0-9A-Za-z./ -]{4,40}$' then raise invalid_parameter_value using message='Número do protocolo inválido.';end if;
  if v_enq is true and v_prot is null then
   raise invalid_parameter_value using message='A fatura do cliente está enquadrada: informe o número do protocolo do 0800 Master (0800 88 10011).';
  end if;
  v_dados:=jsonb_strip_nulls(jsonb_build_object('protocolo',v_prot,'fatura_enquadrada',v_enq,
   'saldo_credor',case jsonb_typeof(origem.resultado->'saldo_credor') when 'boolean' then (origem.resultado->>'saldo_credor')::boolean end));
  insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,convenio,valor_parcela,saldo_referencia,origem_pedido,
   observacao,produto,dados)
  values(company,me,'boleto',origem.provedor,v_nome,origem.cpf,origem.telefone,v_conv,
   coalesce(nullif(origem.resultado->>'valor_parcela','')::numeric,origem.valor_parcela),
   nullif(origem.resultado->>'saldo_liquidacao','')::numeric,origem.id,v_obs,p_produto,v_dados)
  returning * into v_row;
 end if;
 return v_row;
end $$;
revoke all on function public.pedido_boleto(uuid,uuid,text,text,jsonb) from public,anon;
grant execute on function public.pedido_boleto(uuid,uuid,text,text,jsonb) to authenticated;

-- Saldo Master concluído: "Fatura enquadrada" e "Saldo credor" são obrigatórios na resposta.
do $$
declare def text=pg_get_functiondef('public.atendimento_responder(uuid,text,jsonb,text)'::regprocedure);
 alvo text='if n is not null and n between 1 and 600 then v_out:=v_out||jsonb_build_object(''total_parcelas'',n);end if;';
begin
 if position('fatura_enquadrada' in def)>0 then return;end if;
 if position(alvo in def)=0 then raise exception 'atendimento_responder mudou; revise a migração';end if;
 def:=replace(def,alvo,alvo||chr(10)||
  '  if v_row.provedor=''master'' and p_status=''concluida'' then'||chr(10)||
  '   if jsonb_typeof(r->''fatura_enquadrada'') is distinct from ''boolean'' or jsonb_typeof(r->''saldo_credor'') is distinct from ''boolean'' then'||chr(10)||
  '    raise invalid_parameter_value using message=''Marque se a fatura está enquadrada e se há saldo credor.'';'||chr(10)||
  '   end if;'||chr(10)||
  '   v_out:=v_out||jsonb_build_object(''fatura_enquadrada'',(r->>''fatura_enquadrada'')::boolean,''saldo_credor'',(r->>''saldo_credor'')::boolean);'||chr(10)||
  '  end if;');
 execute def;
end $$;

commit;
