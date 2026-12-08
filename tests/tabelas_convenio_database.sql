-- Tabelas por banco e convênio: tabelas próprias do convênio substituem as gerais, importação em lote,
-- exclusão, validação, só a equipe altera; convênios conhecidos do cliente para liberar a simulação.
begin;
-- O simulador por tabela continua existindo; a AKI foi desligada em produção (agora é consulta por API).
update public.simuladores set ativo=true where codigo='aki_siape';
create temporary table tc as select gen_random_uuid() owner,gen_random_uuid() adm,gen_random_uuid() other;
grant select on tc to authenticated;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@tc.invalid' from tc,unnest(array[owner,adm,other]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select owner,'partner','P',owner::text||'@tc.invalid' from tc
 union all select adm,'admin','Equipe',adm::text||'@tc.invalid' from tc
 union all select other,'partner','O',other::text||'@tc.invalid' from tc;
-- Fase 1b: as promotoras de teste têm o Saque complementar, os simuladores e a API Amigoz da ApoiarCred.
insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
 select m.tenant_id,p.key from apoiarcred_private.tenant_members m cross join apoiarcred_private.permissions p
 where m.user_id in (select owner from tc union select other from tc) and (p.key='modulo.saque' or p.key like 'simulador.%')
 on conflict do nothing;
insert into apoiarcred_private.tenant_provedor_api(tenant_id,provedor_id,credencial,configurado,teste_ok)
 select m.tenant_id,'amigoz','apoiarcred',true,true from apoiarcred_private.tenant_members m
 where m.user_id in (select owner from tc union select other from tc) on conflict do nothing;
-- Um cliente do dono com convênio no CRM; outro cliente sem convênio.
insert into public.crm_cadastros(user_id,cpf,nome,ultima_atividade) select owner,'00000000191','Cliente',now() from tc;
insert into public.crm_vinculos(user_id,cpf,uf,convenio,matricula,fonte,confirmado_em)
 select owner,'00000000191','BR','amigoz_13','123','teste',now() from tc;

set local role authenticated;
do $$
declare f tc; r jsonb; one jsonb:='[{"codigo":"900","nome":"SIAPE própria","produto":"cartao_credito","coeficiente":"0,05"}]';
begin
 select * into f from tc;
 -- Convênios do cliente: só os que a pessoa vê.
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 r:=public.convenios_clientes(array['000.000.001-91','00000000272']);
 if r<>'{"00000000191":["amigoz_13"]}'::jsonb then raise exception 'Convênios errados: %',r;end if;
 perform set_config('request.jwt.claim.sub',f.other::text,true);
 if public.convenios_clientes(array['00000000191'])<>'{}'::jsonb then raise exception 'Outra conta viu convênio';end if;
 -- Parceiro não altera tabelas.
 begin perform public.admin_simulador_tabelas_salvar('aki_siape','amigoz_13','[]');raise exception 'Parceiro alterou tabelas';
 exception when insufficient_privilege then null;end;

 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 -- Validações.
 begin perform public.admin_simulador_tabelas_salvar('aki_siape','amigoz_13','[{"codigo":"1","nome":"x","produto":"cartao_credito","coeficiente":2}]');
  raise exception 'Coeficiente 2 aceito';
 exception when raise_exception then if sqlerrm not like 'Tabela 1:%' then raise;end if;end;
 begin perform public.admin_simulador_tabelas_salvar('aki_siape','amigoz_13','[{"codigo":"1","nome":"x","produto":"cartao_credito","coeficiente":0.04},{"codigo":"1","nome":"y","produto":"cartao_credito","coeficiente":0.04}]');
  raise exception 'Código repetido aceito';
 exception when raise_exception then if sqlerrm not like '%repetidos%' then raise;end if;end;
 begin perform public.admin_simulador_tabelas_salvar('aki_siape','nao_existe','[]');raise exception 'Convênio inexistente aceito';
 exception when raise_exception then if sqlerrm not like 'Convênio fora do catálogo%' then raise;end if;end;
 begin perform public.admin_simulador_tabelas_salvar('amigoz','amigoz_13','[]');raise exception 'Amigoz aceito';
 exception when raise_exception then if sqlerrm not like '%não usa tabelas de coeficiente%' then raise;end if;end;
 -- Coeficiente com vírgula não é número: recusado.
 begin perform public.admin_simulador_tabelas_salvar('aki_siape','amigoz_13',one);raise exception 'Vírgula aceita';
 exception when raise_exception then if sqlerrm not like 'Tabela 1:%' then raise;end if;end;
 -- Tabela própria do SIAPE.
 r:=public.admin_simulador_tabelas_salvar('aki_siape','amigoz_13','[{"codigo":"900","nome":"SIAPE própria","produto":"cartao_credito","coeficiente":0.05}]');
 if (select count(*) from jsonb_array_elements(r->'tabelas') x where x->>'convenio'='amigoz_13')<>1 then raise exception 'Config sem a tabela do convênio: %',r;end if;

 -- O SIAPE passa a usar só a tabela dele; sem tabela de benefício própria, não há benefício.
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 r:=public.simular_coeficientes('aki_siape','cartao_credito',300,0,0,null,'amigoz_13');
 if jsonb_array_length(r->'tabelas')<>1 or (r->'tabelas'->0->>'bruto')::numeric<>6000 or r->>'convenio_tabelas'<>'amigoz_13' then raise exception 'Tabela própria não usada: %',r;end if;

 -- Banco liberado num convênio novo ao receber tabelas dele.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 if apoiarcred_private.simulador_liberado('aki_siape',false,'tjba') then raise exception 'AKI já estava no TJBA';end if;
 perform public.admin_simulador_tabelas_salvar('aki_siape','tjba','[{"codigo":"1","nome":"TJ","produto":"cartao_beneficio","coeficiente":0.04,"ativa":true}]');
 if not apoiarcred_private.simulador_liberado('aki_siape',false,'tjba') then raise exception 'AKI não liberada no TJBA';end if;

 -- Excluir as tabelas do SIAPE volta às gerais.
 perform public.admin_simulador_tabelas_salvar('aki_siape','amigoz_13','[]');
 perform set_config('request.jwt.claim.sub',f.owner::text,true);
 r:=public.simular_coeficientes('aki_siape','cartao_credito',300,0,0,null,'amigoz_13');
 if jsonb_array_length(r->'tabelas')<>6 or r->>'convenio_tabelas'<>'' then raise exception 'Não voltou às gerais: %',r;end if;
end $$;
reset role;
rollback;
