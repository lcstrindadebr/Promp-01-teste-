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
 w.fetch=async u=>{u=String(u);if(u.endsWith('/rpc/painel_resumo'))return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});return json([]);};
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
const services=[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true},{id:'tjba_margem',enabled:true,allow_individual:true,allow_campaign:true}];
const saldoResults=[{codigo:'aguardando',rotulo:'Aguardando',curto:'Na fila',estado:'fila',icone:'clock'},{codigo:'concluida',rotulo:'Cliente com saldo',curto:'Cliente',estado:'positivo',icone:'ok'},{codigo:'erro',rotulo:'Erro',curto:'Erro',estado:'atencao',icone:'redo'}];
const modulos=[
 {id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,provedores:[{id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true}],resultados:saldoResults},
 {id:'margem',nome:'Consulta de margem',descricao:'',icone:'gauge',ordem:3,provedores:[{id:'consigx',nome:'ConsigX',tipo:'robo',servico:'tjba_margem',individual:true,lote:true},{id:'amigoz',nome:'Amigoz',tipo:'api',servico:'amigoz',individual:true,lote:true}],resultados:[]}
];
const login=(run,access)=>run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'operador@exemplo.com'}};currentAccess=${JSON.stringify(access)};applyAccessUi();navigate('dashboard');`);
const visibleProviders=doc=>[...doc.querySelectorAll('#individualChoice input[name="consultationProvider"]')].filter(r=>!r.closest('label').hidden).map(r=>r.value);
(async()=>{
 {
  const {doc,run}=load();
  login(run,{role:'partner',active:true,allow_amigoz:true,services,modulos});await tick(20);
  const groups=[...doc.querySelectorAll('aside nav .nav-group')].map(g=>g.textContent);
  assert.deepEqual(groups,['Comercial','Módulos','Sistema'],'Grupo Módulos no lugar de Operação');
  const items=[...doc.querySelectorAll('aside nav [data-module]')];
  assert.deepEqual(items.map(b=>b.dataset.module),['saldo','margem'],'Um item por módulo liberado, na ordem');
  assert.equal(items[0].textContent.trim(),'Consulta de saldo');
  assert.equal(doc.querySelector('aside nav button[data-page="home"]').hidden,true,'"Consultas" dá lugar aos módulos');

  items[1].click();await tick(10);
  assert.equal(run('currentPage'),'home');
  assert.deepEqual(visibleProviders(doc),['tjba_margem','amigoz'],'Margem mostra só ConsigX e Amigoz');
  assert.equal(doc.querySelector('#serviceSelect').value,'tjba_margem');
  assert.equal(doc.querySelector('#pageBreadcrumb').textContent,'Consulta de margem › Consulta individual');
  assert.ok(items[1].classList.contains('active')&&!items[0].classList.contains('active'),'Módulo aberto marcado no menu');
  assert.equal(items[1].getAttribute('aria-current'),'page');

  items[0].click();await tick(10);
  assert.deepEqual(visibleProviders(doc),['digimais_saldo_parcela'],'Saldo mostra só o Digi+');
  assert.equal(doc.querySelector('#serviceSelect').value,'digimais_saldo_parcela');
  assert.ok(items[0].classList.contains('active'));

  // Campanhas dentro do módulo: o caminho mantém o módulo.
  run(`navigate('campaigns')`);await tick(10);
  assert.match(doc.querySelector('#pageBreadcrumb').textContent,/^Consulta de saldo › Campanhas/);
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
 console.log('modules ok');
})().catch(e=>{console.error(e);process.exit(1);});
