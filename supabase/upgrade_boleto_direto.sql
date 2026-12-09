-- Boleto de quitação direto: pedir o boleto sem ter consultado o saldo antes (página "Boleto de quitação").
-- Mesmas regras do pedido a partir do saldo: Digi+ exige os dados do contrato (o Digi+ envia o boleto ao
-- e-mail do contrato); Master exige nome e convênio, e o protocolo do 0800 quando a fatura estiver enquadrada.
-- Um pedido aberto por CPF e banco na empresa.
create or replace function public.pedido_boleto_direto(p_banco text,p_cpf text,p_produto text,p_dados jsonb default '{}'::jsonb,p_observacao text default null)
returns public.pedidos language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; v_row public.pedidos; d jsonb=coalesce(p_dados,'{}'::jsonb);
 v_cpf text=regexp_replace(coalesce(p_cpf,''),'\D','','g'); v_nome text; v_conv text; v_fone text; v_parc numeric; v_nasc date;
 v_email text; v_cep text; v_uf text; v_prot text; v_dados jsonb; v_obs text=nullif(btrim(coalesce(p_observacao,'')),''); txt text;
begin
 if me is null then raise insufficient_privilege;end if;
 if not apoiarcred_private.has_permission(me,'boleto.solicitar') then
  raise insufficient_privilege using message='Solicitação de boleto não liberada para este usuário.';end if;
 if p_banco is null or p_banco not in ('digimais','master') then raise invalid_parameter_value using message='Escolha o banco: Digi+ ou Master.';end if;
 if v_cpf!~'^[0-9]{11}$' then raise invalid_parameter_value using message='Informe um CPF com 11 números.';end if;
 if jsonb_typeof(d)<>'object' then raise invalid_parameter_value using message='Dados do pedido inválidos.';end if;
 if p_produto is null or p_produto not in ('cartao_consignado','cartao_beneficio') then
  raise invalid_parameter_value using message='Escolha o produto: cartão consignado ou cartão benefício.';end if;
 company:=apoiarcred_private.user_tenant(me);
 if exists(select 1 from public.pedidos p where p.tenant_id=company and p.modulo='boleto' and p.provedor=p_banco and p.cpf=v_cpf
   and p.status in ('aguardando','solicitado')) then
  raise unique_violation using message='Já existe um boleto em andamento para este CPF neste banco.';end if;
 v_nome:=regexp_replace(btrim(coalesce(d->>'nome','')),'\s+',' ','g');
 v_conv:=btrim(coalesce(d->>'convenio',''));
 if length(v_conv) not between 1 and 120 then raise invalid_parameter_value using message='Informe o convênio do cliente.';end if;
 begin v_parc:=nullif(replace(d->>'valor_parcela',',','.'),'')::numeric;exception when others then v_parc:=null;end;
 v_fone:=nullif(regexp_replace(coalesce(d->>'telefone',''),'\D','','g'),'');
 if p_banco='digimais' then
  if length(v_nome) not between 5 and 160 or v_nome!~'\S+ \S+' then raise invalid_parameter_value using message='Informe o nome completo do cliente.';end if;
  begin v_nasc:=nullif(d->>'data_nascimento','')::date;exception when others then v_nasc:=null;end;
  if v_nasc is null or v_nasc>current_date-interval '18 years' or v_nasc<current_date-interval '110 years' then
   raise invalid_parameter_value using message='Informe a data de nascimento do cliente.';end if;
  if coalesce(v_fone,'')!~'^[0-9]{10,13}$' then raise invalid_parameter_value using message='Informe o telefone com DDD.';end if;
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
  if v_parc is null or v_parc<=0 or v_parc>=1000000 then raise invalid_parameter_value using message='Informe o valor da parcela do cartão.';end if;
  v_dados:=jsonb_build_object('direto',true,'data_nascimento',v_nasc,'email',v_email,'cep',v_cep,
   'logradouro',btrim(d->>'logradouro'),'numero',btrim(d->>'numero'),'complemento',nullif(btrim(coalesce(d->>'complemento','')),''),
   'bairro',btrim(d->>'bairro'),'cidade',btrim(d->>'cidade'),'uf',v_uf);
 else
  if length(v_nome) not between 1 and 160 then raise invalid_parameter_value using message='Informe o nome do cliente.';end if;
  if v_fone is not null and v_fone!~'^[0-9]{10,13}$' then raise invalid_parameter_value using message='Telefone inválido: use DDD e número.';end if;
  if v_parc is not null and (v_parc<=0 or v_parc>=1000000) then raise invalid_parameter_value using message='Valor da parcela inválido.';end if;
  v_prot:=nullif(btrim(coalesce(d->>'protocolo','')),'');
  if v_prot is not null and v_prot!~'^[0-9A-Za-z./ -]{4,40}$' then raise invalid_parameter_value using message='Número do protocolo inválido.';end if;
  v_dados:=jsonb_strip_nulls(jsonb_build_object('direto',true,'protocolo',v_prot));
 end if;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,convenio,valor_parcela,observacao,produto,dados)
 values(company,me,'boleto',p_banco,v_nome,v_cpf,v_fone,v_conv,round(v_parc,2),v_obs,p_produto,v_dados)
 returning * into v_row;
 return v_row;
end $$;
revoke all on function public.pedido_boleto_direto(text,text,text,jsonb,text) from public,anon;
grant execute on function public.pedido_boleto_direto(text,text,text,jsonb,text) to authenticated;
