// Plataforma modular, fase 1: o menu mostra os módulos liberados (my_access.modulos) e cada módulo abre
// a consulta só com os bancos dele.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=body=>({ok:true,status:200,json:async()=>body,text:async()=>JSON.stringify(body)});
function load(){
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 assert.ok(scripts.indexOf('modules.js')>scripts.indexOf('topbar.js'),'modules.js depois de topbar.js');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 w.fetch=async u=>{u=String(u);if(u.endsWith('/rpc/margem_convenios'))return json(null);if(u.endsWith('/rpc/painel_resumo'))return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});return json([]);};
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
const services=[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true},{id:'tjba_margem',enabled:true,allow_individual:true,allow_campaign:true}];
const saldoResults=[{codigo:'aguardando',rotulo:'Aguardando',curto:'Na fila',estado:'fila',icone:'clock'},{codigo:'concluida',rotulo:'Cliente com saldo',curto:'Cliente',estado:'positivo',icone:'ok'},{codigo:'erro',rotulo:'Erro',curto:'Erro',estado:'atencao',icone:'redo'}];
const modulos=[
 {id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,provedores:[{id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true},{id:'master',nome:'Master',tipo:'manual',servico:'master_saldo',individual:true,lote:false}],resultados:saldoResults},
 {id:'margem',nome:'Consulta de margem',descricao:'',icone:'gauge',ordem:3,provedores:[{id:'consigx',nome:'ConsigX',tipo:'robo',servico:'tjba_margem',individual:true,lote:true},{id:'amigoz',nome:'Amigoz',tipo:'api',servico:'amigoz',individual:true,lote:true}],resultados:[]},
 {id:'saque',nome:'Saque complementar',descricao:'',icone:'coin',ordem:4,provedores:[{id:'amigoz',nome:'Amigoz',tipo:'api',servico:'amigoz',individual:true,lote:true}],resultados:[]}
];
const login=(run,access)=>run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'operador@exemplo.com'}};currentAccess=${JSON.stringify(access)};applyAccessUi();navigate('dashboard');`);
const visibleProviders=doc=>[...doc.querySelectorAll('#individualChoice input[name="consultationProvider"]')].filter(r=>!r.closest('label').hidden).map(r=>r.value);
(async()=>{
 {
  const {w,doc,run}=load();
  login(run,{role:'partner',active:true,allow_amigoz:true,services,modulos});await tick(20);
  const groups=[...doc.querySelectorAll('aside nav .nav-group')].map(g=>g.textContent);
  assert.deepEqual(groups,['Comercial','Módulos','Sistema'],'Grupo Módulos no lugar de Operação');
  const items=[...doc.querySelectorAll('aside nav [data-module]')];
  assert.deepEqual(items.map(b=>b.dataset.module),['saldo','margem','saque'],'Um item por módulo liberado, na ordem');
  assert.equal(items[0].textContent.trim(),'Consulta de saldo');
  assert.equal(doc.querySelector('aside nav button[data-page="home"]').hidden,true,'"Consultas" dá lugar aos módulos');
  const home=doc.querySelector('#home'),amigozCard=doc.querySelector('.amigoz-consult-card'),standard=doc.querySelector('.standard-consult-card');

  // Margem: sem escolha de banco; só Estado e Convênio. ConsigX atende a Bahia.
  items[1].click();await tick(30);
  assert.equal(run('currentPage'),'home');
  assert.ok(home.classList.contains('module-open')&&home.classList.contains('module-margem'),'Margem aberta como módulo');
  assert.equal(doc.querySelector('.module-banks input[name="moduleBank"]'),null,'Margem não mostra ConsigX/Amigoz para escolher');
  const uf=doc.querySelector('#moduleUf'),conv=()=>doc.querySelector('#moduleConvenio');
  assert.equal(uf.value,'BA','Bahia primeiro');
  assert.ok([...uf.options].some(o=>o.value==='AM'),'Estados do Amigoz também aparecem');
  assert.equal(conv().value,'consigx:tjba');
  assert.ok(!/ConsigX|Amigoz/.test(doc.querySelector('.module-banks').textContent),'Nenhum nome de banco na margem');
  assert.equal(doc.querySelector('#consultationSummaryTitle').textContent,'Resumo da margem');
  assert.ok(!/ConsigX/.test(doc.querySelector('#singleServiceLabel').textContent),'Rótulo do botão sem o nome do banco');
  assert.equal(doc.querySelector('#serviceSelect').value,'tjba_margem');
  assert.equal(doc.querySelector('#pageBreadcrumb').textContent,'Consulta de margem › Consulta individual');
  assert.ok(items[1].classList.contains('active')&&!items[0].classList.contains('active'),'Módulo aberto marcado no menu');
  assert.equal(items[1].getAttribute('aria-current'),'page');
  // Outro estado: o convênio é do Amigoz, aberto já em margem.
  uf.value='AM';uf.dispatchEvent(new w.Event('change',{bubbles:true}));await tick(30);
  assert.match(conv().value,/^amigoz:/);
  assert.equal(amigozCard.hidden,false,'Convênio do Amigoz abre o formulário Amigoz');
  assert.equal(doc.querySelector('#amigozMode').value,'margem');
  assert.equal(doc.querySelector('#amigozConvenio').value,conv().value.split(':')[1]);
  assert.ok(items[1].classList.contains('active'),'Continua na margem');

  // Saque complementar: abre o Amigoz em saque, não a tela do Digi+.
  items[2].click();await tick(30);
  assert.ok(items[2].classList.contains('active'),'Saque marcado no menu');
  assert.equal(amigozCard.hidden,false,'Saque abre o formulário Amigoz');
  assert.equal(standard.hidden,true,'Formulário Digi+ escondido');
  assert.equal(doc.querySelector('#amigozMode').value,'saque');
  assert.equal(doc.querySelector('.amigoz-consult-heading h2').textContent,'Saque complementar');
  assert.equal(doc.querySelector('#amigozConsultForm button[type="submit"]').textContent,'Consultar saque');
  // Amigoz é o único banco pronto; a AKI Capital aparece ao lado, como API ainda não configurada, sem poder ser escolhida.
  assert.deepEqual([...doc.querySelectorAll('.module-banks input[name="moduleSaqueBank"]')].map(i=>[i.value,i.checked,i.disabled]),[['amigoz',true,false],['aki',false,true]]);
  assert.equal(doc.querySelector('#pageBreadcrumb').textContent,'Saque complementar › Consulta individual');

  // Saldo: primeiro só a lista e o botão "Solicitar saldo"; depois o tipo de solicitação (Digi+ ou Master).
  items[0].click();await tick(30);
  assert.ok(home.classList.contains('request-closed'),'Formulário escondido até pedir');
  assert.equal(doc.querySelector('.module-banks').hidden,true);
  assert.equal(doc.querySelector('.request-bar').hidden,false);
  doc.querySelector('[data-request-toggle]').click();await tick(10);
  assert.ok(!home.classList.contains('request-closed')&&home.classList.contains('request-pick'),'Escolha do tipo antes do formulário');
  let banks=[...doc.querySelectorAll('.module-banks input[name="moduleBank"]')];
  assert.deepEqual(banks.map(r=>r.value),['digimais','master'],'Saldo com Digi+ e Master');
  assert.ok(banks.every(b=>!b.checked),'Nenhum tipo escolhido ainda');
  banks[0].click();await tick(10);
  assert.ok(!home.classList.contains('request-pick'));
  banks=[...doc.querySelectorAll('.module-banks input[name="moduleBank"]')];
  assert.equal(amigozCard.hidden,true);assert.equal(standard.hidden,false);
  assert.equal(doc.querySelector('#serviceSelect').value,'digimais_saldo_parcela');
  assert.ok(items[0].classList.contains('active'));
  banks[1].checked=true;banks[1].dispatchEvent(new w.Event('change',{bubbles:true}));await tick(10);
  assert.ok(home.classList.contains('module-master'),'Master escolhido');
  assert.equal(doc.querySelector('.master-panel').hidden,false,'Pedido ao Master aparece');
  doc.querySelector('.module-banks input[value="digimais"]').click();await tick(10);
  assert.ok(!home.classList.contains('module-master'));
  assert.equal(doc.querySelector('.master-panel').hidden,true);

  // Master escolhido, ida à margem e volta: continua no saldo, com o Master.
  doc.querySelector('.module-banks input[value="master"]').click();await tick(10);
  assert.ok(home.classList.contains('module-master'));
  items[1].click();await tick(30);
  const ufBack=doc.querySelector('#moduleUf');ufBack.value='BA';ufBack.dispatchEvent(new w.Event('change',{bubbles:true}));await tick(30);
  assert.equal(doc.querySelector('#serviceSelect').value,'tjba_margem');
  items[0].click();await tick(30);
  // Ao voltar, o saldo abre de novo na lista (formulário fechado), sem cair na margem.
  assert.ok(home.classList.contains('module-saldo')&&home.classList.contains('request-closed'),'Volta ao saldo, na lista');
  assert.equal(doc.querySelector('#serviceSelect').value,'digimais_saldo_parcela');
  assert.ok(items[0].classList.contains('active'),'Saldo marcado no menu');
  doc.querySelector('[data-request-toggle]').click();await tick(10);
  doc.querySelector('.module-banks input[value="digimais"]').click();await tick(10);

  // Campanhas dentro do módulo: o caminho mantém o módulo.
  run(`navigate('campaigns')`);await tick(10);
  assert.match(doc.querySelector('#pageBreadcrumb').textContent,/^Consulta de saldo › Consulta em lote/);
  run(`navigate('clients')`);await tick(5);
  assert.ok(!items[0].classList.contains('active'),'Fora dos módulos, nenhum módulo marcado');

  // Resultados e estados comuns vêm do catálogo do módulo.
  assert.equal(run(`commonStateOf('saldo','concluida')`),'positivo');
  assert.equal(run(`moduleResult('saldo','erro').tom`),'warn');
  assert.equal(run(`moduleForService('amigoz')`),'saque');
  assert.equal(run(`moduleForService('amigoz','margem')`),'margem');
 }
 {
  // Banco ainda sem a migração: os módulos saem dos serviços liberados.
  const {doc,run}=load();
  login(run,{role:'partner',active:true,allow_amigoz:false,services:[services[0],{id:'tjba_margem',enabled:false,allow_individual:false,allow_campaign:false}]});await tick(20);
  assert.deepEqual([...doc.querySelectorAll('aside nav [data-module]')].map(b=>b.dataset.module),['saldo']);
 }
 {
  // Nada liberado: nenhum módulo, e "Consultas" continua no menu como antes.
  const {doc,run}=load();
  login(run,{role:'partner',active:true,allow_amigoz:false,services:[],modulos:[]});await tick(20);
  assert.equal(doc.querySelectorAll('aside nav [data-module]').length,0);
  assert.equal(doc.querySelector('aside nav button[data-page="home"]').hidden,false);
 }
 {
  // Fase 1b: Saque liberado sem API Amigoz na promotora. Só um banco por tabela está pronto: ele é o banco
  // escolhido, sem o formulário do Amigoz. A AKI Capital aparece como API ainda não configurada.
  const {w,doc,run}=load();
  let sims=[{codigo:'amigoz',nome:'Amigoz',banco:'Amigoz',tipo:'amigoz',ativo:true,pronto:false,pendencia:'A API Amigoz não está configurada nesta promotora.',convenios:['amigoz_13'],tabelas:[]},
   {codigo:'banco_tab',nome:'Banco Tabela · SIAPE',banco:'Banco Tabela',tipo:'coeficiente',ativo:true,pronto:true,pendencia:null,convenios:['amigoz_13'],tabelas:[]}];
  w.fetch=async u=>{u=String(u);if(u.endsWith('/rpc/simuladores_config'))return json(sims);if(u.endsWith('/rpc/painel_resumo'))return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
   if(u.includes('crm_catalogo_importacao'))return json([{uf:'BR',codigo:'amigoz_13',nome:'SIAPE'}]);return json([]);};
  const saque={id:'saque',nome:'Saque complementar',descricao:'',icone:'coin',ordem:4,provedores:[],resultados:[]};
  login(run,{role:'partner',active:true,allow_amigoz:false,services,modulos:[saque]});await tick(20);
  assert.deepEqual([...doc.querySelectorAll('aside nav [data-module]')].map(b=>b.dataset.module),['saque'],'Saque no menu mesmo sem banco com API');
  await run(`openModule('saque')`);await tick(20);
  assert.equal(run('currentPage'),'home','Abre a consulta, não as campanhas');
  assert.equal(doc.querySelector('.coef-request').hidden,false,'Formulário da AKI');
  assert.match(doc.querySelector('#coefRequestTitle').textContent,/Banco Tabela/);
  assert.deepEqual([...doc.querySelectorAll('.module-banks input[name="moduleSaqueBank"]')].map(i=>[i.value,i.checked,i.disabled]),[['banco_tab',true,false],['aki',false,true]],'Banco pronto marcado; AKI sem escolha');
  assert.ok(doc.querySelector('.module-empty-notice').hidden);
  assert.ok(!doc.querySelector('#home').classList.contains('module-empty'));

  // Nenhum banco pronto: o aviso diz o que falta.
  sims=sims.map(s=>({...s,pronto:false,pendencia:s.pendencia||'A ApoiarCred ainda não cadastrou as tabelas deste banco.'}));
  await run('loadSimuladores(true)');await run(`openModule('saque')`);await tick(20);
  const notice=doc.querySelector('.module-empty-notice');
  assert.equal(notice.hidden,false);assert.ok(doc.querySelector('#home').classList.contains('module-empty'));
  assert.match(notice.textContent,/Amigoz: A API Amigoz não está configurada/);
  assert.match(notice.textContent,/Banco Tabela: A ApoiarCred ainda não cadastrou/);
  assert.match(notice.textContent,/AKI Capital: consulta pela API da AKI Capital, que ainda não está configurada/);
  assert.equal(doc.querySelector('.coef-request').hidden,true);
 }
 console.log('modules ok');
})().catch(e=>{console.error(e);process.exit(1);});
