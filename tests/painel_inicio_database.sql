-- Início: carteira do CRM, funil por etapa e consultas por dia por estado comum, no escopo de quem pergunta.
begin;
-- Este teste não trata da liberação de margem por convênio: toda promotora criada aqui recebe todos.
create function apoiarcred_private.teste_margem_tudo() returns trigger language plpgsql as $t$begin
 insert into apoiarcred_private.tenant_margem_convenios(tenant_id,convenio) select new.id,c.codigo from apoiarcred_private.margem_catalogo() c on conflict do nothing;return new;end$t$;
create trigger zz_teste_margem_tudo after insert on apoiarcred_private.tenants for each row execute function apoiarcred_private.teste_margem_tudo();
insert into apoiarcred_private.tenant_margem_convenios(tenant_id,convenio) select t.id,c.codigo from apoiarcred_private.tenants t cross join apoiarcred_private.margem_catalogo() c on conflict do nothing;
create temporary table pi as select gen_random_uuid() owner,gen_random_uuid() other,
 gen_random_uuid() lot_a,gen_random_uuid() lot_b,gen_random_uuid() lot_t;
grant select on pi to authenticated;
insert into auth.users(id,aud,role,email) select u,'authenticated','authenticated',u::text||'@pi.invalid' from pi,unnest(array[owner,other]) u;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select u,'partner','P',u::text||'@pi.invalid' from pi,unnest(array[owner,other]) u;

insert into public.crm_cadastros(user_id,cpf,nome,ultima_atividade) select owner,c,'Cliente',now() from pi,unnest(array['00000000191','00000000272','00000000353']) c;
insert into public.crm_oportunidades(user_id,cpf,nome,produto,convenio,etapa)
 select owner,'00000000191','Cliente','recompra','INSS','novo' from pi
 union all select owner,'00000000272','Cliente','recompra','INSS','ganho' from pi
 union all select owner,'00000000353','Cliente','margem','INSS','novo' from pi
 union all select other,'00000000434','Outra','recompra','INSS','novo' from pi;

alter table public.consulta_jobs disable trigger guard_partner_job;
alter table public.tjba_jobs disable trigger guard_partner_job;
alter table public.consulta_lotes disable trigger guard_partner_lot;
alter table public.tjba_lotes disable trigger guard_partner_lot;
insert into public.consulta_lotes(id,user_id,nome,tipo) select lot_a,owner,'Individual','individual' from pi
 union all select lot_b,other,'Individual','individual' from pi;
insert into public.tjba_lotes(id,user_id,nome,tipo) select lot_t,owner,'Individual','individual' from pi;
-- Digi+ terminadas hoje, uma há 20 dias (fora da janela) e uma ainda na fila; uma ConsigX hoje.
insert into public.consulta_jobs(lote_id,user_id,nome,cpf,telefone,status,consultado_em)
 select lot_a,owner,'A',v.cpf,'11999999999',v.s,v.ts from pi,(values
  ('00000000191','concluida',now()),('00000000272','saldo_indisponivel',now()),('00000000353','erro',now()),
  ('00000000434','inadimplencia_juridica',now()),('00000000515','concluida',now()-interval '20 days'),
  ('00000000604','aguardando',null::timestamptz)) v(cpf,s,ts)
 union all select lot_b,other,'B','00000000434','11999999999','concluida',now() from pi;
insert into public.tjba_jobs(lote_id,user_id,nome,cpf,telefone,status,consultado_em)
 select lot_t,owner,'A','00000000191','11999999999','concluida',now() from pi;

set local role authenticated;
do $$
declare f pi; r jsonb; today jsonb; total int;
begin
 select * into f from pi;
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 r:=public.painel_inicio(14);
 if (r->'carteira'->>'clientes')::int<3 or (r->'carteira'->>'abertas')::int<>2 or (r->'carteira'->>'ganhas')::int<>1
  or (r->'carteira'->>'novas_7d')::int<>3 then raise exception 'Carteira errada: %',r->'carteira';end if;
 if jsonb_array_length(r->'consultas_por_dia')<>14 then raise exception 'Série deve ter 14 dias: %',r->'consultas_por_dia';end if;
 today:=r->'consultas_por_dia'->13;
 if today->>'dia'<>apoiarcred_private.today_sp()::text then raise exception 'Último dia não é hoje: %',today;end if;
 -- Digi+ concluída + ConsigX concluída = 2 positivas; saldo indisponível = neutro; erro = atenção; inadimplência = bloqueio.
 if (today->>'positivo')::int<>2 or (today->>'neutro')::int<>1 or (today->>'atencao')::int<>1 or (today->>'bloqueio')::int<>1
 then raise exception 'Hoje errado: %',today;end if;
 select sum((d->>'positivo')::int+(d->>'neutro')::int+(d->>'atencao')::int+(d->>'bloqueio')::int) into total
  from jsonb_array_elements(r->'consultas_por_dia') d;
 if total<>5 then raise exception 'Fora da janela ou na fila contou: %',total;end if;
 if (select coalesce(sum((x->>'n')::int),0) from jsonb_array_elements(r->'funil') x)<>2
 then raise exception 'Funil errado: %',r->'funil';end if;
 if (public.painel_inicio(500)->>'dias')::int<>31 then raise exception 'Janela não limitada';end if;
 perform set_config('request.jwt.claim.sub',f.other::text,true);
 r:=public.painel_inicio();
 if (r->'carteira'->>'clientes')::int>1 or (r->'consultas_por_dia'->13->>'positivo')::int<>1
 then raise exception 'Outra empresa vê dados errados: %',r;end if;
end $$;
reset role;
do $$ begin
 perform set_config('request.jwt.claim.sub','',true);
 begin perform public.painel_inicio();raise exception 'Chamada anônima deve falhar';
 exception when insufficient_privilege then null;end;
end $$;
rollback;
