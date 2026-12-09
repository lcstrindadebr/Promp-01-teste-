// Respostas simuladas do Supabase para as capturas de tela (dados fictícios).
const now=Date.now(),iso=m=>new Date(now-m*60000).toISOString();
const names=['Maria Aparecida Souza','João Batista Lima','Ana Paula Ferreira','Carlos Eduardo Rocha','Fernanda Oliveira','Luiz Henrique Costa',
 'Patrícia Gomes','Roberto Carlos Nunes','Juliana Martins','Sérgio Ribeiro'];
const cpf=i=>String(10000000000+i*7919).slice(0,11);
const statuses=['concluida','nao_cliente','ja_vendeu','processando','aguardando','inadimplencia_administrativa','revisao','concluida','erro','concluida'];
const jobs=names.map((nome,i)=>({chave:'j'+i,origem:'consulta_jobs',dados:{id:'j'+i,lote_id:i<6?'c1':null,user_id:'u',nome,cpf:cpf(i),telefone:'119'+String(80000000+i*1371),
 status:statuses[i],servico:'digimais_saldo_parcela',saldo_liquidacao:statuses[i]==='concluida'?12450.37+i*900:null,total_parcelas:statuses[i]==='concluida'?84-i:null,
 valor_parcela:statuses[i]==='concluida'?412.9+i*10:null,progress:statuses[i]==='processando'?60:0,stage:statuses[i]==='processando'?'API · saldo':null,
 message:statuses[i]==='revisao'?'Opção esperada não encontrada no menu de saldo.':null,created_at:iso(300-i),consultado_em:['aguardando','processando'].includes(statuses[i])?null:iso(200-i)}}));
const campaigns=[
 {chave:'c1',origem:'consulta_lotes',dados:{id:'c1',nome:'Siape ativo — novembro',tipo:'campanha',servico:'digimais_saldo_parcela',created_at:iso(1000),paused:false,auto_paused:false}},
 {chave:'c2',origem:'tjba_lotes',dados:{id:'c2',nome:'Gov BA · Sec. Segurança Pública',tipo:'campanha',servico:'tjba_margem',convenio:'saeb',created_at:iso(3000),paused:true,auto_paused:false}}];
const pedidos=[
 {id:'p1',modulo:'saldo',provedor:'master',nome:'Fernanda Oliveira',cpf:cpf(4),telefone:'71988887777',convenio:'Governo da Bahia',valor_parcela:389.9,status:'aguardando',resultado:{},created_at:iso(18)},
 {id:'p2',modulo:'saldo',provedor:'master',nome:'Roberto Carlos Nunes',cpf:cpf(7),convenio:'Prefeitura de Salvador',valor_parcela:512.3,status:'concluida',
  resultado:{saldo_liquidacao:18430.55,valor_parcela:512.3,total_parcelas:64},resposta:'Saldo confirmado no Master.',created_at:iso(240),respondido_em:iso(200)},
 {id:'p3',modulo:'boleto',provedor:'digimais',nome:'Maria Aparecida Souza',cpf:cpf(0),origem_consulta:'j0',saldo_referencia:12450.37,status:'emitido',
  resultado:{linha_digitavel:'23793381286000000000300000000400184340001245037',valor:12450.37,vencimento:'2026-12-15',link:'https://exemplo.com/boleto.pdf'},created_at:iso(500),respondido_em:iso(420)},
 {id:'p4',modulo:'boleto',provedor:'digimais',nome:'Juliana Martins',cpf:cpf(8),origem_consulta:'j7',saldo_referencia:18750.37,status:'solicitado',resultado:{},created_at:iso(60),
  produto:'cartao_consignado',dados:{email:'juliana.martins@exemplo.com',cep:'40000000',logradouro:'Rua das Flores',numero:'12',bairro:'Pituba',cidade:'Salvador',uf:'BA',valor_parcela:412.9},
  revisao_motivo:'endereco',revisao_detalhe:'O CEP não bate com a rua informada. Confira o endereço no contrato do cliente.',revisao_pedida_em:iso(35)},
 {id:'p5',modulo:'boleto',provedor:'master',nome:'Carlos Eduardo Lima',cpf:cpf(5),status:'solicitado',resultado:{},created_at:iso(90),produto:'cartao_beneficio',dados:{direto:true},
  revisao_motivo:'protocolo',revisao_pedida_em:iso(80),revisao_respondida_em:iso(20),revisao_resposta:'Protocolo 0800 informado: 2026120912345.'}];
const saqueJobs=names.slice(0,6).map((nome,i)=>({id:'s'+i,cpf:cpf(i),nome:i%2?null:nome,modo:'saque',created_at:iso(20+i*95),consultado_em:iso(19+i*95),
 status:['concluida','concluida','erro','concluida','revisao','concluida'][i],message:null,
 resultado:i===1?{situacao:'nao_cliente',saque:{status:'respondido',dados:{ofertas:[]}}}:i===2?{situacao:'erro',saque:{status:'erro',mensagem:'A Amigoz não respondeu a tempo.'}}
  :{situacao:'concluida',saque:{status:'respondido',dados:{ofertas:Array.from({length:1+i%3},(_,k)=>({convenio_nome:['SIAPE','Governo da Bahia','INSS'][k],numero_matricula:'0'+(41230+i*7+k),valor_saque_disponivel:1830.4+i*412+k*95,limite_cartao:5200+i*300}))}}}}));
const vpsAdmin=pathname=>{
 if(pathname==='/api/admin/integracoes')return {data:{tenant_id:'t1',tenant_name:'Promotora Bahia Crédito',pode_configurar:true,
  amigoz:{liberado:true,credencial:'propria',configurado:true,teste_ok:true,testado_em:iso(42),url:'https://api.amigoz.com.br',usuario:'promotora.bahia'},
  bancos:[{id:'digimais',nome:'Digi+',modo:'API e robô',acesso:'apoiarcred',servicos:'Consulta de saldo e boleto de quitação',liberado:true},
   {id:'master',nome:'Banco Master',modo:'Atendimento',acesso:'apoiarcred',servicos:'Consulta de saldo e boleto de quitação, feitos por um atendente',liberado:false},
   {id:'consigx',nome:'ConsigX',modo:'Robô',acesso:'propria',servicos:'Consulta de margem nas consignatárias',liberado:true,robos:2,logins:1,logins_ativos:1},
   {id:'amigoz',nome:'Amigoz',modo:'API',acesso:'propria',servicos:'Saque complementar e margem consignável',liberado:true},
   {id:'aki',nome:'AKI Capital',modo:'API',acesso:'em_breve',servicos:'Saque complementar pela API da AKI Capital',liberado:false}]}};
 if(pathname==='/api/admin/usuarios'){
  const todas=['consulta.digimais.individual','consulta.digimais.campanha','consulta.master.individual','consulta.master.campanha','consulta.consigx.individual','consulta.consigx.campanha',
   'consulta.amigoz.individual','consulta.amigoz.campanha','modulo.saque','simulador.amigoz','simulador.aki_siape','boleto.solicitar','dados.ver_empresa','oportunidade.mover',
   'clientes.importar','clientes.exportar','dados.excluir','funil.configurar','acesso.portais','integracoes','usuarios.gerenciar'];
  const op=todas.filter(k=>k.startsWith('consulta.')||k.startsWith('simulador.')||['modulo.saque','boleto.solicitar','oportunidade.mover'].includes(k));
  return {data:{empresa:{actor_role:'administrador',catalog:todas.map(key=>({key,description:key})),roles:[
    {code:'administrador',name:'Administrador',permissions:todas},{code:'gestor',name:'Gestor',permissions:op.concat(['dados.ver_empresa','clientes.importar','clientes.exportar','funil.configurar'])},
    {code:'operador',name:'Operador',permissions:op},{code:'leitura',name:'Leitura',permissions:['dados.ver_empresa']}]},
   usuarios:[{user_id:'me',name:'Operador',email:'operador@exemplo.com',role:'administrador',role_name:'Administrador',active:true,owner:true,overrides:{}},
    {user_id:'u2',name:'Carla Souza',email:'carla@exemplo.com',role:'leitura',role_name:'Leitura',active:true,overrides:{'modulo.saque':true,'consulta.amigoz.individual':true,'simulador.amigoz':true}}]}};
 }
 if(pathname==='/api/admin/parceiros'){
  const access=(saldo,margem)=>({services:[{id:'digimais_saldo_parcela',enabled:saldo,allow_individual:saldo,allow_campaign:saldo,used:0,daily_limit:0},
   {id:'tjba_margem',enabled:margem,allow_individual:margem,allow_campaign:false,used:0,daily_limit:0}],shared:{used:37,limit:300}});
  return {data:[
   {user_id:'p1',tenant_id:'t2',name:'Promotora Bahia Crédito',email:'contato@bahiacredito.com.br',active:true,allow_integrations:true,allow_amigoz:true,shared_quota:true,shared_daily_limit:300,max_usuarios:8,usuarios_ativos:5,members:5,access:access(true,true)},
   {user_id:'p2',tenant_id:'t3',name:'Consig Fácil',email:'ti@consigfacil.com.br',active:true,allow_integrations:false,allow_amigoz:false,shared_quota:true,shared_daily_limit:null,trial_until:'2026-12-20',max_usuarios:3,usuarios_ativos:1,members:1,access:access(true,false)},
   {user_id:'p3',tenant_id:'t4',name:'Crédito Sul',email:'adm@creditosul.com.br',active:false,allow_integrations:false,allow_amigoz:true,shared_quota:true,shared_daily_limit:100,max_usuarios:null,usuarios_ativos:12,members:12,access:access(false,true)}]};
 }
 return null;
};
module.exports=(pathname,params,request)=>{
 if(pathname.startsWith('/api/admin/'))return vpsAdmin(pathname)||{data:null};
 if(pathname.endsWith('/rest/v1/amigoz_jobs')&&params?.get('individual')==='eq.true')return params.get('modo')==='in.(saque)'?saqueJobs:[];
 if(pathname.endsWith('/rpc/admin_promotora_margem'))return {consigx:true,amigoz:true,convenios:[
  {uf:'BA',codigo:'tjba',nome:'Tribunal de Justiça da Bahia',provedor:'consigx',liberado:true},
  {uf:'BA',codigo:'saeb',nome:'Governo da Bahia (SAEB)',provedor:'consigx',liberado:false}]};
 if(pathname.endsWith('/rpc/admin_promotora_saque'))return {saque:true,convenios:[
  {uf:'BA',codigo:'tjba',nome:'Tribunal de Justiça da Bahia',bancos:['Amigoz'],bancos_liberados:['Amigoz'],liberado:true},
  {uf:'BA',codigo:'saeb',nome:'Governo da Bahia (SAEB)',bancos:['Amigoz'],bancos_liberados:['Amigoz'],liberado:true},
  {uf:'BR',codigo:'amigoz_13',nome:'SIAPE',bancos:['AKI Capital','Amigoz'],bancos_liberados:['Amigoz'],liberado:false}]};
 if(pathname.endsWith('/rpc/admin_promotora_modulos'))return {saque:true,amigoz:{credencial:'propria',configurado:true,teste_ok:true},simuladores:[
  {codigo:'amigoz',nome:'Amigoz',banco:'Amigoz',tipo:'amigoz',ativo:true,liberado:true,pendencia:null},{codigo:'aki_siape',nome:'AKI Capital · SIAPE',banco:'AKI Capital',tipo:'coeficiente',ativo:true,liberado:false,pendencia:'A ApoiarCred ainda não cadastrou as tabelas deste banco.'}]};
 if(pathname.startsWith('/auth/v1/user'))return {id:'00000000-0000-0000-0000-000000000001',email:'operador@exemplo.com'};
 if(pathname.endsWith('/rpc/my_access'))return {role:'admin',active:true,name:'Operador',daily_limit:null,remaining:null,
  services:['digimais_saldo_parcela','tjba_margem','amigoz_margem'],tenant_id:'t1',tenant_name:'ApoiarCred',
  tenant:{tenant_id:'t1',tenant_name:'ApoiarCred',role:'administrador',role_name:'Administrador',active:true,permissions:['usuarios.gerenciar','integracoes','clientes.importar']},
  modulos:[{id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,resultados:[],provedores:[
    {id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true},
    {id:'master',nome:'Master',tipo:'manual',servico:'master_saldo',individual:true,lote:false}]},
   {id:'margem',nome:'Consulta de margem',descricao:'',icone:'gauge',ordem:3,resultados:[],provedores:[
    {id:'consigx',nome:'ConsigX',tipo:'robo',servico:'tjba_margem',individual:true,lote:true},
    {id:'amigoz',nome:'Amigoz',tipo:'api',servico:'amigoz',individual:true,lote:true}]},
   {id:'saque',nome:'Saque complementar',descricao:'',icone:'coin',ordem:4,resultados:[],provedores:[
    {id:'amigoz',nome:'Amigoz',tipo:'api',servico:'amigoz',individual:true,lote:true}]}]};
 if(pathname.endsWith('/rest/v1/pedidos'))return pedidos;
 if(pathname.endsWith('/rpc/pedidos_revisao_pendentes'))return pedidos.filter(p=>p.revisao_motivo&&!p.revisao_respondida_em).map(p=>({id:p.id,modulo:p.modulo,provedor:p.provedor,nome:p.nome,motivo:p.revisao_motivo,detalhe:p.revisao_detalhe,pedida_em:p.revisao_pedida_em}));
 // Simuladores e convênios dos clientes (só alguns têm convênio no CRM: só eles têm "Simular").
 if(pathname.endsWith('/rpc/simuladores_config'))return [
  {codigo:'amigoz',nome:'Amigoz',banco:'Amigoz',tipo:'amigoz',ativo:true,consultas_digimais:true,convenios:['amigoz_13','amigoz_5'],tabelas:[]},
  {codigo:'aki_siape',nome:'AKI Capital · SIAPE',banco:'AKI Capital',tipo:'coeficiente',ativo:true,consultas_digimais:true,convenios:['amigoz_13'],
   tabelas:[['30077','CC_CP_SIAPE_PQ_F11_CO_CCC',0.043297241],['30078','CC_CP_SIAPE_PQ_F12_CO_CCC',0.042292776],['30079','CC_CP_SIAPE_PQ_F13_CO_CCC',0.041187994],['35445','CB_CP_SIAPE_PQ_F16_CO_CCC',0.038850608]]
    .map(([codigo,nome,coeficiente],i)=>({id:'t'+codigo,nome,coeficiente,taxa:[2.1,2.2,2.3,2.6][i],produto:nome.startsWith('CB')?'cartao_beneficio_saque':'cartao_consignado_saque',convenio:'amigoz_13',uf:'BR'}))}];
 // Tabelas uniformes de cada banco (Configurações › Tabelas).
 if(pathname.endsWith('/rpc/banco_tabelas_listar')){
  const banco=JSON.parse(request?.postData?.()||'{}').p_banco;
  return banco==='amigoz'?[[3,0.0333],[3.25,0.0357],[3.5,0.0381],[3.98,0.0428]].map(([taxa,coeficiente],i)=>({id:'a'+i,banco,uf:'BR',convenio:'amigoz_13',produto:'cartao_beneficio_saque',nome:'Benefício '+String(taxa).replace('.',',')+'%',taxa,coeficiente}))
   .concat([{id:'a9',banco,uf:'BR',convenio:'amigoz_13',produto:'cartao_consignado_saque',nome:'Consignado 3,5%',taxa:3.5,coeficiente:0.0381}])
   :[{id:'k1',banco,uf:'BR',convenio:'amigoz_13',produto:'cartao_consignado_saque',nome:'CC_CP_SIAPE_PQ_F11_CO_CCC',taxa:2.1,coeficiente:0.043297241}];
 }
 if(pathname.endsWith('/rpc/convenios_clientes'))return {[cpf(9)]:['amigoz_13'],[cpf(7)]:['amigoz_13']};
 if(pathname.endsWith('/rest/v1/crm_catalogo_importacao'))return [{uf:'BR',codigo:'amigoz_13',nome:'SIAPE'},{uf:'BA',codigo:'amigoz_5',nome:'Governo da Bahia'},{uf:'SP',codigo:'amigoz_33',nome:'Prefeitura de São Paulo'}];
 if(pathname.endsWith('/rest/v1/amigoz_model_versions'))return [{id:12,config:{prazo:96,default_convenio:'amigoz_13',tabelas:[],eligibilidade:[
  {convenio:'amigoz_13',nome:'SIAPE',produtos:['cartao','beneficio'],instituicoes:['amigoz'],taxas:[3,3.25,3.5],tabelas:[3,3.25,3.5].map(t=>({id:'legacy-'+t,nome:'Tabela '+String(t).replace('.',',')+'%',taxa:t,cet:t+0.21,multiplicador:24.5,iof_referencia:1180,parcela_quitacao:0,parcela_saque:0}))}]}}];
 if(pathname.endsWith('/rpc/atendimento_listar'))return pedidos.filter(p=>['aguardando','processando','solicitado'].includes(p.status))
  .map((p,i)=>({...p,empresa:['Promotora Bahia Crédito','Consig Fácil'][i%2],solicitante:['Carla Mendes','Rui Andrade'][i%2],observacao:i===0?'Cliente pediu retorno ainda hoje.':null,
   status:i===0?'processando':p.status,atendente:i===0?'Equipe ApoiarCred':null}));
 if(pathname.endsWith('/rpc/painel_inicio')){
  const base=Date.UTC(2026,11,8,12),dias=[];
  for(let i=13;i>=0;i--){const d=new Date(base-i*864e5).toISOString().slice(0,10),w=(13-i)%7;
   dias.push({dia:d,positivo:w>4?40+i*3:180+((i*37)%90),neutro:w>4?30:120+((i*53)%70),atencao:w>4?4:10+((i*17)%25),bloqueio:w>4?2:12+((i*11)%15)});}
  return {dias:14,carteira:{clientes:82927,abertas:17668,ganhas:12,perdidas:3,total:17683,novas_7d:1240},
   funil:[{etapa:'Novo',n:12480},{etapa:'Em contato',n:3120},{etapa:'Simulação enviada',n:1460},{etapa:'Boleto solicitado',n:420},{etapa:'Aguardando pagamento',n:188}],
   consultas_por_dia:dias};
 }
 if(pathname.endsWith('/rpc/painel_crm_totais'))return {clientes:82927,oportunidades:{abertas:17668,ganhas:12,perdidas:3,total:17683}};
 if(pathname.endsWith('/rpc/painel_consultas_sync'))return {snapshot:iso(0),next:null,rows:[...campaigns,...jobs]};
 if(pathname.endsWith('/rpc/painel_resumo'))return {contagens:[{status:'aguardando',n:1505},{status:'processando',n:80},{status:'concluida',n:2565,hoje:true},
  {status:'erro',n:3},{status:'revisao',n:12}],atencao:[],campanhas:[]};
 if(pathname.endsWith('/rpc/painel_campanhas'))return [
  {id:'c1',contagens:{concluida:2565,ja_vendeu:2228,inadimplencia_administrativa:1231,nao_cliente:106,aguardando:1505,processando:80,revisao:12}},
  {id:'c2',contagens:{concluida:5120,aguardando:3650}}];
 if(pathname.endsWith('/rpc/painel_campanha')){
  const all=['concluida','ja_vendeu','inadimplencia_administrativa','inadimplencia_juridica','nao_cliente','processando','aguardando','erro','revisao','interrompida'];
  const linhas=all.map((st,i)=>({posicao:i+1,dados:{...jobs[i].dados,lote_id:'c1',status:st,saldo_liquidacao:st==='concluida'?15890.12:null,valor_parcela:st==='concluida'?512.3:null,total_parcelas:st==='concluida'?72:null,
   message:st==='ja_vendeu'?'O atendimento Digi+ encaminhou o CPF para um especialista pela Central de cobranças e pelo Empréstimo consignado: cliente já vendeu.':st==='inadimplencia_administrativa'?'Assessoria: MZ ASSESSORIA E COBRANÇA · (11)4293-0260':null}}));
  return {filtrados:linhas.length,linhas,consultando:[],resumo:{total:7651,clients:2565,nonclients:106,errors:3,sold:2228,inad_adm:1231,inad_jur:64,review:12,interrupted:2,waiting:1585,running:80,pace_count:0}};
 }
 if(pathname.endsWith('/rpc/crm_filter_clients'))return names.map((nome,i)=>({cpf:cpf(i),nome,telefone:'(11) 9'+String(8000+i*13)+'-'+String(1000+i*77)}));
 if(pathname.endsWith('/rpc/crm_kanban'))return [['novo','Novo',5210],['contato','Em contato',812],['proposta','Proposta enviada',143],['ganho','Ganho',12]].map(([codigo,nome,total],k)=>({
  id:'e'+k,codigo,nome,total,cartoes:names.slice(k,k+3).map((nome,i)=>({id:'o'+k+i,nome,cpf:cpf(k+i),produto:k%2?'margem':'recompra',valor:8000+i*1500,convenio:'SIAPE',responsavel:'Ana',atualizado_em:iso(60*(i+1))}))}));
 return [];
};
