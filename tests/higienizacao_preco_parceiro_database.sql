-- Parceiros: a equipe define se a Higienização é cobrada da promotora e o preço por CPF (admin_promotora_modulos).
begin;
create temporary table hq as select gen_random_uuid() dono,gen_random_uuid() adm,null::uuid t;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@hq.invalid' from hq,unnest(array[dono,adm]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email,shared_quota,shared_daily_limit)
 select dono,'partner','Promotora HQ',dono::text||'@hq.invalid',true,100 from hq
 union all select adm,'admin','Equipe',adm::text||'@hq.invalid',true,null from hq;
update hq set t=apoiarcred_private.user_tenant(dono);
update apoiarcred_private.cobranca_precos set preco=1 where provedor='higienizacao';
update apoiarcred_private.higienizacao_config set ativo=true where id;
do $$
declare f hq; r jsonb; i jsonb; base jsonb='{"saque":false,"simuladores":[],"higienizacao":true}'; g jsonb;
begin
 select * into f from hq;
 -- Parceiro não define o próprio preço.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 begin perform public.admin_promotora_modulos(f.t,base||'{"hig_cobranca":{"cobrar":false,"preco":null}}');raise exception 'Parceiro mudou a cobrança';
 exception when insufficient_privilege then null;end;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 -- Leitura sem nada salvo: segue a empresa (não cobrada) e o preço padrão.
 r:=public.admin_promotora_modulos(f.t)->'hig_cobranca';
 if r->'cobrar'<>'null' or r->'preco'<>'null' or (r->>'cobrar_empresa')::boolean or (r->>'preco_padrao')::numeric<>1 then raise exception 'Leitura inicial: %',r;end if;
 -- Valores inválidos.
 begin perform public.admin_promotora_modulos(f.t,base||'{"hig_cobranca":{"cobrar":"sim","preco":null}}');raise exception 'Aceitou cobrar inválido';
 exception when invalid_parameter_value then null;end;
 begin perform public.admin_promotora_modulos(f.t,base||'{"hig_cobranca":{"cobrar":true,"preco":0}}');raise exception 'Aceitou preço zero';
 exception when invalid_parameter_value then null;end;
 begin perform public.admin_promotora_modulos(f.t,base||'{"hig_cobranca":{"cobrar":true,"preco":"1"}}');raise exception 'Aceitou preço texto';
 exception when invalid_parameter_value then null;end;
 -- Cobra a promotora a R$ 0,35 por CPF.
 r:=public.admin_promotora_modulos(f.t,base||'{"hig_cobranca":{"cobrar":true,"preco":0.345}}')->'hig_cobranca';
 if not (r->>'cobrar')::boolean or (r->>'preco')::numeric<>0.35 then raise exception 'Não salvou: %',r;end if;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 i:=public.higienizacao_info();
 if not (i->>'cobrar')::boolean or (i->>'preco')::numeric<>0.35 then raise exception 'Info: %',i;end if;
 i:=public.higienizacao_previa(array['00000000191','11144477735']);
 if not (i->>'cobrar')::boolean or (i->>'custo')::numeric<>0.70 then raise exception 'Prévia: %',i;end if;
 i:=public.creditos_resumo();
 if (select (c->>'preco')::numeric from jsonb_array_elements(i->'carteiras') c where c->>'provedor'='higienizacao')<>0.35 then raise exception 'Créditos: %',i;end if;
 if (select (c->>'preco')::numeric from jsonb_array_elements(i->'carteiras') c where c->>'provedor'='digimais')
   <>(select p.preco from apoiarcred_private.cobranca_precos p where p.provedor='digimais') then raise exception 'Mudou o preço do Digi+: %',i;end if;
 g:=public.cobranca_compra_iniciar(f.dono,'higienizacao',100,'52998224725');
 if (g->>'valor')::numeric<>35 then raise exception 'Pix com preço errado: %',g;end if;
 -- Sem cobrar a higienização, mesmo com a empresa cobrada em Cobrança.
 update apoiarcred_private.cobranca_tenants set cobrar=true where tenant_id=f.t;
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 r:=public.admin_promotora_modulos(f.t,base||'{"hig_cobranca":{"cobrar":false,"preco":null}}')->'hig_cobranca';
 if (r->>'cobrar')::boolean or not (r->>'cobrar_empresa')::boolean then raise exception 'Leitura: %',r;end if;
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 i:=public.higienizacao_info();
 if (i->>'cobrar')::boolean or (i->>'preco')::numeric<>1 then raise exception 'Não cobrar: %',i;end if;
 -- Volta a seguir a empresa: cobrada, preço padrão. Sem a chave, nada muda.
 perform set_config('request.jwt.claim.sub',f.adm::text,true);
 perform public.admin_promotora_modulos(f.t,base||'{"hig_cobranca":{"cobrar":null,"preco":null}}');
 perform public.admin_promotora_modulos(f.t,base);
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 i:=public.higienizacao_info();
 if not (i->>'cobrar')::boolean or (i->>'preco')::numeric<>1 then raise exception 'Seguir a empresa: %',i;end if;
end $$;
rollback;
