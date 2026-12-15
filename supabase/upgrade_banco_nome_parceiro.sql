-- Bancos próprios: o nome só não pode repetir um banco da empresa ou um banco da ApoiarCred
-- que a empresa já vê na lista (15/12). Antes, um banco da ApoiarCred não liberado (ex.: Amigoz)
-- impedia o parceiro de criar o seu, com "Já existe um banco com este nome." e a lista vazia.
-- Seguro para reexecutar.
do $patch$
declare def text;
 old text=$o$ if exists(select 1 from public.simuladores s where (s.tenant_id=company or s.tenant_id is null) and lower(s.nome)=lower(v_nome)
   and s.codigo is distinct from p_codigo) then
  raise exception using errcode='23505',message='Já existe um banco com este nome.';end if;$o$;
 new text=$n$ if exists(select 1 from public.simuladores s where s.tenant_id=company and lower(s.nome)=lower(v_nome)
   and s.codigo is distinct from p_codigo) then
  raise exception using errcode='23505',message='Já existe um banco com este nome.';end if;
 if exists(select 1 from public.simuladores s where s.tenant_id is null and lower(s.nome)=lower(v_nome)
   and apoiarcred_private.simulador_do_usuario(uid,s.codigo)) then
  raise exception using errcode='23505',message='A ApoiarCred já oferece este banco para você: escolha-o na lista de bancos.';end if;$n$;
begin
 def:=pg_get_functiondef('public.tenant_banco_salvar(text,text,boolean)'::regprocedure);
 if position('simulador_do_usuario(uid,s.codigo)' in def)>0 then return;end if;
 if position(old in def)=0 then raise exception 'tenant_banco_salvar mudou; revise o patch.';end if;
 execute replace(def,old,new);
end $patch$;
