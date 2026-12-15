-- Bancos próprios livres (15/12): o parceiro cadastra o próprio banco mesmo que a ApoiarCred já ofereça um
-- banco com o mesmo nome (liberado ou não). Só não pode repetir o nome de um banco da própria empresa.
-- Na lista, o banco do parceiro aparece com "(da empresa)", então os dois não se confundem.
-- Depende de upgrade_banco_nome_parceiro.sql. Seguro para reexecutar.
do $patch$
declare def text;
 old text=$o$
 if exists(select 1 from public.simuladores s where s.tenant_id is null and lower(s.nome)=lower(v_nome)
   and apoiarcred_private.simulador_do_usuario(uid,s.codigo)) then
  raise exception using errcode='23505',message='A ApoiarCred já oferece este banco para você: escolha-o na lista de bancos.';end if;$o$;
begin
 def:=pg_get_functiondef('public.tenant_banco_salvar(text,text,boolean)'::regprocedure);
 if position('A ApoiarCred já oferece' in def)=0 then return;end if;
 if position(old in def)=0 then raise exception 'tenant_banco_salvar mudou; revise o patch.';end if;
 execute replace(def,old,'');
end $patch$;
