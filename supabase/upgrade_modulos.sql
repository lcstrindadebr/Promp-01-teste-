-- Plataforma modular · fase 1 (fundação). Ver docs/plano-diretor.md, seções 2 a 4 e 11.
-- Catálogo de módulos (funções), provedores (bancos e portais) e resultados de cada módulo,
-- cada resultado ligado a um dos seis estados comuns. O painel recebe, em my_access, só os
-- módulos e bancos liberados para o usuário.
-- Aditiva: não altera consultas, permissões nem tabelas existentes. As permissões continuam as
-- de hoje (consulta.<provedor>.<individual|campanha>); o provedor aponta para o serviço que as usa.

-- 1. Os seis estados comuns: o único idioma do Início e do CRM.
create table apoiarcred_private.estados_comuns(
 id text primary key check(id in ('fila','andamento','positivo','neutro','atencao','bloqueio')),
 nome text not null,
 tom text not null check(tom in ('neu','run','ok','warn','err')),
 significado text not null,
 ordem integer not null unique
);
insert into apoiarcred_private.estados_comuns(id,nome,tom,significado,ordem) values
 ('fila','Na fila','neu','Ainda não começou.',1),
 ('andamento','Em andamento','run','Sendo feito agora.',2),
 ('positivo','Positivo','ok','Gerou chance de negócio.',3),
 ('neutro','Neutro','neu','Respondeu, sem negócio.',4),
 ('atencao','Atenção','warn','Alguém precisa agir.',5),
 ('bloqueio','Bloqueio','err','Não pode vender.',6);

-- 2. Módulos: cada função do sistema.
create table apoiarcred_private.modulos(
 id text primary key check(id ~ '^[a-z_]+$'),
 nome text not null check(length(btrim(nome)) between 1 and 80),
 descricao text not null,
 icone text not null check(icone ~ '^[a-z_]+$'),
 ordem integer not null unique,
 ativo boolean not null default true
);
insert into apoiarcred_private.modulos(id,nome,descricao,icone,ordem) values
 ('saldo','Consulta de saldo','Saldo devedor e parcela dos contratos do cliente.','wallet',1),
 ('boleto','Solicitação de boleto','Boleto de quitação no mesmo banco do saldo encontrado.','barcode',2),
 ('margem','Consulta de margem','Margem consignável por convênio.','gauge',3),
 ('saque','Saque complementar','Saque no cartão consignado, com simulação por taxa.','coin',4);

-- 3. Provedores: o banco ou portal. O mesmo banco pode estar em mais de um módulo.
create table apoiarcred_private.provedores(
 id text primary key check(id ~ '^[a-z_]+$'),
 nome text not null check(length(btrim(nome)) between 1 and 80)
);
insert into apoiarcred_private.provedores(id,nome) values
 ('digimais','Digi+'),('master','Master'),('consigx','ConsigX'),('amigoz','Amigoz');

-- Provedor dentro de um módulo: como a consulta é feita e qual serviço (e permissão) ela usa.
-- tipo: api, robo, api_robo (API com robô de reserva) ou manual (pedido atendido por uma pessoa).
-- servico: id usado hoje pelas consultas e pela API externa; nulo enquanto não existe.
-- disponivel: só provedores prontos aparecem no painel.
create table apoiarcred_private.modulo_provedores(
 modulo_id text not null references apoiarcred_private.modulos(id) on delete cascade,
 provedor_id text not null references apoiarcred_private.provedores(id) on delete cascade,
 tipo text not null check(tipo in ('api','robo','api_robo','manual')),
 servico text check(servico in ('digimais_saldo_parcela','tjba_margem','amigoz')),
 detalhe text not null default '',
 ordem integer not null,
 disponivel boolean not null default false,
 primary key(modulo_id,provedor_id),
 unique(modulo_id,ordem),
 check(not disponivel or servico is not null)
);
insert into apoiarcred_private.modulo_provedores(modulo_id,provedor_id,tipo,servico,detalhe,ordem,disponivel) values
 ('saldo','digimais','api_robo','digimais_saldo_parcela','API com robô de reserva',1,true),
 ('saldo','master','manual',null,'Pedido atendido por um atendente',2,false),
 ('boleto','digimais','api',null,'',1,false),
 ('boleto','master','manual',null,'Pedido atendido por um atendente',2,false),
 ('margem','consigx','robo','tjba_margem','Convênios da Bahia',1,true),
 ('margem','amigoz','api','amigoz','Margem por convênio',2,true),
 ('saque','amigoz','api','amigoz','Saque no cartão consignado',1,true);

-- 4. Resultados de cada módulo: nome completo, nome curto, ícone e estado comum.
-- codigo: o status gravado hoje nas consultas (ou, no saque, a classificação já usada no painel).
create table apoiarcred_private.modulo_resultados(
 modulo_id text not null references apoiarcred_private.modulos(id) on delete cascade,
 codigo text not null check(codigo ~ '^[a-z_]+$'),
 rotulo text not null,
 curto text not null,
 estado text not null references apoiarcred_private.estados_comuns(id),
 icone text not null check(icone ~ '^[a-z_]+$'),
 significado text not null default '',
 ordem integer not null,
 primary key(modulo_id,codigo),
 unique(modulo_id,ordem)
);
insert into apoiarcred_private.modulo_resultados(modulo_id,codigo,rotulo,curto,estado,icone,significado,ordem) values
 ('saldo','aguardando','Aguardando','Na fila','fila','clock','Aguardando a vez.',1),
 ('saldo','processando','Processando','Consultando','andamento','spin','Sendo consultada agora.',2),
 ('saldo','concluida','Cliente com saldo','Cliente','positivo','ok','Tem saldo para operar.',3),
 ('saldo','saldo_indisponivel','Cliente · saldo indisponível','Saldo indisponível','neutro','minus','É cliente, mas sem saldo hoje.',4),
 ('saldo','nao_cliente','Não é cliente','Não é cliente','neutro','x','Não localizado no banco.',5),
 ('saldo','nao_localizado','Não é cliente','Não é cliente','neutro','x','Não localizado no banco.',6),
 ('saldo','nao_encontrado','Não encontrado','Não encontrado','neutro','x','Não localizado no banco.',7),
 ('saldo','ja_vendeu','Já vendeu','Já vendeu','neutro','tag','Outra empresa já operou o cliente.',8),
 ('saldo','inadimplencia_administrativa','Inadimplência administrativa','Inadimplência adm.','bloqueio','alert','Bloqueado para venda.',9),
 ('saldo','inadimplencia_juridica','Inadimplência jurídica','Inadimplência jurídica','bloqueio','alert','Bloqueado para venda.',10),
 ('saldo','erro','Erro','Erro','atencao','redo','A consulta falhou; pode refazer.',11),
 ('saldo','interrompida','Consulta interrompida','Interrompida','atencao','redo','Parou no meio; pode refazer.',12),
 ('saldo','revisao','Revisão','Revisão','atencao','eye','Precisa de conferência manual.',13),
 ('boleto','aguardando','Aguardando','Na fila','fila','clock','Aguardando a vez.',1),
 ('boleto','solicitado','Solicitado','Solicitado','andamento','spin','Pedido enviado ao banco.',2),
 ('boleto','emitido','Emitido','Emitido','positivo','ok','Boleto pronto para o cliente.',3),
 ('boleto','vencido','Vencido','Vencido','neutro','clock','Passou da validade.',4),
 ('boleto','recusado','Recusado','Recusado','bloqueio','alert','O banco não emitiu o boleto.',5),
 ('boleto','erro','Erro','Erro','atencao','redo','O pedido falhou; pode refazer.',6),
 ('margem','aguardando','Aguardando','Na fila','fila','clock','Aguardando a vez.',1),
 ('margem','processando','Processando','Consultando','andamento','spin','Sendo consultada agora.',2),
 ('margem','concluida','Margem consultada','Margem consultada','positivo','ok','O portal devolveu a margem.',3),
 ('margem','nao_encontrado','Não encontrado','Não encontrado','neutro','x','Não localizado no convênio.',4),
 ('margem','erro','Erro','Erro','atencao','redo','A consulta falhou; pode refazer.',5),
 ('margem','revisao','Revisão','Revisão','atencao','eye','Precisa de conferência manual.',6),
 ('saque','aguardando','Aguardando','Na fila','fila','clock','Aguardando a vez.',1),
 ('saque','processando','Processando','Consultando','andamento','spin','Sendo consultada agora.',2),
 ('saque','com_saque','Com saque disponível','Saque disponível','positivo','coin','Liberou saque no cartão.',3),
 ('saque','sem_oferta','Sem oferta','Sem oferta','neutro','minus','Sem saque disponível hoje.',4),
 ('saque','erro','Erro','Erro','atencao','redo','A consulta falhou; pode refazer.',5),
 ('saque','revisao','Revisão','Revisão','atencao','eye','Precisa de conferência manual.',6);

alter table apoiarcred_private.estados_comuns enable row level security;
alter table apoiarcred_private.modulos enable row level security;
alter table apoiarcred_private.provedores enable row level security;
alter table apoiarcred_private.modulo_provedores enable row level security;
alter table apoiarcred_private.modulo_resultados enable row level security;
revoke all on apoiarcred_private.estados_comuns,apoiarcred_private.modulos,apoiarcred_private.provedores,
 apoiarcred_private.modulo_provedores,apoiarcred_private.modulo_resultados from public,anon,authenticated;

-- 5. Módulos liberados para um usuário: os que têm ao menos um banco disponível com consulta
-- individual ou em lote liberada (equipe ApoiarCred vê todos os disponíveis).
create function apoiarcred_private.modules_for(uid uuid)
returns jsonb language sql stable security definer set search_path='' as $$
 with admin as (select apoiarcred_private.is_admin(uid) yes),
 prov as (
  select mp.modulo_id,mp.provedor_id,p.nome,mp.tipo,mp.servico,mp.detalhe,mp.ordem,
   a.yes or apoiarcred_private.configured_permission(uid,apoiarcred_private.consult_key(mp.servico,'individual')) individual,
   a.yes or apoiarcred_private.configured_permission(uid,apoiarcred_private.consult_key(mp.servico,'campanha')) lote
  from apoiarcred_private.modulo_provedores mp
  join apoiarcred_private.provedores p on p.id=mp.provedor_id
  cross join admin a
  where mp.disponivel and uid is not null
 )
 select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'nome',m.nome,'descricao',m.descricao,'icone',m.icone,'ordem',m.ordem,
   'provedores',(select jsonb_agg(jsonb_build_object('id',v.provedor_id,'nome',v.nome,'tipo',v.tipo,'servico',v.servico,
      'detalhe',v.detalhe,'individual',v.individual,'lote',v.lote) order by v.ordem)
     from prov v where v.modulo_id=m.id and (v.individual or v.lote)),
   'resultados',(select jsonb_agg(jsonb_build_object('codigo',r.codigo,'rotulo',r.rotulo,'curto',r.curto,'estado',r.estado,
      'icone',r.icone,'significado',r.significado) order by r.ordem)
     from apoiarcred_private.modulo_resultados r where r.modulo_id=m.id))
  order by m.ordem),'[]'::jsonb)
 from apoiarcred_private.modulos m
 where m.ativo and exists(select 1 from prov v where v.modulo_id=m.id and (v.individual or v.lote));
$$;
revoke all on function apoiarcred_private.modules_for(uuid) from public,anon,authenticated;

-- 6. my_access passa a devolver também os módulos (o campo services continua igual).
do $$
declare def text=pg_get_functiondef('apoiarcred_private.access_for(uuid)'::regprocedure);
begin
 if position('''tenant'',public.tenant_context()' in def)=0 then
  raise exception 'access_for mudou; revise a migração';end if;
 if position('''modulos''' in def)>0 then return;end if;
 def=replace(def,'''tenant'',public.tenant_context()',
  '''modulos'',apoiarcred_private.modules_for(uid),''tenant'',public.tenant_context()');
 execute def;
end $$;
