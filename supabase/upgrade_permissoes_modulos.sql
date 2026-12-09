-- Acesso por usuário aos módulos (Configurações › Usuários da empresa).
-- O Saque complementar só aparece quando o usuário tem o módulo E algo para usar nele: a consulta Amigoz
-- (individual ou em lote, com a API pronta na empresa) ou um simulador ativo liberado. Antes, só o
-- "Módulo Saque" mostrava uma página vazia.
-- Depende de upgrade_saque_promotora.sql e upgrade_bancos_acessos.sql.

begin;

create or replace function apoiarcred_private.modules_for(uid uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 with admin as (select apoiarcred_private.is_admin(uid) yes),
 saque as (
  select a.yes or (apoiarcred_private.configured_permission(uid,'modulo.saque') and (
   ((apoiarcred_private.configured_permission(uid,'consulta.amigoz.individual') or apoiarcred_private.configured_permission(uid,'consulta.amigoz.campanha'))
     and apoiarcred_private.api_pronta(apoiarcred_private.user_tenant(uid),'amigoz'))
   or exists(select 1 from public.simuladores s where s.ativo and apoiarcred_private.configured_permission(uid,'simulador.'||s.codigo)))) yes
  from admin a),
 prov as (
  select mp.modulo_id,mp.provedor_id,p.nome,mp.tipo,mp.servico,mp.detalhe,mp.ordem,
   a.yes or apoiarcred_private.configured_permission(uid,apoiarcred_private.consult_key(mp.servico,'individual')) individual,
   a.yes or apoiarcred_private.configured_permission(uid,apoiarcred_private.consult_key(mp.servico,'campanha')) lote
  from apoiarcred_private.modulo_provedores mp
  join apoiarcred_private.provedores p on p.id=mp.provedor_id
  cross join admin a cross join saque sq
  where mp.disponivel and uid is not null
   and (mp.modulo_id<>'saque' or sq.yes)
   and (a.yes or mp.tipo not in ('api','api_robo') or mp.provedor_id<>'amigoz'
    or apoiarcred_private.api_pronta(apoiarcred_private.user_tenant(uid),mp.provedor_id))
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'nome',m.nome,'descricao',m.descricao,'icone',m.icone,'ordem',m.ordem,
   'provedores',coalesce((select jsonb_agg(jsonb_build_object('id',v.provedor_id,'nome',v.nome,'tipo',v.tipo,'servico',v.servico,
      'detalhe',v.detalhe,'individual',v.individual,'lote',v.lote) order by v.ordem)
     from prov v where v.modulo_id=m.id and (v.individual or v.lote)),'[]'::jsonb),
   'resultados',(select jsonb_agg(jsonb_build_object('codigo',r.codigo,'rotulo',r.rotulo,'curto',r.curto,'estado',r.estado,
      'icone',r.icone,'significado',r.significado) order by r.ordem)
     from apoiarcred_private.modulo_resultados r where r.modulo_id=m.id))
  order by m.ordem),'[]'::jsonb)
 from apoiarcred_private.modulos m cross join saque sq
 where m.ativo and uid is not null
  and (exists(select 1 from prov v where v.modulo_id=m.id and (v.individual or v.lote)) or (m.id='saque' and sq.yes));
$$;
revoke all on function apoiarcred_private.modules_for(uuid) from public,anon,authenticated;

commit;
