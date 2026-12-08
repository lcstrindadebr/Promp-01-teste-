-- Plataforma modular, fase 1: my_access devolve só os módulos e bancos liberados para o usuário.
begin;
create temporary table tm as select gen_random_uuid() saldo,gen_random_uuid() tudo,gen_random_uuid() nada,gen_random_uuid() adm;
grant select on tm to authenticated;
insert into auth.users(id,aud,role,email)
 select x,'authenticated','authenticated',x::text||'@modulos.invalid' from tm,unnest(array[saldo,tudo,nada,adm]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email,shared_quota,shared_daily_limit)
 select x,'partner','Empresa '||x::text,x::text||'@modulos.invalid',true,100 from tm,unnest(array[saldo,tudo,nada]) x;
insert into apoiarcred_private.platform_admins(user_id) select adm from tm;
-- Empresa "saldo": só campanhas Digi+. Empresa "tudo": Digi+, ConsigX e Amigoz.
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
 select m.tenant_id,'consulta.digimais.campanha' from tm join apoiarcred_private.tenant_members m on m.user_id=tm.saldo
 union all
 select m.tenant_id,p.key from tm join apoiarcred_private.tenant_members m on m.user_id=tm.tudo
  cross join apoiarcred_private.permissions p where p.service is not null or p.key='modulo.saque'
 on conflict do nothing;
-- Empresa "tudo" usa a API Amigoz da ApoiarCred.
insert into apoiarcred_private.tenant_provedor_api(tenant_id,provedor_id,credencial,configurado,teste_ok)
 select m.tenant_id,'amigoz','apoiarcred',true,true from tm join apoiarcred_private.tenant_members m on m.user_id=tm.tudo;

do $$
declare f tm; a jsonb; mods jsonb; ids text; banks text;
begin
 select * into f from tm;
 -- Cada resultado tem um estado comum, e todo módulo tem resultados de fila e de atenção.
 if exists(select 1 from apoiarcred_private.modulos m where not exists(
   select 1 from apoiarcred_private.modulo_resultados r where r.modulo_id=m.id and r.estado='fila')
  or not exists(select 1 from apoiarcred_private.modulo_resultados r where r.modulo_id=m.id and r.estado='atencao'))
 then raise exception 'Módulo sem resultado de fila ou de atenção';end if;
 -- Todo status gravado hoje nas consultas Digi+ está no módulo de saldo.
 if exists(select 1 from unnest(array['aguardando','processando','concluida','nao_cliente','nao_localizado','ja_vendeu',
   'inadimplencia_administrativa','inadimplencia_juridica','saldo_indisponivel','nao_encontrado','erro','revisao','interrompida']) s
  where not exists(select 1 from apoiarcred_private.modulo_resultados r where r.modulo_id='saldo' and r.codigo=s))
 then raise exception 'Status Digi+ sem resultado no módulo de saldo';end if;

 -- Só Digi+ em campanha: só o módulo de saldo, com Digi+ e Master em lote e sem consulta individual.
 a:=apoiarcred_private.access_for(f.saldo);mods:=a->'modulos';
 if a->'services' is null then raise exception 'services sumiu de my_access';end if;
 select string_agg(m->>'id',',' order by (m->>'ordem')::int) into ids from jsonb_array_elements(mods) m;
 if ids is distinct from 'saldo' then raise exception 'Empresa saldo vê módulos %',ids;end if;
 if mods->0->'provedores'->0->>'id'<>'digimais' or (mods->0->'provedores'->0->>'lote')::boolean is not true
  or (mods->0->'provedores'->0->>'individual')::boolean is not false or jsonb_array_length(mods->0->'provedores')<>2
  or mods->0->'provedores'->1->>'id'<>'master' or (mods->0->'provedores'->1->>'individual')::boolean
 then raise exception 'Bancos do saldo errados: %',mods->0->'provedores';end if;
 if mods->0->'resultados'->2->>'estado'<>'positivo' then raise exception 'Resultados fora de ordem';end if;

 -- Tudo liberado: saldo (Digi+ e Master), margem (ConsigX e Amigoz) e saque. Boleto fica dentro do saldo.
 mods:=apoiarcred_private.access_for(f.tudo)->'modulos';
 select string_agg(m->>'id',',' order by (m->>'ordem')::int) into ids from jsonb_array_elements(mods) m;
 if ids is distinct from 'saldo,margem,saque' then raise exception 'Empresa completa vê módulos %',ids;end if;
 select string_agg(p->>'id',',') into banks from jsonb_array_elements(mods) m,jsonb_array_elements(m->'provedores') p where m->>'id'='margem';
 if banks is distinct from 'consigx,amigoz' then raise exception 'Bancos da margem: %',banks;end if;
 select string_agg(p->>'id',',') into banks from jsonb_array_elements(mods) m,jsonb_array_elements(m->'provedores') p where m->>'id'='saldo';
 if banks is distinct from 'digimais,master' then raise exception 'Bancos do saldo: %',banks;end if;

 -- Sem nada liberado: nenhum módulo.
 if apoiarcred_private.access_for(f.nada)->'modulos'<>'[]'::jsonb then raise exception 'Empresa sem serviço vê módulos';end if;
 -- Equipe ApoiarCred: todos os disponíveis.
 select string_agg(m->>'id',',' order by (m->>'ordem')::int) into ids from jsonb_array_elements(apoiarcred_private.access_for(f.adm)->'modulos') m;
 if ids is distinct from 'saldo,margem,saque' then raise exception 'Admin vê módulos %',ids;end if;

 -- O Master acompanha a consulta individual Digi+: liberada, aparece; retirada, some.
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
  select m.tenant_id,'consulta.digimais.individual' from apoiarcred_private.tenant_members m where m.user_id=f.saldo;
 select string_agg(p->>'id',',') into banks from jsonb_array_elements(apoiarcred_private.access_for(f.saldo)->'modulos') m,
  jsonb_array_elements(m->'provedores') p;
 if banks is distinct from 'digimais,master' then raise exception 'Master não acompanhou o Digi+: %',banks;end if;
 delete from apoiarcred_private.tenant_grants g using apoiarcred_private.tenant_members m
  where m.user_id=f.saldo and g.tenant_id=m.tenant_id and g.permission_key='consulta.digimais.individual';
 select string_agg(p->>'id',',') into banks from jsonb_array_elements(apoiarcred_private.access_for(f.saldo)->'modulos') m,
  jsonb_array_elements(m->'provedores') p;
 -- Sem o individual, o Master continua só para o lote (acompanha o lote Digi+).
 if banks is distinct from 'digimais,master' then raise exception 'Master sumiu do lote: %',banks;end if;
 if exists(select 1 from jsonb_array_elements(apoiarcred_private.access_for(f.saldo)->'modulos') m,jsonb_array_elements(m->'provedores') p
   where p->>'id'='master' and ((p->>'individual')::boolean or not (p->>'lote')::boolean)) then raise exception 'Master individual não saiu com o Digi+';end if;
end $$;

-- O catálogo não é lido direto pelo painel: só por my_access.
set local role authenticated;
do $$
begin
 begin perform 1 from apoiarcred_private.modulos;raise exception 'Catálogo exposto';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
rollback;
