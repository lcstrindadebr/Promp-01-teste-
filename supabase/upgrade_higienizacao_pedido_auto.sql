-- Higienização automática dos pedidos de boleto Digi+ (paga pela ApoiarCred).
-- Assim que entra um pedido de boleto do Digi+, o sistema pede a higienização do CPF, sem cobrar a promotora
-- (cobrado=false, sem movimento na carteira). Se o CPF tem resultado guardado no prazo de guarda, reaproveita
-- sem chamar a API. Quando o resultado chega, os dados adicionais do pedido são completados (só os campos
-- vazios; o que o atendente digitou nunca é trocado): nome da mãe, nome do pai (se a API trouxer), segundo
-- telefone, segundo e-mail, segundo endereço e, em "Outras informações", o resumo do que a higienização trouxe
-- (outros telefones, e-mails e endereços, nascimento).
-- Essas consultas são da ApoiarCred: não aparecem na lista da promotora, não vão para o CRM dela e não servem
-- de reaproveitamento para as consultas dela.
-- Depende de upgrade_higienizacao.sql, upgrade_atendimento_adicionais.sql e upgrade_higienizacao_telefones_export.sql.

begin;

alter table public.higienizacoes add column if not exists pedido_id uuid references public.pedidos(id) on delete cascade;
create unique index if not exists higienizacoes_pedido on public.higienizacoes(pedido_id) where pedido_id is not null;

-- Texto de um endereço do resultado da higienização.
create or replace function apoiarcred_private.hig_endereco_texto(e jsonb) returns text
language sql immutable set search_path='' as $$
 select nullif(concat_ws(' - ',
  nullif(concat_ws(', ',nullif(btrim(e->>'logradouro'),''),nullif(btrim(e->>'numero'),''),nullif(btrim(e->>'complemento'),'')),''),
  nullif(btrim(e->>'bairro'),''),
  nullif(concat_ws('/',nullif(btrim(e->>'cidade'),''),nullif(btrim(e->>'uf'),'')),''),
  case when regexp_replace(coalesce(e->>'cep',''),'\D','','g')~'^[0-9]{8}$' then 'CEP '||substr(regexp_replace(e->>'cep','\D','','g'),1,5)||'-'||substr(regexp_replace(e->>'cep','\D','','g'),6) end),'');
$$;

-- Completa os dados adicionais do pedido com o resultado da higienização (só campos vazios).
create or replace function apoiarcred_private.hig_pedido_preencher(p_hig uuid) returns void
language plpgsql security definer set search_path='' as $$
declare h public.higienizacoes; p public.pedidos; r jsonb; a jsonb; novo jsonb;
 tel_p text; email_p text; cep_p text; num_p text; v text; t jsonb; e jsonb; outros text[]='{}'; linhas text[]='{}'; usado_tel text; usado_email text; usado_end text;
begin
 select * into h from public.higienizacoes x where x.id=p_hig;
 if not found or h.pedido_id is null or h.status<>'concluido' or h.resultado is null then return;end if;
 select * into p from public.pedidos x where x.id=h.pedido_id for update;
 if not found then return;end if;
 r:=h.resultado; a:=coalesce(p.adicionais,'{}'::jsonb); novo:=a;
 tel_p:=regexp_replace(coalesce(p.telefone,''),'\D','','g');
 email_p:=lower(btrim(coalesce(p.dados->>'email','')));
 cep_p:=regexp_replace(coalesce(p.dados->>'cep',''),'\D','','g');
 num_p:=lower(btrim(coalesce(p.dados->>'numero','')));
 -- Nome da mãe e do pai.
 v:=left(nullif(btrim(r->>'nome_mae'),''),160);
 if coalesce(a->>'nome_mae','')='' and v is not null then novo:=novo||jsonb_build_object('nome_mae',v);end if;
 v:=left(nullif(btrim(r->>'nome_pai'),''),160);
 if coalesce(a->>'nome_pai','')='' and v is not null then novo:=novo||jsonb_build_object('nome_pai',v);end if;
 -- Segundo telefone: o de melhor nota diferente do telefone do pedido (nunca um "Descartar").
 for t in select x from jsonb_array_elements(case when jsonb_typeof(r->'telefones')='array' then r->'telefones' else '[]' end) x loop
  v:=regexp_replace(coalesce(t->>'numero',''),'\D','','g');
  if v!~'^[0-9]{10,11}$' or (tel_p<>'' and (right(tel_p,length(v))=v or right(v,length(tel_p))=tel_p)) then continue;end if;
  if usado_tel is null and coalesce(t->>'selo','')<>'descartar' then usado_tel:=v;
  else outros:=outros||(v||coalesce(' ('||case t->>'selo' when 'otimo' then 'Ótimo' when 'bom' then 'Bom' when 'duvidoso' then 'Duvidoso' when 'descartar' then 'Descartar' end||')',''));end if;
 end loop;
 if coalesce(a->>'telefone_2','')='' and usado_tel is not null then novo:=novo||jsonb_build_object('telefone_2',usado_tel);
 elsif usado_tel is not null then outros:=array_prepend(usado_tel,outros);end if;
 if cardinality(outros)>0 then linhas:=linhas||('Outros telefones: '||array_to_string(outros[1:8],', '));end if;
 -- Segundo e-mail.
 outros:='{}';
 for v in select lower(btrim(x)) from jsonb_array_elements_text(case when jsonb_typeof(r->'emails')='array' then r->'emails' else '[]' end) x loop
  if v='' or v=email_p or v!~'^[^@\s]+@[^@\s]+\.[^@\s]+$' or length(v)>160 then continue;end if;
  if usado_email is null and coalesce(a->>'email_2','')='' then usado_email:=v;else outros:=outros||v;end if;
 end loop;
 if usado_email is not null then novo:=novo||jsonb_build_object('email_2',usado_email);end if;
 if cardinality(outros)>0 then linhas:=linhas||('Outros e-mails: '||array_to_string(outros[1:5],', '));end if;
 -- Segundo endereço: o mais recente diferente do endereço do pedido.
 outros:='{}';
 for e in select x from jsonb_array_elements(case when jsonb_typeof(r->'enderecos')='array' then r->'enderecos' else '[]' end) x loop
  v:=left(apoiarcred_private.hig_endereco_texto(e),300);
  if v is null then continue;end if;
  if cep_p<>'' and regexp_replace(coalesce(e->>'cep',''),'\D','','g')=cep_p and lower(btrim(coalesce(e->>'numero','')))=num_p then continue;end if;
  if usado_end is null and coalesce(a->>'endereco_2','')='' then usado_end:=v;else outros:=outros||v;end if;
 end loop;
 if usado_end is not null then novo:=novo||jsonb_build_object('endereco_2',usado_end);end if;
 if cardinality(outros)>0 then linhas:=linhas||('Outros endereços: '||array_to_string(outros[1:5],' | '));end if;
 -- Nascimento (se o pedido não tiver) e resumo em "Outras informações".
 if coalesce(p.dados->>'data_nascimento','')='' and r->>'nascimento'~'^\d{4}-\d{2}-\d{2}' then
  linhas:=array_prepend('Nascimento: '||to_char((r->>'nascimento')::date,'DD/MM/YYYY'),linhas);end if;
 if coalesce(a->>'informacoes_adicionais','')='' and cardinality(linhas)>0 then
  v:='Higienização de '||to_char(coalesce(h.concluido_em,now()) at time zone 'America/Sao_Paulo','DD/MM/YYYY')||E':\n'||array_to_string(linhas,E'\n');
  if length(v)>1000 then v:=left(v,999)||'…';end if;
  novo:=novo||jsonb_build_object('informacoes_adicionais',v);
 end if;
 if novo is distinct from a then update public.pedidos x set adicionais=novo where x.id=p.id;end if;
end $$;

-- Pede a higienização do CPF de um pedido de boleto Digi+ (ApoiarCred paga). Nunca impede o pedido.
create or replace function apoiarcred_private.hig_pedido_solicitar(p_pedido uuid) returns void
language plpgsql security definer set search_path='' as $$
declare p public.pedidos; cfg apoiarcred_private.higienizacao_config; c text; fonte uuid; v_id uuid;
begin
 select * into p from public.pedidos x where x.id=p_pedido;
 if not found or p.modulo<>'boleto' or p.provedor<>'digimais' then return;end if;
 select * into cfg from apoiarcred_private.higienizacao_config where id;
 if not coalesce(cfg.ativo,false) then return;end if;
 c:=lpad(regexp_replace(coalesce(p.cpf,''),'\D','','g'),11,'0');
 if not apoiarcred_private.cpf_valido(c) then return;end if;
 if exists(select 1 from public.higienizacoes h where h.pedido_id=p.id) then return;end if;
 -- Resultado guardado no prazo (de qualquer consulta): reaproveita sem chamar a API.
 select h.id into fonte from public.higienizacoes h where h.cpf=c and h.status='concluido' and h.resultado is not null
  and h.concluido_em>now()-make_interval(days=>cfg.ttl_dias) and coalesce(h.expira_em,'infinity')>now()
  order by h.concluido_em desc limit 1;
 if fonte is null then
  insert into public.higienizacoes(tenant_id,user_id,cpf,cobrado,pedido_id) values(p.tenant_id,p.user_id,c,false,p.id);
 else
  insert into public.higienizacoes(tenant_id,user_id,cpf,status,reaproveitada,resultado,nome,melhor_telefone,melhor_selo,telefones,
    concluido_em,expira_em,iniciado_em,cobrado,pedido_id)
  select p.tenant_id,p.user_id,h.cpf,'concluido',true,h.resultado,h.nome,h.melhor_telefone,h.melhor_selo,h.telefones,now(),h.expira_em,now(),false,p.id
  from public.higienizacoes h where h.id=fonte returning id into v_id;
  perform apoiarcred_private.hig_pedido_preencher(v_id);
 end if;
end $$;

create or replace function apoiarcred_private.hig_pedido_trigger() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 begin
  perform apoiarcred_private.hig_pedido_solicitar(new.id);
 exception when others then
  raise warning 'higienização automática do pedido % não foi pedida: %',new.id,sqlerrm;
 end;
 return null;
end $$;
drop trigger if exists pedido_higienizacao_auto on public.pedidos;
create trigger pedido_higienizacao_auto after insert on public.pedidos
 for each row when (new.modulo='boleto' and new.provedor='digimais') execute function apoiarcred_private.hig_pedido_trigger();

revoke all on function apoiarcred_private.hig_endereco_texto(jsonb),apoiarcred_private.hig_pedido_preencher(uuid),
 apoiarcred_private.hig_pedido_solicitar(uuid),apoiarcred_private.hig_pedido_trigger() from public,anon,authenticated;


-- Consultas da ApoiarCred (pedido_id) ficam fora das telas, do CRM e do reaproveitamento da promotora.
CREATE OR REPLACE FUNCTION apoiarcred_private.hig_criar(me uuid, company uuid, p_cpfs text[], p_lote uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare cfg apoiarcred_private.higienizacao_config; cobrar boolean; novos integer; reap integer; ref uuid; saldo integer; r record; v_id uuid;
begin
 select * into cfg from apoiarcred_private.higienizacao_config where id;
 cobrar:=apoiarcred_private.hig_cobrar(company);
 create temporary table if not exists pg_temp.hig_novos(cpf text primary key,fonte uuid) on commit drop;
 truncate pg_temp.hig_novos;
 insert into pg_temp.hig_novos(cpf,fonte)
 select c.cpf,(select h.id from public.higienizacoes h where h.tenant_id=company and h.pedido_id is null and h.cpf=c.cpf and h.status='concluido'
   and h.resultado is not null and h.concluido_em>now()-make_interval(days=>cfg.ttl_dias) and coalesce(h.expira_em,'infinity')>now()
   order by h.concluido_em desc limit 1)
 from apoiarcred_private.hig_cpfs(p_cpfs) c where c.valido and not c.repetido;
 select count(*) filter(where fonte is null),count(*) filter(where fonte is not null) into novos,reap from pg_temp.hig_novos;
 if novos+reap=0 then raise invalid_parameter_value using message='Nenhum CPF válido.';end if;
 ref:=coalesce(p_lote,gen_random_uuid());
 if cobrar and novos>0 then
  if not apoiarcred_private.cobrar_uso(company,'higienizacao','consulta',novos,ref,
   case when p_lote is null then 'Higienização · 1 consulta' else 'Higienização em lote · '||novos||' consulta(s)' end,me,true) then
   raise invalid_parameter_value using message=apoiarcred_private.saldo_insuficiente(company,'higienizacao',novos);
  end if;
 end if;
 for r in select n.cpf,n.fonte from pg_temp.hig_novos n loop
  if r.fonte is null then
   insert into public.higienizacoes(id,tenant_id,user_id,lote_id,cpf,cobrado)
   values(case when p_lote is null then ref else gen_random_uuid() end,company,me,p_lote,r.cpf,cobrar) returning id into v_id;
  else
   insert into public.higienizacoes(id,tenant_id,user_id,lote_id,cpf,status,reaproveitada,resultado,nome,melhor_telefone,melhor_selo,telefones,
     concluido_em,expira_em,iniciado_em)
   select case when p_lote is null then ref else gen_random_uuid() end,company,me,p_lote,h.cpf,'concluido',true,h.resultado,h.nome,h.melhor_telefone,
    h.melhor_selo,h.telefones,now(),h.expira_em,now()
   from public.higienizacoes h where h.id=r.fonte returning id into v_id;
   perform apoiarcred_private.hig_crm(v_id);
  end if;
 end loop;
 return jsonb_build_object('id',case when p_lote is null then ref end,'lote_id',p_lote,'novos',novos,'reaproveitados',reap,
  'cobrados',case when cobrar then novos else 0 end);
end $function$;

CREATE OR REPLACE FUNCTION public.higienizacao_previa(p_cpfs text[] DEFAULT NULL::text[], p_crm boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.hig_empresa(me); cfg apoiarcred_private.higienizacao_config;
 cpfs text[]; total integer; invalidos integer; repetidos integer; reap integer; novos integer; cobrar boolean; preco numeric;
begin
 select * into cfg from apoiarcred_private.higienizacao_config where id;
 cpfs:=case when p_crm then array(select c.cpf from public.crm_cadastros c where c.user_id=me order by c.cpf) else p_cpfs end;
 if coalesce(array_length(cpfs,1),0)>10000 then raise invalid_parameter_value using message='Até 10.000 CPFs por lote.';end if;
 select count(*),count(*) filter(where not c.valido),count(*) filter(where c.valido and c.repetido),
  count(*) filter(where c.valido and not c.repetido and exists(select 1 from public.higienizacoes h where h.tenant_id=company and h.pedido_id is null and h.cpf=c.cpf
   and h.status='concluido' and h.resultado is not null and h.concluido_em>now()-make_interval(days=>cfg.ttl_dias) and coalesce(h.expira_em,'infinity')>now()))
 into total,invalidos,repetidos,reap from apoiarcred_private.hig_cpfs(cpfs) c;
 novos:=total-invalidos-repetidos-reap;
 cobrar:=apoiarcred_private.hig_cobrar(company);
 preco:=apoiarcred_private.cobranca_preco(company,'higienizacao');
 return jsonb_build_object('total',total,'invalidos',invalidos,'repetidos',repetidos,'reaproveitados',reap,'novos',novos,
  'cobrar',cobrar,'preco',preco,'custo',case when cobrar then round(preco*novos,2) else 0 end,
  'saldo',apoiarcred_private.unidades_disponiveis(company,'higienizacao'),'saldo_reais',apoiarcred_private.saldo_reais(company),
  'invalidos_exemplos',coalesce((select jsonb_agg(c.cpf) from (select c.cpf from apoiarcred_private.hig_cpfs(cpfs) c where not c.valido limit 5) c),'[]'));
end $function$;

CREATE OR REPLACE FUNCTION public.higienizacao_solicitar(p_cpf text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.hig_empresa(me); c text=lpad(regexp_replace(coalesce(p_cpf,''),'\D','','g'),11,'0');
begin
 if not apoiarcred_private.cpf_valido(c) then raise invalid_parameter_value using message='CPF inválido.';end if;
 if (select count(*) from public.higienizacoes h where h.user_id=me and h.lote_id is null and h.pedido_id is null and h.criado_em>now()-interval '1 minute')>=30 then
  raise invalid_parameter_value using message='Muitas consultas no último minuto. Use a consulta em lote.';end if;
 return apoiarcred_private.hig_criar(me,company,array[c],null);
end $function$;

CREATE OR REPLACE FUNCTION public.higienizacao_listar(p_limit integer DEFAULT 50)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.user_tenant(me);
begin
 if me is null or company is null then raise insufficient_privilege;end if;
 return coalesce((select jsonb_agg(x order by x.criado_em desc) from (
  select h.id,h.cpf,h.status,h.nome,h.melhor_telefone,h.melhor_selo,h.telefones,h.no_crm,h.reaproveitada,h.erro,h.criado_em,h.concluido_em,
   h.resultado is not null tem_resultado
  from public.higienizacoes h where h.tenant_id=company and h.lote_id is null and h.pedido_id is null and apoiarcred_private.hig_visivel(me,h.tenant_id,h.user_id)
  order by h.criado_em desc limit least(greatest(coalesce(p_limit,50),1),200)) x),'[]');
end $function$;

CREATE OR REPLACE FUNCTION public.higienizacao_detalhe(p_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid=auth.uid(); h public.higienizacoes;
begin
 select * into h from public.higienizacoes x where x.id=p_id;
 if not found or h.pedido_id is not null or me is null or not apoiarcred_private.hig_visivel(me,h.tenant_id,h.user_id) then raise no_data_found using message='Consulta não encontrada.';end if;
 return jsonb_build_object('id',h.id,'cpf',h.cpf,'status',h.status,'nome',h.nome,'melhor_telefone',h.melhor_telefone,'melhor_selo',h.melhor_selo,
  'no_crm',h.no_crm,'reaproveitada',h.reaproveitada,'erro',h.erro,'criado_em',h.criado_em,'concluido_em',h.concluido_em,'expira_em',h.expira_em,
  'lote_id',h.lote_id,'resultado',h.resultado);
end $function$;

CREATE OR REPLACE FUNCTION public.higienizacao_telefones(p_cpfs text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.user_tenant(me); cpfs text[];
begin
 if me is null or company is null then raise insufficient_privilege;end if;
 cpfs:=array(select distinct lpad(regexp_replace(c,'\D','','g'),11,'0') from unnest(coalesce(p_cpfs,'{}'::text[])) c
  where regexp_replace(c,'\D','','g')~'^[0-9]{1,11}$');
 if coalesce(array_length(cpfs,1),0)>5000 then raise invalid_parameter_value using message='Até 5.000 CPFs por vez.';end if;
 return coalesce((select jsonb_object_agg(x.cpf,jsonb_build_object('telefone',x.melhor_telefone,'selo',x.melhor_selo,'concluido_em',x.concluido_em))
  from (select distinct on (h.cpf) h.cpf,h.melhor_telefone,h.melhor_selo,h.concluido_em
   from public.higienizacoes h
   where h.tenant_id=company and h.pedido_id is null and h.cpf=any(cpfs) and h.status='concluido' and h.melhor_telefone is not null
     and apoiarcred_private.hig_visivel(me,h.tenant_id,h.user_id)
   order by h.cpf,h.concluido_em desc nulls last) x),'{}'::jsonb);
end $function$;

CREATE OR REPLACE FUNCTION apoiarcred_private.hig_crm(p_id uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare h public.higienizacoes;
begin
 select * into h from public.higienizacoes x where x.id=p_id;
 if h.pedido_id is not null or h.melhor_selo not in ('otimo','bom') or h.melhor_telefone is null then return;end if;
 update public.crm_cadastros c set telefone=h.melhor_telefone,telefone_atualizado_em=now()
  where c.user_id=h.user_id and c.cpf=h.cpf and c.telefone is distinct from h.melhor_telefone;
 if exists(select 1 from public.crm_cadastros c where c.user_id=h.user_id and c.cpf=h.cpf and c.telefone=h.melhor_telefone) then
  update public.higienizacoes x set no_crm=true where x.id=p_id;
 end if;
end $function$;

-- Resultado de um pedido: completa os dados adicionais.
CREATE OR REPLACE FUNCTION public.higienizacao_registrar(p_id uuid, p_status text, p_resultado jsonb DEFAULT NULL::jsonb, p_erro text DEFAULT NULL::text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare h public.higienizacoes; cfg apoiarcred_private.higienizacao_config; melhor jsonb; st text=p_status;
begin
 if st not in ('concluido','sem_dados','erro','fila') then raise invalid_parameter_value using message='Situação inválida.';end if;
 if p_resultado is not null and (jsonb_typeof(p_resultado)<>'object' or pg_column_size(p_resultado)>200000) then
  raise invalid_parameter_value using message='Resultado inválido.';end if;
 select * into h from public.higienizacoes x where x.id=p_id for update;
 if not found or h.status<>'processando' then return false;end if;
 select * into cfg from apoiarcred_private.higienizacao_config where id;
 if st='fila' and h.tentativas>=3 then st:='erro';end if;
 if st='fila' then
  update public.higienizacoes x set status='fila',erro=left(p_erro,300) where x.id=p_id;
  return true;
 end if;
 if st='concluido' and p_resultado is null then st:='sem_dados';end if;
 melhor:=case when st='concluido' then p_resultado->'telefones'->0 end;
 update public.higienizacoes x set status=st,concluido_em=now(),erro=case when st<>'concluido' then left(coalesce(p_erro,
   case st when 'sem_dados' then 'A API não trouxe dados para este CPF.' else 'Falha na consulta.' end),300) end,
  resultado=case when st='concluido' then p_resultado end,
  nome=case when st='concluido' then left(p_resultado->>'nome',200) end,
  melhor_telefone=case when melhor->>'numero'~'^[0-9]{10,11}$' then melhor->>'numero' end,
  melhor_selo=case when melhor->>'selo' in ('otimo','bom','duvidoso','descartar') then melhor->>'selo' end,
  telefones=case when st='concluido' and jsonb_typeof(p_resultado->'telefones')='array' then jsonb_array_length(p_resultado->'telefones') else 0 end,
  expira_em=case when st='concluido' then now()+make_interval(days=>cfg.ttl_dias) end
 where x.id=p_id;
 if st='concluido' then perform apoiarcred_private.hig_crm(p_id);end if;
 if st='concluido' and h.pedido_id is not null then perform apoiarcred_private.hig_pedido_preencher(p_id);end if;
 perform apoiarcred_private.hig_reconciliar(coalesce(h.lote_id,h.id));
 return true;
end $function$;

commit;
