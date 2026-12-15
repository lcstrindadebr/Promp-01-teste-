-- Higienização: baixar o resultado completo de um lote (todos os telefones com nota, selo e motivos,
-- e-mails e endereços do titular). Em páginas de até 1.000 CPFs para lotes grandes.
-- Só quem vê o lote baixa (o próprio usuário ou a empresa com "Ver clientes e consultas de toda a empresa").
-- Depende de upgrade_higienizacao.sql.

begin;

create or replace function public.higienizacao_lote_exportar(p_id uuid,p_offset integer default 0,p_limit integer default 1000)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); l public.higienizacao_lotes; total integer;
 lim integer=least(greatest(coalesce(p_limit,1000),1),1000); ofs integer=greatest(coalesce(p_offset,0),0);
begin
 select * into l from public.higienizacao_lotes x where x.id=p_id;
 if not found or me is null or not apoiarcred_private.hig_visivel(me,l.tenant_id,l.user_id) then raise no_data_found using message='Lote não encontrado.';end if;
 select count(*) into total from public.higienizacoes h where h.lote_id=l.id;
 return jsonb_build_object('id',l.id,'nome',l.nome,'origem',l.origem,'criado_em',l.criado_em,'total',total,'offset',ofs,
  'itens',coalesce((select jsonb_agg(jsonb_build_object('cpf',h.cpf,'status',h.status,'nome',h.nome,'melhor_telefone',h.melhor_telefone,
    'melhor_selo',h.melhor_selo,'no_crm',h.no_crm,'reaproveitada',h.reaproveitada,'erro',h.erro,'concluido_em',h.concluido_em,
    'nascimento',h.resultado->'nascimento','telefones',coalesce(h.resultado->'telefones','[]'),
    'emails',coalesce(h.resultado->'emails','[]'),'enderecos',coalesce(h.resultado->'enderecos','[]'))
   order by h.criado_em,h.cpf)
   from (select * from public.higienizacoes x where x.lote_id=l.id order by x.criado_em,x.cpf offset ofs limit lim) h),'[]'));
end $$;
revoke all on function public.higienizacao_lote_exportar(uuid,integer,integer) from public,anon;
grant execute on function public.higienizacao_lote_exportar(uuid,integer,integer) to authenticated;

commit;
