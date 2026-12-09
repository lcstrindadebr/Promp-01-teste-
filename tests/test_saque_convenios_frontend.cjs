// Saque complementar liberado por convênio, por promotora: a equipe marca os convênios na tela de Parceiros
// (bloco na etapa 3, depois da margem) e o painel grava a lista completa antes do parceiro.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=body=>({ok:true,status:200,json:async()=>body,text:async()=>JSON.stringify(body)});
const source=fs.readFileSync('dist/index.html','utf8');
const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
function load(fetch){
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 w.fetch=async(u,o)=>{u=String(u);const b=o?.body?JSON.parse(o.body):null;
  if(u.endsWith('/rpc/painel_resumo'))return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
  return fetch(u,b)??json([]);};
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
const modulos=[{id:'margem',nome:'Consulta de margem',descricao:'',icone:'gauge',ordem:3,provedores:[{id:'consigx',nome:'ConsigX',tipo:'robo',servico:'tjba_margem',individual:true,lote:true},{id:'amigoz',nome:'Amigoz',tipo:'api',servico:'amigoz',individual:true,lote:true}],resultados:[]}];
const services=[{id:'tjba_margem',enabled:true,allow_individual:true,allow_campaign:true}];
(async()=>{
 assert.ok(scripts.indexOf('promotora-saque.js')>scripts.indexOf('promotora-margem.js'),'promotora-saque.js depois de promotora-margem.js');
 assert.ok(scripts.indexOf('partners-ux.js')>scripts.indexOf('promotora-saque.js'),'partners-ux.js depois');
 const calls=[];let state={saque:true,convenios:[
  {uf:'BR',codigo:'amigoz_13',nome:'SIAPE',bancos:['AKI Capital','Amigoz'],bancos_liberados:['AKI Capital'],liberado:true},
  {uf:'BA',codigo:'tjba',nome:'Tribunal de Justiça da Bahia',bancos:['Amigoz'],bancos_liberados:['Amigoz'],liberado:false}]};
 const partner={user_id:'u2',tenant_id:'t2',name:'Promotora',email:'p@exemplo.com',active:true,allow_integrations:false,allow_amigoz:false,shared_quota:true,shared_daily_limit:100,
  access:{services:[],shared_quota:true,daily_limit:100,remaining:100}};
 const {w,doc,run}=load((u,b)=>{
  if(u.endsWith('/rpc/admin_promotora_saque')){calls.push(['saque',b]);if(b.p_input)state={...state,convenios:state.convenios.map(c=>({...c,liberado:b.p_input.convenios.includes(c.codigo)}))};return json(state);}
  if(u.endsWith('/rpc/admin_promotora_margem')){calls.push(['margem',b]);return json({consigx:false,amigoz:false,convenios:[]});}
  if(u.endsWith('/rpc/admin_promotora_modulos')){calls.push(['modulos',b]);return json({saque:false,amigoz:null,simuladores:[]});}
  if(u.includes('/api/admin/parceiros')){calls.push(['parceiros']);return json(b?{data:{}}:{data:[partner]});}
 });
 run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'adm',email:'a@exemplo.com'}};currentAccess={role:'admin',active:true,services:[]};applyAccessUi();refreshSession=async()=>{};`);
 await run('loadPartners()');await tick();
 const box=doc.querySelector('#partnerSaque');
 assert.ok(box,'Bloco Saque complementar: convênios');
 assert.equal(box.previousElementSibling.id,'partnerMargem','Logo depois da margem');
 assert.equal(box.parentElement.id,'partnerStepModules','Na etapa 3');
 assert.equal(doc.querySelector('#psqBody').hidden,true);
 doc.querySelector('[data-edit-partner="u2"]').click();await tick(12);
 assert.deepEqual(calls.find(c=>c[0]==='saque')[1],{p_tenant:'t2'});
 assert.equal(doc.querySelector('#psqBody').hidden,false);
 const states=[...doc.querySelectorAll('[data-psq-uf]')];
 assert.deepEqual(states.map(s=>s.dataset.psqUf),['BA','BR'],'Bahia primeiro');
 assert.match(doc.querySelector('#psqCount').textContent,/1 de 2 convênios liberados/);
 assert.match(states[1].textContent,/Amigoz: simulador não liberado nesta promotora/);
 assert.match(doc.querySelector('#partnerSummary').textContent,/Saque por convênio.*1 de 2/s,'Resumo do parceiro');
 const tj=doc.querySelector('[data-psq-conv][value="tjba"]');tj.checked=true;tj.dispatchEvent(new w.Event('change',{bubbles:true}));
 assert.match(doc.querySelector('#psqCount').textContent,/2 de 2/);
 calls.length=0;doc.querySelector('#partnerForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(20);
 const saved=calls.find(c=>c[0]==='saque');
 assert.deepEqual(saved,['saque',{p_tenant:'t2',p_input:{convenios:['tjba','amigoz_13']}}]);
 assert.ok(calls.findIndex(c=>c[0]==='parceiros')>calls.indexOf(saved),'Depois o parceiro: '+JSON.stringify(calls));
 console.log('ok saque convenios frontend');
})().catch(e=>{console.error(e);process.exit(1);});
