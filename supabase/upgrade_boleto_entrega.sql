-- Fase 8 · Entrega do boleto de quitação (docs/plano-diretor.md, seção 3.2).
-- • Digi+: o boleto é sempre enviado pelo Digi+ para o e-mail do contrato do cliente. O atendente
--   só confirma o envio; a resposta guarda o e-mail de destino (valor e vencimento são opcionais).
-- • Master: no lugar da linha digitável, o atendente anexa o PDF do boleto (1 a 5 arquivos, até 10 MB
--   cada), guardados no bucket privado "boletos" do Supabase Storage, na pasta do pedido.
--   Quem pediu (ou quem vê a empresa) baixa os PDFs depois que o boleto é emitido.
-- Depende de upgrade_boleto_campos.sql.

begin;

-- 1. Bucket privado só de PDFs.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('boletos','boletos',false,10485760,array['application/pdf'])
on conflict(id) do update set public=false,file_size_limit=excluded.file_size_limit,allowed_mime_types=excluded.allowed_mime_types;

-- 2. Acesso aos arquivos: "<pedido>/<uuid>.pdf".
--    Escrita: equipe ApoiarCred, só em pedido de boleto Master ainda aberto.
--    Leitura: equipe ApoiarCred, ou quem vê o pedido depois de emitido.
create or replace function apoiarcred_private.boleto_arquivo(p_name text,p_escrita boolean)
returns boolean language sql stable security definer set search_path='' as $$
 select case when p_escrita then
   apoiarcred_private.is_admin(auth.uid()) and exists(select 1 from public.pedidos p
    where p.id::text=split_part(p_name,'/',1) and p.modulo='boleto' and p.provedor='master'
      and p.status in ('aguardando','solicitado'))
  else
   apoiarcred_private.is_admin(auth.uid()) or exists(select 1 from public.pedidos p
    where p.id::text=split_part(p_name,'/',1) and p.modulo='boleto' and p.status='emitido'
      and apoiarcred_private.can_see(p.tenant_id,p.user_id))
  end
$$;
revoke all on function apoiarcred_private.boleto_arquivo(text,boolean) from public,anon;
grant execute on function apoiarcred_private.boleto_arquivo(text,boolean) to authenticated;

drop policy if exists boletos_leitura on storage.objects;
drop policy if exists boletos_envio on storage.objects;
drop policy if exists boletos_remocao on storage.objects;
create policy boletos_leitura on storage.objects for select to authenticated
 using (bucket_id='boletos' and apoiarcred_private.boleto_arquivo(name,false));
create policy boletos_envio on storage.objects for insert to authenticated
 with check (bucket_id='boletos' and apoiarcred_private.boleto_arquivo(name,true));
create policy boletos_remocao on storage.objects for delete to authenticated
 using (bucket_id='boletos' and apoiarcred_private.boleto_arquivo(name,true));

-- 3. Resposta "Boleto emitido": e-mail (Digi+) ou PDFs (Master) no lugar da linha digitável.
do $$
declare def text=pg_get_functiondef('public.atendimento_responder(uuid,text,jsonb,text)'::regprocedure);
 ini text='linha:=regexp_replace(coalesce(r->>''linha_digitavel'',''''),''\D'','''',''g'');';
 fim text='then v_out:=v_out||jsonb_build_object(''link'',r->>''link'');end if;';
 a int;b int;
begin
 if position('enviado_para' in def)>0 then return;end if;
 if position('n numeric; linha text; venc date;' in def)=0 then raise exception 'atendimento_responder mudou; revise a migração';end if;
 def:=replace(def,'n numeric; linha text; venc date;','n numeric; linha text; venc date; arq jsonb; caminho text;');
 a:=position(ini in def);b:=position(fim in def);
 if a=0 or b=0 or b<a then raise exception 'atendimento_responder mudou; revise a migração';end if;
 def:=substr(def,1,a-1)||$novo$begin n:=nullif(r->>'valor','')::numeric;exception when others then n:=null;end;
  begin venc:=nullif(r->>'vencimento','')::date;exception when others then venc:=null;end;
  if v_row.provedor='master' then
   if jsonb_typeof(r->'arquivos') is distinct from 'array' or jsonb_array_length(r->'arquivos') not between 1 and 5 then
    raise invalid_parameter_value using message='Anexe o PDF do boleto (até 5 arquivos).';
   end if;
   v_out:=jsonb_build_object('arquivos','[]'::jsonb);
   for arq in select x from jsonb_array_elements(r->'arquivos') x loop
    caminho:=arq->>'path';
    if caminho is null or caminho!~('^'||v_row.id::text||'/[0-9a-f-]{36}\.pdf$') then
     raise invalid_parameter_value using message='Arquivo do boleto inválido.';
    end if;
    if not exists(select 1 from storage.objects o where o.bucket_id='boletos' and o.name=caminho) then
     raise invalid_parameter_value using message='O PDF do boleto não chegou ao servidor. Anexe de novo.';
    end if;
    if v_out->'arquivos' @> jsonb_build_array(jsonb_build_object('path',caminho)) then continue;end if;
    v_out:=jsonb_set(v_out,'{arquivos}',(v_out->'arquivos')||jsonb_build_object('path',caminho,
     'nome',left(coalesce(nullif(btrim(regexp_replace(coalesce(arq->>'nome',''),'[^[:alnum:] ._()-]','','g')),''),'boleto.pdf'),120)));
   end loop;
  else
   v_out:=jsonb_strip_nulls(jsonb_build_object('enviado_para',nullif(v_row.dados->>'email','')));
  end if;
  if n>0 then v_out:=v_out||jsonb_build_object('valor',round(n,2));end if;
  if venc is not null then v_out:=v_out||jsonb_build_object('vencimento',venc);end if;$novo$||substr(def,b+length(fim));
 execute def;
end $$;

commit;
