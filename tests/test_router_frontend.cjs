// Endereço por página: cada página tem o seu endereço; recarregar (com a sessão salva) volta à mesma
// página sem pedir login; Voltar e Avançar andam entre as páginas; endereço sem permissão cai no Início.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=body=>({ok:true,status:200,json:async()=>body,text:async()=>JSON.stringify(body)});
const source=fs.readFileSync('dist/index.html','utf8');
const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
const modulos=[
 {id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,provedores:[{id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true}],resultados:[]},
 {id:'saque',nome:'Saque complementar',descricao:'',icone:'coin',ordem:4,provedores:[{id:'amigoz',nome:'Amigoz',tipo:'api',servico:'amigoz',individual:true,lote:true}],resultados:[]}];
const CLIENT='11111111-2222-4333-8444-555555555555',LOTE='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const access={role:'partner',active:true,allow_amigoz:true,services:[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true}],modulos};
// Abre o painel como depois de recarregar a página no endereço dado, com "Manter conectado".
async function reload(url,saved=true){
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url,runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 if(saved)w.localStorage.setItem('apoiarcred-auth:https://test.supabase.co',JSON.stringify({access_token:'t',refresh_token:'r',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'u1',email:'op@exemplo.com'}}));
 w.fetch=async u=>{u=String(u);
  if(u.endsWith('/auth/v1/user'))return json({id:'u1',email:'op@exemplo.com'});
  if(u.endsWith('/rpc/my_access'))return json(access);
  if(u.endsWith('/rpc/painel_resumo'))return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
  if(u.includes('/rest/v1/crm_cadastros'))return json([{cliente_id:CLIENT,cpf:'00000000191',nome:'Maria Teste',user_id:'u1'}]);
  return json([]);};
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 await tick(60);
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
(async()=>{
 assert.equal(scripts.at(-1),'router.js','router.js carrega por último');
 // Recarregar no Saque › Em lote: sessão restaurada, mesma página, sem tela de login.
 let {w,doc,run}=await reload('https://painel.test/#/modulos/saque/lotes');
 assert.equal(doc.querySelector('#loginPage').hidden,true,'Não pede login de novo');
 assert.equal(run('currentPage'),'campaigns');assert.equal(run('currentModule'),'saque');
 assert.equal(doc.querySelector('#campaigns h1').textContent,'Consulta em lote · Saque complementar');
 assert.equal(w.location.hash,'#/modulos/saque/lotes');
 assert.equal(doc.title,'Saque complementar · Consulta em lote · ApoiarCred');

 // Cada troca de página muda o endereço.
 doc.querySelector('[data-consultation="home"]').click();await tick(20);
 assert.equal(w.location.hash,'#/modulos/saque');
 doc.querySelector('aside nav [data-module="saldo"]').click();await tick(30);
 assert.equal(w.location.hash,'#/modulos/saldo');
 doc.querySelector('aside nav button[data-page="clients"]').click();await tick(20);
 assert.equal(w.location.hash,'#/clientes');
 run(`navigate('settings');switchSettings('account')`);await tick(20);
 assert.equal(w.location.hash,'#/configuracoes/conta');

 // Voltar e Avançar.
 w.history.back();await tick(40);
 assert.equal(w.location.hash,'#/clientes');assert.equal(run('currentPage'),'clients');
 w.history.back();await tick(40);
 assert.equal(run('currentPage'),'home');assert.equal(run('currentModule'),'saldo');
 w.history.forward();await tick(40);
 assert.equal(run('currentPage'),'clients');

 // Endereço de módulo não liberado: vai ao Início e corrige o endereço.
 ({w,doc,run}=await reload('https://painel.test/#/modulos/margem'));
 assert.equal(run('currentPage'),'dashboard');assert.equal(w.location.hash,'#/inicio');

 // Sem sessão salva: pede login e, ao entrar, abre a página do endereço.
 ({w,doc,run}=await reload('https://painel.test/#/clientes',false));
 assert.equal(doc.querySelector('#loginPage').hidden,false,'Sem sessão, tela de login');
 assert.equal(w.location.hash,'#/clientes','O endereço é mantido até entrar');
 run(`session={access_token:'t',refresh_token:'r',expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'u1',email:'op@exemplo.com'}};`);
 await run('openPanel()');await tick(30);
 assert.equal(run('currentPage'),'clients');assert.equal(w.location.hash,'#/clientes');
 // Ficha do cliente com endereço próprio; o Voltar fecha a ficha e fica em Clientes.
 ({w,doc,run}=await reload('https://painel.test/#/clientes/'+CLIENT));
 assert.equal(run('currentPage'),'clients');
 let ficha=doc.querySelector('dialog.crm-client-drawer');
 assert.ok(ficha&&ficha.open,'Ficha aberta pelo endereço');
 await tick(20);
 assert.equal(w.location.hash,'#/clientes/'+CLIENT);
 assert.equal(ficha.querySelector('h2').textContent,'Ficha · Maria Teste','Título com o nome do cadastro');
 assert.match(ficha.textContent,/CPF: 000\.000\.001-91/);
 assert.equal(doc.title,'Ficha do cliente · ApoiarCred');
 w.history.back();await tick(40);
 assert.ok(!doc.querySelector('dialog.crm-client-drawer[open]'),'Voltar fecha a ficha');
 assert.equal(run('currentPage'),'clients');assert.equal(w.location.hash,'#/clientes');
 // Abrir pela lista e fechar pelo botão (ou Esc) tira a entrada do histórico.
 run(`crmOpenClientProfile({cliente_id:'${CLIENT}',nome:'Maria Teste',cpf:'00000000191'})`);await tick(20);
 assert.equal(w.location.hash,'#/clientes/'+CLIENT);
 ficha=doc.querySelector('dialog.crm-client-drawer[open]');ficha.querySelector('header button').click();await tick(40);
 assert.equal(w.location.hash,'#/clientes','Fechar volta ao endereço da lista');
 assert.equal(run('currentPage'),'clients');
 // Simulador (painel role=dialog): Voltar fecha o painel sem trocar de página.
 run(`coefPanel.hidden=false`);await tick(10);
 w.history.back();await tick(40);
 assert.equal(doc.querySelector('#coefPanel').hidden,true,'Voltar fecha o simulador');
 assert.equal(run('currentPage'),'clients');assert.equal(w.location.hash,'#/clientes');

 // Lote aberto: endereço com o id; recarregar abre o mesmo lote quando a lista chega.
 ({w,doc,run}=await reload('https://painel.test/#/modulos/saldo/lotes/'+LOTE));
 assert.equal(run('currentPage'),'campaigns');
 run(`campaigns=[{id:'${LOTE}',nome:'Lote A',servico:'digimais_saldo_parcela',created_at:new Date().toISOString()}];render();`);await tick(20);
 assert.equal(run('activeCampaign'),LOTE,'Abre o lote do endereço');
 assert.equal(w.location.hash,'#/modulos/saldo/lotes/'+LOTE);
 run(`activeCampaign=null;renderCampaigns();`);await tick(20);
 assert.equal(w.location.hash,'#/modulos/saldo/lotes','Fechar o lote volta ao endereço da lista');
 console.log('router frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
