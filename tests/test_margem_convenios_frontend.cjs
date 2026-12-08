// Margem liberada por estado e convênio, por promotora: a equipe marca os convênios na tela de Parceiros;
// a promotora vê só os estados e convênios liberados (e um aviso quando não há nenhum).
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
 assert.ok(scripts.indexOf('promotora-margem.js')>scripts.indexOf('promotora-modulos.js'),'promotora-margem.js depois de promotora-modulos.js');
 // 1. Parceiros: a equipe vê os convênios por estado e grava a lista completa.
 {
  const calls=[];let state={consigx:true,amigoz:false,convenios:[
   {uf:'BA',codigo:'tjba',nome:'Tribunal de Justiça da Bahia',provedor:'consigx',liberado:true},
   {uf:'BA',codigo:'saeb',nome:'Governo da Bahia (SAEB)',provedor:'consigx',liberado:false},
   {uf:'AM',codigo:'amigoz_132',nome:'Governo Amazonas - AM',provedor:'amigoz',liberado:false}],
   consigx_robos:1,consigx_logins:[{apelido:'Governo da Bahia',usuario:'gov',ativo:true,convenios:['tjba','saeb']},{apelido:'Prefeitura',usuario:'pref',ativo:true,convenios:['tjba']}]};
  const partner={user_id:'u2',tenant_id:'t2',name:'Promotora',email:'p@exemplo.com',active:true,allow_integrations:false,allow_amigoz:false,shared_quota:true,shared_daily_limit:100,
   access:{services:[],shared_quota:true,daily_limit:100,remaining:100}};
  const {w,doc,run}=load((u,b)=>{
   if(u.endsWith('/rpc/admin_promotora_margem')){calls.push(['margem',b]);if(b.p_input)state={...state,convenios:state.convenios.map(c=>({...c,liberado:b.p_input.convenios.includes(c.codigo)}))};return json(state);}
   if(u.endsWith('/rpc/admin_promotora_modulos')){calls.push(['modulos',b]);return json({saque:false,amigoz:null,simuladores:[]});}
   if(u.includes('/api/admin/parceiros')){calls.push(['parceiros']);return json(b?{data:{}}:{data:[partner]});}
  });
  run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'adm',email:'a@exemplo.com'}};currentAccess={role:'admin',active:true,services:[]};applyAccessUi();refreshSession=async()=>{};`);
  await run('loadPartners()');await tick();
  const box=doc.querySelector('#partnerMargem');
  assert.ok(box,'Bloco Consulta de margem');assert.equal(box.previousElementSibling.id,'partnerModules','Logo depois do Saque complementar');
  assert.equal(doc.querySelector('#pmgBody').hidden,true);
  doc.querySelector('[data-edit-partner="u2"]').click();await tick(12);
  assert.deepEqual(calls.find(c=>c[0]==='margem')[1],{p_tenant:'t2'});
  assert.equal(doc.querySelector('#pmgBody').hidden,false);
  const states=[...doc.querySelectorAll('[data-pmg-uf]')];
  assert.deepEqual(states.map(s=>s.dataset.pmgUf),['BA','AM'],'Bahia primeiro');
  assert.equal(states[0].open,true,'Estado com convênio liberado aberto');assert.equal(states[1].open,false);
  assert.match(states[0].querySelector('[data-pmg-n]').textContent,/1 de 2/);
  assert.equal(states[0].querySelector('[data-pmg-all]').indeterminate,true);
  assert.match(doc.querySelector('#pmgCount').textContent,/1 de 3 convênios liberados em 1 estado/);
  assert.match(states[1].textContent,/A consulta Amigoz não está liberada nesta promotora/,'Aviso quando o banco não está liberado');
  // Robôs do ConsigX: um por login; o segundo login fica sem robô contratado.
  assert.equal(doc.querySelector('#pmgConsigx').hidden,false);
  assert.equal(doc.querySelector('#pmgRobos').value,'1');
  const logins=[...doc.querySelectorAll('#pmgLogins li')];
  assert.match(logins[0].textContent,/Governo da Bahia.*gov.*Tribunal de Justiça da Bahia, Governo da Bahia \(SAEB\)/s);
  assert.ok(logins[1].classList.contains('is-off'));assert.match(logins[1].textContent,/sem robô contratado/);
  doc.querySelector('#pmgRobos').value='3';
  // Marca o estado inteiro do Amazonas e desmarca o TJBA.
  const all=states[1].querySelector('[data-pmg-all]');all.checked=true;all.dispatchEvent(new w.Event('change',{bubbles:true}));
  const tj=doc.querySelector('[data-pmg-conv][value="tjba"]');tj.checked=false;tj.dispatchEvent(new w.Event('change',{bubbles:true}));
  assert.match(doc.querySelector('#pmgCount').textContent,/1 de 3 .* 1 estado/);
  calls.length=0;doc.querySelector('#partnerForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(20);
  assert.deepEqual(calls[0],['margem',{p_tenant:'t2',p_input:{convenios:['amigoz_132'],consigx_robos:3}}],'Grava a lista completa e os robôs primeiro');
  assert.ok(calls.some(c=>c[0]==='parceiros'),'Depois o parceiro');
 }
 // 2. Promotora: só os convênios liberados no seletor da margem.
 {
  const {w,doc,run}=load(u=>u.endsWith('/rpc/margem_convenios')?json(['saeb','amigoz_132'])
   :u.includes('/rest/v1/crm_catalogo_importacao')?json([{uf:'BA',codigo:'tjba',nome:'TJBA',servicos:['consigx_margem','digimais_saldo']},
    {uf:'BA',codigo:'saeb',nome:'SAEB',servicos:['consigx_margem']},{uf:'SP',codigo:'amigoz_33',nome:'SP',servicos:['amigoz_margem','amigoz_saque']},
    {uf:'BA',codigo:'dpeba',nome:'DPE',servicos:['consigx_margem']}]):null);
  run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'op@exemplo.com'}};currentAccess=${JSON.stringify({role:'partner',active:true,allow_amigoz:true,services,modulos})};applyAccessUi();navigate('dashboard');`);
  await tick(20);
  doc.querySelector('aside nav [data-module="margem"]').click();await tick(40);
  const uf=doc.querySelector('#moduleUf');
  assert.deepEqual([...uf.options].map(o=>o.value),['BA','AM'],'Só os estados liberados');
  assert.deepEqual([...doc.querySelector('#moduleConvenio').options].map(o=>o.value),['consigx:saeb'],'Na Bahia, só o SAEB');
  uf.value='AM';uf.dispatchEvent(new w.Event('change',{bubbles:true}));await tick(30);
  assert.deepEqual([...doc.querySelector('#moduleConvenio').options].map(o=>o.value),['amigoz:132']);
  // Lote e CRM: a margem só nos convênios liberados; os outros serviços continuam.
  const catalog=await run('crmGetImportCatalog()');
  assert.deepEqual(catalog.map(r=>r.codigo+':'+r.servicos.join('+')),['tjba:digimais_saldo','saeb:consigx_margem','amigoz_33:amigoz_saque']);
 }
 // 3. Promotora sem nenhum convênio liberado: aviso no lugar do seletor.
 {
  const {doc,run}=load(u=>u.endsWith('/rpc/margem_convenios')?json([]):null);
  run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'op@exemplo.com'}};currentAccess=${JSON.stringify({role:'partner',active:true,allow_amigoz:true,services,modulos})};applyAccessUi();navigate('dashboard');`);
  await tick(20);
  doc.querySelector('aside nav [data-module="margem"]').click();await tick(40);
  assert.equal(doc.querySelector('#moduleUf'),null,'Sem seletor de estado');
  assert.match(doc.querySelector('[data-margem-vazio]').textContent,/Nenhum convênio de margem liberado/);
  assert.ok(doc.querySelector('#home').classList.contains('module-empty'),'Sem formulário de CPF');
 }
 console.log('margem convenios frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
