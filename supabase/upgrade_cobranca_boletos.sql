-- Fase 9 · MVP de cobrança (docs/plano-diretor.md). Sem assinatura: só o boleto é cobrado.
-- Cada empresa tem duas carteiras de créditos, em boletos: Digi+ e Master. Um crédito = um boleto.
-- A equipe ApoiarCred escolhe quais empresas são cobradas (padrão: não cobradas) e pode dar bônus.
-- Empresa cobrada: ao pedir o boleto, 1 crédito é reservado; volta se o boleto for recusado, der erro
-- ou o pedido for cancelado na fila. Créditos são comprados por Pix no Asaas (a chave fica só na VPS).

-- 1. Preços (por boleto), empresas cobradas, carteiras e extrato.
create table if not exists apoiarcred_private.cobranca_precos(
 provedor text primary key check(provedor in ('digimais','master')),
 preco numeric(10,2) not null check(preco between 1 and 100000),
 atualizado_em timestamptz not null default now(),
 atualizado_por uuid references auth.users(id) on delete set null
);
insert into apoiarcred_private.cobranca_precos(provedor,preco) values('digimais',50),('master',350) on conflict do nothing;

create table if not exists apoiarcred_private.cobranca_tenants(
 tenant_id uuid primary key references apoiarcred_private.tenants(id) on delete cascade,
 cobrar boolean not null default false,
 documento text check(documento ~ '^([0-9]{11}|[0-9]{14})$'),
 asaas_cliente text check(length(asaas_cliente)<=100),
 asaas_ambiente text check(asaas_ambiente in ('sandbox','producao')),
 atualizado_em timestamptz not null default now()
);

create table if not exists apoiarcred_private.carteiras(
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 provedor text not null check(provedor in ('digimais','master')),
 saldo integer not null default 0,
 primary key(tenant_id,provedor)
);

create table if not exists apoiarcred_private.carteira_movimentos(
 id bigint generated always as identity primary key,
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 provedor text not null check(provedor in ('digimais','master')),
 tipo text not null check(tipo in ('compra','bonus','ajuste','boleto','estorno','compra_estornada')),
 quantidade integer not null check(quantidade<>0),
 saldo_apos integer not null,
 pedido_id uuid,
 pagamento_id uuid,
 descricao text check(length(descricao)<=300),
 criado_por uuid references auth.users(id) on delete set null,
 criado_em timestamptz not null default now()
);
create index if not exists carteira_movimentos_tenant on apoiarcred_private.carteira_movimentos(tenant_id,criado_em desc);
create index if not exists carteira_movimentos_pedido on apoiarcred_private.carteira_movimentos(pedido_id) where pedido_id is not null;

create table if not exists apoiarcred_private.cobranca_pagamentos(
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 provedor text not null check(provedor in ('digimais','master')),
 quantidade integer not null check(quantidade between 1 and 500),
 valor numeric(12,2) not null check(valor>0),
 status text not null default 'criando' check(status in ('criando','pendente','pago','expirado','cancelado','estornado','falhou')),
 asaas_id text unique check(length(asaas_id)<=100),
 ambiente text check(ambiente in ('sandbox','producao')),
 pix_copia_cola text check(length(pix_copia_cola)<=2000),
 pix_imagem text check(length(pix_imagem)<=200000),
 expira_em timestamptz,
 fatura_url text check(length(fatura_url)<=500),
 falha text check(length(falha)<=300),
 criado_por uuid references auth.users(id) on delete set null,
 criado_em timestamptz not null default now(),
 pago_em timestamptz,
 atualizado_em timestamptz not null default now()
);
create index if not exists cobranca_pagamentos_tenant on apoiarcred_private.cobranca_pagamentos(tenant_id,criado_em desc);

-- 2. Movimento na carteira (único caminho que altera o saldo).
create or replace function apoiarcred_private.carteira_mover(p_tenant uuid,p_provedor text,p_tipo text,p_qtd integer,
 p_pedido uuid default null,p_pagamento uuid default null,p_descricao text default null,p_actor uuid default null,p_exigir_saldo boolean default false)
returns integer language plpgsql security definer set search_path='' as $$
declare v_saldo integer;
begin
 insert into apoiarcred_private.carteiras(tenant_id,provedor) values(p_tenant,p_provedor) on conflict do nothing;
 update apoiarcred_private.carteiras c set saldo=c.saldo+p_qtd where c.tenant_id=p_tenant and c.provedor=p_provedor
  and (not p_exigir_saldo or c.saldo+p_qtd>=0) returning c.saldo into v_saldo;
 if v_saldo is null then return null;end if;
 insert into apoiarcred_private.carteira_movimentos(tenant_id,provedor,tipo,quantidade,saldo_apos,pedido_id,pagamento_id,descricao,criado_por)
 values(p_tenant,p_provedor,p_tipo,p_qtd,v_saldo,p_pedido,p_pagamento,left(p_descricao,300),p_actor);
 return v_saldo;
end $$;
revoke all on function apoiarcred_private.carteira_mover(uuid,text,text,integer,uuid,uuid,text,uuid,boolean) from public,anon,authenticated;

-- 3. Boleto: reserva ao pedir; estorno se recusado, erro ou cancelado. Reconciliação idempotente.
create or replace function apoiarcred_private.pedido_boleto_cobranca() returns trigger
language plpgsql security definer set search_path='' as $$
declare r public.pedidos; cobrado integer; devido integer; nome text;
begin
 r:=case when tg_op='DELETE' then old else new end;
 if r.modulo<>'boleto' or r.provedor not in ('digimais','master') then return null;end if;
 nome:=case r.provedor when 'digimais' then 'Digi+' else 'Master' end;
 if tg_op='INSERT' then
  if not coalesce((select t.cobrar from apoiarcred_private.cobranca_tenants t where t.tenant_id=r.tenant_id),false) then return null;end if;
  if apoiarcred_private.carteira_mover(r.tenant_id,r.provedor,'boleto',-1,r.id,null,'Boleto '||nome||' · '||coalesce(r.nome,''),r.user_id,true) is null then
   raise invalid_parameter_value using message='Sem créditos de boleto '||nome||'. O administrador da empresa compra em Configurações › Créditos.';
  end if;
  return null;
 end if;
 if not exists(select 1 from apoiarcred_private.tenants t where t.id=r.tenant_id) then return null;end if;
 select -coalesce(sum(m.quantidade),0) into cobrado from apoiarcred_private.carteira_movimentos m
  where m.pedido_id=r.id and m.tipo in ('boleto','estorno');
 if not exists(select 1 from apoiarcred_private.carteira_movimentos m where m.pedido_id=r.id and m.tipo='boleto') then return null;end if;
 devido:=case when tg_op='DELETE' or r.status in ('recusado','erro') then 0 else 1 end;
 if devido<cobrado then
  perform apoiarcred_private.carteira_mover(r.tenant_id,r.provedor,'estorno',cobrado-devido,r.id,null,
   case when tg_op='DELETE' then 'Pedido cancelado' when r.status='recusado' then 'Boleto recusado' else 'Boleto com erro' end||' · '||coalesce(r.nome,''));
 elsif devido>cobrado then
  perform apoiarcred_private.carteira_mover(r.tenant_id,r.provedor,'boleto',cobrado-devido,r.id,null,'Boleto '||nome||' reaberto · '||coalesce(r.nome,''));
 end if;
 return null;
end $$;
drop trigger if exists pedido_boleto_cobranca_ins on public.pedidos;
create trigger pedido_boleto_cobranca_ins after insert on public.pedidos for each row execute function apoiarcred_private.pedido_boleto_cobranca();
drop trigger if exists pedido_boleto_cobranca_upd on public.pedidos;
create trigger pedido_boleto_cobranca_upd after update of status on public.pedidos for each row
 when (old.status is distinct from new.status) execute function apoiarcred_private.pedido_boleto_cobranca();
drop trigger if exists pedido_boleto_cobranca_del on public.pedidos;
create trigger pedido_boleto_cobranca_del after delete on public.pedidos for each row execute function apoiarcred_private.pedido_boleto_cobranca();

-- 4. Empresa: saldo, preços, compras e extrato (todos da empresa veem; só o administrador compra).
create or replace function public.creditos_resumo() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; adm boolean;
begin
 if me is null then raise insufficient_privilege;end if;
 select m.tenant_id,(m.active and t.active and r.code='administrador') into company,adm
  from apoiarcred_private.tenant_members m join apoiarcred_private.tenants t on t.id=m.tenant_id
  join apoiarcred_private.tenant_roles r on r.id=m.role_id where m.user_id=me;
 if company is null then raise insufficient_privilege using message='Sua conta não pertence a uma empresa.';end if;
 return jsonb_build_object(
  'cobrar',coalesce((select c.cobrar from apoiarcred_private.cobranca_tenants c where c.tenant_id=company),false),
  'pode_comprar',coalesce(adm,false),
  'documento',(select c.documento from apoiarcred_private.cobranca_tenants c where c.tenant_id=company),
  'carteiras',(select jsonb_agg(jsonb_build_object('provedor',p.provedor,'preco',p.preco,
     'saldo',coalesce((select w.saldo from apoiarcred_private.carteiras w where w.tenant_id=company and w.provedor=p.provedor),0)) order by p.provedor desc)
    from apoiarcred_private.cobranca_precos p),
  'pagamentos',coalesce((select jsonb_agg(x order by x.criado_em desc) from (select g.id,g.provedor,g.quantidade,g.valor,g.status,g.criado_em,g.pago_em,g.expira_em
    from apoiarcred_private.cobranca_pagamentos g where g.tenant_id=company and g.status<>'criando' order by g.criado_em desc limit 20) x),'[]'),
  'movimentos',coalesce((select jsonb_agg(x order by x.criado_em desc,x.id desc) from (select m.id,m.provedor,m.tipo,m.quantidade,m.saldo_apos,m.descricao,m.criado_em
    from apoiarcred_private.carteira_movimentos m where m.tenant_id=company order by m.criado_em desc,m.id desc limit 100) x),'[]'));
end $$;
revoke all on function public.creditos_resumo() from public,anon;
grant execute on function public.creditos_resumo() to authenticated;

-- 5. Equipe ApoiarCred.
create or replace function public.admin_cobranca_resumo() returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return jsonb_build_object(
  'precos',(select jsonb_object_agg(p.provedor,p.preco) from apoiarcred_private.cobranca_precos p),
  'empresas',coalesce((select jsonb_agg(jsonb_build_object('tenant_id',t.id,'nome',t.name,'ativa',t.active,
    'cobrar',coalesce(c.cobrar,false),
    'digimais',coalesce((select w.saldo from apoiarcred_private.carteiras w where w.tenant_id=t.id and w.provedor='digimais'),0),
    'master',coalesce((select w.saldo from apoiarcred_private.carteiras w where w.tenant_id=t.id and w.provedor='master'),0),
    'pendentes',(select count(*) from apoiarcred_private.cobranca_pagamentos g where g.tenant_id=t.id and g.status='pendente'),
    'recebido',coalesce((select sum(g.valor) from apoiarcred_private.cobranca_pagamentos g where g.tenant_id=t.id and g.status='pago'),0))
   order by t.name) from apoiarcred_private.tenants t left join apoiarcred_private.cobranca_tenants c on c.tenant_id=t.id),'[]'));
end $$;

create or replace function public.admin_cobranca_config(p_precos jsonb default null,p_tenant uuid default null,p_cobrar boolean default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); v numeric; k text;
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 if p_precos is not null then
  if jsonb_typeof(p_precos)<>'object' then raise invalid_parameter_value using message='Preços inválidos.';end if;
  for k in select jsonb_object_keys(p_precos) loop
   if k not in ('digimais','master') then raise invalid_parameter_value using message='Banco inválido.';end if;
   begin v:=(p_precos->>k)::numeric;exception when others then v:=null;end;
   if v is null or v<1 or v>100000 then raise invalid_parameter_value using message='Informe um preço entre R$ 1 e R$ 100.000.';end if;
   update apoiarcred_private.cobranca_precos p set preco=round(v,2),atualizado_em=now(),atualizado_por=me where p.provedor=k;
  end loop;
 end if;
 if p_tenant is not null then
  if p_cobrar is null then raise invalid_parameter_value using message='Informe se a empresa é cobrada.';end if;
  if not exists(select 1 from apoiarcred_private.tenants t where t.id=p_tenant) then raise no_data_found using message='Empresa não encontrada.';end if;
  insert into apoiarcred_private.cobranca_tenants(tenant_id,cobrar) values(p_tenant,p_cobrar)
  on conflict(tenant_id) do update set cobrar=excluded.cobrar,atualizado_em=now();
 end if;
 return public.admin_cobranca_resumo();
end $$;

create or replace function public.admin_cobranca_bonus(p_tenant uuid,p_provedor text,p_quantidade integer,p_motivo text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); v_saldo integer; v_motivo text=nullif(btrim(coalesce(p_motivo,'')),'');
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 if p_provedor is null or p_provedor not in ('digimais','master') then raise invalid_parameter_value using message='Escolha a carteira: Digi+ ou Master.';end if;
 if p_quantidade is null or p_quantidade=0 or abs(p_quantidade)>1000 then raise invalid_parameter_value using message='Informe de 1 a 1.000 boletos (negativo para retirar).';end if;
 if length(v_motivo)>200 then raise invalid_parameter_value using message='Motivo muito longo (até 200 caracteres).';end if;
 if not exists(select 1 from apoiarcred_private.tenants t where t.id=p_tenant) then raise no_data_found using message='Empresa não encontrada.';end if;
 v_saldo:=apoiarcred_private.carteira_mover(p_tenant,p_provedor,case when p_quantidade>0 then 'bonus' else 'ajuste' end,p_quantidade,null,null,
  coalesce(v_motivo,case when p_quantidade>0 then 'Bônus da ApoiarCred' else 'Ajuste da ApoiarCred' end),me,p_quantidade<0);
 if v_saldo is null then raise invalid_parameter_value using message='A carteira não tem créditos suficientes para retirar.';end if;
 return public.admin_cobranca_resumo();
end $$;

create or replace function public.admin_cobranca_extrato(p_tenant uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return jsonb_build_object(
  'movimentos',coalesce((select jsonb_agg(x order by x.criado_em desc,x.id desc) from (select m.id,m.provedor,m.tipo,m.quantidade,m.saldo_apos,m.descricao,m.criado_em
    from apoiarcred_private.carteira_movimentos m where m.tenant_id=p_tenant order by m.criado_em desc,m.id desc limit 200) x),'[]'),
  'pagamentos',coalesce((select jsonb_agg(x order by x.criado_em desc) from (select g.id,g.provedor,g.quantidade,g.valor,g.status,g.ambiente,g.criado_em,g.pago_em,g.falha
    from apoiarcred_private.cobranca_pagamentos g where g.tenant_id=p_tenant order by g.criado_em desc limit 100) x),'[]'));
end $$;
revoke all on function public.admin_cobranca_resumo() from public,anon;
revoke all on function public.admin_cobranca_config(jsonb,uuid,boolean) from public,anon;
revoke all on function public.admin_cobranca_bonus(uuid,text,integer,text) from public,anon;
revoke all on function public.admin_cobranca_extrato(uuid) from public,anon;
grant execute on function public.admin_cobranca_resumo(),public.admin_cobranca_config(jsonb,uuid,boolean),
 public.admin_cobranca_bonus(uuid,text,integer,text),public.admin_cobranca_extrato(uuid) to authenticated;

-- 6. VPS (service_role): compra por Pix no Asaas.
create or replace function public.cobranca_compra_iniciar(p_actor uuid,p_provedor text,p_quantidade integer,p_documento text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare company uuid; nome text; email text; adm boolean; doc text=nullif(regexp_replace(coalesce(p_documento,''),'\D','','g'),'');
 c apoiarcred_private.cobranca_tenants; preco numeric; g apoiarcred_private.cobranca_pagamentos;
begin
 select m.tenant_id,t.name,m.email,(m.active and t.active and r.code='administrador') into company,nome,email,adm
  from apoiarcred_private.tenant_members m join apoiarcred_private.tenants t on t.id=m.tenant_id
  join apoiarcred_private.tenant_roles r on r.id=m.role_id where m.user_id=p_actor;
 if company is null or not adm then raise insufficient_privilege using message='Apenas o administrador da empresa compra créditos.';end if;
 if p_provedor is null or p_provedor not in ('digimais','master') then raise invalid_parameter_value using message='Escolha os créditos: Digi+ ou Master.';end if;
 if p_quantidade is null or p_quantidade not between 1 and 500 then raise invalid_parameter_value using message='Compre de 1 a 500 boletos por vez.';end if;
 if doc is not null and doc!~'^([0-9]{11}|[0-9]{14})$' then raise invalid_parameter_value using message='Informe o CPF (11 números) ou o CNPJ (14 números) de quem paga.';end if;
 insert into apoiarcred_private.cobranca_tenants(tenant_id) values(company) on conflict do nothing;
 if doc is not null then
  update apoiarcred_private.cobranca_tenants t set documento=doc,
   asaas_cliente=case when t.documento is distinct from doc then null else t.asaas_cliente end,atualizado_em=now() where t.tenant_id=company;
 end if;
 select * into c from apoiarcred_private.cobranca_tenants t where t.tenant_id=company;
 if c.documento is null then raise invalid_parameter_value using message='Informe o CPF ou o CNPJ de quem paga.';end if;
 if (select count(*) from apoiarcred_private.cobranca_pagamentos x where x.tenant_id=company and x.criado_em>now()-interval '1 hour')>=10 then
  raise invalid_parameter_value using message='Muitas compras na última hora. Pague um Pix já gerado ou aguarde.';
 end if;
 select p.preco into preco from apoiarcred_private.cobranca_precos p where p.provedor=p_provedor;
 insert into apoiarcred_private.cobranca_pagamentos(tenant_id,provedor,quantidade,valor,criado_por)
 values(company,p_provedor,p_quantidade,round(preco*p_quantidade,2),p_actor) returning * into g;
 return jsonb_build_object('pagamento_id',g.id,'tenant_id',company,'empresa',nome,'email',email,'documento',c.documento,
  'asaas_cliente',c.asaas_cliente,'asaas_ambiente',c.asaas_ambiente,'provedor',g.provedor,'quantidade',g.quantidade,'valor',g.valor);
end $$;

create or replace function public.cobranca_cliente_salvar(p_tenant uuid,p_cliente text,p_ambiente text)
returns void language sql security definer set search_path='' as $$
 update apoiarcred_private.cobranca_tenants t set asaas_cliente=p_cliente,asaas_ambiente=p_ambiente,atualizado_em=now() where t.tenant_id=p_tenant;
$$;

create or replace function public.cobranca_compra_registrar(p_pagamento uuid,p_asaas_id text default null,p_ambiente text default null,
 p_copia_cola text default null,p_imagem text default null,p_expira timestamptz default null,p_fatura text default null,p_falha text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g apoiarcred_private.cobranca_pagamentos;
begin
 update apoiarcred_private.cobranca_pagamentos x set
  status=case when p_falha is not null then 'falhou' else 'pendente' end,
  asaas_id=coalesce(p_asaas_id,x.asaas_id),ambiente=coalesce(p_ambiente,x.ambiente),pix_copia_cola=p_copia_cola,pix_imagem=p_imagem,
  expira_em=p_expira,fatura_url=left(p_fatura,500),falha=left(p_falha,300),atualizado_em=now()
 where x.id=p_pagamento and x.status='criando' returning * into g;
 if not found then raise no_data_found using message='Compra não encontrada.';end if;
 return jsonb_build_object('id',g.id,'provedor',g.provedor,'quantidade',g.quantidade,'valor',g.valor,'status',g.status,
  'pix_copia_cola',g.pix_copia_cola,'pix_imagem',g.pix_imagem,'expira_em',g.expira_em,'falha',g.falha);
end $$;

-- Pagamento da empresa do usuário (para "Verificar pagamento" e reabrir o QR Code).
create or replace function public.cobranca_pagamento_do_usuario(p_actor uuid,p_pagamento uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',g.id,'asaas_id',g.asaas_id,'ambiente',g.ambiente,'provedor',g.provedor,'quantidade',g.quantidade,'valor',g.valor,
  'status',g.status,'pix_copia_cola',g.pix_copia_cola,'pix_imagem',g.pix_imagem,'expira_em',g.expira_em,'pago_em',g.pago_em)
 from apoiarcred_private.cobranca_pagamentos g join apoiarcred_private.tenant_members m on m.tenant_id=g.tenant_id and m.user_id=p_actor and m.active
 where g.id=p_pagamento;
$$;

-- Situação do Asaas → compra. Idempotente: o crédito entra uma única vez (webhook pode repetir).
create or replace function public.cobranca_pagamento_atualizar(p_asaas_id text,p_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g apoiarcred_private.cobranca_pagamentos; novo text; nome text;
begin
 select * into g from apoiarcred_private.cobranca_pagamentos x where x.asaas_id=p_asaas_id for update;
 if not found then return null;end if;
 novo:=case when p_status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH') then 'pago'
  when p_status in ('REFUNDED','REFUND_REQUESTED','CHARGEBACK_REQUESTED','CHARGEBACK_DISPUTE') then 'estornado'
  when p_status='OVERDUE' then 'expirado' when p_status='DELETED' then 'cancelado' end;
 nome:=case g.provedor when 'digimais' then 'Digi+' else 'Master' end;
 if novo='pago' and g.status in ('pendente','expirado','cancelado','falhou') then
  perform apoiarcred_private.carteira_mover(g.tenant_id,g.provedor,'compra',g.quantidade,null,g.id,'Compra por Pix · '||g.quantidade||' boleto(s) '||nome,g.criado_por);
  update apoiarcred_private.cobranca_pagamentos x set status='pago',pago_em=now(),atualizado_em=now() where x.id=g.id returning * into g;
 elsif novo='estornado' and g.status='pago' then
  perform apoiarcred_private.carteira_mover(g.tenant_id,g.provedor,'compra_estornada',-g.quantidade,null,g.id,'Pix estornado · '||g.quantidade||' boleto(s) '||nome);
  update apoiarcred_private.cobranca_pagamentos x set status='estornado',atualizado_em=now() where x.id=g.id returning * into g;
 elsif novo in ('expirado','cancelado') and g.status='pendente' then
  update apoiarcred_private.cobranca_pagamentos x set status=novo,atualizado_em=now() where x.id=g.id returning * into g;
 end if;
 return jsonb_build_object('id',g.id,'status',g.status,'quantidade',g.quantidade,'provedor',g.provedor,'pago_em',g.pago_em);
end $$;

revoke all on function public.cobranca_compra_iniciar(uuid,text,integer,text) from public,anon,authenticated;
revoke all on function public.cobranca_cliente_salvar(uuid,text,text) from public,anon,authenticated;
revoke all on function public.cobranca_compra_registrar(uuid,text,text,text,text,timestamptz,text,text) from public,anon,authenticated;
revoke all on function public.cobranca_pagamento_do_usuario(uuid,uuid) from public,anon,authenticated;
revoke all on function public.cobranca_pagamento_atualizar(text,text) from public,anon,authenticated;
grant execute on function public.cobranca_compra_iniciar(uuid,text,integer,text),public.cobranca_cliente_salvar(uuid,text,text),
 public.cobranca_compra_registrar(uuid,text,text,text,text,timestamptz,text,text),public.cobranca_pagamento_do_usuario(uuid,uuid),
 public.cobranca_pagamento_atualizar(text,text) to service_role;

alter table apoiarcred_private.cobranca_precos enable row level security;
alter table apoiarcred_private.cobranca_tenants enable row level security;
alter table apoiarcred_private.carteiras enable row level security;
alter table apoiarcred_private.carteira_movimentos enable row level security;
alter table apoiarcred_private.cobranca_pagamentos enable row level security;
