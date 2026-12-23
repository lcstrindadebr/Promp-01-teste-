-- Higienização automática dos pedidos de boleto Digi+: paga pela ApoiarCred, reaproveita resultado guardado,
-- completa só os dados adicionais vazios e fica fora das telas, do CRM e do reaproveitamento da promotora.
begin;
create temporary table hp as select gen_random_uuid() dono,null::uuid company,null::uuid p1,null::uuid p2,null::uuid h1;
insert into auth.users(id,aud,role,email) select dono,'authenticated','authenticated',dono::text||'@hp.invalid' from hp;
insert into apoiarcred_private.user_profiles(user_id,role,name,email) select dono,'partner','P',dono::text||'@hp.invalid' from hp;
update hp set company=apoiarcred_private.user_tenant(dono);

do $$ declare f hp; h public.higienizacoes; p public.pedidos; a jsonb; j jsonb;
 res jsonb='{"nome":"Ana Teste","nome_mae":"Joana Teste","nome_pai":"José Teste","nascimento":"1980-05-02","sexo":"F",
  "telefones":[{"numero":"71991112222","selo":"otimo"},{"numero":"71988887777","selo":"bom"},{"numero":"1133334444","selo":"descartar"}],
  "emails":["ana@exemplo.com","ana2@exemplo.com"],
  "enderecos":[{"logradouro":"RUA A","numero":"10","bairro":"CENTRO","cidade":"SALVADOR","uf":"BA","cep":"40000000"},
               {"logradouro":"RUA B","numero":"20","cidade":"FEIRA DE SANTANA","uf":"BA","cep":"44000000"}]}';
begin
 select * into f from hp;
 -- Módulo desligado: não pede.
 update apoiarcred_private.higienizacao_config set ativo=false where id;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Ana','52998224725') returning id into f.p1;
 if exists(select 1 from public.higienizacoes) then raise exception 'pediu com o módulo desligado';end if;

 -- Ligado: pedido Digi+ entra na fila sem cobrar; Master e saldo não.
 update apoiarcred_private.higienizacao_config set ativo=true,ttl_dias=90 where id;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf,telefone,dados,adicionais)
 values(f.company,f.dono,'boleto','digimais','Ana','52998224725','71991112222','{"email":"ANA@exemplo.com","cep":"40000000","numero":"10"}',
  '{"nome_pai":"Digitado pelo atendente"}') returning id into f.p2;
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','master','Bia','11144477735');
 select * into h from public.higienizacoes x where x.pedido_id=f.p2;
 if not found or h.status<>'fila' or h.cobrado or h.lote_id is not null then raise exception 'fila do pedido: %',row_to_json(h);end if;
 if (select count(*) from public.higienizacoes)<>1 then raise exception 'pediu para outro pedido';end if;
 if exists(select 1 from apoiarcred_private.carteira_movimentos where tenant_id=f.company) then raise exception 'cobrou a promotora';end if;

 -- Robô: pega e registra. Os dados adicionais vazios são completados.
 perform set_config('request.jwt.claim.sub','',true);
 j:=public.higienizacao_proximo(5);
 if j->0->>'id'<>h.id::text then raise exception 'robô não pegou: %',j;end if;
 perform public.higienizacao_registrar(h.id,'concluido',res,null);
 select adicionais into a from public.pedidos where id=f.p2;
 if a->>'nome_mae'<>'Joana Teste' then raise exception 'mãe: %',a;end if;
 if a->>'nome_pai'<>'Digitado pelo atendente' then raise exception 'trocou o que o atendente digitou: %',a;end if;
 if a->>'telefone_2'<>'71988887777' then raise exception 'telefone 2 (diferente do pedido): %',a;end if;
 if a->>'email_2'<>'ana2@exemplo.com' then raise exception 'e-mail 2 (diferente do pedido): %',a;end if;
 if a->>'endereco_2'<>'RUA B, 20 - FEIRA DE SANTANA/BA - CEP 44000-000' then raise exception 'endereço 2: %',a;end if;
 if a->>'informacoes_adicionais'!~'^Higienização de \d{2}/\d{2}/\d{4}:' or a->>'informacoes_adicionais' not like '%Nascimento: 02/05/1980%'
  or a->>'informacoes_adicionais' not like '%Outros telefones: 1133334444 (Descartar)%' then raise exception 'outras informações: %',a->>'informacoes_adicionais';end if;
 if exists(select 1 from public.crm_cadastros) then raise exception 'mexeu no CRM';end if;

 -- Outro pedido do mesmo CPF: reaproveita na hora, sem fila.
 insert into public.pedidos(tenant_id,user_id,modulo,provedor,nome,cpf) values(f.company,f.dono,'boleto','digimais','Ana','52998224725') returning id into f.p1;
 select * into h from public.higienizacoes x where x.pedido_id=f.p1;
 if h.status<>'concluido' or not h.reaproveitada then raise exception 'não reaproveitou';end if;
 if (select adicionais->>'nome_pai' from public.pedidos where id=f.p1)<>'José Teste' then raise exception 'pai pela API';end if;

 -- Promotora não vê nem reaproveita as consultas da ApoiarCred.
 perform set_config('request.jwt.claim.sub',f.dono::text,true);
 if jsonb_array_length(public.higienizacao_listar(50))<>0 then raise exception 'promotora viu na lista';end if;
 begin perform public.higienizacao_detalhe(h.id);raise exception 'promotora abriu o detalhe';exception when no_data_found then null;end;
 if public.higienizacao_telefones(array['52998224725'])<>'{}'::jsonb then raise exception 'telefone na exportação';end if;

end $$;
rollback;
