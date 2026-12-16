-- Consulta em lote por módulo: lote do Master (250 por lote e por dia, somando os individuais) e
-- AKI Capital como consulta por API ainda indisponível (não simulador).
begin;
create temporary table lm as select gen_random_uuid() dono,gen_random_uuid() colega,gen_random_uuid() outro;
grant select on lm to authenticated;
insert into auth.users(id,aud,role,email) select u,'authenticated','authenticated',u::text||'@lm.invalid' from lm,unnest(array[dono,colega,outro]) u;
insert into apoiarcred_private.user_profiles(user_id,role,name,email)
 select u,'partner','P',u::text||'@lm.invalid' from lm,unnest(array[dono,colega,outro]) u;
do $$ declare f lm; company uuid; role uuid; begin
 select * into f from lm;
 company:=apoiarcred_private.user_tenant(f.dono);
 delete from apoiarcred_private.tenant_members where user_id=f.colega;
 select id into role from apoiarcred_private.tenant_roles where tenant_id=company and code='operador';
 insert into apoiarcred_private.tenant_members(tenant_id,user_id,role_id,name,email) values(company,f.colega,role,'Colega','c@lm.invalid');
 -- Lote Digi+ liberado: o lote do Master vem junto (teto e papéis).
 insert into apoiarcred_private.tenant_grants(tenant_id,permission_key)
  select company,k from unnest(array['consulta.digimais.individual','consulta.digimais.campanha']) k on conflict do nothing;
 insert into apoiarcred_private.role_permissions(role_id,permission_key)
  select r.id,k from apoiarcred_private.tenant_roles r,unnest(array['consulta.digimais.individual','consulta.digimais.campanha','consulta.master.individual','consulta.master.campanha']) k
  where r.tenant_id=company and r.code in ('administrador','operador') on conflict do nothing;
 if not exists(select 1 from apoiarcred_private.tenant_grants where tenant_id=company and permission_key='consulta.master.campanha')
 then raise exception 'Lote do Master não acompanhou o lote Digi+';end if;
 if not exists(select 1 from jsonb_array_elements(apoiarcred_private.modules_for(f.colega)) m,jsonb_array_elements(m->'provedores') p
   where m->>'id'='saldo' and p->>'id'='master' and (p->>'lote')::boolean) then raise exception 'Master sem lote no módulo de saldo';end if;
end $$;

-- AKI Capital: banco do Saque complementar sem API (indisponível) e simulador por tabela desligado.
do $$ begin
 if not exists(select 1 from apoiarcred_private.modulo_provedores where modulo_id='saque' and provedor_id='aki' and tipo='api' and not disponivel)
 then raise exception 'AKI não está como API indisponível no Saque';end if;
 if exists(select 1 from public.simuladores where codigo='aki_siape' and ativo) then raise exception 'Simulador AKI ainda ativo';end if;
end $$;

set local role authenticated;
do $$
declare f lm; r jsonb; itens jsonb; l jsonb;
begin
 select * into f from lm;
 -- Sem permissão: outra promotora sem lote.
 perform set_config('request.jwt.claim.sub',f.outro::text,true);
 begin perform public.pedido_lote_master('X','[{"nome":"A","cpf":"00000000191","convenio":"Gov","valor_parcela":10}]');raise exception 'Lote sem permissão';
 exception when insufficient_privilege then null;end;

 perform set_config('request.jwt.claim.sub',f.colega::text,true);
 -- Mais de 250 clientes no lote.
 select jsonb_agg(jsonb_build_object('nome','C'||g,'cpf',lpad(g::text,11,'0'),'convenio','Gov','valor_parcela',100)) into itens from generate_series(1,251) g;
 begin perform public.pedido_lote_master('Grande',itens);raise exception 'Aceitou 251';
 exception when invalid_parameter_value then if sqlerrm not like '%até 250 clientes%' then raise;end if;end;
 -- CPF repetido e linha inválida: nada é gravado.
 begin perform public.pedido_lote_master('Rep','[{"nome":"A","cpf":"00000000191","convenio":"Gov","valor_parcela":10},{"nome":"B","cpf":"000.000.001-91","convenio":"Gov","valor_parcela":10}]');
  raise exception 'Aceitou CPF repetido';
 exception when invalid_parameter_value then if sqlerrm not like 'Linha 2:%' then raise;end if;end;
 begin perform public.pedido_lote_master('Sem parcela','[{"nome":"A","cpf":"00000000191","convenio":"Gov","valor_parcela":"0"}]');raise exception 'Aceitou parcela zero';
 exception when invalid_parameter_value then null;end;
 if exists(select 1 from public.pedido_lotes) then raise exception 'Lote recusado ficou gravado';end if;

 -- Um individual e um lote de 248: 249 usados.
 perform public.pedido_saldo_master('Ana','00000000272','Gov',150);
 select jsonb_agg(jsonb_build_object('nome','C'||g,'cpf',lpad((1000+g)::text,11,'0'),'convenio','Governo','valor_parcela','123,45')) into itens from generate_series(1,248) g;
 r:=public.pedido_lote_master('Lote 1',itens);
 if (r->>'total')::int<>248 or (r->>'restantes_hoje')::int<>1 then raise exception 'Retorno do lote: %',r;end if;
 if (select count(*) from public.pedidos where lote_id=(r->>'lote')::uuid and valor_parcela=123.45 and provedor='master')<>248 then raise exception 'Pedidos do lote errados';end if;
 -- Mais dois passa do limite do dia; o individual também respeita.
 begin perform public.pedido_lote_master('Lote 2','[{"nome":"A","cpf":"00000009991","convenio":"Gov","valor_parcela":10},{"nome":"B","cpf":"00000009992","convenio":"Gov","valor_parcela":10}]');
  raise exception 'Passou do limite do dia';
 exception when sqlstate 'PT429' then if sqlerrm not like '%restam 1%' then raise;end if;end;
 perform public.pedido_saldo_master('Bia','00000009993','Gov',150);
 begin perform public.pedido_saldo_master('Caio','00000009994','Gov',150);raise exception 'Individual passou do limite';
 exception when sqlstate 'PT429' then null;end;

 -- Lista: o colega vê o próprio lote com 248 na fila e o limite do dia.
 r:=public.pedido_lotes_listar();
 if (r->>'restantes_hoje')::int<>0 or jsonb_array_length(r->'lotes')<>1 then raise exception 'Lista: %',r;end if;
 l:=r->'lotes'->0;
 if l->>'nome'<>'Lote 1' or (l->>'abertos')::int<>248 or (l->>'total')::int<>248 then raise exception 'Lote listado: %',l;end if;
 -- Outra promotora não vê.
 perform set_config('request.jwt.claim.sub',f.outro::text,true);
 if jsonb_array_length(public.pedido_lotes_listar()->'lotes')<>0 or exists(select 1 from public.pedido_lotes) then raise exception 'Outra promotora vê o lote';end if;
end $$;
rollback;
