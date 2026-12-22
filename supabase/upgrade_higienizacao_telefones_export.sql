-- Higienização → exportação das campanhas: o melhor telefone encontrado na higienização entra na
-- planilha das campanhas de consulta (ConsigX, saldo, Master etc.) quando a linha não tem telefone.
-- Devolve, por CPF, a higienização concluída mais recente que tem telefone e que o usuário pode ver
-- (a própria ou, com "Ver clientes e consultas de toda a empresa", as da empresa).
-- Depende de upgrade_higienizacao.sql.

begin;

create index if not exists higienizacoes_telefone_cpf on public.higienizacoes(tenant_id,cpf,concluido_em desc)
 where status='concluido' and melhor_telefone is not null;

create or replace function public.higienizacao_telefones(p_cpfs text[])
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare me uuid=auth.uid(); company uuid=apoiarcred_private.user_tenant(me); cpfs text[];
begin
 if me is null or company is null then raise insufficient_privilege;end if;
 cpfs:=array(select distinct lpad(regexp_replace(c,'\D','','g'),11,'0') from unnest(coalesce(p_cpfs,'{}'::text[])) c
  where regexp_replace(c,'\D','','g')~'^[0-9]{1,11}$');
 if coalesce(array_length(cpfs,1),0)>5000 then raise invalid_parameter_value using message='Até 5.000 CPFs por vez.';end if;
 return coalesce((select jsonb_object_agg(x.cpf,jsonb_build_object('telefone',x.melhor_telefone,'selo',x.melhor_selo,'concluido_em',x.concluido_em))
  from (select distinct on (h.cpf) h.cpf,h.melhor_telefone,h.melhor_selo,h.concluido_em
   from public.higienizacoes h
   where h.tenant_id=company and h.cpf=any(cpfs) and h.status='concluido' and h.melhor_telefone is not null
     and apoiarcred_private.hig_visivel(me,h.tenant_id,h.user_id)
   order by h.cpf,h.concluido_em desc nulls last) x),'{}'::jsonb);
end $$;
revoke all on function public.higienizacao_telefones(text[]) from public,anon;
grant execute on function public.higienizacao_telefones(text[]) to authenticated;

commit;
