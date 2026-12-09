-- Tabelas uniformes para todos os bancos e convênios.
-- Cada tabela tem só: banco, estado e convênio, produto, nome, taxa de juros mensal e coeficiente.
-- Valor bruto = base (parcela) ÷ coeficiente, para qualquer banco. Substitui as tabelas antigas
-- (public.simulador_tabelas e as tabelas dentro da configuração Amigoz), que são apagadas.
-- Amigoz: troco sem desconto de IOF estimado (só o IOF informado pela instituição, quando houver).

create table if not exists public.banco_tabelas(
 id uuid primary key default gen_random_uuid(),
 banco text not null references public.simuladores(codigo) on update cascade on delete cascade,
 uf text not null,
 convenio text not null,
 produto text not null check (produto in ('emprestimo_novo','compra_divida','refinanciamento','portabilidade',
  'cartao_consignado_saque','cartao_beneficio_saque')),
 nome text not null check (length(btrim(nome)) between 1 and 120),
 taxa numeric(7,4) not null check (taxa>0 and taxa<=100),
 coeficiente numeric(14,9) not null check (coeficiente>0 and coeficiente<1),
 ordem integer not null default 0,
 criado_em timestamptz not null default now(),
 atualizado_em timestamptz not null default now()
);
create unique index if not exists banco_tabelas_nome_unico on public.banco_tabelas(banco,convenio,produto,lower(btrim(nome)));
create index if not exists banco_tabelas_convenio on public.banco_tabelas(banco,convenio,produto);
alter table public.banco_tabelas enable row level security;
revoke all on public.banco_tabelas from public,anon,authenticated;

-- Lista das tabelas de um banco (todos os convênios). A equipe vê todas; as promotoras só as dos bancos liberados.
create or replace function public.banco_tabelas_listar(p_banco text)
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'banco',t.banco,'uf',t.uf,'convenio',t.convenio,'produto',t.produto,
   'nome',t.nome,'taxa',t.taxa,'coeficiente',t.coeficiente) order by t.uf,t.convenio,t.produto,t.ordem,t.taxa),'[]')
 from public.banco_tabelas t
 where t.banco=p_banco and auth.uid() is not null and apoiarcred_private.simulador_do_usuario(auth.uid(),p_banco);
$$;
revoke all on function public.banco_tabelas_listar(text) from public,anon;
grant execute on function public.banco_tabelas_listar(text) to authenticated;

-- Substitui todas as tabelas de um banco num convênio (lista vazia apaga). Só a equipe ApoiarCred.
create or replace function public.admin_banco_tabelas_salvar(p_banco text,p_convenio text,p_tabelas jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare t jsonb; i integer:=0; conv text:=btrim(coalesce(p_convenio,'')); cat_uf text; cat_nome text;
 v_taxa numeric; v_coef numeric; model public.amigoz_model_versions; base_rule jsonb;
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 if not exists(select 1 from public.simuladores where codigo=p_banco) then raise exception 'Banco não encontrado.';end if;
 select uf,nome into cat_uf,cat_nome from public.crm_catalogo_importacao where codigo=conv order by uf limit 1;
 if cat_uf is null then raise exception 'Convênio fora do catálogo: %',conv;end if;
 if jsonb_typeof(p_tabelas) is distinct from 'array' or jsonb_array_length(p_tabelas)>300 then
  raise exception 'Envie até 300 tabelas por convênio.';end if;
 for t in select value from jsonb_array_elements(p_tabelas) loop
  i:=i+1;
  begin v_taxa:=(t->>'taxa')::numeric;exception when others then v_taxa:=null;end;
  begin v_coef:=(t->>'coeficiente')::numeric;exception when others then v_coef:=null;end;
  if not coalesce(length(btrim(t->>'nome')) between 1 and 120,false)
   or coalesce(t->>'produto','') not in ('emprestimo_novo','compra_divida','refinanciamento','portabilidade',
    'cartao_consignado_saque','cartao_beneficio_saque')
   or v_taxa is null or not (v_taxa>0 and v_taxa<=100)
   or v_coef is null or not (v_coef>0 and v_coef<1)
  then raise exception 'Tabela %: confira produto, nome, taxa mensal (até 100%%) e coeficiente (entre 0 e 1).',i;end if;
 end loop;
 if (select count(distinct (x->>'produto')||'|'||lower(btrim(x->>'nome'))) from jsonb_array_elements(p_tabelas) x)<>jsonb_array_length(p_tabelas) then
  raise exception 'Há tabelas com o mesmo nome no mesmo produto.';end if;
 delete from public.banco_tabelas where banco=p_banco and convenio=conv;
 insert into public.banco_tabelas(banco,uf,convenio,produto,nome,taxa,coeficiente,ordem)
  select p_banco,cat_uf,conv,x->>'produto',btrim(x->>'nome'),round((x->>'taxa')::numeric,4),round((x->>'coeficiente')::numeric,9),n::integer
  from jsonb_array_elements(p_tabelas) with ordinality r(x,n);
 if jsonb_array_length(p_tabelas)>0 then
  -- Banco liberado no convênio que recebeu tabelas.
  insert into public.simulador_convenios(simulador,uf,convenio) values(p_banco,cat_uf,conv) on conflict do nothing;
  -- Amigoz: o convênio novo ganha a regra de elegibilidade do convênio de referência.
  if p_banco='amigoz' then
   perform pg_advisory_xact_lock(690134,1);
   select * into model from public.amigoz_model_versions order by id desc limit 1;
   if model.id is not null and not exists(select 1 from jsonb_array_elements(model.config->'eligibilidade') r where r->>'convenio'=conv) then
    select value into base_rule from jsonb_array_elements(model.config->'eligibilidade')
     where value->>'convenio'=model.config->>'default_convenio';
    insert into public.amigoz_model_versions(config) values(jsonb_set(model.config,'{eligibilidade}',
     coalesce(model.config->'eligibilidade','[]')||jsonb_build_array(jsonb_build_object('convenio',conv,'nome',cat_nome,
      'produtos',coalesce(base_rule->'produtos','["beneficio","consignado"]'),'instituicoes',coalesce(base_rule->'instituicoes','["amigoz"]'),
      'taxas','[]'::jsonb))));
   end if;
  end if;
 end if;
 update public.simuladores set atualizado_em=now() where codigo=p_banco;
 return public.banco_tabelas_listar(p_banco);
end $$;
revoke all on function public.admin_banco_tabelas_salvar(text,text,jsonb) from public,anon;
grant execute on function public.admin_banco_tabelas_salvar(text,text,jsonb) to authenticated;

-- Banco sem tabelas fica pendente (o botão Simular não aparece), para qualquer tipo de banco.
create or replace function apoiarcred_private.simulador_pendencia(p_tenant uuid,p_codigo text,p_admin boolean)
returns text language sql stable security definer set search_path='' as $$
 select case
  when s.codigo is null then 'Simulador não encontrado.'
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

create or replace function public.simuladores_config()
returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('codigo',s.codigo,'nome',s.nome,'banco',s.banco,'tipo',s.tipo,
   'ativo',s.ativo,'consultas_digimais',s.consultas_digimais,
   'pronto',x.pendencia is null,'pendencia',x.pendencia,
   'convenios',coalesce((select jsonb_agg(c.convenio order by c.uf,c.convenio) from public.simulador_convenios c where c.simulador=s.codigo),'[]'),
   'tabelas',coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'nome',t.nome,'produto',t.produto,'taxa',t.taxa,
     'coeficiente',t.coeficiente,'convenio',t.convenio,'uf',t.uf) order by t.convenio,t.produto,t.ordem,t.taxa)
     from public.banco_tabelas t where t.banco=s.codigo),'[]'))
  order by s.ordem,s.codigo),'[]')
 from public.simuladores s
 cross join lateral (select apoiarcred_private.simulador_pendencia(apoiarcred_private.user_tenant(auth.uid()),s.codigo,
   apoiarcred_private.is_admin(auth.uid())) pendencia) x
 where auth.uid() is not null and apoiarcred_private.simulador_do_usuario(auth.uid(),s.codigo);
$$;

-- Simulador por tabela: só as tabelas do convênio e do produto escolhidos; valor bruto = base ÷ coeficiente.
create or replace function public.simular_coeficientes(p_simulador text,p_produto text,p_parcela numeric,
 p_margem numeric default 0,p_saldo numeric default 0,p_job_id uuid default null,p_convenio text default '')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare base numeric; sim public.simuladores; result jsonb; digimais boolean:=false;
begin
 if auth.uid() is null then raise insufficient_privilege;end if;
 select * into sim from public.simuladores where codigo=p_simulador and tipo='coeficiente';
 if not found then raise exception 'Simulador não encontrado.';end if;
 perform apoiarcred_private.exigir_simulador(p_simulador);
 if p_job_id is not null then
  select true into digimais from public.consulta_jobs j
  where j.id=p_job_id and j.tenant_id=apoiarcred_private.current_tenant()
   and (j.user_id=auth.uid() or apoiarcred_private.current_sees_company());
  if not coalesce(digimais,false) then raise exception 'Consulta não encontrada na sua conta.';end if;
 end if;
 if not apoiarcred_private.simulador_liberado(p_simulador,digimais,p_convenio) then
  raise exception 'O simulador % não está disponível para este cliente.',sim.nome;
 end if;
 if coalesce(p_convenio,'')='' then raise exception 'Informe o convênio do cliente para usar as tabelas dele.';end if;
 if p_produto is null or p_produto not in ('emprestimo_novo','compra_divida','refinanciamento','portabilidade',
  'cartao_consignado_saque','cartao_beneficio_saque') then raise exception 'Escolha o produto.';end if;
 if p_parcela is null or p_parcela<=0 then raise exception 'Informe o valor da parcela.';end if;
 if coalesce(p_margem,0)<0 or coalesce(p_saldo,0)<0 then raise exception 'Margem e saldo devedor não podem ser negativos.';end if;
 base:=round(p_parcela,2)+round(coalesce(p_margem,0),2);
 select coalesce(jsonb_agg(jsonb_build_object('id',t.id,'nome',t.nome,'produto',t.produto,'taxa',t.taxa,'coeficiente',t.coeficiente,
   'bruto',x.bruto,'liberado',x.bruto-round(coalesce(p_saldo,0),2),'saldo_maior',round(coalesce(p_saldo,0),2)>x.bruto)
   order by t.ordem,t.taxa),'[]')
 into result
 from public.banco_tabelas t cross join lateral (select round(base/t.coeficiente,2) bruto) x
 where t.banco=p_simulador and t.convenio=p_convenio and t.produto=p_produto;
 return jsonb_build_object('simulador',sim.codigo,'nome',sim.nome,'banco',sim.banco,'produto',p_produto,'convenio_tabelas',p_convenio,
  'parcela',round(p_parcela,2),'margem',round(coalesce(p_margem,0),2),'saldo',round(coalesce(p_saldo,0),2),'base',base,'tabelas',result);
end $$;

-- Amigoz: tabelas do convênio em public.banco_tabelas. Limite = base ÷ coeficiente; saque = 70% do limite
-- que sobra após a quitação; sem IOF estimado (só o IOF informado pela instituição para a taxa).
create or replace function apoiarcred_private.amigoz_coefficient_calculate(p_base numeric,p_debt numeric,p_config jsonb,p_agreement text,p_bank_iof jsonb default '{}')
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare t public.banco_tabelas; limit_value numeric; remaining numeric; gross numeric; tax numeric; cash numeric; state text; tables jsonb='[]'; rate_key text; informed boolean;
begin
 if p_base is null or not(p_base between 0 and 10000000) or (p_debt is not null and not(p_debt between 0 and 1000000000)) then raise exception 'Valores inválidos';end if;
 for t in select * from public.banco_tabelas where banco='amigoz' and convenio=p_agreement order by taxa,produto,ordem loop
  limit_value=round(p_base/t.coeficiente,2);
  remaining=case when p_debt is not null then greatest(limit_value-p_debt,0) end;
  gross=round(remaining*0.70,2);
  rate_key=trim_scale(t.taxa)::text;
  informed=coalesce(p_bank_iof ? rate_key,false) and gross>0;
  tax=0;
  if informed then
   tax=(p_bank_iof->>rate_key)::numeric;
   if tax is null or not(tax between 0 and gross) then raise exception 'IOF informado inválido';end if;
  end if;
  state=case when p_debt is null then 'quitacao_pendente'
   when limit_value<p_debt then 'limite_insuficiente'
   when gross<315 or gross-tax<=0 then 'pre_aprovada_sem_troco'
   else 'pre_aprovada_com_troco' end;
  cash=case when state='quitacao_pendente' then null when state='pre_aprovada_com_troco' then gross-tax else 0 end;
  tables=tables||jsonb_build_array(jsonb_build_object('tabela_id',t.id::text,'nome_tabela',t.nome,'produto',t.produto,'taxa',t.taxa,'cet',null,
   'coeficiente',t.coeficiente,'prazo',96,'limite',limit_value,'limite_restante',remaining,'saque_bruto',gross,
   'regra_calculo','limite_residual_v1','saque_minimo',315,'saque_liberado',state='pre_aprovada_com_troco',
   'iof_saque',case when state='pre_aprovada_com_troco' then tax when state='quitacao_pendente' then null else 0 end,
   'troco',cash,'quitacao',p_debt,'situacao',state,'insuficiente',state='limite_insuficiente',
   'motivo',case state when 'quitacao_pendente' then 'Informe a quitação para calcular o troco.'
    when 'limite_insuficiente' then 'O limite não cobre a quitação da dívida.'
    when 'pre_aprovada_sem_troco' then 'Pré-aprovada sem troco: cobre a dívida, mas não há saque disponível de pelo menos R$ 315,00.'
    else 'Pré-aprovada com troco estimado, sujeita à confirmação no banco.' end,
   'origem_iof',case when informed then 'informado_instituicao' else 'sem_iof' end,
   'multiplicador',null,'parcela_quitacao',null,'parcela_saque',null,'comprometimento_total',null,
   'iof_quitacao',null,'preliminar',true));
 end loop;
 return tables;
end $$;
revoke all on function apoiarcred_private.amigoz_coefficient_calculate(numeric,numeric,jsonb,text,jsonb) from public,anon;
grant execute on function apoiarcred_private.amigoz_coefficient_calculate(numeric,numeric,jsonb,text,jsonb) to authenticated;

-- Fim das tabelas antigas.
drop function if exists public.admin_simulador_tabelas_salvar(text,text,jsonb);
drop function if exists apoiarcred_private.simulador_tabelas_do_convenio(text,text);
drop function if exists public.amigoz_save_tables(bigint,jsonb,jsonb);
drop function if exists apoiarcred_private.amigoz_save_tables(bigint,jsonb,jsonb);
drop table if exists public.simulador_tabelas;
-- Nova versão da configuração Amigoz sem as tabelas antigas (a elegibilidade dos convênios continua).
insert into public.amigoz_model_versions(config)
select jsonb_set(v.config,'{eligibilidade}',coalesce((select jsonb_agg(r-'tabelas' order by n) from jsonb_array_elements(v.config->'eligibilidade') with ordinality e(r,n)),'[]'))
from (select config from public.amigoz_model_versions order by id desc limit 1) v
where exists(select 1 from jsonb_array_elements(v.config->'eligibilidade') r where r ? 'tabelas');
