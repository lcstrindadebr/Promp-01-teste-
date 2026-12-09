-- Integrações por empresa (tenant), limite de usuários e histórico da consulta individual Amigoz.
-- 1. Cada empresa pode cadastrar a própria API de banco (hoje: Amigoz). A senha fica só na VPS,
--    num arquivo por empresa; o banco guarda apenas o estado (própria, testada em ...).
-- 2. tenants.max_usuarios: teto de usuários ativos da empresa (nulo = sem limite), definido pela
--    equipe ApoiarCred na tela de Parceiros. Vale para criar e para reativar usuários.
-- 3. amigoz_jobs.individual: marca as consultas individuais, para listá-las na tela do módulo.

-- 1. Limite de usuários
alter table apoiarcred_private.tenants add column if not exists max_usuarios integer;
do $$ begin
 if not exists(select 1 from pg_constraint where conname='tenants_max_usuarios_check') then
  alter table apoiarcred_private.tenants add constraint tenants_max_usuarios_check check(max_usuarios is null or max_usuarios between 1 and 10000);
 end if;
end $$;

create or replace function apoiarcred_private.guard_max_usuarios()
returns trigger language plpgsql security definer set search_path='' as $$
declare teto integer; ativos integer;
begin
 if not new.active or (tg_op='UPDATE' and old.active and old.tenant_id=new.tenant_id) then return new;end if;
 select max_usuarios into teto from apoiarcred_private.tenants where id=new.tenant_id for update;
 if teto is null then return new;end if;
 select count(*) into ativos from apoiarcred_private.tenant_members
  where tenant_id=new.tenant_id and active and user_id<>new.user_id;
 if ativos>=teto then
  raise exception using errcode='23514',
   message='A empresa atingiu o limite de '||teto||' usuários ativos. Desative um usuário ou peça mais usuários à ApoiarCred.';
 end if;
 return new;
end $$;
revoke all on function apoiarcred_private.guard_max_usuarios() from public,anon,authenticated;
drop trigger if exists guard_max_usuarios on apoiarcred_private.tenant_members;
create trigger guard_max_usuarios before insert or update of active,tenant_id on apoiarcred_private.tenant_members
 for each row execute function apoiarcred_private.guard_max_usuarios();

-- Tela "Usuários da empresa": mostra o limite e quantos estão ativos.
do $$
declare def text; old text:='''tenant_id'',company.id,''tenant_name'',company.name,';
begin
 def:=pg_get_functiondef('public.tenant_users_manage(uuid,text,jsonb)'::regprocedure);
 if position('max_usuarios' in def)=0 and position(old in def)>0 then
  def:=replace(def,old,old||'''max_usuarios'',company.max_usuarios,''usuarios_ativos'',(select count(*) from apoiarcred_private.tenant_members x where x.tenant_id=company.id and x.active),');
  execute def;
 end if;
end $$;

-- Equipe ApoiarCred (chamado pela VPS, com o ator conferido): lê e grava o limite de cada parceiro.
-- p_max: nulo = sem limite. Não desativa ninguém: se já houver mais ativos, só bloqueia novos.
create or replace function public.admin_tenant_limites(p_actor uuid,p_user uuid default null,p_max integer default null,p_gravar boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare alvo uuid;
begin
 if p_actor is null or not apoiarcred_private.is_admin(p_actor) then raise insufficient_privilege;end if;
 if p_gravar then
  select tenant_id into alvo from apoiarcred_private.tenant_members where user_id=p_user;
  if alvo is null then raise exception using errcode='P0002',message='Parceiro sem empresa.';end if;
  if p_max is not null and p_max not between 1 and 10000 then
   raise exception using errcode='22023',message='Informe um limite de 1 a 10.000 usuários ou deixe sem limite.';end if;
  update apoiarcred_private.tenants set max_usuarios=p_max where id=alvo;
  insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
  values(alvo,p_actor,'empresa.max_usuarios',jsonb_build_object('max_usuarios',p_max));
 end if;
 return coalesce((select jsonb_agg(jsonb_build_object('tenant_id',t.id,'max_usuarios',t.max_usuarios,
   'usuarios_ativos',(select count(*) from apoiarcred_private.tenant_members m where m.tenant_id=t.id and m.active)))
  from apoiarcred_private.tenants t where alvo is null or t.id=alvo),'[]');
end $$;
revoke all on function public.admin_tenant_limites(uuid,uuid,integer,boolean) from public,anon,authenticated;
grant execute on function public.admin_tenant_limites(uuid,uuid,integer,boolean) to service_role;

-- 2. Integrações por empresa
-- Contexto de quem abre a aba Integrações (chamado pela VPS).
create or replace function public.tenant_integracoes_contexto(p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('tenant_id',m.tenant_id,'tenant_name',t.name,
  'pode_configurar',m.active and t.active and r.code='administrador',
  'amigoz',jsonb_build_object(
   'liberado',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=m.tenant_id
     and g.permission_key in ('consulta.amigoz.individual','consulta.amigoz.campanha','simulador.amigoz')),
   'credencial',a.credencial,'configurado',coalesce(a.configurado,false),'teste_ok',a.teste_ok,'testado_em',a.testado_em))
 from apoiarcred_private.tenant_members m
 join apoiarcred_private.tenants t on t.id=m.tenant_id
 join apoiarcred_private.tenant_roles r on r.id=m.role_id
 left join apoiarcred_private.tenant_provedor_api a on a.tenant_id=m.tenant_id and a.provedor_id='amigoz'
 where m.user_id=p_actor;
$$;
revoke all on function public.tenant_integracoes_contexto(uuid) from public,anon,authenticated;
grant execute on function public.tenant_integracoes_contexto(uuid) to service_role;

-- A VPS só chama depois de testar o login com sucesso ('propria') ou de apagar o arquivo ('removida').
create or replace function public.tenant_integracao_registrar(p_actor uuid,p_provedor text,p_estado text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctx jsonb=public.tenant_integracoes_contexto(p_actor); tenant uuid;
begin
 if ctx is null or not (ctx->>'pode_configurar')::boolean then
  raise insufficient_privilege using message='Apenas o administrador da empresa configura integrações.';end if;
 if p_provedor is distinct from 'amigoz' or p_estado not in ('propria','removida') then
  raise exception using errcode='22023',message='Integração inválida.';end if;
 tenant=(ctx->>'tenant_id')::uuid;
 if p_estado='propria' then
  insert into apoiarcred_private.tenant_provedor_api(tenant_id,provedor_id,credencial,configurado,teste_ok,testado_em,atualizado_em)
  values(tenant,p_provedor,'propria',true,true,now(),now())
  on conflict(tenant_id,provedor_id) do update set credencial='propria',configurado=true,teste_ok=true,testado_em=now(),atualizado_em=now();
 else
  delete from apoiarcred_private.tenant_provedor_api where tenant_id=tenant and provedor_id=p_provedor and credencial='propria';
 end if;
 insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
 values(tenant,p_actor,'integracao.'||p_provedor,jsonb_build_object('estado',p_estado));
 return public.tenant_integracoes_contexto(p_actor);
end $$;
revoke all on function public.tenant_integracao_registrar(uuid,text,text) from public,anon,authenticated;
grant execute on function public.tenant_integracao_registrar(uuid,text,text) to service_role;

-- Qual credencial usar: por empresa (fila) ou por usuário (consulta individual).
create or replace function public.amigoz_credencial(p_tenant uuid default null,p_actor uuid default null)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('tenant_id',x.tenant_id,'credencial',a.credencial)
 from (select coalesce(p_tenant,(select m.tenant_id from apoiarcred_private.tenant_members m where m.user_id=p_actor)) tenant_id) x
 left join apoiarcred_private.tenant_provedor_api a on a.tenant_id=x.tenant_id and a.provedor_id='amigoz';
$$;
revoke all on function public.amigoz_credencial(uuid,uuid) from public,anon,authenticated;
grant execute on function public.amigoz_credencial(uuid,uuid) to service_role;

-- Equipe ApoiarCred: "Credencial própria da promotora" é só leitura na tela de Parceiros.
do $$
declare def text;
begin
 def:=pg_get_functiondef('public.admin_promotora_modulos(uuid,jsonb)'::regprocedure);
 if position('propria_mantida' in def)=0 then
  def:=replace(def,'if cred is not null and cred<>''apoiarcred'' then','if cred=''propria'' then p_input:=p_input-''amigoz_credencial''; /* propria_mantida */
  elsif cred is not null and cred<>''apoiarcred'' then');
  execute def;
 end if;
end $$;

-- 3. Consultas individuais Amigoz
alter table public.amigoz_jobs add column if not exists individual boolean not null default false;
update public.amigoz_jobs j set individual=true where not individual
 and not exists(select 1 from public.amigoz_jobs k where k.import_id=j.import_id and k.id<>j.id);
create index if not exists amigoz_jobs_individual on public.amigoz_jobs(tenant_id,modo,created_at desc) where individual;
do $$
declare def text;
begin
 def:=pg_get_functiondef('public.start_amigoz_individual(uuid,text,text,text,text,text)'::regprocedure);
 if position('individual,' in def)=0 then
  def:=replace(def,'insert into public.amigoz_jobs(user_id,','insert into public.amigoz_jobs(individual,user_id,');
  def:=replace(def,'values(p_actor,p_cpf,p_convenio','values(true,p_actor,p_cpf,p_convenio');
  execute def;
 end if;
end $$;
