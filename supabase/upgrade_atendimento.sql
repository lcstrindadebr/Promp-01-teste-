-- Plataforma modular · fase 3 (Master no saldo) e início da fase 8 (boleto): pedidos atendidos por uma pessoa.
-- Ver docs/plano-diretor.md, seções 3.1, 3.2 e 11.
-- • Consulta de saldo no Master: o usuário informa o cliente, o convênio e o valor da parcela; a equipe
--   ApoiarCred consulta no banco e devolve o resultado com os mesmos resultados do módulo de saldo.
-- • Solicitação de boleto: depois de um saldo encontrado (Digi+ ou Master), o usuário pede o boleto de
--   quitação no mesmo banco; a equipe emite e devolve a linha digitável, o valor e o vencimento.
-- Quem atende: a equipe ApoiarCred (platform_admins). Os pedidos ficam em public.pedidos; as
-- consultas automáticas continuam nas tabelas de hoje.
-- Depende de upgrade_modulos.sql.

begin;

-- 1. Permissões novas (dentro do teto de cada empresa, como as demais).
-- O Master é um serviço de consulta (só individual); o boleto vem depois de um saldo encontrado.
alter table apoiarcred_private.permissions drop constraint if exists permissions_service_check;
alter table apoiarcred_private.permissions add constraint permissions_service_check
 check(service in ('digimais_saldo_parcela','tjba_margem','amigoz','master_saldo'));
insert into apoiarcred_private.permissions(key,description,service,mode) values
 ('consulta.master.individual','Pedido de saldo ao Master (atendimento manual)','master_saldo','individual'),
 ('boleto.solicitar','Solicitar boleto de quitação depois do saldo (Digi+ e Master)',null,null)
on conflict(key) do nothing;

-- Teto: o Master acompanha a consulta individual Digi+ (liberada ou retirada pela equipe ApoiarCred);
-- o boleto vale para toda empresa que consulta saldo.
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
select distinct g.tenant_id,'consulta.master.individual' from apoiarcred_private.tenant_grants g
where g.permission_key='consulta.digimais.individual'
union
select distinct g.tenant_id,'boleto.solicitar' from apoiarcred_private.tenant_grants g
where g.permission_key like 'consulta.digimais.%'
on conflict do nothing;
create function apoiarcred_private.master_segue_digimais()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='INSERT' then
  if new.permission_key<>'consulta.digimais.individual' then return new;end if;
  insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(new.tenant_id,'consulta.master.individual')
  on conflict do nothing;
  return new;
 end if;
 if old.permission_key='consulta.digimais.individual' then
  delete from apoiarcred_private.tenant_grants where tenant_id=old.tenant_id and permission_key='consulta.master.individual';
 end if;
 return old;
end $$;
revoke all on function apoiarcred_private.master_segue_digimais() from public,anon,authenticated;
create trigger master_segue_digimais after insert or delete on apoiarcred_private.tenant_grants
 for each row execute function apoiarcred_private.master_segue_digimais();
-- Papéis: quem consulta saldo no Digi+ também pede ao Master e pede boleto; o administrador tem tudo.
insert into apoiarcred_private.role_permissions(role_id,permission_key)
select distinct r.id,k from apoiarcred_private.tenant_roles r,unnest(array['consulta.master.individual','boleto.solicitar']) k
where r.code='administrador' or exists(select 1 from apoiarcred_private.role_permissions rp
 where rp.role_id=r.id and rp.permission_key like 'consulta.digimais.%')
on conflict do nothing;

-- Empresas novas: gestor e operador recebem o Master (é um serviço) e o boleto; o administrador recebe todas.
create or replace function apoiarcred_private.seed_tenant_roles(p_tenant uuid)
returns void language plpgsql security definer set search_path='' as $$
declare all_keys text[]; consult text[];
begin
 select array_agg(key) into all_keys from apoiarcred_private.permissions;
 select array_agg(key) into consult from apoiarcred_private.permissions
  where service is not null or key='boleto.solicitar';
 insert into apoiarcred_private.tenant_roles(tenant_id,code,name,builtin) values
  (p_tenant,'administrador','Administrador',true),(p_tenant,'gestor','Gestor',true),
  (p_tenant,'operador','Operador',true),(p_tenant,'leitura','Leitura',true)
 on conflict(tenant_id,code) do nothing;
 insert into apoiarcred_private.role_permissions
 select r.id,k from apoiarcred_private.tenant_roles r,
  unnest(case r.code
   when 'administrador' then all_keys
   when 'gestor' then consult||array['dados.ver_empresa','clientes.importar','clientes.exportar','oportunidade.mover','funil.configurar']
   when 'operador' then consult||array['oportunidade.mover']
   when 'leitura' then array['dados.ver_empresa'] end) k
 where r.tenant_id=p_tenant and r.builtin
 on conflict do nothing;
end $$;
revoke all on function apoiarcred_private.seed_tenant_roles(uuid) from public,anon,authenticated;

-- 2. O Master aparece no módulo de saldo para quem tem a permissão.
create or replace function apoiarcred_private.consult_key(p_service text,p_mode text)
returns text language sql immutable set search_path='' as $$
 select 'consulta.'||case p_service when 'digimais_saldo_parcela' then 'digimais' when 'tjba_margem' then 'consigx'
  when 'amigoz' then 'amigoz' when 'master_saldo' then 'master' end||'.'||case p_mode when 'campanha' then 'campanha' else 'individual' end;
$$;
alter table apoiarcred_private.modulo_provedores drop constraint if exists modulo_provedores_servico_check;
alter table apoiarcred_private.modulo_provedores add constraint modulo_provedores_servico_check
 check(servico in ('digimais_saldo_parcela','tjba_margem','amigoz','master_saldo'));
update apoiarcred_private.modulo_provedores set servico='master_saldo',disponivel=true
 where modulo_id='saldo' and provedor_id='master';
update apoiarcred_private.modulo_provedores set tipo='manual',detalhe='Pedido atendido por um atendente'
 where modulo_id='boleto' and provedor_id='digimais';
update apoiarcred_private.modulo_resultados set significado='Pedido com um atendente.'
 where modulo_id='boleto' and codigo='solicitado';

-- 3. Pedidos atendidos por uma pessoa.
create table public.pedidos(
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 modulo text not null check(modulo in ('saldo','boleto')),
 provedor text not null check(provedor in ('digimais','master')),
 nome text not null check(length(btrim(nome)) between 1 and 160),
 cpf text not null check(cpf ~ '^[0-9]{11}$'),
 telefone text check(telefone ~ '^[0-9]{10,13}$'),
 convenio text check(length(btrim(convenio)) between 1 and 120),
 valor_parcela numeric(14,2) check(valor_parcela>0),
 saldo_referencia numeric(14,2) check(saldo_referencia>=0),
 origem_consulta uuid references public.consulta_jobs(id) on delete set null,
 origem_pedido uuid references public.pedidos(id) on delete set null,
 observacao text check(length(observacao)<=500),
 status text not null default 'aguardando',
 resultado jsonb not null default '{}'::jsonb check(jsonb_typeof(resultado)='object'),
 resposta text check(length(resposta)<=1000),
 atendente_id uuid references auth.users(id) on delete set null,
 assumido_em timestamptz,
 respondido_em timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 -- Saldo só no Master (o Digi+ é automático); no Master, convênio e parcela são obrigatórios.
 check(modulo='boleto' or provedor='master'),
 check(modulo<>'saldo' or (convenio is not null and valor_parcela is not null))
);
create index pedidos_tenant on public.pedidos(tenant_id,created_at desc);
create index pedidos_abertos on public.pedidos(created_at) where status in ('aguardando','processando','solicitado');
create index pedidos_origem_consulta on public.pedidos(origem_consulta) where origem_consulta is not null;
create index pedidos_origem_pedido on public.pedidos(origem_pedido) where origem_pedido is not null;

-- O status é um dos resultados do módulo (mesma tabela que traduz para os seis estados comuns).
create function apoiarcred_private.pedido_valida()
returns trigger language plpgsql set search_path='' as $$
begin
 if not exists(select 1 from apoiarcred_private.modulo_resultados r where r.modulo_id=new.modulo and r.codigo=new.status) then
  raise check_violation using message='Resultado inválido para o módulo '||new.modulo||': '||new.status;
 end if;
 new.updated_at:=now();
 return new;
end $$;
create trigger pedido_valida before insert or update on public.pedidos
 for each row execute function apoiarcred_private.pedido_valida();

alter table public.pedidos enable row level security;
revoke all on public.pedidos from public,anon,authenticated;
grant select on public.pedidos to authenticated;
-- Leitura: mesma regra das consultas (a empresa inteira para quem vê a empresa; senão, os próprios).
create policy pedidos_leitura on public.pedidos for select to authenticated
 using (apoiarcred_private.can_see(tenant_id,user_id));

-- 4. Pedido de saldo ao Master (consome a cota diária da empresa, como uma consulta).
create function public.pedido_saldo_master(p_nome text,p_cpf text,p_convenio text,p_valor_parcela numeric,
 p_telefone text default null,p_observacao text default null)
returns public.pedidos language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; v_cpf text=regexp_replace(coalesce(p_cpf,''),'\D','','g');
 v_fone text=nullif(regexp_replace(coalesce(p_telefone,''),'\D','','g'),''); v_row public.pedidos;
begin
 if me is null then raise insufficient_privilege;end if;
 if not apoiarcred_private.has_permission(me,'consulta.master.individual') then
  raise insufficient_privilege using message='Pedidos ao Master não estão liberados para este usuário.';
 end if;
 if length(v_cpf) between 1 and 10 then v_cpf:=lpad(v_cpf,11,'0');end if;
 if v_cpf!~'^[0-9]{11}$' then raise invalid_parameter_value using message='Informe o CPF com 11 dígitos.';end if;
 if length(btrim(coalesce(p_nome,''))) not between 1 and 160 then raise invalid_parameter_value using message='Informe o nome do cliente.';end if;
 if length(btrim(coalesce(p_convenio,''))) not between 1 and 120 then raise invalid_parameter_value using message='Informe o convênio do servidor.';end if;
 if p_valor_parcela is null or p_valor_parcela<=0 or p_valor_parcela>=1000000 then
  raise invalid_parameter_value using message='Informe o valor da parcela.';end if;
 if v_fone is not null and v_fone!~'^[0-9]{10,13}$' then raise invalid_parameter_value using message='Telefone deve ter DDD e 10 a 13 dígitos.';end if;
 company:=apoiarcred_private.user_tenant(me);
 if exists(select 1 from public.pedidos p where p.tenant_id=company and p.modulo='saldo' and p.cpf=v_cpf
  and p.status in ('aguardando','processando')) then
  raise unique_violation using message='Já existe um pedido ao Master em aberto para este CPF.';
 end if;
 perform apoiarcred_private.tenant_consume(me,'consulta.master.individual',1);
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,convenio,valor_parcela,observacao)
 values(company,me,'saldo','master',btrim(p_nome),v_cpf,v_fone,btrim(p_convenio),round(p_valor_parcela,2),nullif(btrim(coalesce(p_observacao,'')),''))
 returning * into v_row;
 return v_row;
end $$;

-- 5. Pedido de boleto a partir de um saldo encontrado: uma consulta Digi+ ou um pedido Master concluído.
create function public.pedido_boleto(p_consulta uuid default null,p_pedido uuid default null,p_observacao text default null)
returns public.pedidos language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; sees boolean; job public.consulta_jobs; origem public.pedidos; v_row public.pedidos;
begin
 if me is null then raise insufficient_privilege;end if;
 if not apoiarcred_private.has_permission(me,'boleto.solicitar') then
  raise insufficient_privilege using message='Solicitação de boleto não liberada para este usuário.';
 end if;
 if (p_consulta is null)=(p_pedido is null) then raise invalid_parameter_value using message='Informe a consulta de saldo de origem.';end if;
 company:=apoiarcred_private.user_tenant(me);
 sees:=apoiarcred_private.has_permission(me,'dados.ver_empresa');
 if p_consulta is not null then
  select * into job from public.consulta_jobs j where j.id=p_consulta and j.tenant_id=company and (sees or j.user_id=me);
  if not found then raise no_data_found using message='Consulta não encontrada.';end if;
  if job.status<>'concluida' or coalesce(job.saldo_liquidacao,0)<=0 then
   raise invalid_parameter_value using message='O boleto só pode ser pedido para uma consulta com saldo.';
  end if;
  if exists(select 1 from public.pedidos p where p.origem_consulta=job.id and p.status in ('aguardando','solicitado','emitido')) then
   raise unique_violation using message='Já existe um boleto pedido para esta consulta.';
  end if;
  insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,valor_parcela,saldo_referencia,origem_consulta,observacao)
  values(company,me,'boleto','digimais',job.nome,job.cpf,job.telefone,nullif(job.valor_parcela,0),job.saldo_liquidacao,job.id,
   nullif(btrim(coalesce(p_observacao,'')),''))
  returning * into v_row;
 else
  select * into origem from public.pedidos p where p.id=p_pedido and p.tenant_id=company and (sees or p.user_id=me);
  if not found then raise no_data_found using message='Pedido não encontrado.';end if;
  if origem.modulo<>'saldo' or origem.status<>'concluida' then
   raise invalid_parameter_value using message='O boleto só pode ser pedido para um saldo encontrado.';
  end if;
  if exists(select 1 from public.pedidos p where p.origem_pedido=origem.id and p.status in ('aguardando','solicitado','emitido')) then
   raise unique_violation using message='Já existe um boleto pedido para este saldo.';
  end if;
  insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,convenio,valor_parcela,saldo_referencia,origem_pedido,observacao)
  values(company,me,'boleto',origem.provedor,origem.nome,origem.cpf,origem.telefone,origem.convenio,
   coalesce(nullif(origem.resultado->>'valor_parcela','')::numeric,origem.valor_parcela),
   nullif(origem.resultado->>'saldo_liquidacao','')::numeric,origem.id,nullif(btrim(coalesce(p_observacao,'')),''))
  returning * into v_row;
 end if;
 return v_row;
end $$;

-- 6. Cancelar um pedido que ainda não foi pego por um atendente.
create function public.pedido_cancelar(p_id uuid)
returns void language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid();
begin
 if me is null then raise insufficient_privilege;end if;
 delete from public.pedidos p where p.id=p_id and p.status='aguardando' and p.tenant_id=apoiarcred_private.user_tenant(me)
  and (p.user_id=me or apoiarcred_private.has_permission(me,'dados.ver_empresa'));
 if not found then raise invalid_parameter_value using message='Só é possível cancelar pedidos que ainda estão na fila.';end if;
end $$;

-- 7. Atendimento (equipe ApoiarCred): fila, assumir e responder.
create function public.atendimento_listar(p_abertos boolean default true)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(to_jsonb(x) order by x.aberto desc,case when x.aberto then x.created_at end,x.respondido_em desc) from (
  select p.*,p.status in ('aguardando','processando','solicitado') aberto,t.name empresa,
   coalesce(nullif(btrim(m.name),''),m.email) solicitante,coalesce(nullif(btrim(a.name),''),a.email) atendente
  from public.pedidos p
  join apoiarcred_private.tenants t on t.id=p.tenant_id
  left join apoiarcred_private.tenant_members m on m.user_id=p.user_id
  left join apoiarcred_private.user_profiles a on a.user_id=p.atendente_id
  where (p_abertos and p.status in ('aguardando','processando','solicitado'))
   or (not p_abertos and p.status not in ('aguardando','processando','solicitado') and p.respondido_em>=now()-interval '30 days')
  order by p.created_at limit 500) x),'[]'::jsonb);
end $$;

create function public.atendimento_assumir(p_id uuid)
returns public.pedidos language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); v_row public.pedidos;
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 update public.pedidos p set status=case p.modulo when 'boleto' then 'solicitado' else 'processando' end,
  atendente_id=me,assumido_em=now()
 where p.id=p_id and p.status='aguardando' returning * into v_row;
 if not found then
  select * into v_row from public.pedidos p where p.id=p_id;
  if not found then raise no_data_found using message='Pedido não encontrado.';end if;
  if v_row.status not in ('processando','solicitado') then raise invalid_parameter_value using message='Este pedido já foi respondido.';end if;
 end if;
 return v_row;
end $$;

-- Resultado: o status final do módulo e só os campos que fazem sentido para ele.
create function public.atendimento_responder(p_id uuid,p_status text,p_resultado jsonb default '{}'::jsonb,p_resposta text default null)
returns public.pedidos language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); v_row public.pedidos; v_estado text; r jsonb=coalesce(p_resultado,'{}'::jsonb); v_out jsonb='{}'::jsonb;
 n numeric; linha text; venc date;
begin
 if not apoiarcred_private.is_admin(me) then raise insufficient_privilege;end if;
 select * into v_row from public.pedidos p where p.id=p_id for update;
 if not found then raise no_data_found using message='Pedido não encontrado.';end if;
 if v_row.status not in ('aguardando','processando','solicitado') then raise invalid_parameter_value using message='Este pedido já foi respondido.';end if;
 select x.estado into v_estado from apoiarcred_private.modulo_resultados x where x.modulo_id=v_row.modulo and x.codigo=p_status;
 if v_estado is null or v_estado in ('fila','andamento') or p_status in ('nao_localizado','nao_encontrado','interrompida','revisao','vencido') then
  raise invalid_parameter_value using message='Escolha um resultado final para o pedido.';
 end if;
 if jsonb_typeof(r)<>'object' then raise invalid_parameter_value using message='Resultado inválido.';end if;
 if v_row.modulo='saldo' and p_status in ('concluida','saldo_indisponivel') then
  begin n:=nullif(r->>'saldo_liquidacao','')::numeric;exception when others then n:=null;end;
  if p_status='concluida' and (n is null or n<=0) then raise invalid_parameter_value using message='Informe o saldo devedor encontrado.';end if;
  if n is not null then v_out:=v_out||jsonb_build_object('saldo_liquidacao',round(n,2));end if;
  begin n:=nullif(r->>'valor_parcela','')::numeric;exception when others then n:=null;end;
  v_out:=v_out||jsonb_build_object('valor_parcela',round(coalesce(n,v_row.valor_parcela),2));
  begin n:=nullif(r->>'total_parcelas','')::integer;exception when others then n:=null;end;
  if n is not null and n between 1 and 600 then v_out:=v_out||jsonb_build_object('total_parcelas',n);end if;
 elsif v_row.modulo='boleto' and p_status='emitido' then
  linha:=regexp_replace(coalesce(r->>'linha_digitavel',''),'\D','','g');
  if linha!~'^[0-9]{44,48}$' then raise invalid_parameter_value using message='Informe a linha digitável do boleto (44 a 48 números).';end if;
  begin n:=nullif(r->>'valor','')::numeric;exception when others then n:=null;end;
  if n is null or n<=0 then raise invalid_parameter_value using message='Informe o valor do boleto.';end if;
  begin venc:=nullif(r->>'vencimento','')::date;exception when others then venc:=null;end;
  if venc is null then raise invalid_parameter_value using message='Informe o vencimento do boleto.';end if;
  v_out:=jsonb_build_object('linha_digitavel',linha,'valor',round(n,2),'vencimento',venc);
  if length(r->>'link')<=500 and coalesce(r->>'link','') ~ '^https://[^\s<>"]+$' then v_out:=v_out||jsonb_build_object('link',r->>'link');end if;
 end if;
 update public.pedidos p set status=p_status,resultado=v_out,resposta=nullif(btrim(coalesce(p_resposta,'')),''),
  atendente_id=coalesce(p.atendente_id,me),assumido_em=coalesce(p.assumido_em,now()),respondido_em=now()
 where p.id=v_row.id returning * into v_row;
 return v_row;
end $$;

do $$
declare f text;
begin
 foreach f in array array['public.pedido_saldo_master(text,text,text,numeric,text,text)','public.pedido_boleto(uuid,uuid,text)',
  'public.pedido_cancelar(uuid)','public.atendimento_listar(boolean)','public.atendimento_assumir(uuid)',
  'public.atendimento_responder(uuid,text,jsonb,text)'] loop
  execute 'revoke all on function '||f||' from public,anon';
  execute 'grant execute on function '||f||' to authenticated';
 end loop;
end $$;
revoke all on function apoiarcred_private.pedido_valida() from public,anon,authenticated;

commit;
