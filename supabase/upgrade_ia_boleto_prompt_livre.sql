-- IA do boleto: o prompt é livre (sem tamanho mínimo); basta não estar vazio para ligar a IA.
-- Fornecedor, modelo e chave ficam na VPS (Administração › IA do boleto); aqui só o prompt e a operação.
do $$ declare f text; begin
 for f in select pg_get_functiondef(p.oid) from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='public' and p.proname in ('admin_ia_boleto_config','ia_boleto_proximo') loop
  if position('length(btrim(c.prompt))<20' in f)>0 then
   execute replace(f,'length(btrim(c.prompt))<20','btrim(c.prompt)=''''');
  end if;
 end loop;
end $$;
