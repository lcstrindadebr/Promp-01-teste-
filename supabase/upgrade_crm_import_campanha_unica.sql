-- Importação de clientes: uma campanha por importação, não uma por parte.
-- O painel envia a base em partes de até 100 CPFs (cada parte é uma confirmação com id próprio, para poder
-- repetir só a parte que falhou). Antes, cada parte criava a sua campanha Digi+/ConsigX e o seu grupo Amigoz:
-- 10.000 clientes viravam 100 campanhas de 100. Agora o painel manda em todas as partes o id da primeira
-- (p_campanha_id): a primeira cria a campanha com esse id e as seguintes só acrescentam clientes a ela.
-- Sem p_campanha_id (API e chamadas antigas) o comportamento é o de antes.

begin;

-- Digi+: cria a campanha com o id dado ou acrescenta à existente (mesmo dono), sem repetir CPF.
create or replace function apoiarcred_private.crm_import_campaign_digimais(p_campanha_id uuid,p_nome text,p_items jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare owner uuid;
begin
 if p_campanha_id is null then return public.create_consulta_campaign(p_nome,p_items);end if;
 perform pg_advisory_xact_lock(hashtextextended('crm-import-campanha:'||p_campanha_id::text,0));
 select user_id into owner from public.consulta_lotes where id=p_campanha_id;
 if not found then
  insert into public.consulta_lotes(id,nome,tipo,user_id) values(p_campanha_id,btrim(p_nome),'campanha',auth.uid());
 elsif owner<>auth.uid() then raise insufficient_privilege using message='Campanha não disponível para esta conta.';
 end if;
 insert into public.consulta_jobs(lote_id,user_id,nome,cpf,telefone)
 select p_campanha_id,auth.uid(),x.item->>'nome',x.item->>'cpf',x.item->>'telefone'
 from jsonb_array_elements(p_items) with ordinality x(item,position)
 where not exists(select 1 from public.consulta_jobs j where j.lote_id=p_campanha_id and j.cpf=x.item->>'cpf')
 order by x.position;
 return p_campanha_id;
end $$;
revoke all on function apoiarcred_private.crm_import_campaign_digimais(uuid,text,jsonb) from public,anon,authenticated;

-- ConsigX: o mesmo, no convênio da importação.
create or replace function apoiarcred_private.crm_import_campaign_consigx(p_campanha_id uuid,p_nome text,p_items jsonb,p_convenio text)
returns uuid language plpgsql security definer set search_path='' as $$
declare owner uuid;
begin
 if p_campanha_id is null then return public.create_consigx_campaign(p_nome,p_items,p_convenio);end if;
 perform pg_advisory_xact_lock(hashtextextended('crm-import-campanha-cx:'||p_campanha_id::text,0));
 select user_id into owner from public.tjba_lotes where id=p_campanha_id;
 if not found then
  insert into public.tjba_lotes(id,nome,tipo,convenio,user_id) values(p_campanha_id,btrim(p_nome),'campanha',p_convenio,auth.uid());
 elsif owner<>auth.uid() then raise insufficient_privilege using message='Campanha não disponível para esta conta.';
 end if;
 insert into public.tjba_jobs(lote_id,user_id,nome,cpf,telefone)
 select p_campanha_id,auth.uid(),coalesce(nullif(btrim(x.item->>'nome'),''),'CPF '||(x.item->>'cpf')),x.item->>'cpf',coalesce(x.item->>'telefone','')
 from jsonb_array_elements(p_items) with ordinality x(item,position)
 where not exists(select 1 from public.tjba_jobs j where j.lote_id=p_campanha_id and j.cpf=x.item->>'cpf')
 order by x.position;
 return p_campanha_id;
end $$;
revoke all on function apoiarcred_private.crm_import_campaign_consigx(uuid,text,jsonb,text) from public,anon,authenticated;

-- crm_import_and_start ganha p_campanha_id (opcional) e passa a usar as funções acima.
do $$
declare def text;
 old_sig text:='p_request_id uuid, p_uf text, p_convenio text, p_servicos text[], p_rows jsonb)';
 dg text:=$x$cid=public.create_consulta_campaign('Importação · '||left(agreement.nome,100)||' · Digi+',core_rows);$x$;
 cx text:=$x$cid=public.create_consigx_campaign('Importação · '||left(agreement.nome,100)||' · ConsigX',core_rows,p_convenio);$x$;
 az text:=$x$nullif(btrim(row->>'numero_matricula'),''),p_request_id);$x$;
begin
 def:=pg_get_functiondef('apoiarcred_private.crm_import_and_start(uuid,text,text,text[],jsonb)'::regprocedure);
 if (length(def)-length(replace(def,old_sig,'')))/length(old_sig)<>1 then raise exception 'Assinatura de crm_import_and_start não encontrada';end if;
 if (length(def)-length(replace(def,dg,'')))/length(dg)<>1 then raise exception 'Criação da campanha Digi+ não encontrada';end if;
 if (length(def)-length(replace(def,cx,'')))/length(cx)<>1 then raise exception 'Criação da campanha ConsigX não encontrada';end if;
 if (length(def)-length(replace(def,az,'')))/length(az)<>1 then raise exception 'Grupo Amigoz não encontrado';end if;
 def:=replace(def,old_sig,'p_request_id uuid, p_uf text, p_convenio text, p_servicos text[], p_rows jsonb, p_campanha_id uuid DEFAULT NULL::uuid)');
 def:=replace(def,dg,$x$cid=apoiarcred_private.crm_import_campaign_digimais(p_campanha_id,'Importação · '||left(agreement.nome,100)||' · Digi+',core_rows);$x$);
 def:=replace(def,cx,$x$cid=apoiarcred_private.crm_import_campaign_consigx(p_campanha_id,'Importação · '||left(agreement.nome,100)||' · ConsigX',core_rows,p_convenio);$x$);
 def:=replace(def,az,$x$nullif(btrim(row->>'numero_matricula'),''),coalesce(p_campanha_id,p_request_id));$x$);
 drop function public.crm_import_and_start(uuid,text,text,text[],jsonb);
 drop function public.crm_confirm_import(uuid,text,text,text[],jsonb,text);
 drop function apoiarcred_private.crm_import_and_start(uuid,text,text,text[],jsonb);
 execute def;
end $$;
revoke all on function apoiarcred_private.crm_import_and_start(uuid,text,text,text[],jsonb,uuid) from public,anon,authenticated;
grant execute on function apoiarcred_private.crm_import_and_start(uuid,text,text,text[],jsonb,uuid) to authenticated,service_role;

create function public.crm_import_and_start(p_request_id uuid,p_uf text,p_convenio text,p_servicos text[],p_rows jsonb,p_campanha_id uuid default null)
returns jsonb language sql security invoker set search_path='' as $$
 select apoiarcred_private.crm_import_and_start(p_request_id,p_uf,p_convenio,p_servicos,p_rows,p_campanha_id) $$;
revoke all on function public.crm_import_and_start(uuid,text,text,text[],jsonb,uuid) from public,anon;
grant execute on function public.crm_import_and_start(uuid,text,text,text[],jsonb,uuid) to authenticated,service_role;

create function public.crm_confirm_import(p_request_id uuid,p_uf text,p_convenio text,p_servicos text[],p_rows jsonb,p_arquivo text default null,p_campanha_id uuid default null)
returns jsonb language plpgsql security definer set search_path='' set statement_timeout='45s' as $$
declare result jsonb;
begin
 result:=apoiarcred_private.crm_import_and_start(p_request_id,p_uf,p_convenio,p_servicos,p_rows,p_campanha_id);
 update public.crm_import_requests set arquivo=left(p_arquivo,255)
 where user_id=auth.uid() and request_id=p_request_id and arquivo is null;
 return result;
end $$;
revoke all on function public.crm_confirm_import(uuid,text,text,text[],jsonb,text,uuid) from public,anon;
grant execute on function public.crm_confirm_import(uuid,text,text,text[],jsonb,text,uuid) to authenticated,service_role;

commit;
