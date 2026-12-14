-- Parceiros: a equipe libera ou bloqueia a Higienização de dados por promotora, como o Saque complementar.
-- A liberação é a permissão da empresa (tenant_grants 'higienizacao.consultar'): sem ela o módulo some
-- e o banco recusa a consulta (has_permission). admin_promotora_modulos passa a ler e gravar
-- "higienizacao"; sem a chave no p_input, a liberação fica como está (painel antigo continua funcionando).
-- Requer upgrade_higienizacao.sql e upgrade_saque_promotora.sql.

create or replace function public.admin_promotora_modulos(p_tenant uuid,p_input jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); sims text[]; cred text; saque boolean;
begin
 if not apoiarcred_private.is_admin(actor) then raise insufficient_privilege;end if;
 if not exists(select 1 from apoiarcred_private.tenants where id=p_tenant) then
  raise exception using errcode='22023',message='Promotora não encontrada.';end if;
 if p_input is not null then
  if jsonb_typeof(p_input->'saque') is distinct from 'boolean' or jsonb_typeof(p_input->'simuladores') is distinct from 'array'
   or (p_input ? 'amigoz_credencial' and jsonb_typeof(p_input->'amigoz_credencial') not in ('string','null'))
   or (p_input ? 'higienizacao' and jsonb_typeof(p_input->'higienizacao') is distinct from 'boolean') then
   raise exception using errcode='22023',message='Liberação inválida.';end if;
  saque=(p_input->>'saque')::boolean;
  select coalesce(array_agg(distinct value),'{}') into sims from jsonb_array_elements_text(p_input->'simuladores');
  if exists(select 1 from unnest(sims) c where not exists(select 1 from apoiarcred_private.permissions p join public.simuladores s on p.key='simulador.'||s.codigo and s.tenant_id is null where s.codigo=c)) then
   raise exception using errcode='22023',message='Simulador desconhecido.';end if;
  cred=p_input->>'amigoz_credencial';
  if cred='propria' then p_input:=p_input-'amigoz_credencial'; /* propria_mantida */
  elsif cred is not null and cred<>'apoiarcred' then raise exception using errcode='22023',message='Credencial Amigoz inválida.';end if;
  perform 1 from apoiarcred_private.tenants where id=p_tenant for update;
  delete from apoiarcred_private.tenant_grants where tenant_id=p_tenant
   and (permission_key='modulo.saque' or permission_key like 'simulador.%');
  if saque then
   insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(p_tenant,'modulo.saque');
   insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) select p_tenant,'simulador.'||c from unnest(sims) c;
  end if;
  -- Higienização de dados: liberada ou bloqueada para a promotora inteira.
  if p_input ? 'higienizacao' then
   if (p_input->>'higienizacao')::boolean then
    insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(p_tenant,'higienizacao.consultar') on conflict do nothing;
   else
    delete from apoiarcred_private.tenant_grants where tenant_id=p_tenant and permission_key='higienizacao.consultar';
   end if;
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
  'higienizacao',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=p_tenant and g.permission_key='higienizacao.consultar'),
  'amigoz',(select jsonb_build_object('credencial',a.credencial,'configurado',a.configurado,'teste_ok',a.teste_ok,'testado_em',a.testado_em)
    from apoiarcred_private.tenant_provedor_api a where a.tenant_id=p_tenant and a.provedor_id='amigoz'),
  'simuladores',coalesce((select jsonb_agg(jsonb_build_object('codigo',s.codigo,'nome',s.nome,'banco',s.banco,'tipo',s.tipo,'ativo',s.ativo,
    'liberado',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=p_tenant and g.permission_key='simulador.'||s.codigo),
    'pendencia',apoiarcred_private.simulador_pendencia(p_tenant,s.codigo,false)) order by s.ordem,s.codigo)
   from public.simuladores s where s.tenant_id is null),'[]'::jsonb));
end $$;
revoke all on function public.admin_promotora_modulos(uuid,jsonb) from public,anon;
grant execute on function public.admin_promotora_modulos(uuid,jsonb) to authenticated;
