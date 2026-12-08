-- Meus robôs: o login da ConsigX pode atender convênios de qualquer estado, inclusive fora do catálogo que o robô
-- já consulta (ex.: prefeituras). Esses ficam em convenios_outros (estado + nome) e aparecem no robô; a consulta
-- automática deles começa quando o robô passar a atendê-los. Depois de upgrade_consigx_robos_admin.sql.
begin;
alter table apoiarcred_private.consigx_logins add column if not exists convenios_outros jsonb not null default '[]'::jsonb;
alter table apoiarcred_private.consigx_logins drop constraint if exists consigx_logins_convenios_check;
alter table apoiarcred_private.consigx_logins drop constraint if exists consigx_logins_convenios_algum;
alter table apoiarcred_private.consigx_logins add constraint consigx_logins_convenios_algum check(
 cardinality(convenios)<=200 and jsonb_typeof(convenios_outros)='array' and jsonb_array_length(convenios_outros)<=50
 and (cardinality(convenios)>0 or jsonb_array_length(convenios_outros)>0));

create or replace function apoiarcred_private.consigx_logins_estado(p_tenant uuid,p_editar boolean)
returns jsonb language sql stable security definer set search_path='' as $$
 select jsonb_build_object(
  'contratados',(select t.consigx_robos from apoiarcred_private.tenants t where t.id=p_tenant),
  'pode_editar',p_editar,
  'logins',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'apelido',g.apelido,'usuario',g.username,'ativo',g.enabled,
    'convenios',to_jsonb(g.convenios),'convenios_outros',g.convenios_outros,'atualizado_em',g.updated_at,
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

create or replace function public.consigx_logins(p_input jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid; editor boolean; acao text; v_id uuid; atual apoiarcred_private.consigx_logins;
 v_apelido text; v_usuario text; v_senha text; v_ativo boolean; codes text[]; bad text; outros jsonb;
begin
 if me is null then raise insufficient_privilege using message='Entre na sua conta.';end if;
 company:=apoiarcred_private.user_tenant(me);
 if company is null then raise insufficient_privilege using message='Conta sem promotora.';end if;
 editor:=apoiarcred_private.has_permission(me,'acesso.portais') or apoiarcred_private.is_admin(me);
 if p_input is null then return apoiarcred_private.consigx_logins_estado(company,editor);end if;
 if not editor then raise insufficient_privilege using message='Apenas quem cuida dos acessos da promotora pode alterar os logins do ConsigX.';end if;
 if jsonb_typeof(p_input) is distinct from 'object' then raise invalid_parameter_value using message='Pedido inválido.';end if;
 acao:=p_input->>'acao';
 begin v_id:=nullif(p_input->>'id','')::uuid;exception when others then raise invalid_parameter_value using message='Login inválido.';end;
 perform pg_advisory_xact_lock(hashtextextended(company::text||':consigx-logins',0));
 if v_id is not null then
  select * into atual from apoiarcred_private.consigx_logins where id=v_id and tenant_id=company for update;
  if not found then raise no_data_found using message='Login não encontrado.';end if;
 end if;
 if acao='remover' then
  if v_id is null then raise invalid_parameter_value using message='Login inválido.';end if;
  if exists(select 1 from public.tjba_jobs j where j.login_id=v_id and j.status='processando') then
   raise invalid_parameter_value using message='Este login está consultando agora. Espere a consulta terminar para remover.';end if;
  delete from apoiarcred_private.consigx_logins where id=v_id;
  insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
  values(company,me,'consigx.login_removido',jsonb_build_object('login',v_id,'usuario',atual.username));
  return apoiarcred_private.consigx_logins_estado(company,editor);
 end if;
 if acao is distinct from 'salvar' then raise invalid_parameter_value using message='Ação inválida.';end if;
 v_apelido:=btrim(regexp_replace(coalesce(p_input->>'apelido',''),'\s+',' ','g'));
 v_usuario:=btrim(coalesce(p_input->>'usuario',''));
 v_senha:=coalesce(p_input->>'senha','');
 v_ativo:=coalesce((p_input->>'ativo')::boolean,true);
 if length(v_apelido) not between 1 and 80 then raise invalid_parameter_value using message='Dê um nome ao login (ex.: Governo da Bahia).';end if;
 if length(v_usuario) not between 1 and 160 then raise invalid_parameter_value using message='Informe o usuário do ConsigX.';end if;
 if length(v_senha)>512 then raise invalid_parameter_value using message='Senha inválida.';end if;
 if v_senha='' and (v_id is null or lower(atual.username)<>lower(v_usuario)) then
  raise invalid_parameter_value using message='Informe a senha desse usuário do ConsigX.';end if;
 if jsonb_typeof(p_input->'convenios') is distinct from 'array' then raise invalid_parameter_value using message='Marque os convênios que este login atende.';end if;
 select coalesce(array_agg(distinct x),'{}') into codes from jsonb_array_elements_text(p_input->'convenios') x;
 -- Convênios fora do catálogo: estado + nome digitado (ficam no robô até a consulta automática deles existir).
 if p_input ? 'convenios_outros' and jsonb_typeof(p_input->'convenios_outros') is distinct from 'array' then
  raise invalid_parameter_value using message='Convênios inválidos.';end if;
 if exists(select 1 from jsonb_array_elements(coalesce(p_input->'convenios_outros','[]')) o
  where jsonb_typeof(o) is distinct from 'object' or upper(o->>'uf') is null
   or upper(o->>'uf')<>all(array['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO','BR'])
   or length(btrim(regexp_replace(coalesce(o->>'nome',''),'\s+',' ','g'))) not between 2 and 120) then
  raise invalid_parameter_value using message='Informe o estado e o nome de cada convênio (2 a 120 letras).';end if;
 select coalesce(jsonb_agg(jsonb_build_object('uf',uf,'nome',nome) order by uf,nome),'[]') into outros from (
  select distinct on (upper(o->>'uf'),lower(btrim(regexp_replace(o->>'nome','\s+',' ','g'))))
   upper(o->>'uf') uf,btrim(regexp_replace(o->>'nome','\s+',' ','g')) nome
  from jsonb_array_elements(coalesce(p_input->'convenios_outros','[]')) o) x;
 if jsonb_array_length(outros)>50 then raise invalid_parameter_value using message='Até 50 convênios digitados por robô.';end if;
 if cardinality(codes)=0 and jsonb_array_length(outros)=0 then raise invalid_parameter_value using message='Marque ou digite os convênios que este login atende.';end if;
 select x into bad from unnest(codes) x where not exists(select 1 from apoiarcred_private.consigx_convenios_liberados(company) c where c.codigo=x) limit 1;
 if bad is not null then raise invalid_parameter_value using message='O convênio '||bad||' não está liberado para a promotora.';end if;
 if exists(select 1 from apoiarcred_private.consigx_logins g where g.tenant_id=company and lower(btrim(g.username))=lower(v_usuario) and g.id is distinct from v_id) then
  raise unique_violation using message='Este usuário do ConsigX já está cadastrado.';end if;
 if v_id is null then
  if (select count(*) from apoiarcred_private.consigx_logins g where g.tenant_id=company)>=(select t.consigx_robos from apoiarcred_private.tenants t where t.id=company) then
   raise insufficient_privilege using message='Cada login do ConsigX usa um robô, e todos os robôs contratados já têm login. Fale com a ApoiarCred para contratar outro robô.';end if;
  insert into apoiarcred_private.consigx_logins(tenant_id,apelido,username,secret_id,enabled,convenios,convenios_outros)
  values(company,v_apelido,v_usuario,vault.create_secret(v_senha,'apoiarcred-consigx-'||gen_random_uuid()),v_ativo,codes,outros) returning id into v_id;
 else
  if v_senha<>'' then perform vault.update_secret(atual.secret_id,v_senha);end if;
  update apoiarcred_private.consigx_logins set apelido=v_apelido,username=v_usuario,enabled=v_ativo,convenios=codes,convenios_outros=outros,updated_at=clock_timestamp()
  where id=v_id;
 end if;
 insert into apoiarcred_private.tenant_audit(tenant_id,actor_id,action,details)
 values(company,me,'consigx.login_salvo',jsonb_build_object('login',v_id,'apelido',v_apelido,'usuario',v_usuario,'ativo',v_ativo,
  'convenios',to_jsonb(codes),'convenios_outros',outros,'senha_alterada',v_senha<>''));
 return apoiarcred_private.consigx_logins_estado(company,editor);
end $$;
revoke all on function public.consigx_logins(jsonb) from public,anon;
grant execute on function public.consigx_logins(jsonb) to authenticated;
notify pgrst,'reload schema';
commit;
