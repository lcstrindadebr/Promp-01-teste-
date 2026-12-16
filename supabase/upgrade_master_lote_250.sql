-- Master: limite de 100 para 250 clientes por lote e 250 pedidos de saldo por dia na promotora.
-- Seguro para rodar de novo.
begin;

update apoiarcred_private.permissions set description='Lote de pedidos de saldo ao Master (até 250 por lote e por dia)'
 where key='consulta.master.campanha';

alter table public.pedido_lotes drop constraint if exists pedido_lotes_total_check;
alter table public.pedido_lotes add constraint pedido_lotes_total_check check(total between 1 and 250);

do $$
declare f text; d text;
begin
 foreach f in array array[
  'public.pedido_saldo_master(text,text,text,numeric,text,text)',
  'public.pedido_lote_master(text,jsonb)',
  'public.pedido_lotes_listar()'] loop
  d:=pg_get_functiondef(f::regprocedure);
  d:=replace(d,'master_usados_hoje(company)>=100','master_usados_hoje(company)>=250');
  d:=replace(d,'até 100 consultas por dia','até 250 consultas por dia');
  d:=replace(d,'até 100 clientes','até 250 clientes');
  d:=replace(d,'n>100 then','n>250 then');
  d:=replace(d,'usados+n>100','usados+n>250');
  d:=replace(d,'greatest(0,100-usados)','greatest(0,250-usados)');
  d:=replace(d,'''restantes_hoje'',100-usados-n','''restantes_hoje'',250-usados-n');
  d:=replace(d,'''limite_dia'',100','''limite_dia'',250');
  if d ~ '(>=?100\y|100-usados|''limite_dia'',100\y|até 100 )' then
   raise exception 'Limite de 100 ainda presente em %', f;
  end if;
  execute d;
 end loop;
end $$;

commit;
