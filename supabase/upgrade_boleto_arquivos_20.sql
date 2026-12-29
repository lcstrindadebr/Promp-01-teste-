-- Boleto Master: até 20 PDFs de até 20 MB (antes 5 de 10 MB). O painel também aceita ZIP, mas o ZIP
-- é aberto e conferido no navegador do atendente (dist/boleto-arquivos.js): ao Storage só chegam
-- PDFs, com nome aleatório "<pedido>/<uuid>.pdf". Aqui o servidor confere de novo cada arquivo:
-- bucket só aceita application/pdf e até 20 MB, e a resposta recusa objeto que não seja PDF ou que
-- passe do limite. Depende de upgrade_boleto_entrega.sql.
begin;

update storage.buckets set file_size_limit=20971520,allowed_mime_types=array['application/pdf'],public=false where id='boletos';

do $$
declare def text=pg_get_functiondef('public.atendimento_responder(uuid,text,jsonb,text)'::regprocedure);
 a1 text='jsonb_array_length(r->''arquivos'') not between 1 and 5 then';
 a2 text='Anexe o PDF do boleto (até 5 arquivos).';
 a3 text='if not exists(select 1 from storage.objects o where o.bucket_id=''boletos'' and o.name=caminho) then';
begin
 if position('not between 1 and 20 then' in def)>0 then return;end if;
 if position(a1 in def)=0 or position(a2 in def)=0 or position(a3 in def)=0 then raise exception 'atendimento_responder mudou; revise a migração';end if;
 def:=replace(def,a1,'jsonb_array_length(r->''arquivos'') not between 1 and 20 then');
 def:=replace(def,a2,'Anexe o PDF do boleto (até 20 arquivos).');
 def:=replace(def,a3,'if exists(select 1 from storage.objects o where o.bucket_id=''boletos'' and o.name=caminho and (coalesce(o.metadata->>''mimetype'','''')<>''application/pdf'' or coalesce((o.metadata->>''size'')::bigint,0)>20971520)) then
     raise invalid_parameter_value using message=''Arquivo do boleto inválido: só PDF de até 20 MB.'';
    end if;
    '||a3);
 execute def;
end $$;

commit;
