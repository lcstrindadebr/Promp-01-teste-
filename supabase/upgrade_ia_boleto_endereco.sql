-- IA do boleto: variáveis {{endereco}} e {{cep}}. O robô já recebe pedido.dados; aqui a lista de casos reais
-- (Administração › IA do boleto) passa a trazer os dados da proposta para a prévia do prompt do teste.
create or replace function public.admin_ia_boleto_casos()
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if not apoiarcred_private.is_admin(auth.uid()) then raise insufficient_privilege;end if;
 return jsonb_build_object(
  'teste',(select v.id from public.ia_boleto_conversas v where v.teste and v.situacao in ('na_fila','em_andamento')
           order by v.iniciado_em desc limit 1),
  'casos',coalesce((select jsonb_agg(x order by x.created_at) from (
   select p.id,p.nome,p.cpf,p.telefone,p.convenio,p.valor_parcela,p.created_at,t.name as empresa,
    p.dados->>'email' as email,p.dados,p.dados->>'produto' as produto,p.dados->>'data_nascimento' as data_nascimento,
    (select v.situacao from public.ia_boleto_conversas v where v.pedido_id=p.id order by v.iniciado_em desc limit 1) as ultima_ia
   from public.pedidos p left join apoiarcred_private.tenants t on t.id=p.tenant_id
   where p.modulo='boleto' and p.provedor='digimais' and p.status='aguardando' and p.atendente_id is null and p.telefone is not null
   order by p.created_at limit 200) x),'[]'::jsonb));
end $$;
revoke all on function public.admin_ia_boleto_casos() from public,anon;
grant execute on function public.admin_ia_boleto_casos() to authenticated;

