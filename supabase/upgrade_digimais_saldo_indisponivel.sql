-- Digi+: "Cliente · saldo indisponível" no lugar de "Já vendeu".
-- Quando, depois do CPF, o chat responde "Aguarde um momento que um especialista vai te ajudar." pela Central de
-- cobranças E pelo Empréstimo consignado (segunda tentativa), a pessoa é cliente, mas o saldo não pôde ser
-- consultado. A consulta é encerrada com o status 'saldo_indisponivel'.
-- 'ja_vendeu' continua aceito para os registros antigos (feitos por uma rota só), mas deixa de ser gravado.

begin;

alter table public.consulta_jobs drop constraint consulta_jobs_status_check;
alter table public.consulta_jobs add constraint consulta_jobs_status_check check(status in ('aguardando','processando',
 'concluida','nao_localizado','nao_cliente','erro','revisao','interrompida','ja_vendeu',
 'inadimplencia_administrativa','inadimplencia_juridica','saldo_indisponivel'));

-- Reclassifica as "Já vendeu" que já tinham passado pelo Empréstimo consignado (a regra nova).
-- Sem disparar webhooks: é uma correção de rótulo, não um resultado novo para as integrações.
alter table public.consulta_jobs disable trigger capture_webhook;
update public.consulta_jobs set status='saldo_indisponivel',stage='Cliente · saldo indisponível',
 message='O Digi+ encaminhou o CPF para um especialista pela Central de cobranças e pelo Empréstimo consignado: cliente, mas não foi possível consultar o saldo.'
where status='ja_vendeu' and (message ilike '%e pelo Empréstimo consignado%'
 or resultado_saldo->>'fluxo'='consignado' or resultado_saldo->>'rota'='emprestimo_consignado');
alter table public.consulta_jobs enable trigger capture_webhook;

do $$
declare def text; n integer;
 old_count text:='''inad_jur'',count(*) filter (where r.status=''inadimplencia_juridica''),';
 old_filter text:='when ''Inadimplência jurídica'' then array[''inadimplencia_juridica'']';
begin
 -- Painel da campanha: número próprio e filtro.
 def:=pg_get_functiondef('public.painel_campanha(uuid,text,text,integer,integer)'::regprocedure);
 n:=(length(def)-length(replace(def,old_count,'')))/length(old_count);
 if n<>2 then raise exception 'Contagem inad_jur de painel_campanha não encontrada (%)',n;end if;
 n:=(length(def)-length(replace(def,old_filter,'')))/length(old_filter);
 if n<>1 then raise exception 'Filtro de painel_campanha não encontrado (%)',n;end if;
 def:=replace(def,old_count,old_count||'''sem_saldo'',count(*) filter (where r.status=''saldo_indisponivel''),');
 def:=replace(def,old_filter,old_filter||' when ''Cliente · saldo indisponível'' then array[''saldo_indisponivel''] when ''Já vendeu'' then array[''ja_vendeu'']');
 execute def;

 -- Log de consultas: entre as encerradas.
 def:=pg_get_functiondef('public.painel_log_consultas(text,text,integer)'::regprocedure);
 if position('''inadimplencia_juridica'',' in def)=0 then raise exception 'Lista de encerradas de painel_log_consultas não encontrada';end if;
 def:=replace(def,'''inadimplencia_juridica'',','''inadimplencia_juridica'',''saldo_indisponivel'',');
 execute def;

 -- Refazer: pode ser escolhido como resultado a refazer.
 def:=pg_get_functiondef('apoiarcred_private.redo_consulta_campaign(uuid,text[],timestamp with time zone,integer)'::regprocedure);
 n:=(length(def)-length(replace(def,'''inadimplencia_juridica'',''erro''','')))/length('''inadimplencia_juridica'',''erro''');
 if n<>1 then raise exception 'Lista de refazer não encontrada (%)',n;end if;
 def:=replace(def,'''inadimplencia_juridica'',''erro''','''inadimplencia_juridica'',''saldo_indisponivel'',''erro''');
 execute def;
end $$;

commit;
