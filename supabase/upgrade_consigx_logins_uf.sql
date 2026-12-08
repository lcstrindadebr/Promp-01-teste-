-- Logins do ConsigX: cada convênio vem com o estado (uf), para o cadastro escolher Estado → convênios.
-- Depois de upgrade_consigx_logins.sql.
begin;
create or replace function apoiarcred_private.consigx_logins_estado(p_tenant uuid,p_editar boolean)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'contratados',(select t.consigx_robos from apoiarcred_private.tenants t where t.id=p_tenant),
  'pode_editar',p_editar,
  'logins',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'apelido',g.apelido,'usuario',g.username,'ativo',g.enabled,
    'convenios',to_jsonb(g.convenios),'atualizado_em',g.updated_at,
    'no_contrato',exists(select 1 from apoiarcred_private.consigx_logins_contratados(p_tenant) k where k.id=g.id),
    'em_uso',exists(select 1 from public.tjba_jobs j where j.login_id=g.id and j.status='processando'))
    order by g.created_at,g.id) from apoiarcred_private.consigx_logins g where g.tenant_id=p_tenant),'[]'::jsonb),
  'convenios',coalesce((select jsonb_agg(jsonb_build_object('codigo',c.codigo,'nome',c.nome,
    'uf',(select min(m.uf) from apoiarcred_private.margem_catalogo() m where m.codigo=c.codigo),
    'atendido',exists(select 1 from apoiarcred_private.consigx_logins_contratados(p_tenant) k where c.codigo=any(k.convenios))))
    from apoiarcred_private.consigx_convenios_liberados(p_tenant) c),'[]'::jsonb),
  'acesso_antigo',exists(select 1 from apoiarcred_private.tjba_credentials x where x.tenant_id=p_tenant and x.enabled));
$$;
revoke all on function apoiarcred_private.consigx_logins_estado(uuid,boolean) from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
