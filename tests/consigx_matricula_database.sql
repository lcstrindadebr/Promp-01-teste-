-- Margem ConsigX pela matrícula: individual, campanha e campanha em partes aceitam CPF ou matrícula;
-- o CRM só recebe o cliente quando o robô grava o CPF que o portal mostrou.
begin;
create temporary table cm as select gen_random_uuid() owner,gen_random_uuid() camp;
grant select on cm to authenticated;
insert into auth.users(id,aud,role,email) select owner,'authenticated','authenticated',owner::text||'@cm.invalid' from cm;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select owner,'admin','CM',owner::text||'@cm.invalid' from cm;

set local role authenticated;
do $$
declare f cm; jid uuid; cid uuid; j public.tjba_jobs; n integer;
begin
 select * into f from cm;
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 -- Individual pela matrícula: CPF vazio, nome provisório, matrícula sem pontuação.
 jid:=public.create_individual_consulta('{"matricula":"12.345-x"}','tjba_margem','tjba');
 select * into j from public.tjba_jobs where id=jid;
 if j.cpf<>'' or j.matricula_busca<>'12345X' or j.nome<>'Matrícula 12345X' then raise exception 'Individual matricula wrong: %',to_jsonb(j);end if;
 -- Com CPF, a matrícula é ignorada.
 jid:=public.create_individual_consulta('{"cpf":"00000000191","matricula":"999"}','tjba_margem','tjba');
 select * into j from public.tjba_jobs where id=jid;
 if j.cpf<>'00000000191' or j.matricula_busca is not null or j.nome<>'CPF 00000000191' then raise exception 'Individual cpf wrong: %',to_jsonb(j);end if;
 -- Sem CPF e sem matrícula.
 begin perform public.create_individual_consulta('{"nome":"X"}','tjba_margem','tjba');raise exception 'Empty accepted';
 exception when invalid_parameter_value then if sqlerrm not like '%CPF ou a matrícula%' then raise;end if;end;
 begin perform public.create_individual_consulta(jsonb_build_object('matricula',repeat('1',31)),'tjba_margem','tjba');raise exception 'Long accepted';
 exception when invalid_parameter_value then null;end;
 -- Campanha de uma parte, misturando CPF e matrícula.
 cid:=public.create_consigx_campaign('Mista','[{"cpf":"00000000272"},{"matricula":"555","nome":"Ana"},{"matricula":"556"}]','saeb');
 if (select count(*) from public.tjba_jobs where lote_id=cid)<>3 then raise exception 'Mixed campaign count';end if;
 if (select nome from public.tjba_jobs where lote_id=cid and matricula_busca='555')<>'Ana' then raise exception 'Name kept';end if;
 begin perform public.create_consigx_campaign('Dup','[{"matricula":"555"},{"matricula":"5-55"}]','saeb');raise exception 'Dup matricula accepted';
 exception when raise_exception then if sqlerrm not like '%duplicados%' then raise;end if;end;
 -- Matrículas diferentes sem CPF não contam como duplicadas.
 begin perform public.create_consigx_campaign('Dup','[{"cpf":"00000000272"},{"cpf":"00000000272"}]','saeb');raise exception 'Dup cpf accepted';
 exception when raise_exception then if sqlerrm not like '%duplicados%' then raise;end if;end;
 -- Em partes: parte repetida não duplica matrículas.
 n:=public.save_consigx_campaign_batch(f.camp,'Partes','tjba',3,'[{"matricula":"700"},{"matricula":"701"}]');
 n:=public.save_consigx_campaign_batch(f.camp,'Partes','tjba',3,'[{"matricula":"700"},{"matricula":"701"}]');
 if n<>2 then raise exception 'Repeated part duplicated matriculas: %',n;end if;
 n:=public.save_consigx_campaign_batch(f.camp,'Partes','tjba',3,'[{"cpf":"00000000353"}]');
 n:=public.save_consigx_campaign_batch(f.camp,'Partes','tjba',3,'[]');
 if n<>3 or (select paused from public.tjba_lotes where id=f.camp) then raise exception 'Batch close wrong';end if;
 -- Painel mostra a matrícula pesquisada.
 if not exists(select 1 from jsonb_array_elements(public.painel_consultas_sync()->'rows') r where r->'dados'->>'matricula_busca'='12345X') then raise exception 'Painel without matricula_busca';end if;
end $$;
reset role;

-- CRM: nada com CPF vazio; o resultado do robô grava o CPF e o cliente aparece com o nome do portal.
do $$
declare f cm; jid uuid;
begin
 select * into f from cm;
 select id into jid from public.tjba_jobs where user_id=f.owner and matricula_busca='12345X';
 if exists(select 1 from public.crm_cadastros where user_id=f.owner and cpf='') then raise exception 'CRM got empty cpf';end if;
 update public.tjba_jobs set status='processando' where id=jid;
 update public.tjba_jobs set status='concluida',cpf='00000000434',nome='Maria Portal',matricula='12345X',situacao_atual='Ativo',emprestimo_disponivel=100,consultado_em=now() where id=jid;
 if (select nome from public.crm_cadastros where user_id=f.owner and cpf='00000000434') is distinct from 'Maria Portal' then raise exception 'CRM not synced after cpf found';end if;
 -- Matrícula sem CPF encontrada como "não encontrado" não vai ao CRM.
 update public.tjba_jobs set status='nao_encontrado',consultado_em=now() where user_id=f.owner and matricula_busca='556';
 -- CPF vazio sem matrícula é recusado pela tabela.
 begin update public.tjba_jobs set matricula_busca=null where id=(select id from public.tjba_jobs where user_id=f.owner and matricula_busca='556');raise exception 'Empty cpf without matricula accepted';
 exception when check_violation then null;end;
end $$;
rollback;
