-- ConsigX: um robô por login. A equipe define quantos robôs a promotora contratou; a promotora cadastra os
-- logins (até esse número) com os convênios de cada um; a fila usa um login livre que atende o convênio.
begin;
create temporary table cl as select gen_random_uuid() dono,gen_random_uuid() adm,null::uuid t,null::uuid a,null::uuid b;
grant select on cl to authenticated;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@cl.invalid' from cl,unnest(array[dono,adm]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email,shared_quota,shared_daily_limit)
 select dono,'partner','Promotora CL',dono::text||'@cl.invalid',true,1000 from cl
 union all select adm,'admin','Equipe',adm::text||'@cl.invalid',true,null from cl;
update cl set t=apoiarcred_private.user_tenant(dono);
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
 select cl.t,p.key from cl cross join apoiarcred_private.permissions p where p.service='tjba_margem' on conflict do nothing;
grant select,update on cl to authenticated;

set local role authenticated;
do $$
declare f cl; r jsonb;
begin
 select * into f from cl;
 -- Equipe libera TJBA, SAEB e SUPREV e contrata 2 robôs.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 begin perform public.admin_promotora_margem(f.t,'{"convenios":["tjba"],"consigx_robos":21}');raise exception '21 robôs aceitos';
 exception when invalid_parameter_value then null;end;
 r:=public.admin_promotora_margem(f.t,'{"convenios":["tjba","saeb","suprev"]}');
 if (r->>'consigx_robos')::int<>0 then raise exception 'Promotora nova já veio com robôs: %',r;end if;

 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.consigx_logins();
 if (r->>'contratados')::int<>0 or r->'logins'<>'[]'::jsonb or not (r->>'pode_editar')::boolean or jsonb_array_length(r->'convenios')<>3 or r->'convenios'->0->>'uf' is distinct from 'BA'
 then raise exception 'Estado inicial errado: %',r;end if;
 -- Sem robô contratado, não cadastra login.
 begin perform public.consigx_logins('{"acao":"salvar","apelido":"Governo da Bahia","usuario":"gov","senha":"s1","convenios":["tjba"]}');
  raise exception 'Login sem robô contratado';
 exception when insufficient_privilege then if sqlerrm not like '%Fale com a ApoiarCred%' then raise;end if;end;
 -- Parceiro não contrata robô para si.
 begin perform public.admin_promotora_margem(f.t,'{"convenios":["tjba"],"consigx_robos":5}');raise exception 'Parceiro contratou robô';
 exception when insufficient_privilege then null;end;

 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 r:=public.admin_promotora_margem(f.t,'{"convenios":["tjba","saeb","suprev"],"consigx_robos":2}');
 if (r->>'consigx_robos')::int<>2 then raise exception 'Robôs não gravados: %',r;end if;

 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 begin perform public.consigx_logins('{"acao":"salvar","apelido":"X","usuario":"gov","senha":"s1","convenios":["dpeba"]}');raise exception 'Convênio não liberado aceito';
 exception when invalid_parameter_value then if sqlerrm not like '%dpeba não está liberado%' then raise;end if;end;
 begin perform public.consigx_logins('{"acao":"salvar","apelido":"X","usuario":"gov","convenios":["tjba"]}');raise exception 'Login sem senha';
 exception when invalid_parameter_value then null;end;
 begin perform public.consigx_logins('{"acao":"salvar","apelido":"X","usuario":"gov","senha":"s1","convenios":[]}');raise exception 'Login sem convênio';
 exception when invalid_parameter_value then null;end;
 r:=public.consigx_logins('{"acao":"salvar","apelido":" Governo  da Bahia ","usuario":"gov","senha":"s1","convenios":["tjba","saeb"]}');
 r:=public.consigx_logins('{"acao":"salvar","apelido":"Previdência","usuario":"prev","senha":"s2","convenios":["suprev"]}');
 if jsonb_array_length(r->'logins')<>2 or r->'logins'->0->>'apelido'<>'Governo da Bahia' or r->'logins'->0 ? 'senha'
  or not (r->'logins'->1->>'no_contrato')::boolean
  or exists(select 1 from jsonb_array_elements(r->'convenios') c where not (c->>'atendido')::boolean)
 then raise exception 'Logins errados: %',r;end if;
 update cl set a=(r->'logins'->0->>'id')::uuid,b=(r->'logins'->1->>'id')::uuid;
 begin perform public.consigx_logins('{"acao":"salvar","apelido":"Outro","usuario":"outro","senha":"s3","convenios":["tjba"]}');raise exception 'Terceiro login com 2 robôs';
 exception when insufficient_privilege then null;end;
 begin perform public.consigx_logins(jsonb_build_object('acao','salvar','id',(r->'logins'->1->>'id'),'apelido','P','usuario','GOV','senha','x','convenios',jsonb_build_array('suprev')));
  raise exception 'Usuário repetido aceito';
 exception when unique_violation then null;end;
 -- Três consultas: duas no TJBA e uma no SUPREV.
 perform public.create_individual_consulta('{"cpf":"00000000191"}','tjba_margem','tjba');
 perform public.create_individual_consulta('{"cpf":"00000000272"}','tjba_margem','tjba');
 perform public.create_individual_consulta('{"cpf":"00000000353"}','tjba_margem','suprev');
end $$;
reset role;

do $$
declare f cl; j public.tjba_jobs; got int; c jsonb;
begin
 select * into f from cl;
 update public.consigx_horarios set abre='00:00',fecha='23:59:59.999';
 -- O primeiro robô pega o TJBA com o login do Governo; o segundo, o SUPREV com o login da Previdência.
 -- (Os lotes nascem no mesmo instante, então a ordem entre TJBA e SUPREV pode variar.)
 perform public.claim_tjba_job_for_robot(1);
 perform public.claim_tjba_job_for_robot(2);
 if (select count(*) from public.tjba_jobs where tenant_id=f.t and status='processando')<>2
  or not exists(select 1 from public.tjba_jobs where tenant_id=f.t and status='processando' and convenio='tjba' and login_id=f.a)
  or not exists(select 1 from public.tjba_jobs where tenant_id=f.t and status='processando' and convenio='suprev' and login_id=f.b)
 then raise exception 'Reservas erradas';end if;
 select * into j from public.tjba_jobs where tenant_id=f.t and status='processando' and convenio='suprev';
 -- O login do Governo consulta um CPF por vez: o segundo TJBA espera.
 select count(*) into got from public.claim_tjba_job_for_robot(3);
 if got<>0 then raise exception 'Login usado duas vezes ao mesmo tempo';end if;
 -- O robô recebe a senha do login da consulta.
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 c:=public.get_consigx_job_credentials(j.id);
 if c->>'username'<>'prev' or c->>'password'<>'s2' then raise exception 'Credencial errada: %',c;end if;
 perform set_config('request.jwt.claims','',true);
 begin perform public.get_consigx_job_credentials(j.id);raise exception 'Senha sem ser o robô';
 exception when insufficient_privilege then null;end;
 update public.tjba_jobs set status='concluida' where tenant_id=f.t and status='processando';
end $$;

set local role authenticated;
do $$
declare f cl; r jsonb;
begin
 select * into f from cl;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 -- Troca o usuário sem a senha: recusa; troca só o nome e os convênios: mantém a senha.
 begin perform public.consigx_logins(jsonb_build_object('acao','salvar','id',f.a,'apelido','Gov','usuario','novo','convenios',jsonb_build_array('tjba')));
  raise exception 'Trocou usuário sem senha';
 exception when invalid_parameter_value then null;end;
 r:=public.consigx_logins(jsonb_build_object('acao','salvar','id',f.a,'apelido','Gov BA','usuario','gov','convenios',jsonb_build_array('tjba','saeb','suprev')));
 if r->'logins'->0->'convenios'<>'["saeb","suprev","tjba"]'::jsonb then raise exception 'Convênios não salvos: %',r->'logins'->0;end if;
 -- A equipe reduz para 1 robô: só o login mais antigo vale.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 r:=public.admin_promotora_margem(f.t,'{"convenios":["tjba","saeb","suprev"],"consigx_robos":1}');
 if jsonb_array_length(r->'consigx_logins')<>2 then raise exception 'Equipe não vê os logins: %',r;end if;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.consigx_logins();
 if (r->'logins'->1->>'no_contrato')::boolean or not (r->'logins'->0->>'no_contrato')::boolean then raise exception 'Contrato errado: %',r;end if;
 r:=public.consigx_logins(jsonb_build_object('acao','remover','id',f.b));
 if jsonb_array_length(r->'logins')<>1 then raise exception 'Remoção falhou';end if;
end $$;
reset role;
do $$
declare f cl; j public.tjba_jobs;
begin
 select * into f from cl;
 select * into j from public.claim_tjba_job_for_robot(4);
 if j.login_id is distinct from f.a then raise exception 'Fila não usou o login restante: %',j.login_id;end if;
 -- Login em uso não é removido; o segredo sai junto com o login.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 begin perform public.consigx_logins(jsonb_build_object('acao','remover','id',f.a));raise exception 'Removeu login em uso';
 exception when invalid_parameter_value then null;end;
 if exists(select 1 from apoiarcred_private.tenant_audit where tenant_id=f.t and details::text like '%s1%') then raise exception 'Senha na auditoria';end if;
 if (select count(*) from vault.secrets where name like 'apoiarcred-consigx-%')<>1 then raise exception 'Segredo do login removido ficou';end if;
end $$;
reset role;
-- Convênios fora do catálogo (ex.: prefeituras): estado + nome no robô; a fila só usa os do catálogo.
set local role authenticated;
do $$
declare f cl; r jsonb;
begin
 select * into f from cl;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_promotora_margem(f.t,'{"convenios":["tjba","saeb","suprev"],"consigx_robos":2}');
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 r:=public.consigx_logins(jsonb_build_object('acao','salvar','apelido','Prefeituras','usuario','pref','senha','p1','convenios','[]'::jsonb,
  'convenios_outros',jsonb_build_array(jsonb_build_object('uf','ba','nome','  Prefeitura de   Salvador '),jsonb_build_object('uf','BA','nome','prefeitura de salvador'),jsonb_build_object('uf','BA','nome','Prefeitura de Feira de Santana'))));
 if (select l->'convenios_outros' from jsonb_array_elements(r->'logins') l where l->>'usuario'='pref')
  <>'[{"uf":"BA","nome":"Prefeitura de Feira de Santana"},{"uf":"BA","nome":"Prefeitura de Salvador"}]'::jsonb then raise exception 'Outros convênios errados: %',r;end if;
 begin perform public.consigx_logins(jsonb_build_object('acao','salvar','apelido','X','usuario','x2','senha','p','convenios','[]'::jsonb,'convenios_outros','[]'::jsonb));
  raise exception 'Robô sem convênio';exception when invalid_parameter_value then null;end;
 begin perform public.consigx_logins(jsonb_build_object('acao','salvar','apelido','X','usuario','x3','senha','p','convenios','[]'::jsonb,'convenios_outros',jsonb_build_array(jsonb_build_object('uf','ZZ','nome','Algo'))));
  raise exception 'Estado inválido aceito';exception when invalid_parameter_value then null;end;
end $$;
rollback;
