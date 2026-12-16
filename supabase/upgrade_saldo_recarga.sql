-- Saldo em reais por empresa, com recarga por Pix de qualquer valor (16/12).
-- A empresa deposita o quanto quiser; boletos e higienização descontam do saldo pelo preço da empresa.
-- Créditos de bônus nas carteiras (Digi+, Master, Higienização) são usados antes do saldo.
-- O que foi pago volta pelo mesmo caminho: créditos voltam como créditos, reais voltam como reais.
-- Segurança: a empresa da recarga sai do usuário logado (nunca do navegador); só a VPS registra e confirma
-- (service_role); o crédito só entra se o Asaas confirmar valor e referência iguais aos da recarga, uma única vez.
-- Seguro para rodar de novo.
begin;

-- 1. Carteira "saldo" (em centavos) e novos movimentos.
alter table apoiarcred_private.carteiras drop constraint if exists carteiras_provedor_check;
alter table apoiarcred_private.carteiras add constraint carteiras_provedor_check check(provedor in ('digimais','master','higienizacao','saldo'));
alter table apoiarcred_private.carteira_movimentos drop constraint if exists carteira_movimentos_provedor_check;
alter table apoiarcred_private.carteira_movimentos add constraint carteira_movimentos_provedor_check check(provedor in ('digimais','master','higienizacao','saldo'));
alter table apoiarcred_private.carteira_movimentos drop constraint if exists carteira_movimentos_tipo_check;
alter table apoiarcred_private.carteira_movimentos add constraint carteira_movimentos_tipo_check
 check(tipo in ('compra','bonus','ajuste','boleto','estorno','compra_estornada','consulta','recarga','recarga_estornada'));
-- Nos movimentos em reais de uso, quantas unidades (boletos ou consultas) o valor pagou, com o mesmo sinal do valor
-- (uso negativo, devolução positiva); serve para devolver na mesma proporção.
alter table apoiarcred_private.carteira_movimentos add column if not exists unidades integer;
alter table apoiarcred_private.cobranca_pagamentos drop constraint if exists cobranca_pagamentos_provedor_check;
alter table apoiarcred_private.cobranca_pagamentos add constraint cobranca_pagamentos_provedor_check check(provedor in ('digimais','master','higienizacao','saldo'));
-- Recarga: quantidade = valor em centavos (R$ 5,00 a R$ 50.000,00), sempre igual ao valor.
alter table apoiarcred_private.cobranca_pagamentos drop constraint if exists cobranca_pagamentos_quantidade_check;
alter table apoiarcred_private.cobranca_pagamentos add constraint cobranca_pagamentos_quantidade_check
 check(case when provedor='saldo' then quantidade between 500 and 5000000 and quantidade=round(valor*100) else quantidade between 1 and 100000 end);
alter table apoiarcred_private.cobranca_pagamentos drop constraint if exists cobranca_pagamentos_status_check;
alter table apoiarcred_private.cobranca_pagamentos add constraint cobranca_pagamentos_status_check
 check(status in ('criando','pendente','pago','expirado','cancelado','estornado','falhou','divergente'));

-- 2. Movimento na carteira: grava também as unidades (só usado nos movimentos em reais).
create or replace function apoiarcred_private.carteira_mover(p_tenant uuid,p_provedor text,p_tipo text,p_qtd integer,
 p_pedido uuid default null,p_pagamento uuid default null,p_descricao text default null,p_actor uuid default null,p_exigir_saldo boolean default false,
 p_unidades integer default null)
returns integer language plpgsql security definer set search_path='' as $$
declare v_saldo integer;
begin
 insert into apoiarcred_private.carteiras(tenant_id,provedor) values(p_tenant,p_provedor) on conflict do nothing;
 update apoiarcred_private.carteiras c set saldo=c.saldo+p_qtd where c.tenant_id=p_tenant and c.provedor=p_provedor
  and (not p_exigir_saldo or c.saldo+p_qtd>=0) returning c.saldo into v_saldo;
 if v_saldo is null then return null;end if;
 insert into apoiarcred_private.carteira_movimentos(tenant_id,provedor,tipo,quantidade,saldo_apos,pedido_id,pagamento_id,descricao,criado_por,unidades)
 values(p_tenant,p_provedor,p_tipo,p_qtd,v_saldo,p_pedido,p_pagamento,left(p_descricao,300),p_actor,p_unidades);
 return v_saldo;
end $$;
drop function if exists apoiarcred_private.carteira_mover(uuid,text,text,integer,uuid,uuid,text,uuid,boolean);
revoke all on function apoiarcred_private.carteira_mover(uuid,text,text,integer,uuid,uuid,text,uuid,boolean,integer) from public,anon,authenticated;

-- 3. Uso: créditos primeiro, o resto em reais pelo preço da empresa. Falso se não houver saldo (com p_exigir).
create or replace function apoiarcred_private.cobrar_uso(p_tenant uuid,p_provedor text,p_tipo text,p_unidades integer,p_ref uuid,
 p_descricao text,p_actor uuid,p_exigir boolean default true)
returns boolean language plpgsql security definer set search_path='' as $$
declare creditos integer; reais integer; usar integer; resto integer; centavos integer;
begin
 if p_unidades<=0 then return true;end if;
 insert into apoiarcred_private.carteiras(tenant_id,provedor) values(p_tenant,p_provedor),(p_tenant,'saldo') on conflict do nothing;
 -- Trava as duas carteiras na mesma ordem para não haver corrida entre pedidos simultâneos.
 select c.saldo into creditos from apoiarcred_private.carteiras c where c.tenant_id=p_tenant and c.provedor=p_provedor for update;
 select c.saldo into reais from apoiarcred_private.carteiras c where c.tenant_id=p_tenant and c.provedor='saldo' for update;
 usar:=least(greatest(creditos,0),p_unidades);resto:=p_unidades-usar;
 centavos:=round(resto*apoiarcred_private.cobranca_preco(p_tenant,p_provedor)*100);
 if p_exigir and centavos>reais then return false;end if;
 if usar>0 then perform apoiarcred_private.carteira_mover(p_tenant,p_provedor,p_tipo,-usar,p_ref,null,p_descricao,p_actor);end if;
 if resto>0 and centavos>0 then
  perform apoiarcred_private.carteira_mover(p_tenant,'saldo',p_tipo,-centavos,p_ref,null,p_descricao,p_actor,false,-resto);
 end if;
 return true;
end $$;
revoke all on function apoiarcred_private.cobrar_uso(uuid,text,text,integer,uuid,text,uuid,boolean) from public,anon,authenticated;

-- Unidades ainda cobradas por um pedido/lote (créditos + pagas em reais).
create or replace function apoiarcred_private.uso_cobrado(p_ref uuid,p_provedor text) returns integer
language sql stable security definer set search_path='' as $$
 select coalesce(-sum(case when m.provedor='saldo' then coalesce(m.unidades,0) else m.quantidade end),0)::integer
 from apoiarcred_private.carteira_movimentos m
 where m.pedido_id=p_ref and (m.provedor=p_provedor or (m.provedor='saldo' and m.unidades is not null))
  and m.tipo in ('boleto','consulta','estorno');
$$;
revoke all on function apoiarcred_private.uso_cobrado(uuid,text) from public,anon,authenticated;

-- Devolve unidades: primeiro as pagas em reais (no valor pago), depois os créditos.
create or replace function apoiarcred_private.devolver_uso(p_tenant uuid,p_provedor text,p_ref uuid,p_unidades integer,p_descricao text)
returns void language plpgsql security definer set search_path='' as $$
declare ru integer; rc integer; cu integer; r integer; cents integer;
begin
 if p_unidades<=0 then return;end if;
 select coalesce(-sum(m.unidades),0),coalesce(-sum(m.quantidade),0) into ru,rc from apoiarcred_private.carteira_movimentos m
  where m.pedido_id=p_ref and m.provedor='saldo' and m.unidades is not null and m.tipo in ('boleto','consulta','estorno');
 select coalesce(-sum(m.quantidade),0) into cu from apoiarcred_private.carteira_movimentos m
  where m.pedido_id=p_ref and m.provedor=p_provedor and m.tipo in ('boleto','consulta','estorno');
 r:=least(p_unidades,greatest(ru,0));
 if r>0 then
  cents:=case when r=ru then rc else round(rc::numeric*r/ru) end;
  if cents>0 then perform apoiarcred_private.carteira_mover(p_tenant,'saldo','estorno',cents,p_ref,null,p_descricao,null,false,r);end if;
 end if;
 if least(p_unidades-r,greatest(cu,0))>0 then
  perform apoiarcred_private.carteira_mover(p_tenant,p_provedor,'estorno',least(p_unidades-r,cu),p_ref,null,p_descricao);
 end if;
end $$;
revoke all on function apoiarcred_private.devolver_uso(uuid,text,uuid,integer,text) from public,anon,authenticated;

create or replace function apoiarcred_private.brl(p numeric) returns text
language sql immutable set search_path='' as $$ select 'R$ '||translate(to_char(p,'FM999,999,990.00'),',.','.,'); $$;

create or replace function apoiarcred_private.saldo_insuficiente(p_tenant uuid,p_provedor text,p_unidades integer) returns text
language sql stable security definer set search_path='' as $$
 select 'Saldo insuficiente: '||case when p_unidades=1 then 'custa ' else p_unidades||' '||case when p_provedor='higienizacao' then 'consultas' else 'boletos' end||' custam ' end
  ||apoiarcred_private.brl(p_unidades*apoiarcred_private.cobranca_preco(p_tenant,p_provedor))
  ||' e o saldo é '||apoiarcred_private.brl(coalesce((select c.saldo from apoiarcred_private.carteiras c where c.tenant_id=p_tenant and c.provedor='saldo'),0)/100.0)
  ||'. Faça uma recarga no menu da sua conta (canto superior direito).';
$$;
revoke all on function apoiarcred_private.saldo_insuficiente(uuid,text,integer) from public,anon,authenticated;

-- 4. Boleto: cobra pelo saldo; devolve pelo mesmo caminho.
create or replace function apoiarcred_private.pedido_boleto_cobranca() returns trigger
language plpgsql security definer set search_path='' as $$
declare r public.pedidos; cobrado integer; devido integer; nome text;
begin
 r:=case when tg_op='DELETE' then old else new end;
 if r.modulo<>'boleto' or r.provedor not in ('digimais','master') then return null;end if;
 nome:=case r.provedor when 'digimais' then 'Digi+' else 'Master' end;
 if tg_op='INSERT' then
  if not coalesce((select t.cobrar from apoiarcred_private.cobranca_tenants t where t.tenant_id=r.tenant_id),false) then return null;end if;
  if not apoiarcred_private.cobrar_uso(r.tenant_id,r.provedor,'boleto',1,r.id,'Boleto '||nome||' · '||coalesce(r.nome,''),r.user_id,true) then
   raise invalid_parameter_value using message=apoiarcred_private.saldo_insuficiente(r.tenant_id,r.provedor,1);
  end if;
  return null;
 end if;
 if not exists(select 1 from apoiarcred_private.tenants t where t.id=r.tenant_id) then return null;end if;
 if not exists(select 1 from apoiarcred_private.carteira_movimentos m where m.pedido_id=r.id and m.tipo='boleto') then return null;end if;
 cobrado:=apoiarcred_private.uso_cobrado(r.id,r.provedor);
 devido:=case when tg_op='DELETE' or r.status in ('recusado','erro') then 0 else 1 end;
 if devido<cobrado then
  perform apoiarcred_private.devolver_uso(r.tenant_id,r.provedor,r.id,cobrado-devido,
   case when tg_op='DELETE' then 'Pedido cancelado' when r.status='recusado' then 'Boleto recusado' else 'Boleto com erro' end||' · '||coalesce(r.nome,''));
 elsif devido>cobrado then
  perform apoiarcred_private.cobrar_uso(r.tenant_id,r.provedor,'boleto',devido-cobrado,r.id,'Boleto '||nome||' reaberto · '||coalesce(r.nome,''),null,false);
 end if;
 return null;
end $$;

-- 5. Higienização: mesma regra.
create or replace function apoiarcred_private.hig_reconciliar(p_ref uuid) returns void
language plpgsql security definer set search_path='' as $$
declare cobrado integer; devido integer; company uuid;
begin
 select min(m.tenant_id::text)::uuid into company from apoiarcred_private.carteira_movimentos m where m.pedido_id=p_ref and m.tipo='consulta';
 if company is null then return;end if;
 cobrado:=apoiarcred_private.uso_cobrado(p_ref,'higienizacao');
 if cobrado<=0 then return;end if;
 if exists(select 1 from public.higienizacoes h where (h.id=p_ref or h.lote_id=p_ref) and h.status in ('fila','processando')) then return;end if;
 select count(*) into devido from public.higienizacoes h where (h.id=p_ref or h.lote_id=p_ref) and h.cobrado and h.status='concluido';
 if devido<cobrado then
  perform apoiarcred_private.devolver_uso(company,'higienizacao',p_ref,cobrado-devido,
   'Higienização sem resultado · '||(cobrado-devido)||' consulta(s) devolvida(s)');
 end if;
end $$;

-- Unidades que a empresa consegue pagar agora (créditos + saldo em reais).
create or replace function apoiarcred_private.unidades_disponiveis(p_tenant uuid,p_provedor text) returns integer
language sql stable security definer set search_path='' as $$
 select greatest(coalesce((select c.saldo from apoiarcred_private.carteiras c where c.tenant_id=p_tenant and c.provedor=p_provedor),0),0)
  +coalesce(floor(greatest(coalesce((select c.saldo from apoiarcred_private.carteiras c where c.tenant_id=p_tenant and c.provedor='saldo'),0),0)
   /nullif(apoiarcred_private.cobranca_preco(p_tenant,p_provedor)*100,0)),0)::integer;
$$;
create or replace function apoiarcred_private.saldo_reais(p_tenant uuid) returns numeric
language sql stable security definer set search_path='' as $$
 select coalesce((select c.saldo from apoiarcred_private.carteiras c where c.tenant_id=p_tenant and c.provedor='saldo'),0)/100.0;
$$;
revoke all on function apoiarcred_private.unidades_disponiveis(uuid,text) from public,anon,authenticated;
revoke all on function apoiarcred_private.saldo_reais(uuid) from public,anon,authenticated;

do $$
declare f record; def text;
begin
 for f in select * from (values
  ('apoiarcred_private.hig_criar(uuid,uuid,text[],uuid)',
   $o$  saldo:=apoiarcred_private.carteira_mover(company,'higienizacao','consulta',-novos,ref,null,
   case when p_lote is null then 'Higienização · 1 consulta' else 'Higienização em lote · '||novos||' consulta(s)' end,me,true);
  if saldo is null then
   raise invalid_parameter_value using message='Sem créditos de higienização: precisa de '||novos||', tem '||
    coalesce((select w.saldo from apoiarcred_private.carteiras w where w.tenant_id=company and w.provedor='higienizacao'),0)||
    '. O administrador da empresa compra em Configurações › Créditos.';
  end if;$o$,
   $n$  if not apoiarcred_private.cobrar_uso(company,'higienizacao','consulta',novos,ref,
   case when p_lote is null then 'Higienização · 1 consulta' else 'Higienização em lote · '||novos||' consulta(s)' end,me,true) then
   raise invalid_parameter_value using message=apoiarcred_private.saldo_insuficiente(company,'higienizacao',novos);
  end if;$n$),
  ('public.higienizacao_info()',
   $o$'saldo',coalesce((select w.saldo from apoiarcred_private.carteiras w where w.tenant_id=company and w.provedor='higienizacao'),0),$o$,
   $n$'saldo',apoiarcred_private.unidades_disponiveis(company,'higienizacao'),'saldo_reais',apoiarcred_private.saldo_reais(company),$n$),
  ('public.higienizacao_previa(text[],boolean)',
   $o$'saldo',coalesce((select w.saldo from apoiarcred_private.carteiras w where w.tenant_id=company and w.provedor='higienizacao'),0),$o$,
   $n$'saldo',apoiarcred_private.unidades_disponiveis(company,'higienizacao'),'saldo_reais',apoiarcred_private.saldo_reais(company),$n$)
 ) v(fn,antes,depois) loop
  def:=pg_get_functiondef(f.fn::regprocedure);
  if position(f.depois in def)>0 then continue;end if;
  if position(f.antes in def)=0 then raise exception '% mudou; revise a migração',f.fn;end if;
  execute replace(def,f.antes,f.depois);
 end loop;
end $$;

-- 6. Recarga: qualquer usuário ativo da empresa cobrada; a empresa vem do próprio usuário.
create or replace function public.cobranca_recarga_iniciar(p_actor uuid,p_valor numeric,p_documento text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare company uuid; nome text; email text; doc text=nullif(regexp_replace(coalesce(p_documento,''),'\D','','g'),'');
 c apoiarcred_private.cobranca_tenants; g apoiarcred_private.cobranca_pagamentos; v numeric=round(p_valor,2);
begin
 select m.tenant_id,t.name,m.email into company,nome,email
  from apoiarcred_private.tenant_members m join apoiarcred_private.tenants t on t.id=m.tenant_id
  where m.user_id=p_actor and m.active and t.active;
 if company is null then raise insufficient_privilege using message='Sua conta não pertence a uma empresa ativa.';end if;
 if not coalesce((select t.cobrar or coalesce(t.hig_cobrar,false) from apoiarcred_private.cobranca_tenants t where t.tenant_id=company),false) then
  raise invalid_parameter_value using message='Sua empresa não usa saldo: boletos e consultas estão liberados sem cobrança.';end if;
 if v is null or v<5 or v>50000 or v<>p_valor then raise invalid_parameter_value using message='Informe um valor de R$ 5,00 a R$ 50.000,00.';end if;
 if doc is not null and doc!~'^([0-9]{11}|[0-9]{14})$' then raise invalid_parameter_value using message='Informe o CPF (11 números) ou o CNPJ (14 números) de quem paga.';end if;
 if doc is not null then
  update apoiarcred_private.cobranca_tenants t set documento=doc,
   asaas_cliente=case when t.documento is distinct from doc then null else t.asaas_cliente end,atualizado_em=now() where t.tenant_id=company;
 end if;
 select * into c from apoiarcred_private.cobranca_tenants t where t.tenant_id=company;
 if c.documento is null then raise invalid_parameter_value using message='Informe o CPF ou o CNPJ de quem paga.';end if;
 if (select count(*) from apoiarcred_private.cobranca_pagamentos x where x.tenant_id=company and x.criado_em>now()-interval '1 hour')>=10 then
  raise invalid_parameter_value using message='Muitas recargas na última hora. Pague um Pix já gerado ou aguarde.';
 end if;
 insert into apoiarcred_private.cobranca_pagamentos(tenant_id,provedor,quantidade,valor,criado_por)
 values(company,'saldo',round(v*100),v,p_actor) returning * into g;
 return jsonb_build_object('pagamento_id',g.id,'tenant_id',company,'empresa',nome,'email',email,'documento',c.documento,
  'asaas_cliente',c.asaas_cliente,'asaas_ambiente',c.asaas_ambiente,'provedor',g.provedor,'quantidade',g.quantidade,'valor',g.valor);
end $$;
revoke all on function public.cobranca_recarga_iniciar(uuid,numeric,text) from public,anon,authenticated;
grant execute on function public.cobranca_recarga_iniciar(uuid,numeric,text) to service_role;

-- 7. Confirmação: só credita se o Asaas devolver o mesmo valor e a referência desta recarga/compra. Uma única vez.
create or replace function public.cobranca_pagamento_atualizar(p_asaas_id text,p_status text,p_valor numeric default null,p_referencia text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g apoiarcred_private.cobranca_pagamentos; novo text; nome text;
begin
 select * into g from apoiarcred_private.cobranca_pagamentos x where x.asaas_id=p_asaas_id for update;
 if not found then return null;end if;
 novo:=case when p_status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH') then 'pago'
  when p_status in ('REFUNDED','REFUND_REQUESTED','CHARGEBACK_REQUESTED','CHARGEBACK_DISPUTE') then 'estornado'
  when p_status='OVERDUE' then 'expirado' when p_status='DELETED' then 'cancelado' end;
 nome:=case when g.provedor='saldo' then 'Recarga de saldo' else apoiarcred_private.carteira_nome(g.provedor) end;
 if novo='pago' and g.status in ('pendente','expirado','cancelado','falhou') then
  if p_valor is null or round(p_valor,2)<>g.valor or p_referencia is distinct from g.id::text then
   update apoiarcred_private.cobranca_pagamentos x set status='divergente',atualizado_em=now(),
    falha='O Asaas confirmou um pagamento diferente do gerado (valor ou referência). Nada foi creditado; fale com a ApoiarCred.'
   where x.id=g.id returning * into g;
  elsif g.provedor='saldo' then
   perform apoiarcred_private.carteira_mover(g.tenant_id,'saldo','recarga',g.quantidade,null,g.id,'Recarga por Pix · '||apoiarcred_private.brl(g.valor),g.criado_por);
   update apoiarcred_private.cobranca_pagamentos x set status='pago',pago_em=now(),atualizado_em=now() where x.id=g.id returning * into g;
  else
   perform apoiarcred_private.carteira_mover(g.tenant_id,g.provedor,'compra',g.quantidade,null,g.id,'Compra por Pix · '||g.quantidade||' '||nome,g.criado_por);
   update apoiarcred_private.cobranca_pagamentos x set status='pago',pago_em=now(),atualizado_em=now() where x.id=g.id returning * into g;
  end if;
 elsif novo='estornado' and g.status='pago' then
  -- O estorno retira o valor mesmo que já tenha sido usado (o saldo pode ficar negativo e bloqueia novos usos).
  if g.provedor='saldo' then
   perform apoiarcred_private.carteira_mover(g.tenant_id,'saldo','recarga_estornada',-g.quantidade,null,g.id,'Pix estornado · '||apoiarcred_private.brl(g.valor));
  else
   perform apoiarcred_private.carteira_mover(g.tenant_id,g.provedor,'compra_estornada',-g.quantidade,null,g.id,'Pix estornado · '||g.quantidade||' '||nome);
  end if;
  update apoiarcred_private.cobranca_pagamentos x set status='estornado',atualizado_em=now() where x.id=g.id returning * into g;
 elsif novo in ('expirado','cancelado') and g.status='pendente' then
  update apoiarcred_private.cobranca_pagamentos x set status=novo,atualizado_em=now() where x.id=g.id returning * into g;
 end if;
 return jsonb_build_object('id',g.id,'status',g.status,'quantidade',g.quantidade,'provedor',g.provedor,'pago_em',g.pago_em);
end $$;
drop function if exists public.cobranca_pagamento_atualizar(text,text);
revoke all on function public.cobranca_pagamento_atualizar(text,text,numeric,text) from public,anon,authenticated;
grant execute on function public.cobranca_pagamento_atualizar(text,text,numeric,text) to service_role;

-- 8. Painel: saldo da empresa (cabeçalho) e resumo de Créditos com o saldo em reais.
create or replace function public.saldo_empresa() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; cobrar boolean;
begin
 if me is null then raise insufficient_privilege;end if;
 select m.tenant_id into company from apoiarcred_private.tenant_members m join apoiarcred_private.tenants t on t.id=m.tenant_id
  where m.user_id=me and m.active and t.active;
 if company is null then return jsonb_build_object('cobrar',false);end if;
 cobrar:=coalesce((select t.cobrar or coalesce(t.hig_cobrar,false) from apoiarcred_private.cobranca_tenants t where t.tenant_id=company),false);
 return jsonb_build_object('cobrar',cobrar,'saldo',apoiarcred_private.saldo_reais(company),
  'documento',(select t.documento is not null from apoiarcred_private.cobranca_tenants t where t.tenant_id=company));
end $$;
revoke all on function public.saldo_empresa() from public,anon;
grant execute on function public.saldo_empresa() to authenticated;

do $$
declare def text; antes text=$o$ return jsonb_build_object(
  'cobrar',$o$;
begin
 def:=pg_get_functiondef('public.creditos_resumo()'::regprocedure);
 if position('''saldo_reais''' in def)=0 then
  if position(antes in def)=0 then raise exception 'creditos_resumo mudou; revise a migração';end if;
  execute replace(def,antes,$n$ return jsonb_build_object('saldo_reais',apoiarcred_private.saldo_reais(company),
  'pode_recarregar',coalesce((select t.cobrar or coalesce(t.hig_cobrar,false) from apoiarcred_private.cobranca_tenants t where t.tenant_id=company),false),
  'cobrar',$n$);
 end if;
end $$;

commit;
