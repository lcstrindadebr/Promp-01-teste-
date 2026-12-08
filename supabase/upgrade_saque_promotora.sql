-- Fase 1b · Saque complementar por promotora (docs/plano-diretor.md, seção 16.1, itens a e b).
-- - Novas permissões: modulo.saque e simulador.<codigo> (uma por simulador). Seguem a cadeia de
--   sempre: liberação da promotora (tenant_grants) → papel → exceção do usuário.
-- - Cada banco com API tem um estado por promotora (tenant_provedor_api). O Amigoz só fica pronto
--   quando a promotora tem a API configurada e testada; hoje a única credencial é a da ApoiarCred,
--   e a promotora só a usa se a ApoiarCred marcar isso na tela de Parceiros.
-- - simuladores_config devolve só os simuladores liberados, com "pronto" e "pendencia".
-- - O servidor recusa simulação e consulta Amigoz de promotora sem liberação ou sem API pronta.
-- Mantém o que funciona hoje: as promotoras que já tinham Amigoz recebem o módulo, os simuladores e
-- o uso da credencial ApoiarCred.

-- 1. Permissões
insert into apoiarcred_private.permissions(key,description) values
 ('modulo.saque','Módulo Saque complementar')
on conflict(key) do nothing;
insert into apoiarcred_private.permissions(key,description)
select 'simulador.'||codigo,'Simulador '||nome from public.simuladores where codigo ~ '^[a-z_]+$'
on conflict(key) do nothing;

-- Papéis de todas as promotoras: administrador, gestor e operador podem simular (o teto é da promotora).
insert into apoiarcred_private.role_permissions(role_id,permission_key)
select r.id,p.key from apoiarcred_private.tenant_roles r
cross join apoiarcred_private.permissions p
where r.code in ('administrador','gestor','operador') and (p.key='modulo.saque' or p.key like 'simulador.%')
on conflict do nothing;

-- Simulador novo: permissão e papéis na hora.
create or replace function apoiarcred_private.simulador_permissao()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.codigo ~ '^[a-z_]+$' then
  insert into apoiarcred_private.permissions(key,description) values('simulador.'||new.codigo,'Simulador '||new.nome)
  on conflict(key) do nothing;
  insert into apoiarcred_private.role_permissions(role_id,permission_key)
  select r.id,'simulador.'||new.codigo from apoiarcred_private.tenant_roles r
  where r.code in ('administrador','gestor','operador')
  on conflict do nothing;
 end if;
 return new;
end $$;
drop trigger if exists simulador_permissao on public.simuladores;
create trigger simulador_permissao after insert on public.simuladores
 for each row execute function apoiarcred_private.simulador_permissao();

-- Promotoras novas: gestor e operador também recebem o módulo e os simuladores.
do $$
declare def text=pg_get_functiondef('apoiarcred_private.seed_tenant_roles(uuid)'::regprocedure);
begin
 if position('modulo.saque' in def)>0 then return;end if;
 if position('where service is not null or key=''boleto.solicitar'';' in def)=0 then
  raise exception 'seed_tenant_roles mudou; revise a migração';end if;
 def=replace(def,'where service is not null or key=''boleto.solicitar'';',
  'where service is not null or key in (''boleto.solicitar'',''modulo.saque'') or key like ''simulador.%'';');
 execute def;
end $$;

-- Promotora nova não recebe o Saque complementar sozinha: a ApoiarCred libera na tela de Parceiros.
do $$
declare def text=pg_get_functiondef('apoiarcred_private.provision_tenant(uuid)'::regprocedure);
begin
 if position('modulo.saque' in def)>0 then return;end if;
 if position('(p.service is null and p.key<>''integracoes'')' in def)=0 then
  raise exception 'provision_tenant mudou; revise a migração';end if;
 def=replace(def,'(p.service is null and p.key<>''integracoes'')',
  '(p.service is null and p.key<>''integracoes'' and p.key<>''modulo.saque'' and p.key not like ''simulador.%'')');
 execute def;
end $$;

-- Quem já tinha Amigoz continua com o Saque complementar e todos os simuladores.
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
select g.tenant_id,p.key from apoiarcred_private.tenant_grants g
cross join apoiarcred_private.permissions p
where g.permission_key='consulta.amigoz.individual' and (p.key='modulo.saque' or p.key like 'simulador.%')
on conflict do nothing;

-- 2. API de cada banco por promotora.
-- credencial: 'apoiarcred' (usa a credencial da ApoiarCred) ou 'propria' (cadastrada pela promotora).
create table if not exists apoiarcred_private.tenant_provedor_api(
 tenant_id uuid not null references apoiarcred_private.tenants(id) on delete cascade,
 provedor_id text not null references apoiarcred_private.provedores(id) on delete cascade,
 credencial text not null check(credencial in ('apoiarcred','propria')),
 configurado boolean not null default false,
 teste_ok boolean,
 testado_em timestamptz,
 atualizado_em timestamptz not null default now(),
 primary key(tenant_id,provedor_id)
);
alter table apoiarcred_private.tenant_provedor_api enable row level security;
revoke all on apoiarcred_private.tenant_provedor_api from public,anon,authenticated;
grant all on apoiarcred_private.tenant_provedor_api to service_role;
insert into apoiarcred_private.tenant_provedor_api(tenant_id,provedor_id,credencial,configurado,teste_ok,testado_em)
select distinct g.tenant_id,'amigoz','apoiarcred',true,true,now() from apoiarcred_private.tenant_grants g
where g.permission_key='consulta.amigoz.individual'
on conflict do nothing;

create or replace function apoiarcred_private.api_pronta(p_tenant uuid,p_provedor text)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select a.configurado and coalesce(a.teste_ok,false) from apoiarcred_private.tenant_provedor_api a
  where a.tenant_id=p_tenant and a.provedor_id=p_provedor),false);
$$;
revoke all on function apoiarcred_private.api_pronta(uuid,text) from public,anon,authenticated;

-- 3. O que falta para um simulador funcionar numa promotora (nulo = pronto).
create or replace function apoiarcred_private.simulador_pendencia(p_tenant uuid,p_codigo text,p_admin boolean)
returns text language sql stable security definer set search_path='' as $$
 select case
  when s.codigo is null then 'Simulador não encontrado.'
  when not s.ativo then 'Simulador desativado pela ApoiarCred.'
  when not s.consultas_digimais and not exists(select 1 from public.simulador_convenios c where c.simulador=s.codigo)
   then 'Nenhum convênio liberado para este banco.'
  when s.tipo='coeficiente' and not exists(select 1 from public.simulador_tabelas t where t.simulador=s.codigo and t.ativa)
   then 'A ApoiarCred ainda não cadastrou as tabelas deste banco.'
  when s.tipo='amigoz' and not coalesce(p_admin,false) and not apoiarcred_private.api_pronta(p_tenant,'amigoz')
   then 'A API Amigoz não está configurada nesta promotora.'
 end
 from (select 1) seed left join public.simuladores s on s.codigo=p_codigo;
$$;
revoke all on function apoiarcred_private.simulador_pendencia(uuid,text,boolean) from public,anon,authenticated;

-- Liberado para o usuário: módulo e simulador (equipe ApoiarCred: todos).
create or replace function apoiarcred_private.simulador_do_usuario(uid uuid,p_codigo text)
returns boolean language sql stable security definer set search_path='' as $$
 select uid is not null and (apoiarcred_private.is_admin(uid)
  or (apoiarcred_private.configured_permission(uid,'modulo.saque')
   and apoiarcred_private.configured_permission(uid,'simulador.'||p_codigo)));
$$;
revoke all on function apoiarcred_private.simulador_do_usuario(uuid,text) from public,anon,authenticated;

-- Recusa no servidor: sem liberação (com promotora ativa e no prazo) ou sem o banco pronto.
create or replace function apoiarcred_private.exigir_simulador(p_codigo text)
returns void language plpgsql stable security definer set search_path='' as $$
declare uid uuid=auth.uid(); admin boolean; nome text; pendencia text;
begin
 if uid is null then raise insufficient_privilege;end if;
 admin=apoiarcred_private.is_admin(uid);
 select s.nome into nome from public.simuladores s where s.codigo=p_codigo;
 if not admin and not (apoiarcred_private.has_permission(uid,'modulo.saque')
   and apoiarcred_private.has_permission(uid,'simulador.'||p_codigo)) then
  raise insufficient_privilege using message='O simulador '||coalesce(nome,p_codigo)||' não está liberado para você.';
 end if;
 pendencia=apoiarcred_private.simulador_pendencia(apoiarcred_private.user_tenant(uid),p_codigo,admin);
 if pendencia is not null then raise exception using errcode='P0001',message=pendencia;end if;
end $$;
revoke all on function apoiarcred_private.exigir_simulador(text) from public,anon;
grant execute on function apoiarcred_private.exigir_simulador(text) to authenticated;

-- 4. Lista do painel: só os simuladores liberados para o usuário, com o que falta em cada um.
create or replace function public.simuladores_config()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('codigo',s.codigo,'nome',s.nome,'banco',s.banco,'tipo',s.tipo,
   'ativo',s.ativo,'consultas_digimais',s.consultas_digimais,
   'pronto',x.pendencia is null,'pendencia',x.pendencia,
   'convenios',coalesce((select jsonb_agg(c.convenio order by c.uf,c.convenio) from public.simulador_convenios c where c.simulador=s.codigo),'[]'),
   'tabelas',coalesce((select jsonb_agg(jsonb_build_object('codigo',t.codigo,'nome',t.nome,'produto',t.produto,
     'coeficiente',t.coeficiente,'ativa',t.ativa,'convenio',t.convenio) order by t.convenio,t.ordem,t.codigo)
     from public.simulador_tabelas t where t.simulador=s.codigo),'[]'))
  order by s.ordem,s.codigo),'[]')
 from public.simuladores s
 cross join lateral (select apoiarcred_private.simulador_pendencia(apoiarcred_private.user_tenant(auth.uid()),s.codigo,
   apoiarcred_private.is_admin(auth.uid())) pendencia) x
 where auth.uid() is not null and apoiarcred_private.simulador_do_usuario(auth.uid(),s.codigo);
$$;
revoke all on function public.simuladores_config() from public,anon;
grant execute on function public.simuladores_config() to authenticated;

-- 5. Simulações recusadas no servidor.
do $$
declare def text;
begin
 def=pg_get_functiondef('public.simular_coeficientes(text,text,numeric,numeric,numeric,uuid,text)'::regprocedure);
 if position('exigir_simulador' in def)=0 then
  if position('if not found then raise exception ''Simulador não encontrado.'';end if;' in def)=0 then
   raise exception 'simular_coeficientes mudou; revise a migração';end if;
  def=replace(def,'if not found then raise exception ''Simulador não encontrado.'';end if;',
   'if not found then raise exception ''Simulador não encontrado.'';end if;
 perform apoiarcred_private.exigir_simulador(p_simulador);');
  execute def;
 end if;
 def=pg_get_functiondef('public.amigoz_simular_coeficientes(jsonb,boolean)'::regprocedure);
 if position('exigir_simulador' in def)=0 then
  if position(E'begin\n ctx=public.amigoz_simulation_context(' in def)=0 then
   raise exception 'amigoz_simular_coeficientes mudou; revise a migração';end if;
  def=replace(def,E'begin\n ctx=public.amigoz_simulation_context(',
   E'begin\n perform apoiarcred_private.exigir_simulador(''amigoz'');\n ctx=public.amigoz_simulation_context(');
  execute def;
 end if;
end $$;

-- 6. Consulta Amigoz (individual, campanha e fila) só com a API pronta na promotora.
create or replace function public.authorize_amigoz(p_actor uuid,p_consume boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
 begin
  perform apoiarcred_private.check_partner_access(p_actor,'amigoz','individual',false);
 exception when insufficient_privilege then
  raise insufficient_privilege using message='Acesso Amigoz não liberado.';
 end;
 if not apoiarcred_private.is_admin(p_actor)
  and not apoiarcred_private.api_pronta(apoiarcred_private.user_tenant(p_actor),'amigoz') then
  raise insufficient_privilege using message='A API Amigoz não está configurada nesta promotora.';
 end if;
 if p_consume then perform apoiarcred_private.check_partner_access(p_actor,'amigoz','individual',true);end if;
 return true;
end $$;

-- 7. Módulos do usuário: Saque complementar só com o módulo liberado (e aparece mesmo sem banco
-- pronto, para mostrar o que falta); bancos com API só com a API pronta na promotora.
create or replace function apoiarcred_private.modules_for(uid uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 with admin as (select apoiarcred_private.is_admin(uid) yes),
 saque as (select a.yes or apoiarcred_private.configured_permission(uid,'modulo.saque') yes from admin a),
 prov as (
  select mp.modulo_id,mp.provedor_id,p.nome,mp.tipo,mp.servico,mp.detalhe,mp.ordem,
   a.yes or apoiarcred_private.configured_permission(uid,apoiarcred_private.consult_key(mp.servico,'individual')) individual,
   a.yes or apoiarcred_private.configured_permission(uid,apoiarcred_private.consult_key(mp.servico,'campanha')) lote
  from apoiarcred_private.modulo_provedores mp
  join apoiarcred_private.provedores p on p.id=mp.provedor_id
  cross join admin a cross join saque sq
  where mp.disponivel and uid is not null
   and (mp.modulo_id<>'saque' or sq.yes)
   and (a.yes or mp.tipo not in ('api','api_robo') or mp.provedor_id<>'amigoz'
    or apoiarcred_private.api_pronta(apoiarcred_private.user_tenant(uid),mp.provedor_id))
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'nome',m.nome,'descricao',m.descricao,'icone',m.icone,'ordem',m.ordem,
   'provedores',coalesce((select jsonb_agg(jsonb_build_object('id',v.provedor_id,'nome',v.nome,'tipo',v.tipo,'servico',v.servico,
      'detalhe',v.detalhe,'individual',v.individual,'lote',v.lote) order by v.ordem)
     from prov v where v.modulo_id=m.id and (v.individual or v.lote)),'[]'::jsonb),
   'resultados',(select jsonb_agg(jsonb_build_object('codigo',r.codigo,'rotulo',r.rotulo,'curto',r.curto,'estado',r.estado,
      'icone',r.icone,'significado',r.significado) order by r.ordem)
     from apoiarcred_private.modulo_resultados r where r.modulo_id=m.id))
  order by m.ordem),'[]'::jsonb)
 from apoiarcred_private.modulos m cross join saque sq
 where m.ativo and uid is not null
  and (exists(select 1 from prov v where v.modulo_id=m.id and (v.individual or v.lote)) or (m.id='saque' and sq.yes));
$$;
revoke all on function apoiarcred_private.modules_for(uuid) from public,anon,authenticated;

-- 8. Tela de Parceiros (equipe ApoiarCred): Saque complementar, simuladores e API Amigoz da promotora.
-- p_input nulo só lê. p_input: {"saque":bool,"simuladores":["amigoz",...],"amigoz_credencial":"apoiarcred"|null}
create or replace function public.admin_promotora_modulos(p_tenant uuid,p_input jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); sims text[]; cred text; saque boolean;
begin
 if not apoiarcred_private.is_admin(actor) then raise insufficient_privilege;end if;
 if not exists(select 1 from apoiarcred_private.tenants where id=p_tenant) then
  raise exception using errcode='22023',message='Promotora não encontrada.';end if;
 if p_input is not null then
  if jsonb_typeof(p_input->'saque') is distinct from 'boolean' or jsonb_typeof(p_input->'simuladores') is distinct from 'array'
   or (p_input ? 'amigoz_credencial' and jsonb_typeof(p_input->'amigoz_credencial') not in ('string','null')) then
   raise exception using errcode='22023',message='Liberação inválida.';end if;
  saque=(p_input->>'saque')::boolean;
  select coalesce(array_agg(distinct value),'{}') into sims from jsonb_array_elements_text(p_input->'simuladores');
  if exists(select 1 from unnest(sims) c where not exists(select 1 from apoiarcred_private.permissions p where p.key='simulador.'||c)) then
   raise exception using errcode='22023',message='Simulador desconhecido.';end if;
  cred=p_input->>'amigoz_credencial';
  if cred is not null and cred<>'apoiarcred' then raise exception using errcode='22023',message='Credencial Amigoz inválida.';end if;
  perform 1 from apoiarcred_private.tenants where id=p_tenant for update;
  delete from apoiarcred_private.tenant_grants where tenant_id=p_tenant
   and (permission_key='modulo.saque' or permission_key like 'simulador.%');
  if saque then
   insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(p_tenant,'modulo.saque');
   insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) select p_tenant,'simulador.'||c from unnest(sims) c;
  end if;
  if p_input ? 'amigoz_credencial' then
   if cred is null then
    delete from apoiarcred_private.tenant_provedor_api where tenant_id=p_tenant and provedor_id='amigoz' and credencial='apoiarcred';
   else
    insert into apoiarcred_private.tenant_provedor_api(tenant_id,provedor_id,credencial,configurado,teste_ok,testado_em,atualizado_em)
    values(p_tenant,'amigoz','apoiarcred',true,true,now(),now())
    on conflict(tenant_id,provedor_id) do update set credencial='apoiarcred',configurado=true,teste_ok=true,testado_em=now(),atualizado_em=now();
   end if;
  end if;
  insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
  values(p_tenant,actor,'empresa.modulos',p_input);
 end if;
 return jsonb_build_object(
  'saque',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=p_tenant and g.permission_key='modulo.saque'),
  'amigoz',(select jsonb_build_object('credencial',a.credencial,'configurado',a.configurado,'teste_ok',a.teste_ok,'testado_em',a.testado_em)
    from apoiarcred_private.tenant_provedor_api a where a.tenant_id=p_tenant and a.provedor_id='amigoz'),
  'simuladores',coalesce((select jsonb_agg(jsonb_build_object('codigo',s.codigo,'nome',s.nome,'banco',s.banco,'tipo',s.tipo,'ativo',s.ativo,
    'liberado',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=p_tenant and g.permission_key='simulador.'||s.codigo),
    'pendencia',apoiarcred_private.simulador_pendencia(p_tenant,s.codigo,false)) order by s.ordem,s.codigo)
   from public.simuladores s),'[]'::jsonb));
end $$;
revoke all on function public.admin_promotora_modulos(uuid,jsonb) from public,anon;
grant execute on function public.admin_promotora_modulos(uuid,jsonb) to authenticated;
