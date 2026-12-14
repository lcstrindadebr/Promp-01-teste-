-- Parceiros: a equipe decide, por promotora, se a Higienização de dados é cobrada e quanto custa cada CPF.
-- cobranca_tenants.hig_cobrar: null segue o "Cobrar" da empresa em Administração › Cobrança; true ou false
-- vale só para a Higienização. cobranca_tenants.hig_preco: null usa o preço padrão de Cobrança.
-- O preço da promotora vale na prévia do lote, no módulo, em Configurações › Créditos e na compra por Pix.
-- admin_promotora_modulos passa a ler e gravar "hig_cobranca" ({cobrar, preco}); sem a chave, nada muda.
-- Requer upgrade_higienizacao_parceiro.sql.

begin;

alter table apoiarcred_private.cobranca_tenants add column if not exists hig_cobrar boolean;
alter table apoiarcred_private.cobranca_tenants add column if not exists hig_preco numeric(10,2);
alter table apoiarcred_private.cobranca_tenants drop constraint if exists cobranca_tenants_hig_preco_check;
alter table apoiarcred_private.cobranca_tenants add constraint cobranca_tenants_hig_preco_check check(hig_preco is null or hig_preco between 0.01 and 100000);

-- A Higienização é cobrada desta empresa?
create or replace function apoiarcred_private.hig_cobrar(p_tenant uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select coalesce(t.hig_cobrar,t.cobrar) from apoiarcred_private.cobranca_tenants t where t.tenant_id=p_tenant),false);
$$;
-- Preço de um crédito para esta empresa (o da promotora, se houver; senão o padrão de Cobrança).
create or replace function apoiarcred_private.cobranca_preco(p_tenant uuid,p_provedor text) returns numeric
language sql stable security definer set search_path='' as $$
 select coalesce(case when p_provedor='higienizacao' then (select t.hig_preco from apoiarcred_private.cobranca_tenants t where t.tenant_id=p_tenant) end,
  (select p.preco from apoiarcred_private.cobranca_precos p where p.provedor=p_provedor));
$$;
revoke all on function apoiarcred_private.hig_cobrar(uuid) from public,anon,authenticated;
revoke all on function apoiarcred_private.cobranca_preco(uuid,text) from public,anon,authenticated;

-- Troca a leitura do "cobrar" e do preço global pelas funções acima, conferindo que o texto esperado existe.
do $$
declare f record; def text; novo text;
 cobrar_antigo text='coalesce((select t.cobrar from apoiarcred_private.cobranca_tenants t where t.tenant_id=company),false)';
begin
 for f in select * from (values
  ('apoiarcred_private.hig_criar(uuid,uuid,text[],uuid)',cobrar_antigo,'apoiarcred_private.hig_cobrar(company)'),
  ('public.higienizacao_info()',cobrar_antigo,'apoiarcred_private.hig_cobrar(company)'),
  ('public.higienizacao_info()','(select p.preco from apoiarcred_private.cobranca_precos p where p.provedor=''higienizacao'')','apoiarcred_private.cobranca_preco(company,''higienizacao'')'),
  ('public.higienizacao_previa(text[],boolean)',cobrar_antigo,'apoiarcred_private.hig_cobrar(company)'),
  ('public.higienizacao_previa(text[],boolean)','select p.preco into preco from apoiarcred_private.cobranca_precos p where p.provedor=''higienizacao'';','preco:=apoiarcred_private.cobranca_preco(company,''higienizacao'');'),
  ('public.creditos_resumo()','jsonb_build_object(''provedor'',p.provedor,''preco'',p.preco,','jsonb_build_object(''provedor'',p.provedor,''preco'',apoiarcred_private.cobranca_preco(company,p.provedor),'),
  ('public.cobranca_compra_iniciar(uuid,text,integer,text)','select p.preco into preco from apoiarcred_private.cobranca_precos p where p.provedor=p_provedor;','preco:=apoiarcred_private.cobranca_preco(company,p_provedor);')
 ) v(fn,antes,depois) loop
  def:=pg_get_functiondef(f.fn::regprocedure);
  if position(f.depois in def)>0 then continue;end if;
  if position(f.antes in def)=0 then raise exception '% mudou; revise a migração',f.fn;end if;
  novo:=replace(def,f.antes,f.depois);
  execute novo;
 end loop;
end $$;

create or replace function public.admin_promotora_modulos(p_tenant uuid,p_input jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare actor uuid=auth.uid(); sims text[]; cred text; saque boolean; hc jsonb; hp numeric;
begin
 if not apoiarcred_private.is_admin(actor) then raise insufficient_privilege;end if;
 if not exists(select 1 from apoiarcred_private.tenants where id=p_tenant) then
  raise exception using errcode='22023',message='Promotora não encontrada.';end if;
 if p_input is not null then
  if jsonb_typeof(p_input->'saque') is distinct from 'boolean' or jsonb_typeof(p_input->'simuladores') is distinct from 'array'
   or (p_input ? 'amigoz_credencial' and jsonb_typeof(p_input->'amigoz_credencial') not in ('string','null'))
   or (p_input ? 'higienizacao' and jsonb_typeof(p_input->'higienizacao') is distinct from 'boolean')
   or (p_input ? 'hig_cobranca' and jsonb_typeof(p_input->'hig_cobranca') is distinct from 'object') then
   raise exception using errcode='22023',message='Liberação inválida.';end if;
  hc:=p_input->'hig_cobranca';
  if hc is not null then
   if jsonb_typeof(hc->'cobrar') not in ('boolean','null') or jsonb_typeof(hc->'preco') not in ('number','null') then
    raise exception using errcode='22023',message='Cobrança da higienização inválida.';end if;
   hp:=(hc->>'preco')::numeric;
   if hp is not null and hp not between 0.01 and 100000 then
    raise exception using errcode='22023',message='O preço por CPF da higienização vai de R$ 0,01 a R$ 100.000,00.';end if;
  end if;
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
  -- Cobrança da higienização desta promotora (null segue a empresa / o preço padrão).
  if hc is not null then
   insert into apoiarcred_private.cobranca_tenants(tenant_id,hig_cobrar,hig_preco) values(p_tenant,(hc->>'cobrar')::boolean,round(hp,2))
   on conflict(tenant_id) do update set hig_cobrar=excluded.hig_cobrar,hig_preco=excluded.hig_preco,atualizado_em=now();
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
  'hig_cobranca',(select jsonb_build_object('cobrar',t.hig_cobrar,'preco',t.hig_preco,'cobrar_empresa',coalesce(t.cobrar,false),
    'preco_padrao',(select p.preco from apoiarcred_private.cobranca_precos p where p.provedor='higienizacao'))
   from (select 1) x left join apoiarcred_private.cobranca_tenants t on t.tenant_id=p_tenant),
  'amigoz',(select jsonb_build_object('credencial',a.credencial,'configurado',a.configurado,'teste_ok',a.teste_ok,'testado_em',a.testado_em)
    from apoiarcred_private.tenant_provedor_api a where a.tenant_id=p_tenant and a.provedor_id='amigoz'),
  'simuladores',coalesce((select jsonb_agg(jsonb_build_object('codigo',s.codigo,'nome',s.nome,'banco',s.banco,'tipo',s.tipo,'ativo',s.ativo,
    'liberado',exists(select 1 from apoiarcred_private.tenant_grants g where g.tenant_id=p_tenant and g.permission_key='simulador.'||s.codigo),
    'pendencia',apoiarcred_private.simulador_pendencia(p_tenant,s.codigo,false)) order by s.ordem,s.codigo)
   from public.simuladores s where s.tenant_id is null),'[]'::jsonb));
end $$;
revoke all on function public.admin_promotora_modulos(uuid,jsonb) from public,anon;
grant execute on function public.admin_promotora_modulos(uuid,jsonb) to authenticated;

commit;
