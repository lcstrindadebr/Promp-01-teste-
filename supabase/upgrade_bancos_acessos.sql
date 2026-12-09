-- Configurações › Integrações completa: um bloco por banco contratado (docs/plano-diretor.md, seções 10 e 16.4).
-- O contexto das integrações passa a trazer todos os bancos da promotora, com o modo (API, robô ou atendimento),
-- quem fornece o acesso e a situação. O administrador da promotora pode testar de novo a credencial Amigoz
-- própria; um teste que falha fica registrado (teste_ok=false) e aparece no bloco.
-- Depende de upgrade_integracoes_tenant.sql e upgrade_consigx_logins.sql.

begin;

create or replace function public.tenant_integracoes_contexto(p_actor uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object('tenant_id',m.tenant_id,'tenant_name',t.name,
  'pode_configurar',m.active and t.active and r.code='administrador',
  'amigoz',jsonb_build_object(
   'liberado',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=m.tenant_id
     and g.permission_key in ('consulta.amigoz.individual','consulta.amigoz.campanha','simulador.amigoz')),
   'credencial',a.credencial,'configurado',coalesce(a.configurado,false),'teste_ok',a.teste_ok,'testado_em',a.testado_em),
  'bancos',jsonb_build_array(
   jsonb_build_object('id','digimais','nome','Digi+','modo','API e robô','acesso','apoiarcred',
    'servicos','Consulta de saldo e boleto de quitação',
    'liberado',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=m.tenant_id
      and g.permission_key in ('consulta.digimais.individual','consulta.digimais.campanha'))),
   jsonb_build_object('id','master','nome','Banco Master','modo','Atendimento','acesso','apoiarcred',
    'servicos','Consulta de saldo e boleto de quitação, feitos por um atendente',
    'liberado',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=m.tenant_id
      and g.permission_key in ('consulta.master.individual','consulta.master.campanha'))),
   jsonb_build_object('id','consigx','nome','ConsigX','modo','Robô','acesso','propria',
    'servicos','Consulta de margem nas consignatárias',
    'liberado',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=m.tenant_id
      and g.permission_key in ('consulta.consigx.individual','consulta.consigx.campanha')),
    'robos',coalesce(t.consigx_robos,0),
    'logins',(select count(*) from apoiarcred_private.consigx_logins l where l.tenant_id=m.tenant_id),
    'logins_ativos',(select count(*) from apoiarcred_private.consigx_logins l where l.tenant_id=m.tenant_id and l.enabled)),
   jsonb_build_object('id','amigoz','nome','Amigoz','modo','API','acesso',coalesce(a.credencial,'nenhum'),
    'servicos','Saque complementar e margem consignável',
    'liberado',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=m.tenant_id
      and g.permission_key in ('consulta.amigoz.individual','consulta.amigoz.campanha','simulador.amigoz'))),
   jsonb_build_object('id','aki','nome','AKI Capital','modo','API','acesso','em_breve',
    'servicos','Saque complementar pela API da AKI Capital','liberado',false)))
 from apoiarcred_private.tenant_members m
 join apoiarcred_private.tenants t on t.id=m.tenant_id
 join apoiarcred_private.tenant_roles r on r.id=m.role_id
 left join apoiarcred_private.tenant_provedor_api a on a.tenant_id=m.tenant_id and a.provedor_id='amigoz'
 where m.user_id=p_actor;
$$;
revoke all on function public.tenant_integracoes_contexto(uuid) from public,anon,authenticated;
grant execute on function public.tenant_integracoes_contexto(uuid) to service_role;

-- 'falhou': a VPS testou de novo a credencial própria e o login não funcionou (a credencial continua gravada).
create or replace function public.tenant_integracao_registrar(p_actor uuid,p_provedor text,p_estado text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare ctx jsonb=public.tenant_integracoes_contexto(p_actor); tenant uuid;
begin
 if ctx is null or not (ctx->>'pode_configurar')::boolean then
  raise insufficient_privilege using message='Apenas o administrador da empresa configura integrações.';end if;
 if p_provedor is distinct from 'amigoz' or p_estado not in ('propria','removida','falhou') then
  raise exception using errcode='22023',message='Integração inválida.';end if;
 tenant=(ctx->>'tenant_id')::uuid;
 if p_estado='propria' then
  insert into apoiarcred_private.tenant_provedor_api(tenant_id,provedor_id,credencial,configurado,teste_ok,testado_em,atualizado_em)
  values(tenant,p_provedor,'propria',true,true,now(),now())
  on conflict(tenant_id,provedor_id) do update set credencial='propria',configurado=true,teste_ok=true,testado_em=now(),atualizado_em=now();
 elsif p_estado='falhou' then
  update apoiarcred_private.tenant_provedor_api set teste_ok=false,testado_em=now(),atualizado_em=now()
  where tenant_id=tenant and provedor_id=p_provedor and credencial='propria';
 else
  delete from apoiarcred_private.tenant_provedor_api where tenant_id=tenant and provedor_id=p_provedor and credencial='propria';
 end if;
 insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
 values(tenant,p_actor,'integracao.'||p_provedor,jsonb_build_object('estado',p_estado));
 return public.tenant_integracoes_contexto(p_actor);
end $$;
revoke all on function public.tenant_integracao_registrar(uuid,text,text) from public,anon,authenticated;
grant execute on function public.tenant_integracao_registrar(uuid,text,text) to service_role;

commit;
