-- Tabelas por banco e convênio.
-- 1. Tabelas de coeficiente (AKI Capital e os próximos bancos) passam a ter convênio:
--    convenio '' vale para todos os convênios liberados do simulador; um convênio com tabelas próprias usa só as dele.
-- 2. Uma função salva de uma vez as tabelas de um banco num convênio (criar, editar, excluir e importar planilha).
-- 3. convenios_clientes: convênios já conhecidos de cada CPF (CRM), para o painel só oferecer simulação
--    quando o cliente tem convênio.

begin;

-- 1. Convênio na tabela de coeficiente.
alter table public.simulador_tabelas add column if not exists convenio text not null default '';
alter table public.simulador_tabelas drop constraint if exists simulador_tabelas_pkey;
alter table public.simulador_tabelas add primary key(simulador,convenio,codigo);

create or replace function public.simuladores_config()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('codigo',s.codigo,'nome',s.nome,'banco',s.banco,'tipo',s.tipo,
   'ativo',s.ativo,'consultas_digimais',s.consultas_digimais,
   'convenios',coalesce((select jsonb_agg(c.convenio order by c.uf,c.convenio) from public.simulador_convenios c where c.simulador=s.codigo),'[]'),
   'tabelas',coalesce((select jsonb_agg(jsonb_build_object('codigo',t.codigo,'nome',t.nome,'produto',t.produto,
     'coeficiente',t.coeficiente,'ativa',t.ativa,'convenio',t.convenio) order by t.convenio,t.ordem,t.codigo)
     from public.simulador_tabelas t where t.simulador=s.codigo),'[]'))
  order by s.ordem,s.codigo),'[]')
 from public.simuladores s where auth.uid() is not null;
$$;

-- Tabelas usadas no cálculo: as do convênio, se ele tiver; senão as gerais do simulador.
create or replace function apoiarcred_private.simulador_tabelas_do_convenio(p_simulador text,p_convenio text)
returns text language sql stable security definer set search_path='' as $$
 select case when exists(select 1 from public.simulador_tabelas t where t.simulador=p_simulador and t.convenio=nullif(p_convenio,''))
  then p_convenio else '' end;
$$;
revoke all on function apoiarcred_private.simulador_tabelas_do_convenio(text,text) from public,anon;
grant execute on function apoiarcred_private.simulador_tabelas_do_convenio(text,text) to authenticated;

create or replace function public.simular_coeficientes(p_simulador text,p_produto text,p_parcela numeric,
 p_margem numeric default 0,p_saldo numeric default 0,p_job_id uuid default null,p_convenio text default '')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base numeric; sim public.simuladores; result jsonb; digimais boolean:=false; scope text;
begin
 if auth.uid() is null then raise insufficient_privilege;end if;
 select * into sim from public.simuladores where codigo=p_simulador and tipo='coeficiente';
 if not found then raise exception 'Simulador não encontrado.';end if;
 if p_job_id is not null then
  select true into digimais from public.consulta_jobs j
  where j.id=p_job_id and j.tenant_id=apoiarcred_private.current_tenant()
   and (j.user_id=auth.uid() or apoiarcred_private.current_sees_company());
  if not coalesce(digimais,false) then raise exception 'Consulta não encontrada na sua conta.';end if;
 end if;
 if not apoiarcred_private.simulador_liberado(p_simulador,digimais,p_convenio) then
  raise exception 'O simulador % não está disponível para este cliente.',sim.nome;
 end if;
 if p_produto not in ('cartao_beneficio','cartao_credito') then raise exception 'Escolha Cartão Benefício ou Cartão Crédito.';end if;
 if p_parcela is null or p_parcela<=0 then raise exception 'Informe o valor da parcela.';end if;
 if coalesce(p_margem,0)<0 or coalesce(p_saldo,0)<0 then raise exception 'Margem e saldo devedor não podem ser negativos.';end if;
 base:=round(p_parcela,2)+round(coalesce(p_margem,0),2);
 scope:=apoiarcred_private.simulador_tabelas_do_convenio(p_simulador,p_convenio);
 select coalesce(jsonb_agg(jsonb_build_object('codigo',t.codigo,'nome',t.nome,'produto',t.produto,'coeficiente',t.coeficiente,
   'bruto',x.bruto,'liberado',x.bruto-round(coalesce(p_saldo,0),2),'saldo_maior',round(coalesce(p_saldo,0),2)>x.bruto)
   order by t.ordem,t.codigo),'[]')
 into result
 from public.simulador_tabelas t cross join lateral (select round(base/t.coeficiente,2) bruto) x
 where t.simulador=p_simulador and t.convenio=scope and t.produto=p_produto and t.ativa;
 return jsonb_build_object('simulador',sim.codigo,'nome',sim.nome,'banco',sim.banco,'produto',p_produto,'convenio_tabelas',scope,
  'parcela',round(p_parcela,2),'margem',round(coalesce(p_margem,0),2),'saldo',round(coalesce(p_saldo,0),2),'base',base,'tabelas',result);
end $$;

-- 2. Salva todas as tabelas de um banco num convênio. Lista vazia exclui as tabelas daquele convênio.
-- Tabelas para um convênio ainda não liberado liberam o banco nele.
drop function if exists public.admin_simulador_tabela_salvar(text,text,text,text,numeric,boolean,integer);
drop function if exists public.admin_simulador_tabela_excluir(text,text);
create or replace function public.admin_simulador_tabelas_salvar(p_simulador text,p_convenio text,p_tabelas jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t jsonb; i integer:=0; conv text:=coalesce(btrim(p_convenio),''); v_coef numeric;
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 if not exists(select 1 from public.simuladores where codigo=p_simulador and tipo='coeficiente') then
  raise exception 'Este banco não usa tabelas de coeficiente.';end if;
 if conv<>'' and not exists(select 1 from public.crm_catalogo_importacao where codigo=conv) then
  raise exception 'Convênio fora do catálogo: %',conv;end if;
 if jsonb_typeof(p_tabelas) is distinct from 'array' or jsonb_array_length(p_tabelas)>200 then
  raise exception 'Envie até 200 tabelas.';end if;
 if (select count(distinct btrim(x->>'codigo')) from jsonb_array_elements(p_tabelas) x)<>jsonb_array_length(p_tabelas) then
  raise exception 'Há códigos de tabela repetidos.';end if;
 for t in select value from jsonb_array_elements(p_tabelas) loop
  i:=i+1;
  begin v_coef:=(t->>'coeficiente')::numeric;exception when others then v_coef:=null;end;
  if not coalesce(length(btrim(t->>'codigo')) between 1 and 40,false)
   or not coalesce(length(btrim(t->>'nome')) between 1 and 120,false)
   or coalesce(t->>'produto','') not in ('cartao_beneficio','cartao_credito')
   or v_coef is null or not (v_coef>0 and v_coef<1)
  then raise exception 'Tabela %: confira código, nome, produto e coeficiente (entre 0 e 1).',i;end if;
 end loop;
 delete from public.simulador_tabelas where simulador=p_simulador and convenio=conv;
 insert into public.simulador_tabelas(simulador,convenio,codigo,nome,produto,coeficiente,ativa,ordem)
  select p_simulador,conv,btrim(x->>'codigo'),btrim(x->>'nome'),x->>'produto',round((x->>'coeficiente')::numeric,9),
   coalesce((x->>'ativa')::boolean,true),n::integer
  from jsonb_array_elements(p_tabelas) with ordinality r(x,n);
 if conv<>'' and jsonb_array_length(p_tabelas)>0 then
  insert into public.simulador_convenios(simulador,uf,convenio)
   select p_simulador,c.uf,c.codigo from public.crm_catalogo_importacao c where c.codigo=conv
  on conflict do nothing;
 end if;
 update public.simuladores set atualizado_em=now() where codigo=p_simulador;
 return (select x from jsonb_array_elements(public.simuladores_config()) x where x->>'codigo'=p_simulador);
end $$;
revoke all on function public.admin_simulador_tabelas_salvar(text,text,jsonb) from public,anon;
grant execute on function public.admin_simulador_tabelas_salvar(text,text,jsonb) to authenticated;

-- 3. Convênios conhecidos de cada CPF (o que a pessoa já vê no CRM).
create or replace function public.convenios_clientes(p_cpfs text[])
returns jsonb language sql stable security invoker set search_path='' as $$
 with cpfs as (select distinct lpad(regexp_replace(x,'\D','','g'),11,'0') cpf from unnest(coalesce(p_cpfs,'{}')) x
   where regexp_replace(x,'\D','','g')<>'' limit 500),
 found as (
  select v.cpf,v.convenio from public.crm_vinculos v join cpfs using(cpf)
  union select c.cpf,c.convenio from public.crm_classificacoes c join cpfs using(cpf)
  union select m.cpf,m.convenio from public.crm_margens_vinculo m join cpfs using(cpf)
 )
 select coalesce(jsonb_object_agg(cpf,convenios),'{}'::jsonb)
 from (select cpf,jsonb_agg(distinct convenio) convenios from found where coalesce(convenio,'')<>'' group by cpf) g
 where auth.uid() is not null;
$$;
revoke all on function public.convenios_clientes(text[]) from public,anon;
grant execute on function public.convenios_clientes(text[]) to authenticated;

commit;
