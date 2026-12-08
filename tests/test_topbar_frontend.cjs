// Topo fixo (Swiss design, etapa 2): busca de cliente por CPF ou nome com atalho "/" e fila ao vivo.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=body=>({ok:true,status:200,json:async()=>body,text:async()=>JSON.stringify(body)});
(async()=>{
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 assert.ok(scripts.indexOf('topbar.js')>scripts.indexOf('shell.js'),'topbar.js depois de shell.js');
 assert.match(source,/swiss\.css/,'Folha do Swiss design carregada');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,doc=w.document;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 const calls=[];
 const access={role:'admin',active:true,services:[{id:'digimais_saldo_parcela',enabled:true}]};
 w.fetch=async(u,o)=>{
  u=String(u);calls.push([u,o]);
  if(u.endsWith('/rpc/my_access'))return json(access);
  if(u.endsWith('/rpc/painel_resumo'))return json({contagens:[{tipo:'campanha',servico:'digimais_saldo_parcela',status:'aguardando',n:1505},{tipo:'campanha',servico:'digimais_saldo_parcela',status:'processando',n:80}],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
  return json([]);
 };
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 const run=c=>vm.runInContext(c,ctx);

 const form=doc.querySelector('.top .top-search'),live=doc.querySelector('#topLive');
 assert.ok(form&&live,'Busca e fila no topo');
 assert.ok(form.compareDocumentPosition(doc.querySelector('.account-actions'))&w.Node.DOCUMENT_POSITION_FOLLOWING,'Conta continua à direita');
 assert.equal(live.hidden,true,'Sem sessão, sem fila');

 run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'operador@exemplo.com'}};currentAccess=${JSON.stringify(access)};applyAccessUi();navigate('dashboard');`);
 await tick(20);run('updateTopbar()');
 assert.equal(live.hidden,false,'Fila aparece com sessão');
 assert.equal(doc.querySelector('#topLiveCount').textContent,'1.585');
 assert.match(doc.querySelector('#topLiveSub').textContent,/80 consultando/);
 assert.equal(live.dataset.state,'running');
 live.click();assert.equal(run('currentPage'),'dashboard','Fila abre o Início');

 // Atalho "/" foca a busca, mas não quando a pessoa está digitando em outro campo.
 doc.body.dispatchEvent(new w.KeyboardEvent('keydown',{key:'/',bubbles:true,cancelable:true}));
 assert.equal(doc.activeElement.id,'topSearch','"/" leva à busca');
 doc.activeElement.blur();
 const other=doc.querySelector('#crmQuery');other.focus();
 other.dispatchEvent(new w.KeyboardEvent('keydown',{key:'/',bubbles:true,cancelable:true}));
 assert.equal(doc.activeElement.id,'crmQuery','"/" dentro de outro campo é só uma barra');
 other.blur();

 // Buscar: abre Clientes e filtra pelo que foi digitado.
 const input=doc.querySelector('#topSearch');input.value=' 100.000.079-19 ';
 const before=calls.length;
 form.dispatchEvent(new w.Event('submit',{cancelable:true,bubbles:true}));await tick(20);
 assert.equal(run('currentPage'),'clients','Busca abre Clientes');
 assert.equal(doc.querySelector('#crmQuery').value,'100.000.079-19');
 const search=calls.slice(before).filter(([u])=>u.endsWith('/rpc/crm_filter_clients')).pop();
 assert.ok(search,'Consulta a base de clientes');
 assert.equal(JSON.parse(search[1].body).p_query,'100.000.079-19');
 assert.equal(input.value,'','Campo do topo limpa depois de buscar');
 console.log('topbar ok');
})().catch(e=>{console.error(e);process.exit(1);});
