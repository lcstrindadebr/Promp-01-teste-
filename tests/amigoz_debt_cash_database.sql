-- Amigoz com as tabelas uniformes: limite = base ÷ coeficiente, saque = 70% do limite que sobra após a
-- quitação, sem IOF estimado (só o informado pela instituição). Sem alterações persistentes.
begin;
insert into public.banco_tabelas(banco,uf,convenio,produto,nome,taxa,coeficiente)
 select 'amigoz',c.uf,'amigoz_23',x.produto,x.nome,x.taxa,x.coef from (select uf from public.crm_catalogo_importacao where codigo='amigoz_23' limit 1) c,
 (values ('cartao_beneficio_saque','Tabela 3%',3::numeric,0.04::numeric),('cartao_consignado_saque','Tabela 4,5%',4.5,0.05)) x(produto,nome,taxa,coef);
do $$
declare cfg jsonb; rows jsonb; row jsonb;
begin
 select config into cfg from public.amigoz_model_versions order by id desc limit 1;
 -- Nenhum limite cobre R$ 11.131,31 (8.013,25 e 6.410,60).
 rows=apoiarcred_private.amigoz_coefficient_calculate(320.53,11131.31,cfg,'amigoz_23');
 if jsonb_array_length(rows)<>2 then raise exception 'Both tables must execute';end if;
 for row in select value from jsonb_array_elements(rows) loop
  if (row->>'troco')::numeric<>0 or row->>'situacao'<>'limite_insuficiente' or (row->>'saque_liberado')::boolean then raise exception 'Insufficient limit produced cash: %',row;end if;
 end loop;
 rows=apoiarcred_private.amigoz_coefficient_calculate(200,200,cfg,'amigoz_23');
 if (rows->0->>'limite')::numeric<>5000 or (rows->0->>'troco')::numeric<>3360 or (rows->1->>'troco')::numeric<>2660
  or rows->0->>'produto'<>'cartao_beneficio_saque' or (rows->0->>'coeficiente')::numeric<>0.04 then raise exception 'Residual calculation wrong: %',rows;end if;
 -- Base 200 ÷ 0,04 = limite de R$ 5.000. Dívida igual: elegível sem troco.
 row=apoiarcred_private.amigoz_coefficient_calculate(200,5000,cfg,'amigoz_23')->0;
 if row->>'situacao'<>'pre_aprovada_sem_troco' or (row->>'troco')::numeric<>0 then raise exception 'Equal debt';end if;
 row=apoiarcred_private.amigoz_coefficient_calculate(200,4600,cfg,'amigoz_23')->0;
 if (row->>'saque_bruto')::numeric<>280 or row->>'situacao'<>'pre_aprovada_sem_troco' or (row->>'troco')::numeric<>0 then raise exception 'Below minimum';end if;
 row=apoiarcred_private.amigoz_coefficient_calculate(200,4550,cfg,'amigoz_23')->0;
 if (row->>'saque_bruto')::numeric<>315 or (row->>'troco')::numeric<>315 or row->>'situacao'<>'pre_aprovada_com_troco' then raise exception 'Minimum boundary';end if;
 row=apoiarcred_private.amigoz_coefficient_calculate(200,null,cfg,'amigoz_23')->0;
 if row->>'troco' is not null or row->>'situacao'<>'quitacao_pendente' then raise exception 'Missing debt';end if;
 row=apoiarcred_private.amigoz_coefficient_calculate(200,0,cfg,'amigoz_23')->0;
 if (row->>'troco')::numeric<>3500 or (row->>'iof_saque')::numeric<>0 then raise exception 'Zero debt';end if;
 row=apoiarcred_private.amigoz_coefficient_calculate(200,200,cfg,'amigoz_23','{"3":100}'::jsonb)->0;
 if (row->>'troco')::numeric<>3260 then raise exception 'Bank IOF precedence';end if;
 -- Convênio sem tabelas: nada a simular.
 if jsonb_array_length(apoiarcred_private.amigoz_coefficient_calculate(200,200,cfg,'amigoz_33'))<>0 then raise exception 'Tables leaked to another agreement';end if;
end $$;
rollback;
