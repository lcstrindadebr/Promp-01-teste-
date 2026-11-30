-- Refazer consultas de uma campanha (Digi+ e ConsigX), escolhendo quais resultados voltam para a fila.
-- "Repetir consultas com falha" passa a ser o caso particular (erro, revisão, interrompida) e, como o refazer,
-- devolve a consulta para o executor que a empresa usa hoje (API ou robô): antes a consulta repetida
-- continuava no robô quando a API a tinha repassado a ele.
-- Em partes (p_limite, até 500 por chamada) para não esbarrar no limite de tempo do banco; p_ate marca o
-- início do pedido, para a parte seguinte não pegar uma consulta que já foi refeita nesse meio-tempo.

begin;

create or replace function apoiarcred_private.digimais_execution_for(p_user uuid)
returns text language sql stable security definer set search_path='' as $$
 select case when apoiarcred_private.can_use_digimais_api(p_user) then coalesce((select mode from apoiarcred_private.digimais_preferences
  where tenant_id=apoiarcred_private.user_tenant(p_user)),'robot') else 'robot' end;
$$;
revoke all on function apoiarcred_private.digimais_execution_for(uuid) from public,anon,authenticated;

create or replace function apoiarcred_private.redo_consulta_campaign(p_campaign_id uuid,p_status text[],p_ate timestamptz,p_limite integer)
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if auth.uid() is null then raise insufficient_privilege using message='Entre na sua conta.';end if;
 if not exists(select 1 from public.consulta_lotes where id=p_campaign_id and tipo='campanha'
  and apoiarcred_private.campaign_actor_ok(tenant_id,user_id,'digimais_saldo_parcela')) then
  raise insufficient_privilege using message='Campanha não disponível para esta conta.';end if;
 if coalesce(cardinality(p_status),0)=0 or not p_status<@array['concluida','nao_cliente','ja_vendeu','inadimplencia_administrativa',
  'inadimplencia_juridica','erro','revisao','interrompida'] then
  raise invalid_parameter_value using message='Escolha quais resultados refazer.';end if;
 if p_limite is null or p_limite not between 1 and 500 then raise invalid_parameter_value using message='Parte entre 1 e 500 consultas.';end if;
 update public.consulta_jobs j set status='aguardando',progress=0,stage='Aguardando na fila',message=null,attempts=0,
  saldo_liquidacao=null,total_parcelas=null,valor_parcela=null,resultado_saldo=null,resultado_parcela=null,consultado_em=null,locked_at=null,
  execution_mode=apoiarcred_private.digimais_execution_for(j.user_id),api_slot=null,robot_slot=null,api_handoff=null
 where j.id in(select id from public.consulta_jobs where lote_id=p_campaign_id and status=any(p_status)
  and coalesce(consultado_em,created_at)<=coalesce(p_ate,clock_timestamp()) order by queue_order limit p_limite for update skip locked);
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function apoiarcred_private.redo_consulta_campaign(uuid,text[],timestamptz,integer) from public,anon;
grant execute on function apoiarcred_private.redo_consulta_campaign(uuid,text[],timestamptz,integer) to authenticated;

create or replace function public.redo_consulta_campaign(p_campaign_id uuid,p_status text[],p_ate timestamptz,p_limite integer default 500)
returns integer language sql set search_path='' as $$
 select apoiarcred_private.redo_consulta_campaign(p_campaign_id,p_status,p_ate,p_limite);
$$;
revoke all on function public.redo_consulta_campaign(uuid,text[],timestamptz,integer) from public,anon;
grant execute on function public.redo_consulta_campaign(uuid,text[],timestamptz,integer) to authenticated;

-- Repetir com falha: mesmas regras de acesso, agora pelo refazer (executor atual e tentativas zeradas).
create or replace function apoiarcred_private.retry_consulta_campaign(p_campaign_id uuid)
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;total integer:=0;started timestamptz:=clock_timestamp();
begin
 loop
  n:=apoiarcred_private.redo_consulta_campaign(p_campaign_id,array['erro','revisao','interrompida'],started,500);
  total:=total+n;
  exit when n<500;
 end loop;
 return total;
end $$;

create or replace function apoiarcred_private.redo_tjba_campaign(p_campaign_id uuid,p_status text[],p_ate timestamptz,p_limite integer)
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
 if auth.uid() is null or not exists(select 1 from public.tjba_lotes where id=p_campaign_id and tipo='campanha'
  and apoiarcred_private.campaign_actor_ok(tenant_id,user_id,'tjba_margem')) then
  raise insufficient_privilege using message='Campanha não disponível para esta conta.';end if;
 if coalesce(cardinality(p_status),0)=0 or not p_status<@array['concluida','nao_encontrado','erro','revisao'] then
  raise invalid_parameter_value using message='Escolha quais resultados refazer.';end if;
 if p_limite is null or p_limite not between 1 and 500 then raise invalid_parameter_value using message='Parte entre 1 e 500 consultas.';end if;
 update public.tjba_jobs j set status='aguardando',progress=0,stage='Aguardando na fila',message=null,consultado_em=null,locked_at=null,attempts=0,robot_slot=null,
  matricula=null,tipo_servidor=null,situacao_atual=null,emprestimo_disponivel=null,cartao_disponivel=null,tjba_status=null,resultado_tjba=null
 where j.id in(select id from public.tjba_jobs where lote_id=p_campaign_id and status=any(p_status)
  and coalesce(consultado_em,created_at)<=coalesce(p_ate,clock_timestamp()) order by queue_order limit p_limite for update skip locked);
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function apoiarcred_private.redo_tjba_campaign(uuid,text[],timestamptz,integer) from public,anon;
grant execute on function apoiarcred_private.redo_tjba_campaign(uuid,text[],timestamptz,integer) to authenticated;

create or replace function public.redo_tjba_campaign(p_campaign_id uuid,p_status text[],p_ate timestamptz,p_limite integer default 500)
returns integer language sql set search_path='' as $$
 select apoiarcred_private.redo_tjba_campaign(p_campaign_id,p_status,p_ate,p_limite);
$$;
revoke all on function public.redo_tjba_campaign(uuid,text[],timestamptz,integer) from public,anon;
grant execute on function public.redo_tjba_campaign(uuid,text[],timestamptz,integer) to authenticated;

commit;
