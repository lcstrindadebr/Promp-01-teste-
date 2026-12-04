-- Digi+: "Cliente · saldo indisponível" (especialista pela cobrança e pelo consignado): status aceito,
-- número e filtro da campanha, log dos robôs e "Refazer".
begin;
create temporary table si as select gen_random_uuid() owner,gen_random_uuid() camp;
grant select on si to authenticated;
insert into auth.users(id,aud,role,email) select owner,'authenticated','authenticated',owner::text||'@si.invalid' from si;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select owner,'admin','P',owner::text||'@si.invalid' from si;
alter table public.consulta_jobs disable trigger guard_partner_job;alter table public.consulta_lotes disable trigger guard_partner_lot;
alter table public.consulta_jobs disable trigger assign_digimais_execution;
insert into public.consulta_lotes(id,user_id,nome,tipo) select camp,owner,'Campanha SI','campanha' from si;
insert into public.consulta_jobs(lote_id,user_id,nome,cpf,telefone,status,message,consultado_em,robot_slot)
 select camp,owner,'Sem saldo','00000000191','11999999999','saldo_indisponivel','Especialista pela cobrança e pelo consignado',now(),1 from si
 union all select camp,owner,'Antigo','00000000272','11999999999','ja_vendeu','Especialista',now(),1 from si
 union all select camp,owner,'Ok','00000000353','11999999999','concluida',null,now(),1 from si;

set local role authenticated;
do $$
declare f si; r jsonb;
begin
 select * into f from si;
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 r:=public.painel_campanha(f.camp);
 if (r->'resumo'->>'sem_saldo')::int<>1 or (r->'resumo'->>'sold')::int<>1 then raise exception 'Campaign counts wrong: %',r->'resumo';end if;
 r:=public.painel_campanha(f.camp,'','Cliente · saldo indisponível');
 if (r->>'filtrados')::int<>1 or r->'linhas'->0->'dados'->>'nome'<>'Sem saldo' then raise exception 'Filter wrong: %',r;end if;
 r:=public.painel_campanha(f.camp,'','Já vendeu');
 if (r->>'filtrados')::int<>1 or r->'linhas'->0->'dados'->>'nome'<>'Antigo' then raise exception 'Old filter wrong: %',r;end if;
 r:=public.painel_log_consultas('robo','',50);
 if jsonb_array_length(r)<>3 then raise exception 'Robot log missing new status: %',jsonb_array_length(r);end if;
end $$;
reset role;
-- Status fora da lista continua recusado.
do $$ begin
 begin update public.consulta_jobs set status='inventado' where cpf='00000000353';raise exception 'aceitou status inválido';
 exception when check_violation then null;end;
end $$;
-- "Refazer" aceita o novo resultado.
set local role authenticated;
do $$
declare f si; n integer;
begin
 select * into f from si;
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 n:=public.redo_consulta_campaign(f.camp,array['saldo_indisponivel'],clock_timestamp(),10);
 if n<>1 then raise exception 'Redo refez %',n;end if;
end $$;
reset role;
rollback;
