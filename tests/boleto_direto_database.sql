-- Boleto de quitação direto: sem consulta de saldo antes; mesmas regras de cada banco; um pedido aberto por CPF e banco.
begin;
create temporary table bd as select gen_random_uuid() dono;
grant select on bd to authenticated;
insert into auth.users(id,aud,role,email) select dono,'authenticated','authenticated',dono::text||'@bd.invalid' from bd;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@bd.invalid' from bd;
do $$ declare company uuid=apoiarcred_private.user_tenant((select dono from bd)); begin
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(company,'boleto.solicitar') on conflict do nothing;
 insert into apoiarcred_private.role_permissions(role_id,permission_key)
  select r.id,'boleto.solicitar' from apoiarcred_private.tenant_roles r where r.tenant_id=company on conflict do nothing;
end $$;
select set_config('request.jwt.claim.sub',(select dono::text from bd),true);
do $$
declare r public.pedidos; digi jsonb='{"nome":"Maria Souza","convenio":"SIAPE","data_nascimento":"1970-05-01","telefone":"71999998888","email":"m@x.com",
 "cep":"40000-000","logradouro":"Rua A","numero":"10","bairro":"Centro","cidade":"Salvador","uf":"BA","valor_parcela":"412,90"}';
begin
 -- Digi+ exige os dados do contrato.
 begin perform public.pedido_boleto_direto('digimais','52998224725','cartao_consignado','{"nome":"Maria Souza","convenio":"SIAPE"}');
  raise exception 'Digi+ sem dados do contrato passou';
 exception when invalid_parameter_value then null;end;
 r:=public.pedido_boleto_direto('digimais','529.982.247-25','cartao_consignado',digi,'Cliente com pressa');
 if r.modulo<>'boleto' or r.provedor<>'digimais' or r.status<>'aguardando' or r.origem_consulta is not null or not (r.dados->>'direto')::boolean
  or r.valor_parcela<>412.90 or r.dados->>'email'<>'m@x.com' then raise exception 'Pedido Digi+ direto errado: %',row_to_json(r);end if;
 -- Um pedido aberto por CPF e banco.
 begin perform public.pedido_boleto_direto('digimais','52998224725','cartao_beneficio',digi);raise exception 'Duplicou o pedido';
 exception when unique_violation then null;end;
 -- Master: só nome e convênio; protocolo opcional.
 r:=public.pedido_boleto_direto('master','52998224725','cartao_beneficio','{"nome":"Maria","convenio":"Gov BA","protocolo":"ABC-1234"}');
 if r.provedor<>'master' or r.dados->>'protocolo'<>'ABC-1234' or r.valor_parcela is not null then raise exception 'Master direto errado';end if;
 begin perform public.pedido_boleto_direto('itau','52998224725','cartao_beneficio','{}');raise exception 'Banco inválido passou';
 exception when invalid_parameter_value then null;end;
end $$;
rollback;
