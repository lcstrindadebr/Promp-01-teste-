// Fase 1b: na tela de Parceiros, a equipe libera o Saque complementar, os bancos e a API Amigoz da promotora.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=body=>({ok:true,status:200,json:async()=>body,text:async()=>JSON.stringify(body)});
(async()=>{
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 assert.ok(scripts.indexOf('promotora-modulos.js')>scripts.indexOf('partners.js'),'promotora-modulos.js depois de partners.js');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,doc=w.document;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 const calls=[];let state={saque:false,amigoz:null,simuladores:[
  {codigo:'amigoz',nome:'Amigoz',banco:'Amigoz',tipo:'amigoz',ativo:true,liberado:false,pendencia:'A API Amigoz não está configurada nesta promotora.'},
  {codigo:'aki_siape',nome:'AKI Capital · SIAPE',banco:'AKI Capital',tipo:'coeficiente',ativo:false,liberado:false,pendencia:'Simulador desativado pela ApoiarCred.'}]};
 const partner={user_id:'u2',tenant_id:'t2',name:'Promotora',email:'p@exemplo.com',active:true,allow_integrations:false,allow_amigoz:false,shared_quota:true,shared_daily_limit:100,
  access:{services:[],shared_quota:true,daily_limit:100,remaining:100}};
 w.fetch=async(u,o)=>{u=String(u);const b=o?.body?JSON.parse(o.body):null;
  if(u.endsWith('/rpc/admin_promotora_modulos')){calls.push(['modulos',b]);if(b.p_input)state={...state,saque:b.p_input.saque,
    amigoz:b.p_input.amigoz_credencial?{credencial:'apoiarcred'}:null,simuladores:state.simuladores.map(s=>({...s,liberado:b.p_input.simuladores.includes(s.codigo)})),
    ...('higienizacao' in b.p_input?{higienizacao:b.p_input.higienizacao}:{}),
    ...(b.p_input.hig_cobranca?{hig_cobranca:{...state.hig_cobranca,...b.p_input.hig_cobranca}}:{})};return json(state);}
  if(u.includes('/api/admin/parceiros')){calls.push(['parceiros',u,b]);return json(b?{data:{}}:{data:[partner]});}
  if(u.endsWith('/rpc/painel_resumo'))return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
  return json([]);};
 const ctx=dom.getInternalVMContext();const run=c=>vm.runInContext(c,ctx);
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'adm',email:'a@exemplo.com'}};currentAccess={role:'admin',active:true,services:[]};applyAccessUi();`);
 run(`refreshSession=async()=>{};`);
 await run('loadPartners()');await tick();
 const box=doc.querySelector('#partnerModules');
 assert.ok(box,'Bloco na tela de Parceiros');assert.equal(doc.querySelector('#pmBody').hidden,true);
 assert.match(doc.querySelector('#pmHint').textContent,/Salve o parceiro/);

 // Editar: carrega a liberação da promotora.
 doc.querySelector('[data-edit-partner="u2"]').click();await tick(12);
 assert.deepEqual(calls.find(c=>c[0]==='modulos')[1],{p_tenant:'t2'});
 assert.equal(doc.querySelector('#pmBody').hidden,false);
 const boxes=()=>[...doc.querySelectorAll('[data-pm-sim]')];
 assert.deepEqual(boxes().map(b=>[b.value,b.checked,b.disabled]),[['amigoz',false,true]],'Só os bancos ativos, desligados sem o módulo');
 assert.match(doc.querySelector('#pmSims').textContent,/Amigoz.*API.*A API Amigoz não está configurada/s);
 assert.match(doc.querySelector('#pmSims').textContent,/AKI Capital.*Consulta pela API.*ainda não tem a API/s,'AKI como API ainda indisponível, não simulador');
 assert.equal(doc.querySelector('.partner-module-pending input').disabled,true);

 // Liga o módulo sem banco: recusa no painel.
 const saque=doc.querySelector('#pmSaque');saque.checked=true;saque.dispatchEvent(new w.Event('change'));
 assert.ok(boxes().every(b=>!b.disabled));
 calls.length=0;doc.querySelector('#partnerForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(12);
 assert.match(doc.querySelector('#pmStatus').textContent,/ao menos um banco/);assert.equal(calls.length,0,'Nada salvo');

 // AKI e Amigoz com a credencial ApoiarCred: a pendência some e a liberação é salva antes do parceiro.
 boxes().forEach(b=>{b.checked=true;});
 const cred=doc.querySelector('#pmAmigozCred');cred.value='apoiarcred';cred.dispatchEvent(new w.Event('change'));
 assert.doesNotMatch(doc.querySelector('#pmSims').textContent,/não está configurada/);
 boxes().forEach(b=>{b.checked=true;});
 doc.querySelector('#partnerForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(20);
 assert.deepEqual(calls[0],['modulos',{p_tenant:'t2',p_input:{saque:true,simuladores:['amigoz'],amigoz_credencial:'apoiarcred'}}]);
 assert.equal(calls[1][0],'parceiros','Depois o parceiro');
 assert.equal(doc.querySelector('#pmBody').hidden,true,'Formulário limpo ao terminar');
 // Banco sem a liberação da higienização: o bloco fica oculto (acima, nada foi enviado sobre ela).
 assert.ok(!('higienizacao' in calls[0][1].p_input));

 // Higienização de dados: a equipe bloqueia e libera por promotora; salva junto com o Saque.
 state={...state,higienizacao:true};calls.length=0;
 doc.querySelector('[data-edit-partner="u2"]').click();await tick(12);
 const hig=doc.querySelector('#partnerHigienizacao');
 assert.equal(hig.hidden,false);assert.equal(doc.querySelector('#pmHigBody').hidden,false);
 assert.equal(doc.querySelector('#pmHig').checked,true,'Liberada');
 doc.querySelector('#pmHig').checked=false;
 calls.length=0;doc.querySelector('#partnerForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(20);
 assert.equal(calls[0][0],'modulos');assert.equal(calls[0][1].p_input.higienizacao,false,'Bloqueio enviado');
 assert.equal(state.higienizacao,false);
 assert.equal(doc.querySelector('#pmHigBody').hidden,true,'Bloco volta ao aviso ao limpar');
 assert.ok(!('hig_cobranca' in calls[0][1].p_input),'Banco sem preço por parceiro: nada enviado');

 // Cobrança e preço por CPF da higienização, por promotora.
 state={...state,higienizacao:true,hig_cobranca:{cobrar:null,preco:null,cobrar_empresa:false,preco_padrao:1}};
 doc.querySelector('[data-edit-partner="u2"]').click();await tick(12);
 assert.equal(hig.closest('[data-step="3"]')!==null,true,'Bloco na etapa 3');
 assert.equal(doc.querySelector('#pmHigCob').hidden,false);
 assert.equal(doc.querySelector('#pmHigCobrar').value,'');
 assert.match(doc.querySelector('#pmHigCobInfo').textContent,/Sem cobrança/);
 assert.match(doc.querySelector('#pmHigPreco').placeholder,/Padrão: R\$/);
 doc.querySelector('#pmHigCobrar').value='sim';doc.querySelector('#pmHigCobrar').dispatchEvent(new w.Event('change',{bubbles:true}));
 doc.querySelector('#pmHigPreco').value='0.35';doc.querySelector('#pmHigPreco').dispatchEvent(new w.Event('input',{bubbles:true}));
 await tick(4);
 assert.match(doc.querySelector('#pmHigCobInfo').textContent,/Cobrada.*0,35/);
 assert.match(doc.querySelector('#partnerSummary').textContent,/Higienização de dados.*cobrada a R\$\s?0,35 por CPF/);
 doc.querySelector('#pmHigPreco').value='0';
 calls.length=0;doc.querySelector('#partnerForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(20);
 assert.equal(calls.length,0,'Preço inválido não salva');
 assert.match(doc.querySelector('#pmStatus').textContent,/R\$ 0,01/);
 doc.querySelector('#pmHigPreco').value='0.35';
 doc.querySelector('#partnerForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(20);
 assert.deepEqual(calls[0][1].p_input.hig_cobranca,{cobrar:true,preco:0.35});
 assert.equal(doc.querySelector('#pmHigCob').hidden,true,'Limpo ao terminar');
 console.log('promotora modulos frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
