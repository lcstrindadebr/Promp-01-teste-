-- Atendimento pela equipe ApoiarCred: usuário da empresa ApoiarCred com a permissão atendimento.atender vê e
-- responde a fila; sem a permissão, não; usuário de parceiro nunca, mesmo com a permissão dada por engano.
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
 r:=public.atendimento_assumir(r.id);if r.atendente_id<>f.equipe then raise exception 'Não assumiu';end if;
 r:=public.atendimento_pedir_revisao(r.id,null);
 r:=public.atendimento_responder(r.id,'emitido','{}');if r.status<>'emitido' then raise exception 'Não respondeu: %',r.status;end if;
 if not 'atendimento.atender' in (select jsonb_array_elements_text(public.tenant_context()->'permissions')) then raise exception 'Painel não recebe a permissão';end if;
end $$;
rollback;
