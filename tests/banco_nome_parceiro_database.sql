-- Nome de banco próprio: um banco da ApoiarCred que o parceiro não vê não bloqueia o nome;
-- nem um que o usuário vê (o banco próprio aparece como "(da empresa)").
begin;
create temporary table bn as select gen_random_uuid() parceiro,gen_random_uuid() equipe;
insert into auth.users(id,aud,role,email) select x,'authenticated','authenticated',x::text||'@bn.invalid' from bn,unnest(array[parceiro,equipe]) x;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select parceiro,'partner','P',parceiro::text||'@bn.invalid' from bn;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select equipe,'admin','E',equipe::text||'@bn.invalid' from bn;
insert into public.simuladores(codigo,nome,banco,tipo,ativo,consultas_digimais,ordem) values('global_bn','Banco Global BN','Banco Global BN','coeficiente',true,false,1);
do $$ declare f bn; code text; begin
 select * into f from bn;
 perform set_config('request.jwt.claim.sub',f.parceiro::text,true);
 if apoiarcred_private.simulador_do_usuario(f.parceiro,'global_bn') then raise exception 'parceiro não deveria ver o banco global';end if;
 code:=public.tenant_banco_salvar(null,'banco global bn');
 if not exists(select 1 from public.simuladores where codigo=code and tenant_id=apoiarcred_private.user_tenant(f.parceiro)) then raise exception 'banco próprio não criado';end if;
 begin perform public.tenant_banco_salvar(null,'Banco Global BN');raise exception 'aceitou nome repetido na empresa';
 exception when unique_violation then if sqlerrm<>'Já existe um banco com este nome.' then raise;end if;end;
 -- Mesmo vendo o banco da ApoiarCred, a empresa cadastra o próprio com o mesmo nome.
 perform set_config('request.jwt.claim.sub',f.equipe::text,true);
 if apoiarcred_private.user_tenant(f.equipe) is not null then
  code:=public.tenant_banco_salvar(null,'Banco Global BN');
  if not exists(select 1 from public.simuladores where codigo=code and tenant_id=apoiarcred_private.user_tenant(f.equipe)) then raise exception 'não criou o próprio com nome do global';end if;
 end if;
end $$;
rollback;
