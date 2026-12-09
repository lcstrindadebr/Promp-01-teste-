-- Um só botão "Simular": o usuário escolhe o banco entre os que têm tabela no convênio do cliente.
-- • Simular por tabela não depende do módulo Saque complementar nem da API Amigoz: o módulo e a API
--   servem só para a consulta (margem/saque). Qualquer banco (Amigoz incluído) simula pelas tabelas.
-- • Bancos da ApoiarCred: os liberados para a empresa (simulador.<codigo>). Bancos da empresa: todos,
--   para qualquer usuário ativo dela.
-- Depende de upgrade_bancos_tenant.sql.

begin;

-- Usuário ativo numa empresa ativa e dentro do prazo de teste.
create or replace function apoiarcred_private.membro_ativo(uid uuid)
returns boolean language sql stable security definer set search_path='' as $$
 select coalesce((select t.active and m.active and (t.trial_until is null or t.trial_until>=apoiarcred_private.today_sp())
  from apoiarcred_private.tenant_members m join apoiarcred_private.tenants t on t.id=m.tenant_id where m.user_id=uid),false);
$$;
revoke all on function apoiarcred_private.membro_ativo(uuid) from public,anon,authenticated;

create or replace function apoiarcred_private.simulador_do_usuario(uid uuid,p_codigo text)
returns boolean language sql stable security definer set search_path='' as $$
 select uid is not null and exists(select 1 from public.simuladores s where s.codigo=p_codigo and (
  (s.tenant_id is null and (apoiarcred_private.is_admin(uid)
   or apoiarcred_private.configured_permission(uid,'simulador.'||p_codigo)))
  or s.tenant_id=apoiarcred_private.user_tenant(uid)));
$$;
revoke all on function apoiarcred_private.simulador_do_usuario(uuid,text) from public,anon,authenticated;

-- Simular por tabela: só ativo, convênio e tabelas (a API Amigoz não entra). exigir_simulador segue
-- valendo para a simulação pela API Amigoz (amigoz_simular_coeficientes), que é parte da consulta.
create or replace function apoiarcred_private.exigir_simulador_tabela(p_codigo text)
returns void language plpgsql stable security definer set search_path='' as $$
declare uid uuid=auth.uid(); admin boolean; s public.simuladores; pendencia text; ok boolean;
begin
 if uid is null then raise insufficient_privilege;end if;
 admin=apoiarcred_private.is_admin(uid);
 select * into s from public.simuladores where codigo=p_codigo;
 if s.tenant_id is not null then
  ok=s.tenant_id=apoiarcred_private.user_tenant(uid) and (admin or apoiarcred_private.membro_ativo(uid));
 else
  ok=admin or apoiarcred_private.has_permission(uid,'simulador.'||p_codigo);
 end if;
 if not coalesce(ok,false) then
  raise insufficient_privilege using message='O banco '||coalesce(s.nome,p_codigo)||' não está liberado para você.';
 end if;
 pendencia=apoiarcred_private.simulador_pendencia(apoiarcred_private.user_tenant(uid),p_codigo,true);
 if pendencia is not null then raise exception using errcode='P0001',message=pendencia;end if;
end $$;
revoke all on function apoiarcred_private.exigir_simulador_tabela(text) from public,anon;
grant execute on function apoiarcred_private.exigir_simulador_tabela(text) to authenticated;

-- Qualquer banco simula pelas tabelas (antes: só os de tipo coeficiente), com a regra acima.
do $$
declare def text; f regprocedure;
begin
 f='public.simular_coeficientes(text,text,numeric,numeric,numeric,uuid,text)'::regprocedure;
 def=pg_get_functiondef(f);
 if position('where codigo=p_simulador and tipo=''coeficiente'';' in def)=0 then raise exception 'simular_coeficientes mudou; revise a migração';end if;
 if position('perform apoiarcred_private.exigir_simulador(p_simulador);' in def)=0 then raise exception 'simular_coeficientes mudou; revise a migração';end if;
 def=replace(def,'perform apoiarcred_private.exigir_simulador(p_simulador);','perform apoiarcred_private.exigir_simulador_tabela(p_simulador);');
 execute replace(def,'where codigo=p_simulador and tipo=''coeficiente'';','where codigo=p_simulador;');
end $$;

commit;
