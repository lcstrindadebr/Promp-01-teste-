-- Parceiros: a equipe libera e bloqueia a Higienização de dados por promotora (admin_promotora_modulos).
begin;
create temporary table hp as select gen_random_uuid() dono,gen_random_uuid() adm,null::uuid t;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@hp.invalid' from hp,unnest(array[dono,adm]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email,shared_quota,shared_daily_limit)
 select dono,'partner','Promotora HP',dono::text||'@hp.invalid',true,100 from hp
 union all select adm,'admin','Equipe',adm::text||'@hp.invalid',true,null from hp;
update hp set t=apoiarcred_private.user_tenant(dono);
do $$
declare f hp; r jsonb;
begin
 select * into f from hp;
 -- Parceiro não mexe na própria liberação.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 begin perform public.admin_promotora_modulos(f.t,'{"saque":false,"simuladores":[],"higienizacao":true}');raise exception 'Parceiro liberou';
 exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 begin perform public.admin_promotora_modulos(f.t,'{"saque":false,"simuladores":[],"higienizacao":"sim"}');raise exception 'Aceitou valor inválido';
 exception when invalid_parameter_value then null;end;
 -- Libera: a promotora passa a ter a permissão (o dono, administrador da empresa, consulta).
 r:=public.admin_promotora_modulos(f.t,'{"saque":false,"simuladores":[],"higienizacao":true}');
 if not (r->>'higienizacao')::boolean or not apoiarcred_private.has_permission(f.dono,'higienizacao.consultar') then raise exception 'Não liberou: %',r;end if;
 -- Sem a chave (painel antigo): fica como está.
 r:=public.admin_promotora_modulos(f.t,'{"saque":false,"simuladores":[]}');
 if not (r->>'higienizacao')::boolean then raise exception 'Painel antigo bloqueou';end if;
 -- Bloqueia: o módulo some e a consulta é recusada.
 r:=public.admin_promotora_modulos(f.t,'{"saque":false,"simuladores":[],"higienizacao":false}');
 if (r->>'higienizacao')::boolean or apoiarcred_private.has_permission(f.dono,'higienizacao.consultar') then raise exception 'Não bloqueou: %',r;end if;
 if (public.admin_promotora_modulos(f.t)->>'higienizacao')::boolean then raise exception 'Leitura errada';end if;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 if (public.higienizacao_info()->>'pode')::boolean then raise exception 'Módulo continua liberado';end if;
 begin perform public.higienizacao_solicitar('00000000191');raise exception 'Consultou bloqueado';
 exception when insufficient_privilege then null;end;
end $$;
rollback;
