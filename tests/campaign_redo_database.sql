-- Refazer consultas da campanha: só os resultados escolhidos, em partes, sem repegar o que já foi refeito,
-- devolvendo ao executor atual da empresa; "Repetir com falha" também volta para a API; outro usuário é recusado.
begin;
create temporary table rd as select gen_random_uuid() owner,gen_random_uuid() other,null::uuid camp,null::uuid tcamp;
grant all on rd to authenticated;
insert into auth.users(id,aud,role,email) select u,'authenticated','authenticated',u::text||'@redo.invalid' from rd,unnest(array[owner,other]) u;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select u,'admin','RD',u::text||'@redo.invalid' from rd,unnest(array[owner,other]) u;

set local role authenticated;
do $$
declare f rd;cid uuid;tid uuid:=gen_random_uuid();
begin
 select * into f from rd;
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 cid:=public.create_consulta_campaign('Redo',(select jsonb_agg(jsonb_build_object('nome','T'||g,'cpf',lpad(g::text,11,'0'),'telefone','11999999999')) from generate_series(1,12) g));
 perform public.save_consigx_campaign_batch(tid,'Redo CX','saeb',3,(select jsonb_agg(jsonb_build_object('cpf',lpad((100+g)::text,11,'0'))) from generate_series(1,3) g));
 perform public.save_consigx_campaign_batch(tid,'Redo CX','saeb',3,'[]');
 update rd set camp=cid,tcamp=tid;
end $$;
reset role;

-- Resultados variados; as que a API repassou ao robô ficaram com execution_mode robot.
with s as (select id,row_number() over(order by queue_order) n from public.consulta_jobs where lote_id=(select camp from rd))
update public.consulta_jobs j set status=(array['concluida','concluida','concluida','ja_vendeu','ja_vendeu','nao_cliente','inadimplencia_administrativa',
 'erro','revisao','interrompida','processando','aguardando'])[s.n],consultado_em=now()-interval '1 hour',saldo_liquidacao=100,attempts=3,
 execution_mode='robot',api_handoff='{"motivo":"x"}'::jsonb,robot_slot=1
from s where s.id=j.id;
update public.tjba_jobs set status='concluida',matricula='123',emprestimo_disponivel=10,consultado_em=now()-interval '1 hour' where lote_id=(select tcamp from rd);
-- A empresa usa a API.
insert into apoiarcred_private.digimais_preferences(user_id,tenant_id,mode,paused,max_concurrency,api_enabled)
select owner,apoiarcred_private.user_tenant(owner),'api',false,20,true from rd
on conflict do nothing;
update apoiarcred_private.digimais_preferences set mode='api',api_enabled=true where tenant_id=(select apoiarcred_private.user_tenant(owner) from rd);

set local role authenticated;
do $$
declare f rd;n integer;started timestamptz:=clock_timestamp();
begin
 select * into f from rd;
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 -- Em partes de 2: concluídas (3) e já vendeu (2) = 5 consultas.
 n:=public.redo_consulta_campaign(f.camp,array['concluida','ja_vendeu'],started,2);if n<>2 then raise exception 'Part 1: %',n;end if;
 -- Uma consulta refeita e concluída de novo durante o pedido não é pega outra vez.
 reset role;
 update public.consulta_jobs set status='concluida',consultado_em=clock_timestamp()+interval '1 second'
 where id=(select id from public.consulta_jobs where lote_id=f.camp and status='aguardando' and api_handoff is null order by queue_order limit 1);
 set local role authenticated;
 n:=public.redo_consulta_campaign(f.camp,array['concluida','ja_vendeu'],started,2);if n<>2 then raise exception 'Part 2: %',n;end if;
 n:=public.redo_consulta_campaign(f.camp,array['concluida','ja_vendeu'],started,2);if n<>1 then raise exception 'Part 3: %',n;end if;
 n:=public.redo_consulta_campaign(f.camp,array['concluida','ja_vendeu'],started,2);if n<>0 then raise exception 'Part 4: %',n;end if;
 -- Resultado não escolhido e consulta em andamento ficam como estavam.
 if (select count(*) from public.consulta_jobs where lote_id=f.camp and status in('nao_cliente','inadimplencia_administrativa','processando'))<>3 then raise exception 'Unselected changed';end if;
 -- Refeitas: limpas, na API, sem repasse e tentativas zeradas.
 if exists(select 1 from public.consulta_jobs where lote_id=f.camp and status='aguardando' and api_handoff is null
  and (execution_mode<>'api' or saldo_liquidacao is not null or attempts<>0 or robot_slot is not null)) then raise exception 'Redone job not reset';end if;
 -- Repetir com falha (erro, revisão, interrompida) também volta para a API.
 n:=public.retry_consulta_campaign(f.camp);if n<>3 then raise exception 'Retry %',n;end if;
 if (select count(*) from public.consulta_jobs where lote_id=f.camp and status='aguardando' and execution_mode='api' and api_handoff is null)<>7 then
  raise exception 'Retry left jobs on the robot';end if;
 -- Status inválido ou vazio, parte grande demais.
 begin perform public.redo_consulta_campaign(f.camp,array['processando'],started,2);raise exception 'Running accepted';
 exception when invalid_parameter_value then null;end;
 begin perform public.redo_consulta_campaign(f.camp,array[]::text[],started,2);raise exception 'Empty accepted';
 exception when invalid_parameter_value then null;end;
 begin perform public.redo_consulta_campaign(f.camp,array['concluida'],started,501);raise exception 'Oversized accepted';
 exception when invalid_parameter_value then null;end;
 -- ConsigX.
 n:=public.redo_tjba_campaign(f.tcamp,array['concluida'],started,500);if n<>3 then raise exception 'ConsigX redo %',n;end if;
 if exists(select 1 from public.tjba_jobs where lote_id=f.tcamp and (status<>'aguardando' or matricula is not null or emprestimo_disponivel is not null)) then
  raise exception 'ConsigX not reset';end if;
 -- Outro usuário.
 perform set_config('request.jwt.claim.sub',f.other::text,true);
 begin perform public.redo_consulta_campaign(f.camp,array['concluida'],started,2);raise exception 'Other user accepted';
 exception when insufficient_privilege then null;end;
 begin perform public.redo_tjba_campaign(f.tcamp,array['concluida'],started,2);raise exception 'Other user accepted (ConsigX)';
 exception when insufficient_privilege then null;end;
end $$;
reset role;
rollback;
