// Configurações › Integrações (Bancos e acessos): um bloco por banco contratado; os não contratados numa linha;
// Testar conexão chama a VPS sem pedir a senha; um teste que falha aparece no bloco.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
const source=fs.readFileSync('dist/index.html','utf8');
const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
const bancos=[{id:'digimais',nome:'Digi+',modo:'API e robô',acesso:'apoiarcred',servicos:'Consulta de saldo',liberado:true},
 {id:'master',nome:'Banco Master',modo:'Atendimento',acesso:'apoiarcred',servicos:'Saldo',liberado:false},
 {id:'consigx',nome:'ConsigX',modo:'Robô',acesso:'propria',servicos:'Margem',liberado:true,robos:3,logins:2,logins_ativos:1},
 {id:'amigoz',nome:'Amigoz',modo:'API',acesso:'propria',servicos:'Saque',liberado:true},
 {id:'aki',nome:'AKI Capital',modo:'API',acesso:'em_breve',servicos:'Saque',liberado:false}];
const ctx0={tenant_id:'t1',pode_configurar:true,amigoz:{liberado:true,credencial:'propria',configurado:true,teste_ok:true,testado_em:'2026-12-09T10:00:00Z',url:'https://api.amigoz.com.br',usuario:'emp'},bancos};
(async()=>{
 const calls=[];let fail=true;
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 w.fetch=async(u,o)=>{u=String(u);
  if(u.endsWith('/rpc/painel_resumo'))return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
  if(u.includes('/api/admin/integracoes')){calls.push([u.replace(/^.*\/api/,'/api'),o?.method,o?.body]);
   if(u.endsWith('/testar')){if(fail)return json({error:{message:'A Amigoz recusou o login. Confira usuário e senha.'}},422);return json({data:JSON.parse(JSON.stringify(ctx0))});}
   return json({data:JSON.parse(JSON.stringify(ctx0))});}
  return json([]);};
 const vctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),vctx,{filename:s});
 const run=c=>vm.runInContext(c,vctx),doc=w.document;
 run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'a@exemplo.com'}};refreshSession=async()=>{};
  currentAccess={role:'partner',active:true,services:[],tenant:{tenant_id:'t1',role:'administrador',active:true,permissions:['integracoes']}};applyAccessUi();
  navigate('settings');switchSettings('integrations');`);
 await tick(20);
 const items=[...doc.querySelectorAll('#integrationsList .integration-item')].map(e=>e.dataset.provider||'soon');
 assert.deepEqual(items,['digimais','consigx','amigoz','soon'],'Contratados, depois Em breve');
 assert.match(doc.querySelector('#integrationsList').textContent,/Não contratados: Banco Master/);
 assert.match(doc.querySelector('[data-provider="consigx"]').textContent,/1 de 3 robôs com login/);
 assert.match(doc.querySelector('[data-provider="digimais"]').textContent,/Acesso da ApoiarCred.*Nada a configurar/s);
 // Gerenciar logins leva a Meus robôs.
 doc.querySelector('[data-goto-settings="operation"]').click();await tick(5);
 assert.equal(doc.querySelector('#settings-tab-operation').getAttribute('aria-selected'),'true');
 run(`switchSettings('integrations')`);await tick(20);
 // Testar conexão: falha registrada no bloco; depois passa.
 doc.querySelector('#intAmigozTest').click();await tick(20);
 const test=calls.find(c=>c[0].endsWith('/testar'));
 assert.deepEqual(test,['/api/admin/integracoes/amigoz/testar','POST','{}'],'Sem senha no teste');
 assert.match(doc.querySelector('#integrationsStatus').textContent,/recusou o login/);
 assert.match(doc.querySelector('[data-provider="amigoz"] .pill').textContent,/Último teste falhou/);
 assert.ok(doc.querySelector('[data-provider="amigoz"] .pill').classList.contains('err'));
 fail=false;doc.querySelector('#intAmigozTest').click();await tick(20);
 assert.match(doc.querySelector('#integrationsStatus').textContent,/funcionando/);
 assert.match(doc.querySelector('[data-provider="amigoz"] .pill').textContent,/conectada/);
 console.log('bancos e acessos frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
