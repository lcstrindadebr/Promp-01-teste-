-- Higienização de dados por CPF (docs/plano-diretor.md).
-- A equipe ApoiarCred monta a requisição da API externa em Administração › Higienização (método, URL com
-- {{cpf}} e, se quiser, autorização, cabeçalhos e corpo). A requisição e os segredos ficam só na VPS.
-- O robô (VPS) consulta a API e grava só os dados do titular: nome, nascimento, endereços, e-mails e os
-- telefones com nota (0 a 100) e selo (Ótimo, Bom, Duvidoso, Descartar). Dados de outras pessoas
-- (quem já usou o telefone, vizinhos, familiares) são descartados na VPS e nunca chegam ao banco (LGPD).
-- O resultado fica guardado pelo prazo configurado (padrão 90 dias): o mesmo CPF na mesma empresa é
-- reaproveitado sem custo; depois do prazo, o resultado completo é apagado.
-- Cobrança: carteira própria "higienizacao" (1 crédito = 1 consulta), com o preço definido pela equipe
-- em Cobrança. Empresa cobrada reserva os créditos ao pedir; consulta sem resultado ou com erro devolve.
-- Telefone Ótimo ou Bom vai sozinho para a ficha do cliente no CRM de quem pediu (se o cliente existir).
-- Depende de upgrade_cobranca_boletos.sql.

begin;

-- 1. Permissão (liberada a todas as empresas; o módulo só aparece com a API ativa).
insert into apoiarcred_private.permissions(key,description) values('higienizacao.consultar','Higienização de dados por CPF')
on conflict(key) do nothing;
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
select t.id,'higienizacao.consultar' from apoiarcred_private.tenants t on conflict do nothing;
insert into apoiarcred_private.role_permissions(role_id,permission_key)
select r.id,'higienizacao.consultar' from apoiarcred_private.tenant_roles r where r.code in ('administrador','gestor','operador')
on conflict do nothing;
do $$
declare def text=pg_get_functiondef('apoiarcred_private.seed_tenant_roles(uuid)'::regprocedure);
begin
 if position('higienizacao.consultar' in def)>0 then return;end if;
 if position('key in (''boleto.solicitar'',''modulo.saque'')' in def)=0 then raise exception 'seed_tenant_roles mudou; revise a migração';end if;
 execute replace(def,'key in (''boleto.solicitar'',''modulo.saque'')','key in (''boleto.solicitar'',''modulo.saque'',''higienizacao.consultar'')');
end $$;

-- 2. Cobrança: carteira de higienização (preço por consulta pode ser menor que R$ 1).
alter table apoiarcred_private.cobranca_precos drop constraint if exists cobranca_precos_provedor_check;
alter table apoiarcred_private.cobranca_precos add constraint cobranca_precos_provedor_check check(provedor in ('digimais','master','higienizacao'));
alter table apoiarcred_private.cobranca_precos drop constraint if exists cobranca_precos_preco_check;
alter table apoiarcred_private.cobranca_precos add constraint cobranca_precos_preco_check check(preco between 0.01 and 100000);
alter table apoiarcred_private.carteiras drop constraint if exists carteiras_provedor_check;
alter table apoiarcred_private.carteiras add constraint carteiras_provedor_check check(provedor in ('digimais','master','higienizacao'));
alter table apoiarcred_private.carteira_movimentos drop constraint if exists carteira_movimentos_provedor_check;
alter table apoiarcred_private.carteira_movimentos add constraint carteira_movimentos_provedor_check check(provedor in ('digimais','master','higienizacao'));
alter table apoiarcred_private.carteira_movimentos drop constraint if exists carteira_movimentos_tipo_check;
alter table apoiarcred_private.carteira_movimentos add constraint carteira_movimentos_tipo_check
 check(tipo in ('compra','bonus','ajuste','boleto','estorno','compra_estornada','consulta'));
alter table apoiarcred_private.cobranca_pagamentos drop constraint if exists cobranca_pagamentos_provedor_check;
alter table apoiarcred_private.cobranca_pagamentos add constraint cobranca_pagamentos_provedor_check check(provedor in ('digimais','master','higienizacao'));
alter table apoiarcred_private.cobranca_pagamentos drop constraint if exists cobranca_pagamentos_quantidade_check;
alter table apoiarcred_private.cobranca_pagamentos add constraint cobranca_pagamentos_quantidade_check check(quantidade between 1 and 100000);
insert into apoiarcred_private.cobranca_precos(provedor,preco) values('higienizacao',1) on conflict do nothing;

create or replace function apoiarcred_private.carteira_nome(p_provedor text) returns text
language sql immutable set search_path='' as $$
 select case p_provedor when 'digimais' then 'boleto(s) Digi+' when 'master' then 'boleto(s) Master' else 'consulta(s) de higienização' end;
$$;
-- Máximo por compra: 500 boletos ou 50.000 consultas.
create or replace function apoiarcred_private.carteira_max_compra(p_provedor text) returns integer
language sql immutable set search_path='' as $$ select case when p_provedor='higienizacao' then 50000 else 500 end; $$;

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
    'higienizacao',coalesce((select w.saldo from apoiarcred_private.carteiras w where w.tenant_id=t.id and w.provedor='higienizacao'),0),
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
   if k not in ('digimais','master','higienizacao') then raise invalid_parameter_value using message='Carteira inválida.';end if;
   begin v:=(p_precos->>k)::numeric;exception when others then v:=null;end;
   if k='higienizacao' and (v is null or v<0.01 or v>100000) then
    raise invalid_parameter_value using message='Informe um preço por consulta entre R$ 0,01 e R$ 100.000.';end if;
   if k<>'higienizacao' and (v is null or v<1 or v>100000) then raise invalid_parameter_value using message='Informe um preço entre R$ 1 e R$ 100.000.';end if;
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
declare me uuid=auth.uid(); v_saldo integer; v_motivo text=nullif(btrim(coalesce(p_motivo,'')),''); lim integer;
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 if p_provedor is null or p_provedor not in ('digimais','master','higienizacao') then
  raise invalid_parameter_value using message='Escolha a carteira: Digi+, Master ou Higienização.';end if;
 lim:=case when p_provedor='higienizacao' then 100000 else 1000 end;
 if p_quantidade is null or p_quantidade=0 or abs(p_quantidade)>lim then
  raise invalid_parameter_value using message='Informe de 1 a '||case when lim=1000 then '1.000' else '100.000' end||' créditos (negativo para retirar).';end if;
 if length(v_motivo)>200 then raise invalid_parameter_value using message='Motivo muito longo (até 200 caracteres).';end if;
 if not exists(select 1 from apoiarcred_private.tenants t where t.id=p_tenant) then raise no_data_found using message='Empresa não encontrada.';end if;
 v_saldo:=apoiarcred_private.carteira_mover(p_tenant,p_provedor,case when p_quantidade>0 then 'bonus' else 'ajuste' end,p_quantidade,null,null,
  coalesce(v_motivo,case when p_quantidade>0 then 'Bônus da ApoiarCred' else 'Ajuste da ApoiarCred' end),me,p_quantidade<0);
 if v_saldo is null then raise invalid_parameter_value using message='A carteira não tem créditos suficientes para retirar.';end if;
 return public.admin_cobranca_resumo();
end $$;

create or replace function public.cobranca_compra_iniciar(p_actor uuid,p_provedor text,p_quantidade integer,p_documento text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare company uuid; nome text; email text; adm boolean; doc text=nullif(regexp_replace(coalesce(p_documento,''),'\D','','g'),'');
 c apoiarcred_private.cobranca_tenants; preco numeric; g apoiarcred_private.cobranca_pagamentos; lim integer;
begin
 select m.tenant_id,t.name,m.email,(m.active and t.active and r.code='administrador') into company,nome,email,adm
  from apoiarcred_private.tenant_members m join apoiarcred_private.tenants t on t.id=m.tenant_id
  join apoiarcred_private.tenant_roles r on r.id=m.role_id where m.user_id=p_actor;
 if company is null or not adm then raise insufficient_privilege using message='Apenas o administrador da empresa compra créditos.';end if;
 if p_provedor is null or p_provedor not in ('digimais','master','higienizacao') then
  raise invalid_parameter_value using message='Escolha os créditos: Digi+, Master ou Higienização.';end if;
 lim:=apoiarcred_private.carteira_max_compra(p_provedor);
 if p_quantidade is null or p_quantidade not between 1 and lim then
  raise invalid_parameter_value using message='Compre de 1 a '||case when lim=500 then '500' else '50.000' end||' '||apoiarcred_private.carteira_nome(p_provedor)||' por vez.';end if;
 if doc is not null and doc!~'^([0-9]{11}|[0-9]{14})$' then raise invalid_parameter_value using message='Informe o CPF (11 números) ou o CNPJ (14 números) de quem paga.';end if;
 select p.preco into preco from apoiarcred_private.cobranca_precos p where p.provedor=p_provedor;
 if round(preco*p_quantidade,2)<5 then raise invalid_parameter_value using message='O Pix precisa ser de pelo menos R$ 5,00. Aumente a quantidade.';end if;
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
 insert into apoiarcred_private.cobranca_pagamentos(tenant_id,provedor,quantidade,valor,criado_por)
 values(company,p_provedor,p_quantidade,round(preco*p_quantidade,2),p_actor) returning * into g;
 return jsonb_build_object('pagamento_id',g.id,'tenant_id',company,'empresa',nome,'email',email,'documento',c.documento,
  'asaas_cliente',c.asaas_cliente,'asaas_ambiente',c.asaas_ambiente,'provedor',g.provedor,'quantidade',g.quantidade,'valor',g.valor);
end $$;

create or replace function public.cobranca_pagamento_atualizar(p_asaas_id text,p_status text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare g apoiarcred_private.cobranca_pagamentos; novo text; nome text;
begin
 select * into g from apoiarcred_private.cobranca_pagamentos x where x.asaas_id=p_asaas_id for update;
 if not found then return null;end if;
 novo:=case when p_status in ('RECEIVED','CONFIRMED','RECEIVED_IN_CASH') then 'pago'
  when p_status in ('REFUNDED','REFUND_REQUESTED','CHARGEBACK_REQUESTED','CHARGEBACK_DISPUTE') then 'estornado'
  when p_status='OVERDUE' then 'expirado' when p_status='DELETED' then 'cancelado' end;
 nome:=apoiarcred_private.carteira_nome(g.provedor);
 if novo='pago' and g.status in ('pendente','expirado','cancelado','falhou') then
  perform apoiarcred_private.carteira_mover(g.tenant_id,g.provedor,'compra',g.quantidade,null,g.id,'Compra por Pix · '||g.quantidade||' '||nome,g.criado_por);
  update apoiarcred_private.cobranca_pagamentos x set status='pago',pago_em=now(),atualizado_em=now() where x.id=g.id returning * into g;
 elsif novo='estornado' and g.status='pago' then
  perform apoiarcred_private.carteira_mover(g.tenant_id,g.provedor,'compra_estornada',-g.quantidade,null,g.id,'Pix estornado · '||g.quantidade||' '||nome);
  update apoiarcred_private.cobranca_pagamentos x set status='estornado',atualizado_em=now() where x.id=g.id returning * into g;
 elsif novo in ('expirado','cancelado') and g.status='pendente' then
  update apoiarcred_private.cobranca_pagamentos x set status=novo,atualizado_em=now() where x.id=g.id returning * into g;
 end if;
 return jsonb_build_object('id',g.id,'status',g.status,'quantidade',g.quantidade,'provedor',g.provedor,'pago_em',g.pago_em);
end $$;

-- 3. Configuração (a requisição e os segredos ficam na VPS; aqui só se está ativa e o prazo de guarda).
create table if not exists apoiarcred_private.higienizacao_config(
 id boolean primary key default true check(id),
 ativo boolean not null default false,
 ttl_dias integer not null default 90 check(ttl_dias between 1 and 365),
 atualizado_em timestamptz not null default now(),
 atualizado_por uuid references auth.users(id) on delete set null
);
insert into apoiarcred_private.higienizacao_config(id) values(true) on conflict do nothing;
alter table apoiarcred_private.higienizacao_config enable row level security;

-- 4. Lotes e consultas.
create table if not exists public.higienizacao_lotes(
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 nome text not null check(length(btrim(nome)) between 1 and 120),
 origem text not null check(origem in ('planilha','crm')),
 pausado boolean not null default false,
 criado_em timestamptz not null default now()
);
create index if not exists higienizacao_lotes_tenant on public.higienizacao_lotes(tenant_id,criado_em desc);

create table if not exists public.higienizacoes(
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 lote_id uuid references public.higienizacao_lotes(id) on delete cascade,
 cpf text not null check(cpf ~ '^[0-9]{11}$'),
 status text not null default 'fila' check(status in ('fila','processando','concluido','sem_dados','erro')),
 reaproveitada boolean not null default false,
 cobrado boolean not null default false,
 resultado jsonb check(resultado is null or jsonb_typeof(resultado)='object'),
 nome text check(length(nome)<=200),
 melhor_telefone text check(melhor_telefone ~ '^[0-9]{10,11}$'),
 melhor_selo text check(melhor_selo in ('otimo','bom','duvidoso','descartar')),
 telefones integer not null default 0,
 no_crm boolean not null default false,
 erro text check(length(erro)<=300),
 tentativas integer not null default 0,
 criado_em timestamptz not null default now(),
 iniciado_em timestamptz,
 concluido_em timestamptz,
 expira_em timestamptz
);
create index if not exists higienizacoes_fila on public.higienizacoes(criado_em) where status in ('fila','processando');
create index if not exists higienizacoes_cache on public.higienizacoes(tenant_id,cpf,concluido_em desc) where status='concluido' and resultado is not null;
create index if not exists higienizacoes_lote on public.higienizacoes(lote_id) where lote_id is not null;
create index if not exists higienizacoes_individuais on public.higienizacoes(tenant_id,criado_em desc) where lote_id is null;
create index if not exists higienizacoes_expira on public.higienizacoes(expira_em) where resultado is not null;
alter table public.higienizacao_lotes enable row level security;
alter table public.higienizacoes enable row level security;
revoke all on public.higienizacao_lotes,public.higienizacoes from public,anon,authenticated;

-- 5. Auxiliares.
create or replace function apoiarcred_private.cpf_valido(p text) returns boolean
language plpgsql immutable set search_path='' as $$
declare s integer; d1 integer; d2 integer; i integer;
begin
 if p is null or p!~'^[0-9]{11}$' or p~'^(.)\1{10}$' then return false;end if;
 s:=0;for i in 1..9 loop s:=s+substr(p,i,1)::integer*(11-i);end loop;
 d1:=case when s%11<2 then 0 else 11-s%11 end;
 s:=0;for i in 1..10 loop s:=s+substr(p,i,1)::integer*(12-i);end loop;
 d2:=case when s%11<2 then 0 else 11-s%11 end;
 return substr(p,10,1)::integer=d1 and substr(p,11,1)::integer=d2;
end $$;

-- Empresa de quem pede, com a permissão; a API precisa estar ativa.
create or replace function apoiarcred_private.hig_empresa(me uuid) returns uuid
language plpgsql stable security definer set search_path='' as $$
declare company uuid;
begin
 if me is null then raise insufficient_privilege;end if;
 if not apoiarcred_private.has_permission(me,'higienizacao.consultar') then
  raise insufficient_privilege using message='Higienização não liberada para o seu usuário.';end if;
 company:=apoiarcred_private.user_tenant(me);
 if company is null then raise insufficient_privilege using message='Sua conta não pertence a uma empresa.';end if;
 if not (select c.ativo from apoiarcred_private.higienizacao_config c where c.id) then
  raise invalid_parameter_value using message='A higienização está desligada pela ApoiarCred no momento.';end if;
 return company;
end $$;

-- Quem vê: o próprio usuário, ou toda a empresa com "Ver clientes e consultas de toda a empresa".
create or replace function apoiarcred_private.hig_visivel(me uuid,p_tenant uuid,p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select p_user=me or (p_tenant=apoiarcred_private.user_tenant(me) and apoiarcred_private.configured_permission(me,'dados.ver_empresa'));
$$;

-- CPFs informados: só números, completa zeros à esquerda (planilhas os perdem), valida e tira repetidos.
create or replace function apoiarcred_private.hig_cpfs(p_cpfs text[]) returns table(cpf text,valido boolean,repetido boolean)
language sql immutable set search_path='' as $$
 with limpos as (
  select lpad(d,11,'0') c,ord from unnest(coalesce(p_cpfs,'{}'::text[])) with ordinality u(v,ord)
  cross join lateral (select regexp_replace(coalesce(u.v,''),'\D','','g') d) x where x.d<>'' and length(x.d)<=11)
 select c,apoiarcred_private.cpf_valido(c),row_number() over(partition by c order by ord)>1 from limpos order by ord;
$$;

-- Créditos devolvidos de um pedido (consulta avulsa ou lote) quando não houver mais nada na fila.
-- Idempotente: compara o que foi cobrado com o que é devido.
create or replace function apoiarcred_private.hig_reconciliar(p_ref uuid) returns void
language plpgsql security definer set search_path='' as $$
declare cobrado integer; devido integer; company uuid;
begin
 select -coalesce(sum(m.quantidade),0),min(m.tenant_id::text)::uuid into cobrado,company from apoiarcred_private.carteira_movimentos m
  where m.pedido_id=p_ref and m.provedor='higienizacao' and m.tipo in ('consulta','estorno');
 if company is null or cobrado<=0 then return;end if;
 if exists(select 1 from public.higienizacoes h where (h.id=p_ref or h.lote_id=p_ref) and h.status in ('fila','processando')) then return;end if;
 select count(*) into devido from public.higienizacoes h where (h.id=p_ref or h.lote_id=p_ref) and h.cobrado and h.status='concluido';
 if devido<cobrado then
  perform apoiarcred_private.carteira_mover(company,'higienizacao','estorno',cobrado-devido,p_ref,null,
   'Higienização sem resultado · '||(cobrado-devido)||' consulta(s) devolvida(s)');
 end if;
end $$;

-- Telefone Ótimo ou Bom na ficha do cliente (CRM de quem pediu), se o cliente já existir.
create or replace function apoiarcred_private.hig_crm(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare h public.higienizacoes;
begin
 select * into h from public.higienizacoes x where x.id=p_id;
 if h.melhor_selo not in ('otimo','bom') or h.melhor_telefone is null then return;end if;
 update public.crm_cadastros c set telefone=h.melhor_telefone,telefone_atualizado_em=now()
  where c.user_id=h.user_id and c.cpf=h.cpf and c.telefone is distinct from h.melhor_telefone;
 if exists(select 1 from public.crm_cadastros c where c.user_id=h.user_id and c.cpf=h.cpf and c.telefone=h.melhor_telefone) then
  update public.higienizacoes x set no_crm=true where x.id=p_id;
 end if;
end $$;

-- Cria as consultas (avulsa ou lote). Reaproveita o resultado guardado; reserva créditos dos novos.
create or replace function apoiarcred_private.hig_criar(me uuid,company uuid,p_cpfs text[],p_lote uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg apoiarcred_private.higienizacao_config; cobrar boolean; novos integer; reap integer; ref uuid; saldo integer; r record; v_id uuid;
begin
 select * into cfg from apoiarcred_private.higienizacao_config where id;
 cobrar:=coalesce((select t.cobrar from apoiarcred_private.cobranca_tenants t where t.tenant_id=company),false);
 create temporary table if not exists pg_temp.hig_novos(cpf text primary key,fonte uuid) on commit drop;
 truncate pg_temp.hig_novos;
 insert into pg_temp.hig_novos(cpf,fonte)
 select c.cpf,(select h.id from public.higienizacoes h where h.tenant_id=company and h.cpf=c.cpf and h.status='concluido'
   and h.resultado is not null and h.concluido_em>now()-make_interval(days=>cfg.ttl_dias) and coalesce(h.expira_em,'infinity')>now()
   order by h.concluido_em desc limit 1)
 from apoiarcred_private.hig_cpfs(p_cpfs) c where c.valido and not c.repetido;
 select count(*) filter(where fonte is null),count(*) filter(where fonte is not null) into novos,reap from pg_temp.hig_novos;
 if novos+reap=0 then raise invalid_parameter_value using message='Nenhum CPF válido.';end if;
 ref:=coalesce(p_lote,gen_random_uuid());
 if cobrar and novos>0 then
  saldo:=apoiarcred_private.carteira_mover(company,'higienizacao','consulta',-novos,ref,null,
   case when p_lote is null then 'Higienização · 1 consulta' else 'Higienização em lote · '||novos||' consulta(s)' end,me,true);
  if saldo is null then
   raise invalid_parameter_value using message='Sem créditos de higienização: precisa de '||novos||', tem '||
    coalesce((select w.saldo from apoiarcred_private.carteiras w where w.tenant_id=company and w.provedor='higienizacao'),0)||
    '. O administrador da empresa compra em Configurações › Créditos.';
  end if;
 end if;
 for r in select n.cpf,n.fonte from pg_temp.hig_novos n loop
  if r.fonte is null then
   insert into public.higienizacoes(id,tenant_id,user_id,lote_id,cpf,cobrado)
   values(case when p_lote is null then ref else gen_random_uuid() end,company,me,p_lote,r.cpf,cobrar) returning id into v_id;
  else
   insert into public.higienizacoes(id,tenant_id,user_id,lote_id,cpf,status,reaproveitada,resultado,nome,melhor_telefone,melhor_selo,telefones,
     concluido_em,expira_em,iniciado_em)
   select case when p_lote is null then ref else gen_random_uuid() end,company,me,p_lote,h.cpf,'concluido',true,h.resultado,h.nome,h.melhor_telefone,
    h.melhor_selo,h.telefones,now(),h.expira_em,now()
   from public.higienizacoes h where h.id=r.fonte returning id into v_id;
   perform apoiarcred_private.hig_crm(v_id);
  end if;
 end loop;
 return jsonb_build_object('id',case when p_lote is null then ref end,'lote_id',p_lote,'novos',novos,'reaproveitados',reap,
  'cobrados',case when cobrar then novos else 0 end);
end $$;
revoke all on function apoiarcred_private.hig_criar(uuid,uuid,text[],uuid) from public,anon,authenticated;

-- 6. Painel: situação do módulo para o usuário.
create or replace function public.higienizacao_info() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.user_tenant(me); cfg apoiarcred_private.higienizacao_config;
begin
 if me is null then raise insufficient_privilege;end if;
 select * into cfg from apoiarcred_private.higienizacao_config where id;
 return jsonb_build_object('ativo',cfg.ativo,'ttl_dias',cfg.ttl_dias,
  'pode',apoiarcred_private.has_permission(me,'higienizacao.consultar'),
  'disponivel',cfg.ativo and apoiarcred_private.has_permission(me,'higienizacao.consultar'),
  'cobrar',coalesce((select t.cobrar from apoiarcred_private.cobranca_tenants t where t.tenant_id=company),false),
  'preco',(select p.preco from apoiarcred_private.cobranca_precos p where p.provedor='higienizacao'),
  'saldo',coalesce((select w.saldo from apoiarcred_private.carteiras w where w.tenant_id=company and w.provedor='higienizacao'),0),
  'clientes_crm',(select count(*) from public.crm_cadastros c where c.user_id=me));
end $$;

-- Prévia do lote: quantos CPFs são válidos, repetidos, já consultados (sem custo) e novos, e o custo.
create or replace function public.higienizacao_previa(p_cpfs text[] default null,p_crm boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.hig_empresa(me); cfg apoiarcred_private.higienizacao_config;
 cpfs text[]; total integer; invalidos integer; repetidos integer; reap integer; novos integer; cobrar boolean; preco numeric;
begin
 select * into cfg from apoiarcred_private.higienizacao_config where id;
 cpfs:=case when p_crm then array(select c.cpf from public.crm_cadastros c where c.user_id=me order by c.cpf) else p_cpfs end;
 if coalesce(array_length(cpfs,1),0)>10000 then raise invalid_parameter_value using message='Até 10.000 CPFs por lote.';end if;
 select count(*),count(*) filter(where not c.valido),count(*) filter(where c.valido and c.repetido),
  count(*) filter(where c.valido and not c.repetido and exists(select 1 from public.higienizacoes h where h.tenant_id=company and h.cpf=c.cpf
   and h.status='concluido' and h.resultado is not null and h.concluido_em>now()-make_interval(days=>cfg.ttl_dias) and coalesce(h.expira_em,'infinity')>now()))
 into total,invalidos,repetidos,reap from apoiarcred_private.hig_cpfs(cpfs) c;
 novos:=total-invalidos-repetidos-reap;
 cobrar:=coalesce((select t.cobrar from apoiarcred_private.cobranca_tenants t where t.tenant_id=company),false);
 select p.preco into preco from apoiarcred_private.cobranca_precos p where p.provedor='higienizacao';
 return jsonb_build_object('total',total,'invalidos',invalidos,'repetidos',repetidos,'reaproveitados',reap,'novos',novos,
  'cobrar',cobrar,'preco',preco,'custo',case when cobrar then round(preco*novos,2) else 0 end,
  'saldo',coalesce((select w.saldo from apoiarcred_private.carteiras w where w.tenant_id=company and w.provedor='higienizacao'),0),
  'invalidos_exemplos',coalesce((select jsonb_agg(c.cpf) from (select c.cpf from apoiarcred_private.hig_cpfs(cpfs) c where not c.valido limit 5) c),'[]'));
end $$;

-- Uma consulta.
create or replace function public.higienizacao_solicitar(p_cpf text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.hig_empresa(me); c text=lpad(regexp_replace(coalesce(p_cpf,''),'\D','','g'),11,'0');
begin
 if not apoiarcred_private.cpf_valido(c) then raise invalid_parameter_value using message='CPF inválido.';end if;
 if (select count(*) from public.higienizacoes h where h.user_id=me and h.lote_id is null and h.criado_em>now()-interval '1 minute')>=30 then
  raise invalid_parameter_value using message='Muitas consultas no último minuto. Use a consulta em lote.';end if;
 return apoiarcred_private.hig_criar(me,company,array[c],null);
end $$;

-- Lote: planilha (lista de CPFs) ou clientes do CRM de quem pede.
create or replace function public.higienizacao_lote_criar(p_nome text,p_cpfs text[] default null,p_crm boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.hig_empresa(me); cpfs text[]; v_lote uuid; nome text=btrim(coalesce(p_nome,''));
begin
 if length(nome) not between 1 and 120 then raise invalid_parameter_value using message='Dê um nome ao lote (até 120 caracteres).';end if;
 cpfs:=case when p_crm then array(select c.cpf from public.crm_cadastros c where c.user_id=me order by c.cpf) else p_cpfs end;
 if coalesce(array_length(cpfs,1),0)=0 then raise invalid_parameter_value using message='Nenhum CPF no lote.';end if;
 if array_length(cpfs,1)>10000 then raise invalid_parameter_value using message='Até 10.000 CPFs por lote.';end if;
 if (select count(*) from public.higienizacao_lotes l where l.tenant_id=company and l.criado_em>now()-interval '1 hour')>=20 then
  raise invalid_parameter_value using message='Muitos lotes na última hora. Aguarde os atuais terminarem.';end if;
 insert into public.higienizacao_lotes(tenant_id,user_id,nome,origem) values(company,me,nome,case when p_crm then 'crm' else 'planilha' end)
 returning id into v_lote;
 return apoiarcred_private.hig_criar(me,company,cpfs,v_lote);
end $$;

-- Consultas avulsas recentes.
create or replace function public.higienizacao_listar(p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.user_tenant(me);
begin
 if me is null or company is null then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(x order by x.criado_em desc) from (
  select h.id,h.cpf,h.status,h.nome,h.melhor_telefone,h.melhor_selo,h.telefones,h.no_crm,h.reaproveitada,h.erro,h.criado_em,h.concluido_em,
   h.resultado is not null tem_resultado
  from public.higienizacoes h where h.tenant_id=company and h.lote_id is null and apoiarcred_private.hig_visivel(me,h.tenant_id,h.user_id)
  order by h.criado_em desc limit least(greatest(coalesce(p_limit,50),1),200)) x),'[]');
end $$;

-- Resultado completo de uma consulta.
create or replace function public.higienizacao_detalhe(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); h public.higienizacoes;
begin
 select * into h from public.higienizacoes x where x.id=p_id;
 if not found or me is null or not apoiarcred_private.hig_visivel(me,h.tenant_id,h.user_id) then raise no_data_found using message='Consulta não encontrada.';end if;
 return jsonb_build_object('id',h.id,'cpf',h.cpf,'status',h.status,'nome',h.nome,'melhor_telefone',h.melhor_telefone,'melhor_selo',h.melhor_selo,
  'no_crm',h.no_crm,'reaproveitada',h.reaproveitada,'erro',h.erro,'criado_em',h.criado_em,'concluido_em',h.concluido_em,'expira_em',h.expira_em,
  'lote_id',h.lote_id,'resultado',h.resultado);
end $$;

-- Lotes com contagens por situação e selo.
create or replace function public.higienizacao_lotes(p_limit integer default 50) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.user_tenant(me);
begin
 if me is null or company is null then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(x order by x.criado_em desc) from (
  select l.id,l.nome,l.origem,l.pausado,l.criado_em,s.*
  from public.higienizacao_lotes l cross join lateral (
   select count(*) total,count(*) filter(where h.status in ('fila','processando')) pendentes,
    count(*) filter(where h.status='concluido') concluidos,count(*) filter(where h.status='sem_dados') sem_dados,
    count(*) filter(where h.status='erro') erros,count(*) filter(where h.reaproveitada) reaproveitados,
    count(*) filter(where h.melhor_selo='otimo') otimo,count(*) filter(where h.melhor_selo='bom') bom,
    count(*) filter(where h.melhor_selo='duvidoso') duvidoso,count(*) filter(where h.melhor_selo='descartar') descartar,
    count(*) filter(where h.no_crm) no_crm,max(h.concluido_em) concluido_em
   from public.higienizacoes h where h.lote_id=l.id) s
  where l.tenant_id=company and apoiarcred_private.hig_visivel(me,l.tenant_id,l.user_id)
  order by l.criado_em desc limit least(greatest(coalesce(p_limit,50),1),200)) x),'[]');
end $$;

-- CPFs de um lote (com os 3 melhores telefones, para a tela e a planilha).
create or replace function public.higienizacao_lote(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); l public.higienizacao_lotes;
begin
 select * into l from public.higienizacao_lotes x where x.id=p_id;
 if not found or me is null or not apoiarcred_private.hig_visivel(me,l.tenant_id,l.user_id) then raise no_data_found using message='Lote não encontrado.';end if;
 return jsonb_build_object('id',l.id,'nome',l.nome,'origem',l.origem,'pausado',l.pausado,'criado_em',l.criado_em,
  'itens',coalesce((select jsonb_agg(jsonb_build_object('id',h.id,'cpf',h.cpf,'status',h.status,'nome',h.nome,'melhor_telefone',h.melhor_telefone,
    'melhor_selo',h.melhor_selo,'telefones',h.telefones,'no_crm',h.no_crm,'reaproveitada',h.reaproveitada,'erro',h.erro,
    'outros',(select jsonb_agg(t) from (select t from jsonb_array_elements(h.resultado->'telefones') t offset 1 limit 2) z))
   order by h.criado_em,h.cpf) from public.higienizacoes h where h.lote_id=l.id),'[]'));
end $$;

create or replace function public.higienizacao_lote_pausar(p_id uuid,p_pausado boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); l public.higienizacao_lotes;
begin
 select * into l from public.higienizacao_lotes x where x.id=p_id for update;
 if not found or me is null or not apoiarcred_private.hig_visivel(me,l.tenant_id,l.user_id) then raise no_data_found using message='Lote não encontrado.';end if;
 update public.higienizacao_lotes x set pausado=coalesce(p_pausado,false) where x.id=p_id;
 return jsonb_build_object('id',p_id,'pausado',coalesce(p_pausado,false));
end $$;

-- 7. Administração: ligar, prazo de guarda e fila.
create or replace function public.admin_higienizacao_config(p_input jsonb default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); c apoiarcred_private.higienizacao_config; n integer;
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 if p_input is not null then
  if jsonb_typeof(p_input)<>'object' then raise invalid_parameter_value using message='Configuração inválida.';end if;
  select * into c from apoiarcred_private.higienizacao_config where id for update;
  if p_input ? 'ativo' then
   if jsonb_typeof(p_input->'ativo')<>'boolean' then raise invalid_parameter_value using message='Situação inválida.';end if;
   c.ativo:=(p_input->>'ativo')::boolean;
  end if;
  if p_input ? 'ttl_dias' then
   begin n:=(p_input->>'ttl_dias')::integer;exception when others then n:=null;end;
   if n is null or n not between 1 and 365 then raise invalid_parameter_value using message='Guarde o resultado de 1 a 365 dias.';end if;
   c.ttl_dias:=n;
  end if;
  update apoiarcred_private.higienizacao_config x set ativo=c.ativo,ttl_dias=c.ttl_dias,atualizado_em=now(),atualizado_por=me where x.id;
 end if;
 select * into c from apoiarcred_private.higienizacao_config where id;
 return jsonb_build_object('ativo',c.ativo,'ttl_dias',c.ttl_dias,'atualizado_em',c.atualizado_em,
  'preco',(select p.preco from apoiarcred_private.cobranca_precos p where p.provedor='higienizacao'),
  'fila',(select count(*) from public.higienizacoes h where h.status='fila'),
  'processando',(select count(*) from public.higienizacoes h where h.status='processando'),
  'hoje',(select count(*) from public.higienizacoes h where h.concluido_em>=date_trunc('day',now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo' and not h.reaproveitada));
end $$;

-- 8. Robô (service role). Próximas consultas: avulsas antes dos lotes; lote pausado espera.
-- Consulta parada há mais de 10 minutos volta para a fila (até 3 tentativas). Resultado vencido é apagado.
create or replace function public.higienizacao_proximo(p_limite integer default 5) returns jsonb
language plpgsql security definer set search_path='' as $$
declare lista jsonb; refs uuid[]; x uuid;
begin
 update public.higienizacoes h set resultado=null where h.resultado is not null and h.expira_em<now();
 with paradas as(
  update public.higienizacoes h set status=case when h.tentativas>=3 then 'erro' else 'fila' end,
   erro=case when h.tentativas>=3 then 'A consulta não terminou depois de 3 tentativas.' end,
   concluido_em=case when h.tentativas>=3 then now() end
  where h.status='processando' and h.iniciado_em<now()-interval '10 minutes' returning h.id,h.lote_id,h.status)
 select array_agg(distinct coalesce(p.lote_id,p.id)) into refs from paradas p where p.status='erro';
 foreach x in array coalesce(refs,'{}') loop perform apoiarcred_private.hig_reconciliar(x);end loop;
 if not (select c.ativo from apoiarcred_private.higienizacao_config c where c.id) then return '[]'::jsonb;end if;
 with escolhidos as(
  select h.id from public.higienizacoes h left join public.higienizacao_lotes l on l.id=h.lote_id
  where h.status='fila' and not coalesce(l.pausado,false)
  order by h.lote_id is not null,h.criado_em limit least(greatest(coalesce(p_limite,5),1),50) for update of h skip locked),
 feitos as(
  update public.higienizacoes h set status='processando',iniciado_em=now(),tentativas=h.tentativas+1
  from escolhidos e where h.id=e.id returning h.id,h.cpf)
 select coalesce(jsonb_agg(jsonb_build_object('id',f.id,'cpf',f.cpf)),'[]'::jsonb) into lista from feitos f;
 return lista;
end $$;

-- Resultado do robô. p_status: concluido, sem_dados, erro, ou fila (tentar de novo, até 3 vezes).
-- p_resultado já vem só com dados do titular; aqui só se guarda o que o painel mostra.
create or replace function public.higienizacao_registrar(p_id uuid,p_status text,p_resultado jsonb default null,p_erro text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare h public.higienizacoes; cfg apoiarcred_private.higienizacao_config; melhor jsonb; st text=p_status;
begin
 if st not in ('concluido','sem_dados','erro','fila') then raise invalid_parameter_value using message='Situação inválida.';end if;
 if p_resultado is not null and (jsonb_typeof(p_resultado)<>'object' or pg_column_size(p_resultado)>200000) then
  raise invalid_parameter_value using message='Resultado inválido.';end if;
 select * into h from public.higienizacoes x where x.id=p_id for update;
 if not found or h.status<>'processando' then return false;end if;
 select * into cfg from apoiarcred_private.higienizacao_config where id;
 if st='fila' and h.tentativas>=3 then st:='erro';end if;
 if st='fila' then
  update public.higienizacoes x set status='fila',erro=left(p_erro,300) where x.id=p_id;
  return true;
 end if;
 if st='concluido' and p_resultado is null then st:='sem_dados';end if;
 melhor:=case when st='concluido' then p_resultado->'telefones'->0 end;
 update public.higienizacoes x set status=st,concluido_em=now(),erro=case when st<>'concluido' then left(coalesce(p_erro,
   case st when 'sem_dados' then 'A API não trouxe dados para este CPF.' else 'Falha na consulta.' end),300) end,
  resultado=case when st='concluido' then p_resultado end,
  nome=case when st='concluido' then left(p_resultado->>'nome',200) end,
  melhor_telefone=case when melhor->>'numero'~'^[0-9]{10,11}$' then melhor->>'numero' end,
  melhor_selo=case when melhor->>'selo' in ('otimo','bom','duvidoso','descartar') then melhor->>'selo' end,
  telefones=case when st='concluido' and jsonb_typeof(p_resultado->'telefones')='array' then jsonb_array_length(p_resultado->'telefones') else 0 end,
  expira_em=case when st='concluido' then now()+make_interval(days=>cfg.ttl_dias) end
 where x.id=p_id;
 if st='concluido' then perform apoiarcred_private.hig_crm(p_id);end if;
 perform apoiarcred_private.hig_reconciliar(coalesce(h.lote_id,h.id));
 return true;
end $$;

-- 9. Permissões das funções.
revoke all on function apoiarcred_private.carteira_nome(text),apoiarcred_private.carteira_max_compra(text),apoiarcred_private.cpf_valido(text),
 apoiarcred_private.hig_empresa(uuid),apoiarcred_private.hig_visivel(uuid,uuid,uuid),apoiarcred_private.hig_cpfs(text[]),
 apoiarcred_private.hig_reconciliar(uuid),apoiarcred_private.hig_crm(uuid) from public,anon,authenticated;
revoke all on function public.higienizacao_info(),public.higienizacao_previa(text[],boolean),public.higienizacao_solicitar(text),
 public.higienizacao_lote_criar(text,text[],boolean),public.higienizacao_listar(integer),public.higienizacao_detalhe(uuid),
 public.higienizacao_lotes(integer),public.higienizacao_lote(uuid),public.higienizacao_lote_pausar(uuid,boolean),
 public.admin_higienizacao_config(jsonb) from public,anon;
grant execute on function public.higienizacao_info(),public.higienizacao_previa(text[],boolean),public.higienizacao_solicitar(text),
 public.higienizacao_lote_criar(text,text[],boolean),public.higienizacao_listar(integer),public.higienizacao_detalhe(uuid),
 public.higienizacao_lotes(integer),public.higienizacao_lote(uuid),public.higienizacao_lote_pausar(uuid,boolean),
 public.admin_higienizacao_config(jsonb) to authenticated;
revoke all on function public.higienizacao_proximo(integer),public.higienizacao_registrar(uuid,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.higienizacao_proximo(integer),public.higienizacao_registrar(uuid,text,jsonb,text) to service_role;

commit;
