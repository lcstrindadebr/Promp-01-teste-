-- Solicitação de boleto com os campos de cada banco (seção 3.2): produto, dados do cliente e do contrato Digi+,
-- caixas do saldo Master e protocolo do 0800 Master quando a fatura está enquadrada.
begin;
begin;
create temporary table bc as select gen_random_uuid() owner,gen_random_uuid() colega,gen_random_uuid() outro,
 gen_random_uuid() admin,gen_random_uuid() lot,null::uuid job,null::uuid master,null::uuid boleto;
grant select,update on bc to authenticated;
insert into auth.users(id,aud,role,email) select u,'authenticated','authenticated',u::text||'@bc.invalid' from bc,unnest(array[owner,colega,outro,admin]) u;
insert into apoiarcred_private.user_profiles(user_id,role,name,email)
 select u,'partner','P',u::text||'@bc.invalid' from bc,unnest(array[owner,colega,outro]) u
 union all select admin,'admin','Equipe',admin::text||'@bc.invalid' from bc;
-- O colega entra na empresa do dono como operador (vê só o que criou).
do $$ declare f bc; company uuid; role uuid; begin
 select * into f from bc;
 company:=apoiarcred_private.user_tenant(f.owner);
 delete from apoiarcred_private.tenant_members where user_id=f.colega;
 select id into role from apoiarcred_private.tenant_roles where tenant_id=company and code='operador';
 insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email) values(company,f.colega,role,'Colega','c@bc.invalid');
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
  select company,k from unnest(array['consulta.digimais.individual','consulta.master.individual','boleto.solicitar']) k on conflict do nothing;
 insert into apoiarcred_private.role_permissions(role_id,permission_key)
  select r.id,k from apoiarcred_private.tenant_roles r,unnest(array['consulta.digimais.individual','consulta.master.individual','boleto.solicitar']) k
  where r.tenant_id=company and r.code in ('administrador','operador') on conflict do nothing;
end $$;

-- O Master aparece no módulo de saldo para quem tem a permissão.
do $$ declare f bc; mods jsonb; begin
 select * into f from bc;
 mods:=apoiarcred_private.modules_for(f.colega);
 if not exists(select 1 from jsonb_array_elements(mods) m,jsonb_array_elements(m->'provedores') p
  where m->>'id'='saldo' and p->>'id'='master' and (p->>'individual')::boolean and not (p->>'lote')::boolean)
 then raise exception 'Master não aparece no saldo: %',mods;end if;
 if not apoiarcred_private.configured_permission(f.colega,'boleto.solicitar') then raise exception 'Operador sem boleto';end if;
end $$;

-- Uma consulta Digi+ com saldo e outra sem saldo, do colega.
alter table public.consulta_jobs disable trigger guard_partner_job;
alter table public.consulta_lotes disable trigger guard_partner_lot;
insert into public.consulta_lotes(id,user_id,nome,tipo) select lot,colega,'Individual','individual' from bc;
with j as (insert into public.consulta_jobs(lote_id,user_id,nome,cpf,telefone,status,saldo_liquidacao,valor_parcela,consultado_em)
 select lot,colega,'Maria','00000000191','11999999999','concluida',12345.67,456.78,now() from bc returning id)
update bc set job=(select id from j);
insert into public.consulta_jobs(lote_id,user_id,nome,cpf,telefone,status,saldo_liquidacao,consultado_em)
 select lot,colega,'João','00000000272','11999999999','saldo_indisponivel',0,now() from bc;

set local role authenticated;
do $$
declare f bc; p public.pedidos; m1 uuid; m2 uuid;
 ok jsonb='{"nome":"Maria  da Silva","convenio":"Governo da Bahia","data_nascimento":"1970-05-10","telefone":"(71) 98888-7777","email":"Maria@Exemplo.com","cep":"40.000-000","logradouro":"Rua A","numero":"10","complemento":"Ap 2","bairro":"Centro","cidade":"Salvador","uf":"ba","valor_parcela":"350,90"}';
 k text; msg text;
begin
 select * into f from bc;
 perform set_config('request.jwt.claim.sub',f.colega::text,true);
 -- Sem produto: recusa.
 begin perform public.pedido_boleto(p_consulta=>f.job,p_dados=>ok);raise exception 'Sem produto passou';
 exception when invalid_parameter_value then if sqlerrm not like 'Escolha o produto%' then raise;end if;end;
 begin perform public.pedido_boleto(p_consulta=>f.job,p_produto=>'consignado',p_dados=>ok);raise exception 'Produto inválido passou';
 exception when invalid_parameter_value then null;end;
 -- Digi+: cada campo obrigatório.
 foreach k in array array['convenio','data_nascimento','telefone','email','cep','logradouro','numero','bairro','cidade','uf','valor_parcela'] loop
  begin perform public.pedido_boleto(p_consulta=>f.job,p_produto=>'cartao_consignado',p_dados=>ok-k||case when k='telefone' then '{"telefone":""}'::jsonb else '{}' end);
   raise exception 'Digi+ sem % passou',k;
  exception when invalid_parameter_value then null;end;
 end loop;
 begin perform public.pedido_boleto(p_consulta=>f.job,p_produto=>'cartao_consignado',p_dados=>ok||'{"nome":"Maria"}');raise exception 'Nome incompleto passou';
 exception when invalid_parameter_value then if sqlerrm<>'Informe o nome completo do cliente.' then raise;end if;end;
 begin perform public.pedido_boleto(p_consulta=>f.job,p_produto=>'cartao_consignado',p_dados=>ok||'{"data_nascimento":"2015-01-01"}');raise exception 'Menor de idade passou';
 exception when invalid_parameter_value then null;end;
 begin perform public.pedido_boleto(p_consulta=>f.job,p_produto=>'cartao_consignado',p_dados=>ok||'{"email":"sem-arroba"}');raise exception 'E-mail inválido passou';
 exception when invalid_parameter_value then null;end;
 begin perform public.pedido_boleto(p_consulta=>f.job,p_produto=>'cartao_consignado',p_dados=>ok||'{"cep":"1234"}');raise exception 'CEP curto passou';
 exception when invalid_parameter_value then null;end;
 p:=public.pedido_boleto(p_consulta=>f.job,p_produto=>'cartao_beneficio',p_dados=>ok,p_observacao=>' ');
 if p.produto<>'cartao_beneficio' or p.nome<>'Maria da Silva' or p.telefone<>'71988887777' or p.convenio<>'Governo da Bahia'
  or p.valor_parcela<>350.90 or p.observacao is not null
  or p.dados<>'{"data_nascimento":"1970-05-10","email":"maria@exemplo.com","cep":"40000000","logradouro":"Rua A","numero":"10","complemento":"Ap 2","bairro":"Centro","cidade":"Salvador","uf":"BA"}'::jsonb
 then raise exception 'Boleto Digi+ errado: %',to_jsonb(p);end if;

 -- Master: dois saldos, um com a fatura enquadrada.
 m1:=(public.pedido_saldo_master('Ana','00000000353','Governo da Bahia',321.5)).id;
 m2:=(public.pedido_saldo_master('Bia','00000000434','Prefeitura',200)).id;
 update bc set master=m1,boleto=m2;
end $$;
reset role;

do $$ declare f bc; begin
 select * into f from bc;
 perform set_config('request.jwt.claim.sub',f.admin::text,true);
 -- Só sim ou não: texto não vale.
 begin perform public.atendimento_responder(f.master,'concluida','{"saldo_liquidacao":"8000","fatura_enquadrada":"sim","saldo_credor":false}');
  raise exception 'Caixa em texto passou';
 exception when invalid_parameter_value then null;end;
 perform public.atendimento_responder(f.master,'concluida','{"saldo_liquidacao":"8000","fatura_enquadrada":true,"saldo_credor":false}');
 perform public.atendimento_responder(f.boleto,'concluida','{"saldo_liquidacao":"5000","fatura_enquadrada":false,"saldo_credor":true}');
 -- Sem saldo não precisa das caixas.
end $$;

set local role authenticated;
do $$ declare f bc; p public.pedidos; begin
 select * into f from bc;
 perform set_config('request.jwt.claim.sub',f.colega::text,true);
 begin perform public.pedido_boleto(p_pedido=>f.master,p_produto=>'cartao_consignado');raise exception 'Enquadrada sem protocolo passou';
 exception when invalid_parameter_value then if sqlerrm not like '%protocolo do 0800 Master (0800 88 10011)%' then raise;end if;end;
 begin perform public.pedido_boleto(p_pedido=>f.master,p_produto=>'cartao_consignado',p_dados=>'{"protocolo":"<x>"}');raise exception 'Protocolo inválido passou';
 exception when invalid_parameter_value then null;end;
 begin perform public.pedido_boleto(p_pedido=>f.master,p_produto=>'cartao_consignado',p_dados=>'{"protocolo":"123456","convenio":" "}');raise exception 'Sem convênio passou';
 exception when invalid_parameter_value then null;end;
 p:=public.pedido_boleto(p_pedido=>f.master,p_produto=>'cartao_consignado',p_dados=>'{"protocolo":" 2026120812345 ","nome":"Ana Lima"}');
 if p.nome<>'Ana Lima' or p.convenio<>'Governo da Bahia' or p.produto<>'cartao_consignado'
  or p.dados<>'{"protocolo":"2026120812345","fatura_enquadrada":true,"saldo_credor":false}'::jsonb then raise exception 'Boleto Master errado: %',to_jsonb(p);end if;
 -- Fatura não enquadrada: protocolo dispensado.
 p:=public.pedido_boleto(p_pedido=>f.boleto,p_produto=>'cartao_beneficio');
 if p.dados<>'{"fatura_enquadrada":false,"saldo_credor":true}'::jsonb then raise exception 'Boleto Master sem protocolo errado: %',p.dados;end if;
end $$;
reset role;
rollback;
