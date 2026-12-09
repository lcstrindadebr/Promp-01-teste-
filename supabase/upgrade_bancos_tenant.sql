-- Bancos e tabelas por empresa (parceiro).
-- • public.simuladores.tenant_id: nulo = banco da ApoiarCred (vale para todos); preenchido = banco próprio
--   da empresa, que só ela vê e usa. Bancos próprios são sempre por coeficiente (tabelas).
-- • Permissão nova tabelas.gerenciar ("Cadastrar bancos e tabelas da empresa"): administrador de cada
--   empresa cria, renomeia, desativa e exclui os bancos próprios e salva as tabelas deles.
-- • Banco próprio não usa simulador.<codigo> nem a liberação de convênios da ApoiarCred: basta o
--   módulo Saque complementar liberado para o usuário.
-- • A equipe ApoiarCred continua alterando só os bancos da ApoiarCred (e os da própria empresa).
-- Depende de upgrade_banco_tabelas.sql, upgrade_saque_promotora.sql e upgrade_permissoes_modulos.sql.

begin;

alter table public.simuladores add column if not exists tenant_id uuid references apoiarcred_private.tenants(id) on delete cascade;
create index if not exists simuladores_tenant on public.simuladores(tenant_id) where tenant_id is not null;

insert into apoiarcred_private.permissions(key,description) values
 ('tabelas.gerenciar','Cadastrar bancos e tabelas da empresa')
on conflict(key) do nothing;
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
select id,'tabelas.gerenciar' from apoiarcred_private.tenants on conflict do nothing;
insert into apoiarcred_private.role_permissions(role_id,permission_key)
select id,'tabelas.gerenciar' from apoiarcred_private.tenant_roles where code='administrador' on conflict do nothing;

-- Banco próprio não cria simulador.<codigo> (a liberação é do módulo).
create or replace function apoiarcred_private.simulador_permissao()
returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.tenant_id is null and new.codigo ~ '^[a-z_]+$' then
  insert into apoiarcred_private.permissions(key,description) values('simulador.'||new.codigo,'Simulador '||new.nome)
  on conflict(key) do nothing;
  insert into apoiarcred_private.role_permissions(role_id,permission_key)
  select r.id,'simulador.'||new.codigo from apoiarcred_private.tenant_roles r
  where r.code in ('administrador','gestor','operador')
  on conflict do nothing;
 end if;
 return new;
end $$;

-- Quem pode alterar o banco: equipe nos bancos da ApoiarCred; a empresa dona (tabelas.gerenciar) nos próprios.
create or replace function apoiarcred_private.banco_editavel(uid uuid,p_codigo text)
returns boolean language sql stable security definer set search_path='' as $$
 select uid is not null and exists(select 1 from public.simuladores s where s.codigo=p_codigo and (
  (s.tenant_id is null and apoiarcred_private.is_admin(uid))
  or (s.tenant_id=apoiarcred_private.user_tenant(uid)
   and (apoiarcred_private.is_admin(uid) or apoiarcred_private.configured_permission(uid,'tabelas.gerenciar')))));
$$;
revoke all on function apoiarcred_private.banco_editavel(uuid,text) from public,anon,authenticated;

-- Banco visível: os da ApoiarCred como antes; os próprios para a empresa dona (módulo Saque ou quem cadastra).
create or replace function apoiarcred_private.simulador_do_usuario(uid uuid,p_codigo text)
returns boolean language sql stable security definer set search_path='' as $$
 select uid is not null and exists(select 1 from public.simuladores s where s.codigo=p_codigo and (
  (s.tenant_id is null and (apoiarcred_private.is_admin(uid)
   or (apoiarcred_private.configured_permission(uid,'modulo.saque')
    and apoiarcred_private.configured_permission(uid,'simulador.'||p_codigo))))
  or (s.tenant_id=apoiarcred_private.user_tenant(uid) and (apoiarcred_private.is_admin(uid)
   or apoiarcred_private.configured_permission(uid,'modulo.saque')
   or apoiarcred_private.configured_permission(uid,'tabelas.gerenciar')))));
$$;
revoke all on function apoiarcred_private.simulador_do_usuario(uuid,text) from public,anon,authenticated;

create or replace function apoiarcred_private.exigir_simulador(p_codigo text)
returns void language plpgsql stable security definer set search_path='' as $$
declare uid uuid=auth.uid(); admin boolean; s public.simuladores; pendencia text; ok boolean;
begin
 if uid is null then raise insufficient_privilege;end if;
 admin=apoiarcred_private.is_admin(uid);
 select * into s from public.simuladores where codigo=p_codigo;
 if s.tenant_id is not null then
  ok=s.tenant_id=apoiarcred_private.user_tenant(uid) and (admin or apoiarcred_private.has_permission(uid,'modulo.saque'));
 else
  ok=admin or (apoiarcred_private.has_permission(uid,'modulo.saque') and apoiarcred_private.has_permission(uid,'simulador.'||p_codigo));
 end if;
 if not coalesce(ok,false) then
  raise insufficient_privilege using message='O simulador '||coalesce(s.nome,p_codigo)||' não está liberado para você.';
 end if;
 pendencia=apoiarcred_private.simulador_pendencia(apoiarcred_private.user_tenant(uid),p_codigo,admin);
 if pendencia is not null then raise exception using errcode='P0001',message=pendencia;end if;
end $$;
revoke all on function apoiarcred_private.exigir_simulador(text) from public,anon;
grant execute on function apoiarcred_private.exigir_simulador(text) to authenticated;

-- Banco próprio vale em todo convênio em que a empresa cadastrou tabelas.
create or replace function apoiarcred_private.simulador_liberado(p_simulador text,p_digimais boolean,p_convenio text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.simuladores s where s.codigo=p_simulador and s.ativo
  and ((coalesce(p_digimais,false) and s.consultas_digimais)
   or (exists(select 1 from public.simulador_convenios c where c.simulador=s.codigo and c.convenio=nullif(p_convenio,''))
    and (s.tenant_id is not null or apoiarcred_private.saque_convenio_liberado(p_convenio)))));
$$;

create or replace function apoiarcred_private.simulador_pendencia(p_tenant uuid,p_codigo text,p_admin boolean)
returns text language sql stable security definer set search_path='' as $$
 select case
  when s.codigo is null then 'Simulador não encontrado.'
  when s.tenant_id is not null and not s.ativo then 'Banco desativado pela sua empresa.'
  when s.tenant_id is not null and not exists(select 1 from public.banco_tabelas t where t.banco=s.codigo)
   then 'Cadastre as tabelas deste banco em Configurações › Tabelas dos simuladores.'
  when s.tenant_id is not null then null
  when not s.ativo then 'Simulador desativado pela ApoiarCred.'
  when not s.consultas_digimais and not exists(select 1 from public.simulador_convenios c where c.simulador=s.codigo)
   then 'Nenhum convênio liberado para este banco.'
  when s.tipo='amigoz' and not coalesce(p_admin,false) and not apoiarcred_private.api_pronta(p_tenant,'amigoz')
   then 'A API Amigoz não está configurada nesta promotora.'
  when not exists(select 1 from public.banco_tabelas t where t.banco=s.codigo)
   then 'A ApoiarCred ainda não cadastrou as tabelas deste banco.'
 end
 from (select 1) seed left join public.simuladores s on s.codigo=p_codigo;
$$;
revoke all on function apoiarcred_private.simulador_pendencia(uuid,text,boolean) from public,anon,authenticated;

-- Lista do painel (a de upgrade_saque_convenios.sql) com "proprio" e "editavel"; banco próprio não depende
-- dos convênios do Saque liberados pela ApoiarCred.
create or replace function public.simuladores_config()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('codigo',s.codigo,'nome',s.nome,'banco',s.banco,'tipo',s.tipo,
   'ativo',s.ativo,'consultas_digimais',s.consultas_digimais,
   'proprio',s.tenant_id is not null,'editavel',apoiarcred_private.banco_editavel(auth.uid(),s.codigo),
   'pronto',x.pendencia is null,'pendencia',x.pendencia,
   'convenios',coalesce((select jsonb_agg(c.convenio order by c.uf,c.convenio) from public.simulador_convenios c
     where c.simulador=s.codigo and (s.tenant_id is not null or apoiarcred_private.saque_convenio_liberado(c.convenio))),'[]'),
   'tabelas',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'nome',t.nome,'produto',t.produto,'taxa',t.taxa,
     'coeficiente',t.coeficiente,'convenio',t.convenio,'uf',t.uf) order by t.convenio,t.produto,t.ordem,t.taxa)
     from public.banco_tabelas t where t.banco=s.codigo and (s.tenant_id is not null or apoiarcred_private.saque_convenio_liberado(t.convenio))),'[]'))
  order by s.tenant_id nulls first,s.ordem,s.nome),'[]')
 from public.simuladores s
 cross join lateral (select coalesce(apoiarcred_private.simulador_pendencia(apoiarcred_private.user_tenant(auth.uid()),s.codigo,
   apoiarcred_private.is_admin(auth.uid())),
   case when s.tenant_id is null and not s.consultas_digimais and not exists(select 1 from public.simulador_convenios c
     where c.simulador=s.codigo and apoiarcred_private.saque_convenio_liberado(c.convenio))
    then 'Nenhum convênio deste banco está liberado para a promotora.' end) pendencia) x
 where auth.uid() is not null and apoiarcred_private.simulador_do_usuario(auth.uid(),s.codigo);
$$;
revoke all on function public.simuladores_config() from public,anon;
grant execute on function public.simuladores_config() to authenticated;

-- Criar ou alterar um banco próprio (p_codigo nulo cria). Devolve o código.
create or replace function public.tenant_banco_salvar(p_codigo text,p_nome text,p_ativo boolean default true)
returns text language plpgsql security definer set search_path='' as $$
declare uid uuid=auth.uid(); company uuid; v_nome text=btrim(coalesce(p_nome,'')); code text;
begin
 company=apoiarcred_private.user_tenant(uid);
 if uid is null or company is null or not (apoiarcred_private.is_admin(uid) or apoiarcred_private.has_permission(uid,'tabelas.gerenciar')) then
  raise insufficient_privilege using message='Você não pode cadastrar bancos nesta empresa.';end if;
 if length(v_nome) not between 2 and 60 then raise exception using errcode='22023',message='Informe o nome do banco (2 a 60 letras).';end if;
 if exists(select 1 from public.simuladores s where (s.tenant_id=company or s.tenant_id is null) and lower(s.nome)=lower(v_nome)
   and s.codigo is distinct from p_codigo) then
  raise exception using errcode='23505',message='Já existe um banco com este nome.';end if;
 if p_codigo is null then
  if (select count(*) from public.simuladores where tenant_id=company)>=30 then
   raise exception using errcode='22023',message='A empresa pode ter até 30 bancos próprios.';end if;
  code='p_'||translate(substr(md5(gen_random_uuid()::text),1,12),'0123456789','ghijklmnop');
  insert into public.simuladores(codigo,nome,banco,tipo,ativo,consultas_digimais,ordem,tenant_id)
  values(code,v_nome,v_nome,'coeficiente',true,false,100,company);
  return code;
 end if;
 if not apoiarcred_private.banco_editavel(uid,p_codigo) or not exists(select 1 from public.simuladores where codigo=p_codigo and tenant_id=company) then
  raise insufficient_privilege using message='Banco não encontrado na sua empresa.';end if;
 update public.simuladores set nome=v_nome,banco=v_nome,ativo=coalesce(p_ativo,ativo),atualizado_em=now() where codigo=p_codigo;
 return p_codigo;
end $$;
revoke all on function public.tenant_banco_salvar(text,text,boolean) from public,anon;
grant execute on function public.tenant_banco_salvar(text,text,boolean) to authenticated;

create or replace function public.tenant_banco_excluir(p_codigo text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not coalesce(apoiarcred_private.banco_editavel(auth.uid(),p_codigo),false)
  or not exists(select 1 from public.simuladores where codigo=p_codigo and tenant_id=apoiarcred_private.user_tenant(auth.uid())) then
  raise insufficient_privilege using message='Banco não encontrado na sua empresa.';end if;
 delete from public.simuladores where codigo=p_codigo;
end $$;
revoke all on function public.tenant_banco_excluir(text) from public,anon;
grant execute on function public.tenant_banco_excluir(text) to authenticated;

-- Tabelas: quem pode alterar o banco (antes: só a equipe). A lista do painel de parceiros só mostra os bancos da ApoiarCred.
do $$
declare def text; f regprocedure;
begin
 f='public.admin_banco_tabelas_salvar(text,text,jsonb)'::regprocedure;
 def=pg_get_functiondef(f);
 if position('if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;' in def)=0 then
  raise exception 'admin_banco_tabelas_salvar mudou; revise a migração';end if;
 execute replace(def,'if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;',
  'if not exists(select 1 from public.simuladores where codigo=p_banco) then raise exception ''Banco não encontrado.'';end if;
 if not coalesce(apoiarcred_private.banco_editavel(auth.uid(),p_banco),false) then raise insufficient_privilege using message=''Só a empresa dona do banco altera as tabelas dele.'';end if;');
 f='public.admin_promotora_modulos(uuid,jsonb)'::regprocedure;
 def=pg_get_functiondef(f);
 if position('from public.simuladores s),' in def)=0 then raise exception 'admin_promotora_modulos mudou; revise a migração';end if;
 def=replace(def,'from public.simuladores s),','from public.simuladores s where s.tenant_id is null),');
 -- Liberação da ApoiarCred não apaga nada dos bancos próprios (que não usam simulador.*), mas só aceita os dela.
 def=replace(def,'where not exists(select 1 from apoiarcred_private.permissions p where p.key=''simulador.''||c)',
  'where not exists(select 1 from apoiarcred_private.permissions p join public.simuladores s on p.key=''simulador.''||s.codigo and s.tenant_id is null where s.codigo=c)');
 execute def;
 f='apoiarcred_private.modules_for(uuid)'::regprocedure;
 def=pg_get_functiondef(f);
 if position('or exists(select 1 from public.simuladores s where s.ativo and apoiarcred_private.configured_permission(uid,''simulador.''||s.codigo))' in def)=0 then
  raise exception 'modules_for mudou; revise a migração';end if;
 execute replace(def,'or exists(select 1 from public.simuladores s where s.ativo and apoiarcred_private.configured_permission(uid,''simulador.''||s.codigo))',
  'or exists(select 1 from public.simuladores s where s.ativo and ((s.tenant_id is null and apoiarcred_private.configured_permission(uid,''simulador.''||s.codigo))
    or s.tenant_id=apoiarcred_private.user_tenant(uid)))');
end $$;

commit;
