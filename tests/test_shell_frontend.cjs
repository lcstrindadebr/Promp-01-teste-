// Estrutura do painel (Fase 1): ordem do menu, Configurações x Administração e menu de conta,
// com todos os scripts carregados na ordem da página.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=6)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
function page(access){
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 w.fetch=async u=>{
  const body=String(u).endsWith('/rpc/my_access')?access:[];
  return {ok:true,status:200,json:async()=>body,text:async()=>JSON.stringify(body)};
 };
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 return {w,doc:w.document,run:code=>vm.runInContext(code,ctx)};
}
(async()=>{
 // Administrador.
 const a=page({role:'admin',active:true,services:[{id:'digimais_saldo_parcela',enabled:true},{id:'tjba_margem',enabled:true}]});
 a.run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{email:'operador@exemplo.com'}};`);
 a.doc.querySelector('#accountEmail').textContent='operador@exemplo.com';
 a.run(`currentAccess={role:'admin',active:true,services:[{id:'digimais_saldo_parcela',enabled:true},{id:'tjba_margem',enabled:true}]};applyAccessUi();`);
 await tick();
 const order=[...a.doc.querySelectorAll('aside nav button')].filter(b=>!b.hidden||b.dataset.page==='admin').map(b=>b.dataset.page||'módulo:'+b.dataset.module);
 assert.deepEqual(order,['dashboard','clients','opportunities','módulo:saldo','módulo:margem','módulo:saque','boletos','atendimento','settings','admin'],'Menu na ordem do trabalho (Atendimento só para a equipe ApoiarCred)');
 assert.deepEqual([...a.doc.querySelectorAll('aside nav .nav-group')].map(g=>g.textContent),['Comercial','Módulos','Sistema'],'Grupos do menu');
 assert.equal(a.doc.querySelector('aside nav .nav-group:last-of-type').nextElementSibling.dataset.page,'atendimento','Sistema: Atendimento (equipe) e depois Configurações');
 assert.equal(a.doc.querySelector('[data-page="admin"]').hidden,false,'Administrador vê Administração');
 // Configurações: só as abas da própria operação.
 a.doc.querySelector('[data-page="settings"]').click();
 assert.equal(a.doc.querySelector('#settings').dataset.mode,'personal');
 assert.equal(a.doc.querySelector('#settings > h1').textContent,'Configurações');
 assert.equal(a.doc.querySelector('#settings-tab-robots').dataset.group,'admin');
 assert.equal(a.doc.querySelector('#settings-tab-operation').dataset.group,'personal');
 assert.equal(a.doc.querySelector('#pageBreadcrumb').textContent,'Configurações');
 // Administração: abre na primeira aba de administração e marca o item do menu.
 a.doc.querySelector('[data-page="admin"]').click();
 assert.equal(a.run('currentPage'),'settings');
 assert.equal(a.doc.querySelector('#settings').dataset.mode,'admin');
 assert.equal(a.doc.querySelector('#settings > h1').textContent,'Administração');
 assert.equal(a.doc.querySelector('[data-settings-section][aria-selected="true"]').dataset.group,'admin');
 assert.ok(a.doc.querySelector('[data-page="admin"]').classList.contains('active'));
 assert.ok(!a.doc.querySelector('[data-page="settings"]').classList.contains('active'));
 // Menu de conta: nome e inicial, abre, "Minha conta" leva à aba Conta em Configurações, Esc fecha.
 const trigger=a.doc.querySelector('#accountMenuButton'),menu=a.doc.querySelector('#accountMenu');
 assert.equal(trigger.querySelector('.account-name').textContent,'operador');
 assert.equal(trigger.querySelector('.account-avatar').textContent,'O');
 assert.ok(menu.contains(a.doc.querySelector('#accountEmail'))&&menu.contains(a.doc.querySelector('#topLogout')),'E-mail e Sair dentro do menu');
 trigger.click();assert.equal(menu.hidden,false);assert.equal(trigger.getAttribute('aria-expanded'),'true');
 menu.dispatchEvent(new a.w.KeyboardEvent('keydown',{key:'Escape',bubbles:true}));assert.equal(menu.hidden,true);
 trigger.click();[...menu.querySelectorAll('[role="menuitem"]')].find(b=>b.textContent==='Minha conta').click();
 assert.equal(menu.hidden,true);assert.equal(a.run('currentPage'),'settings');
 assert.equal(a.doc.querySelector('#settings').dataset.mode,'personal');
 assert.equal(a.doc.querySelector('#settings-tab-account').getAttribute('aria-selected'),'true');
 // Outras páginas continuam funcionando.
 a.doc.querySelector('[data-page="clients"]').click();assert.equal(a.run('currentPage'),'clients');
 assert.ok(a.doc.querySelector('[data-page="clients"]').classList.contains('active'));
 // Recolher menu fica embaixo do menu lateral.
 assert.equal(a.doc.querySelector('aside').lastElementChild.id,'sidebarToggle');

 // Componentes: um tom de etiqueta por resultado, ações da campanha juntas no cabeçalho, exportações na lista.
 const tones=a.run(`['Concluída','Já vendeu','Inadimplência administrativa','Inadimplência jurídica','Não é cliente','Erro','Revisão','Consulta interrompida','Processando','Aguardando','Outro'].map(statusTone)`);
 // Dicionário único de status (status.js): âmbar = atenção, vermelho = bloqueio, cinza = neutro.
 assert.deepEqual([...tones],['ok','muted','err','err','muted','warn','warn','warn','run','wait','wait']);
 const headActions=a.doc.querySelector('#campaignDetail .campaign-head-actions');
 for(const id of ['pauseCampaign','redoCampaign','campaignWebhook'])assert.ok(headActions.querySelector('#'+id),id+' no cabeçalho da campanha');
 assert.ok(a.doc.querySelector('#campaignDetail .tablecard .tablehead .campaign-list-actions #exportCampaign'),'Exportar junto da lista');

 // Parceiro sem abas de administração: não vê Administração.
 const p=page({role:'partner',active:true,services:[{id:'digimais_saldo_parcela',enabled:true}]});
 p.run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600};
 currentAccess={role:'partner',active:true,services:[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true,daily_limit:10,remaining:10,used:0}]};applyAccessUi();`);
 await tick();
 for(const id of ['users','robots','digimais-api','partners','amigoz-api','simuladores','minio'])p.doc.querySelector('#settings-tab-'+id).hidden=true;
 await tick();
 assert.equal(p.doc.querySelector('[data-page="admin"]').hidden,true,'Parceiro não vê Administração');
 console.log('shell frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
