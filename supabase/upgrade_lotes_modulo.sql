-- Consulta em lote por módulo (docs/plano-diretor.md, seção 16.7).
-- • Consulta de saldo em lote: Digi+ (como hoje) ou Master. O lote do Master é um conjunto de pedidos
--   atendidos por uma pessoa: até 100 clientes por lote e até 100 pedidos ao Master por dia na promotora
--   (individuais e em lote somados), que é o que o atendimento do Master comporta.
-- • AKI Capital no Saque complementar: não é simulador. É uma consulta pela API da AKI Capital, que a
--   ApoiarCred ainda não tem. O simulador por tabela da AKI é desligado e a AKI entra como banco do
--   Saque complementar ainda indisponível.
-- Depende de upgrade_atendimento.sql e upgrade_saque_promotora.sql.

begin;

-- 1. Permissão do lote do Master, no teto de quem tem lote Digi+ (como o individual segue o individual).
insert into apoiarcred_private.permissions(key,description,service,mode) values
 ('consulta.master.campanha','Lote de pedidos de saldo ao Master (até 100 por lote e por dia)','master_saldo','campanha')
on conflict(key) do nothing;
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
select distinct g.tenant_id,'consulta.master.campanha' from apoiarcred_private.tenant_grants g
where g.permission_key='consulta.digimais.campanha'
on conflict do nothing;
create or replace function apoiarcred_private.master_segue_digimais()
returns trigger language plpgsql security definer set search_path='' as $$
declare par text;
begin
 if tg_op='INSERT' then
  par:=case new.permission_key when 'consulta.digimais.individual' then 'consulta.master.individual'
   when 'consulta.digimais.campanha' then 'consulta.master.campanha' end;
  if par is not null then
   insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(new.tenant_id,par) on conflict do nothing;
  end if;
  return new;
 end if;
 par:=case old.permission_key when 'consulta.digimais.individual' then 'consulta.master.individual'
  when 'consulta.digimais.campanha' then 'consulta.master.campanha' end;
 if par is not null then
  delete from apoiarcred_private.tenant_grants where tenant_id=old.tenant_id and permission_key=par;
 end if;
 return old;
end $$;
revoke all on function apoiarcred_private.master_segue_digimais() from public,anon,authenticated;
insert into apoiarcred_private.role_permissions(role_id,permission_key)
select distinct r.id,'consulta.master.campanha' from apoiarcred_private.tenant_roles r
where r.code='administrador' or exists(select 1 from apoiarcred_private.role_permissions rp
 where rp.role_id=r.id and rp.permission_key='consulta.digimais.campanha')
on conflict do nothing;

-- 2. Lotes de pedidos (hoje só do Master).
create table if not exists public.pedido_lotes(
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 user_id uuid not null references auth.users(id) on delete cascade,
 provedor text not null default 'master' check(provedor in ('master')),
 nome text not null check(length(btrim(nome)) between 1 and 160),
 total integer not null check(total between 1 and 100),
 created_at timestamptz not null default now()
);
create index if not exists pedido_lotes_tenant on public.pedido_lotes(tenant_id,created_at desc);
alter table public.pedidos add column if not exists lote_id uuid references public.pedido_lotes(id) on delete cascade;
create index if not exists pedidos_lote on public.pedidos(lote_id,created_at) where lote_id is not null;
create index if not exists pedidos_master_dia on public.pedidos(tenant_id,created_at) where modulo='saldo' and provedor='master';
alter table public.pedido_lotes enable row level security;
revoke all on public.pedido_lotes from public,anon,authenticated;
grant select on public.pedido_lotes to authenticated;
drop policy if exists pedido_lotes_leitura on public.pedido_lotes;
create policy pedido_lotes_leitura on public.pedido_lotes for select to authenticated
 using (apoiarcred_private.can_see(tenant_id,user_id));

-- Limite do Master: 100 pedidos de saldo por dia (horário de Brasília) na promotora.
create or replace function apoiarcred_private.master_usados_hoje(p_tenant uuid)
returns integer language sql stable security definer set search_path='' as $$
 select count(*)::integer from public.pedidos p
 where p.tenant_id=p_tenant and p.modulo='saldo' and p.provedor='master'
  and p.created_at>=(apoiarcred_private.today_sp()::timestamp at time zone 'America/Sao_Paulo');
$$;
revoke all on function apoiarcred_private.master_usados_hoje(uuid) from public,anon,authenticated;

-- O pedido individual também conta no limite do dia.
do $$
declare def text=pg_get_functiondef('public.pedido_saldo_master(text,text,text,numeric,text,text)'::regprocedure);
 alvo text=' perform apoiarcred_private.tenant_consume(me,''consulta.master.individual'',1);';
begin
 if position('master_usados_hoje' in def)>0 then return;end if;
 if position(alvo in def)=0 then raise exception 'pedido_saldo_master mudou; revise a migração';end if;
 def:=replace(def,alvo,
  ' perform 1 from apoiarcred_private.tenants t where t.id=company for update;'||chr(10)||
  ' if apoiarcred_private.master_usados_hoje(company)>=100 then'||chr(10)||
  '  raise sqlstate ''PT429'' using message=''O Master aceita até 100 consultas por dia. O limite de hoje já foi atingido.'';'||chr(10)||
  ' end if;'||chr(10)||alvo);
 execute def;
end $$;

-- p_itens: [{nome,cpf,convenio,valor_parcela,telefone?,observacao?}] na ordem da planilha.
create or replace function public.pedido_lote_master(p_nome text,p_itens jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; n integer; usados integer; v_lote uuid; i integer:=0; it jsonb;
 v_cpf text; v_fone text; v_nome text; v_conv text; v_parc numeric; cpfs text[]:='{}';
begin
 if me is null then raise insufficient_privilege;end if;
 if not apoiarcred_private.has_permission(me,'consulta.master.campanha') then
  raise insufficient_privilege using message='Consulta em lote no Master não está liberada para este usuário.';
 end if;
 if length(btrim(coalesce(p_nome,''))) not between 1 and 160 then raise invalid_parameter_value using message='Informe o nome do lote.';end if;
 if jsonb_typeof(p_itens) is distinct from 'array' then raise invalid_parameter_value using message='Lista de clientes inválida.';end if;
 n:=jsonb_array_length(p_itens);
 if n=0 then raise invalid_parameter_value using message='A planilha não tem clientes.';end if;
 if n>100 then raise invalid_parameter_value using message='O lote do Master aceita até 100 clientes. A planilha tem '||n||'.';end if;
 company:=apoiarcred_private.user_tenant(me);
 perform 1 from apoiarcred_private.tenants t where t.id=company for update;
 usados:=apoiarcred_private.master_usados_hoje(company);
 if usados+n>100 then
  raise sqlstate 'PT429' using message='O Master aceita até 100 consultas por dia. Hoje já foram '||usados||'; restam '||greatest(0,100-usados)||'.';
 end if;
 insert into public.pedido_lotes(tenant_id,user_id,nome,total) values(company,me,btrim(p_nome),n) returning id into v_lote;
 for it in select value from jsonb_array_elements(p_itens) loop
  i:=i+1;
  v_cpf:=regexp_replace(coalesce(it->>'cpf',''),'\D','','g');
  if length(v_cpf) between 1 and 10 then v_cpf:=lpad(v_cpf,11,'0');end if;
  v_nome:=btrim(coalesce(it->>'nome',''));v_conv:=btrim(coalesce(it->>'convenio',''));
  v_fone:=nullif(regexp_replace(coalesce(it->>'telefone',''),'\D','','g'),'');
  begin v_parc:=nullif(replace(it->>'valor_parcela',',','.'),'')::numeric;exception when others then v_parc:=null;end;
  if v_cpf!~'^[0-9]{11}$' then raise invalid_parameter_value using message='Linha '||i||': informe o CPF com 11 dígitos.';end if;
  if v_cpf=any(cpfs) then raise invalid_parameter_value using message='Linha '||i||': CPF repetido no lote.';end if;
  if length(v_nome) not between 1 and 160 then raise invalid_parameter_value using message='Linha '||i||': informe o nome do cliente.';end if;
  if length(v_conv) not between 1 and 120 then raise invalid_parameter_value using message='Linha '||i||': informe o convênio.';end if;
  if v_parc is null or v_parc<=0 or v_parc>=1000000 then raise invalid_parameter_value using message='Linha '||i||': informe o valor da parcela.';end if;
  if v_fone is not null and v_fone!~'^[0-9]{10,13}$' then raise invalid_parameter_value using message='Linha '||i||': telefone deve ter DDD e 10 a 13 dígitos.';end if;
  if exists(select 1 from public.pedidos p where p.tenant_id=company and p.modulo='saldo' and p.cpf=v_cpf and p.status in ('aguardando','processando')) then
   raise unique_violation using message='Linha '||i||': já existe um pedido ao Master em aberto para este CPF.';
  end if;
  cpfs:=cpfs||v_cpf;
  insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,convenio,valor_parcela,observacao,lote_id)
  values(company,me,'saldo','master',v_nome,v_cpf,v_fone,v_conv,round(v_parc,2),nullif(btrim(coalesce(it->>'observacao','')),''),v_lote);
 end loop;
 perform apoiarcred_private.tenant_consume(me,'consulta.master.campanha',n);
 return jsonb_build_object('lote',v_lote,'total',n,'restantes_hoje',100-usados-n);
end $$;

-- Lotes visíveis para o usuário, com a contagem de cada situação, e quanto resta do limite de hoje.
create or replace function public.pedido_lotes_listar()
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; usados integer;
begin
 if me is null then raise insufficient_privilege;end if;
 company:=apoiarcred_private.user_tenant(me);
 usados:=coalesce(apoiarcred_private.master_usados_hoje(company),0);
 return jsonb_build_object('limite_dia',100,'usados_hoje',usados,'restantes_hoje',greatest(0,100-usados),
  'lotes',coalesce((select jsonb_agg(x order by x.created_at desc) from (
   select l.id,l.nome,l.provedor,l.total,l.created_at,
    count(p.id) filter(where p.status in ('aguardando','processando')) abertos,
    count(p.id) filter(where p.status='concluida') com_saldo,
    count(p.id) filter(where p.status not in ('aguardando','processando','concluida','erro')) sem_saldo,
    count(p.id) filter(where p.status='erro') com_falha
   from public.pedido_lotes l left join public.pedidos p on p.lote_id=l.id
   where l.tenant_id=company and apoiarcred_private.can_see(l.tenant_id,l.user_id)
   group by l.id order by l.created_at desc limit 200) x),'[]'::jsonb));
end $$;

revoke all on function public.pedido_lote_master(text,jsonb) from public,anon;
grant execute on function public.pedido_lote_master(text,jsonb) to authenticated;
revoke all on function public.pedido_lotes_listar() from public,anon;
grant execute on function public.pedido_lotes_listar() to authenticated;

-- 3. AKI Capital: consulta pela API (ainda indisponível), não simulador.
insert into apoiarcred_private.provedores(id,nome) values('aki','AKI Capital') on conflict(id) do nothing;
insert into apoiarcred_private.modulo_provedores(modulo_id,provedor_id,tipo,servico,detalhe,ordem,disponivel)
values('saque','aki','api',null,'Consulta pela API da AKI Capital · API ainda não configurada',2,false)
on conflict(modulo_id,provedor_id) do update set tipo='api',servico=null,disponivel=false,detalhe=excluded.detalhe;
update public.simuladores set ativo=false where codigo='aki_siape';
delete from apoiarcred_private.tenant_grants where permission_key='simulador.aki_siape';

commit;
