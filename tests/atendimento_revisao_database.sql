-- Atendimento: o atendente pede uma revisão ao usuário (ex.: endereço incorreto); o usuário é avisado,
-- corrige os dados e o pedido volta ao atendente. Outra empresa não vê nem responde.
begin;
create temporary table ar as select gen_random_uuid() dono,gen_random_uuid() adm,gen_random_uuid() outro,null::uuid pedido;
grant select,update on ar to authenticated;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@ar.invalid' from ar,unnest(array[dono,adm,outro]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@ar.invalid' from ar
 union all select adm,'admin','Equipe',adm::text||'@ar.invalid' from ar
 union all select outro,'partner','O',outro::text||'@ar.invalid' from ar;
do $$ declare company uuid=apoiarcred_private.user_tenant((select dono from ar)); begin
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(company,'boleto.solicitar') on conflict do nothing;
 insert into apoiarcred_private.role_permissions(role_id,permission_key)
  select r.id,'boleto.solicitar' from apoiarcred_private.tenant_roles r where r.tenant_id=company on conflict do nothing;
end $$;
set local role authenticated;
do $$
declare f ar; r public.pedidos; l jsonb;
begin
 select * into f from ar;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.pedido_boleto_direto('digimais','52998224725','cartao_consignado','{"nome":"Maria Souza","convenio":"SIAPE","data_nascimento":"1970-05-01","telefone":"71999998888","email":"m@x.com",
  "cep":"40000-000","logradouro":"Rua A","numero":"10","bairro":"Centro","cidade":"Salvador","uf":"BA","valor_parcela":"412,90"}');
 update ar set pedido=r.id;
 if public.pedidos_revisao_pendentes()<>'[]' then raise exception 'Sem revisão já aparece pendente';end if;
 -- Só a equipe pede revisão.
 begin perform public.atendimento_pedir_revisao(r.id,'endereco','x');raise exception 'Usuário pediu revisão';
 exception when insufficient_privilege then null;end;
 begin perform public.pedido_revisao_responder(r.id,'oi');raise exception 'Respondeu sem revisão';
 exception when invalid_parameter_value then null;end;

 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 begin perform public.atendimento_pedir_revisao(r.id,'outro',' ');raise exception 'Outro sem descrição';
 exception when invalid_parameter_value then null;end;
 begin perform public.atendimento_pedir_revisao(r.id,'sei_la','x');raise exception 'Motivo inválido';
 exception when invalid_parameter_value then null;end;
 r:=public.atendimento_pedir_revisao(r.id,'endereco','O CEP não bate com a rua. Confira o endereço do contrato.');
 if r.status<>'solicitado' or r.atendente_id<>f.adm or r.revisao_motivo<>'endereco' or r.revisao_pedida_em is null then raise exception 'Revisão: %',row_to_json(r);end if;
 if not exists(select 1 from jsonb_array_elements(public.atendimento_listar(true)) x where x->>'id'=r.id::text and x->>'revisao_motivo'='endereco')
  then raise exception 'Atendimento não mostra a revisão';end if;

 -- Outra empresa não vê nem responde.
 perform set_config('request.jwt.claim.sub',f.outro::text,true);
 if public.pedidos_revisao_pendentes()<>'[]' then raise exception 'Outra empresa vê a revisão';end if;
 begin perform public.pedido_revisao_responder(r.id,'oi');raise exception 'Outra empresa respondeu';
 exception when no_data_found then null;end;

 -- O dono é avisado e corrige o endereço.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 l:=public.pedidos_revisao_pendentes();
 if jsonb_array_length(l)<>1 or l->0->>'motivo'<>'endereco' or l->0->>'detalhe' not like 'O CEP%' then raise exception 'Aviso: %',l;end if;
 begin perform public.pedido_revisao_responder(r.id,null,'{}');raise exception 'Resposta vazia';
 exception when invalid_parameter_value then null;end;
 begin perform public.pedido_revisao_responder(r.id,null,'{"status":"emitido"}');raise exception 'Alterou campo proibido';
 exception when invalid_parameter_value then null;end;
 begin perform public.pedido_revisao_responder(r.id,null,'{"cep":"123"}');raise exception 'CEP inválido';
 exception when invalid_parameter_value then null;end;
 begin perform public.pedido_revisao_responder(r.id,null,'{"cpf":"11144477735"}');raise exception 'Alterou o CPF';
 exception when invalid_parameter_value then null;end;
 begin perform public.pedido_revisao_responder(r.id,null,'{"produto":"pix"}');raise exception 'Produto inválido';
 exception when invalid_parameter_value then null;end;
 r:=public.pedido_revisao_responder(r.id,'Corrigido conforme o contrato.','{"cep":"41.820-020","logradouro":"Av. Tancredo Neves","numero":"620","uf":"ba","produto":"cartao_beneficio","valor_parcela":"399,90"}');
 if r.produto<>'cartao_beneficio' or r.dados ? 'produto' or r.valor_parcela<>399.90 or (r.dados->>'valor_parcela')::numeric<>399.90 then raise exception 'Outros dados da proposta: %',row_to_json(r);end if;
 if r.dados->>'cep'<>'41820020' or r.dados->>'uf'<>'BA' or r.dados->>'logradouro'<>'Av. Tancredo Neves' or r.dados->>'email'<>'m@x.com'
  or r.revisao_respondida_em is null or r.revisao_resposta<>'Corrigido conforme o contrato.' then raise exception 'Correção: %',row_to_json(r);end if;
 if public.pedidos_revisao_pendentes()<>'[]' then raise exception 'Continua pendente depois de responder';end if;
 begin perform public.pedido_revisao_responder(r.id,'de novo');raise exception 'Respondeu duas vezes';
 exception when invalid_parameter_value then null;end;

 -- A equipe pode pedir de novo ou retirar; pedido respondido não aceita revisão.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 r:=public.atendimento_pedir_revisao(r.id,'contrato','E-mail diferente do contrato.');
 if r.revisao_respondida_em is not null or r.revisao_resposta is not null then raise exception 'Nova revisão não limpou a resposta';end if;
 r:=public.atendimento_pedir_revisao(r.id,null);
 if r.revisao_motivo is not null then raise exception 'Não retirou';end if;
 perform public.atendimento_responder(r.id,'recusado','{}','Cliente sem contrato.');
 begin perform public.atendimento_pedir_revisao(r.id,'endereco','x');raise exception 'Revisão em pedido respondido';
 exception when invalid_parameter_value then null;end;
end $$;
reset role;
rollback;
