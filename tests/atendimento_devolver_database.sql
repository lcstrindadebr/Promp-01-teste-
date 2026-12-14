-- Atendimento em Kanban: o pedido em atendimento volta para a fila sem atendente; só quem atende devolve;
-- respondido volta para a fila (reabrir); com a IA do boleto conversando no pedido, também não.
begin;
create temporary table ae as select gen_random_uuid() plat,gen_random_uuid() equipe,gen_random_uuid() semperm,gen_random_uuid() parc,gen_random_uuid() parcuser,null::uuid pedido;
grant select,update on ae to authenticated;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@ae.invalid' from ae,unnest(array[plat,equipe,semperm,parc,parcuser]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select plat,'admin','Plat',plat::text||'@ae.invalid' from ae
 union all select parc,'partner','Parc',parc::text||'@ae.invalid' from ae;
insert into apoiarcred_private.platform_admins(user_id) select plat from ae on conflict do nothing;
do $$ declare f ae; casa uuid; outra uuid; op uuid; op2 uuid; begin
 select * into f from ae;
 casa:=apoiarcred_private.user_tenant(f.plat);outra:=apoiarcred_private.user_tenant(f.parc);
 if casa is null then raise exception 'Equipe sem empresa';end if;
 -- Equivale ao que a migração faz para a empresa ApoiarCred já existente.
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key) values(casa,'atendimento.atender'),(casa,'boleto.solicitar'),(outra,'atendimento.atender'),(outra,'boleto.solicitar') on conflict do nothing;
 insert into apoiarcred_private.role_permissions(role_id,permission_key) select r.id,'boleto.solicitar' from apoiarcred_private.tenant_roles r where r.tenant_id=outra on conflict do nothing;
 select id into op from apoiarcred_private.tenant_roles where tenant_id=casa and code='leitura';
 select id into op2 from apoiarcred_private.tenant_roles where tenant_id=outra and code='leitura';
 insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email) values(casa,f.equipe,op,'Equipe','e@ae.invalid'),(casa,f.semperm,op,'Sem','s@ae.invalid'),(outra,f.parcuser,op2,'PU','pu@ae.invalid');
 insert into apoiarcred_private.member_overrides(tenant_id,user_id,permission_key,allow) values(casa,f.equipe,'atendimento.atender',true),(outra,f.parcuser,'atendimento.atender',true);
end $$;
set local role authenticated;
do $$ declare f ae; r public.pedidos; l jsonb; begin
 select * into f from ae;
 perform set_config('request.jwt.claim.sub',f.parc::text,true);
 r:=public.pedido_boleto_direto('digimais','52998224725','cartao_consignado','{"nome":"Maria Souza","convenio":"SIAPE","data_nascimento":"1970-05-01","telefone":"71999998888","email":"m@x.com",
  "cep":"40000-000","logradouro":"Rua A","numero":"10","bairro":"Centro","cidade":"Salvador","uf":"BA","valor_parcela":"412,90"}');
 update ae set pedido=r.id;
 -- Usuário do parceiro com a permissão dada por engano: não atende.
 perform set_config('request.jwt.claim.sub',f.parcuser::text,true);
 begin perform public.atendimento_listar();raise exception 'Parceiro viu a fila';exception when insufficient_privilege then null;end;
 -- Equipe sem a permissão: não atende.
 perform set_config('request.jwt.claim.sub',f.semperm::text,true);
 begin perform public.atendimento_listar();raise exception 'Equipe sem permissão viu a fila';exception when insufficient_privilege then null;end;
 -- Equipe com a permissão: vê o pedido do parceiro, assume, pede revisão e responde.
 perform set_config('request.jwt.claim.sub',f.equipe::text,true);
 l:=public.atendimento_listar();
 if not exists(select 1 from jsonb_array_elements(l) x where x->>'id'=r.id::text) then raise exception 'Equipe não viu o pedido do parceiro';end if;
 perform set_config('request.jwt.claim.sub',f.equipe::text,true);
 r:=public.atendimento_assumir(r.id);if r.atendente_id<>f.equipe or r.status<>'solicitado' then raise exception 'Não assumiu';end if;
 -- Quem não atende não devolve.
 perform set_config('request.jwt.claim.sub',f.parcuser::text,true);
 begin perform public.atendimento_devolver(r.id);raise exception 'Parceiro devolveu';exception when insufficient_privilege then null;end;
 -- Devolve: volta para a fila, sem atendente, e pode ser assumido de novo.
 perform set_config('request.jwt.claim.sub',f.equipe::text,true);
 r:=public.atendimento_devolver(r.id);
 if r.status<>'aguardando' or r.atendente_id is not null or r.assumido_em is not null then raise exception 'Não voltou para a fila: % %',r.status,r.atendente_id;end if;
 r:=public.atendimento_devolver(r.id);if r.status<>'aguardando' then raise exception 'Devolver na fila mudou o pedido';end if;
 r:=public.atendimento_assumir(r.id);if r.status<>'solicitado' then raise exception 'Não assumiu de novo';end if;
end $$;
-- Com a IA conversando no pedido, não devolve.
reset role;
insert into public.ia_boleto_conversas(pedido_id,situacao) select pedido,'em_andamento' from ae;
set local role authenticated;
do $$ declare f ae; r public.pedidos; begin
 select * into f from ae;
 perform set_config('request.jwt.claim.sub',f.equipe::text,true);
 begin perform public.atendimento_devolver(f.pedido);raise exception 'Devolveu com a IA conversando';exception when invalid_parameter_value then null;end;
end $$;
reset role;
update public.ia_boleto_conversas set situacao='encaminhar_humano' where pedido_id=(select pedido from ae);
set local role authenticated;
do $$ declare f ae; r public.pedidos; begin
 select * into f from ae;
 perform set_config('request.jwt.claim.sub',f.equipe::text,true);
 r:=public.atendimento_responder(f.pedido,'emitido','{}');
 r:=public.atendimento_devolver(f.pedido);
 if r.status<>'aguardando' or r.atendente_id is not null or r.respondido_em is not null then raise exception 'Respondido não voltou para a fila: %',r.status;end if;
 r:=public.atendimento_assumir(f.pedido);
 r:=public.atendimento_responder(f.pedido,'emitido','{}');
 if r.respondido_em is null then raise exception 'Reaberto não pôde ser respondido de novo';end if;
end $$;
rollback;
