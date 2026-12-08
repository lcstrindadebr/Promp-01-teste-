// Configurações · logins do ConsigX: a promotora cadastra um login por robô contratado e marca os convênios
// de cada login. A equipe ApoiarCred continua com o acesso por robô (tela antiga).
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
function load(handler){
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 assert.ok(scripts.indexOf('consigx-logins.js')>scripts.indexOf('tjba.js'),'consigx-logins.js depois de tjba.js');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};w.confirm=()=>true;
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 w.fetch=async(u,o={})=>{u=String(u);const body=typeof o.body==='string'?JSON.parse(o.body):null;return handler(u,body)||json([]);};
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 vm.runInContext('askConfirm=async()=>true',ctx);
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
const convenios=[{codigo:'saeb',nome:'Governo do Estado da Bahia (SAEB)',uf:'BA',atendido:true},{codigo:'suprev',nome:'Superintendência de Previdência (SUPREV)',uf:'BA',atendido:false},{codigo:'tjba',nome:'Tribunal de Justiça da Bahia (TJBA)',uf:'BA',atendido:true},{codigo:'pmssa',nome:'Prefeitura de Salvador',uf:'XX',atendido:false}];
(async()=>{
 {
  const calls=[];let state={contratados:2,pode_editar:true,acesso_antigo:false,convenios,logins:[
   {id:'l1',apelido:'Governo da Bahia',usuario:'gov',ativo:true,convenios:['saeb','tjba'],no_contrato:true,em_uso:true}]};
  const {w,doc,run}=load((u,b)=>{
   if(u.endsWith('/rpc/consigx_logins')){
    calls.push(b);
    const i=b.p_input;
    if(i?.acao==='salvar'&&!i.id)state={...state,logins:[...state.logins,{id:'l2',apelido:i.apelido,usuario:i.usuario,ativo:i.ativo,convenios:i.convenios,no_contrato:true,em_uso:false}],
     convenios:convenios.map(c=>({...c,atendido:true}))};
    if(i?.acao==='remover')state={...state,logins:state.logins.filter(l=>l.id!==i.id)};
    return json(state);
   }
  });
  run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'p@exemplo.com'}};refreshSession=async()=>{};currentAccess={role:'partner',active:true,services:[],tenant:{permissions:['acesso.portais']}};`);
  await run('loadTjbaSettings()');await tick();
  assert.deepEqual(calls[0],{},'Lê os logins');
  assert.equal(doc.querySelector('#consigxLogins').hidden,false,'Promotora vê os logins');
  for(const id of ['#tjbaAccessPicker','#editTjbaAccess','#tjbaCredentials'])assert.equal(doc.querySelector(id).hidden,true,'Acesso antigo escondido: '+id);
  assert.equal(doc.querySelector('#cxlCount').textContent,'1 de 2');assert.equal(doc.querySelector('#cxlContratados').textContent,'2');
  assert.equal(doc.querySelector('#cxlFalta').textContent,'2');assert.match(doc.querySelector('#cxlSemLogin').textContent,/Sem robô:.*SUPREV.*ficam na fila/s,'Avisa convênio sem robô');
  const item=doc.querySelector('.cxl-item');
  assert.match(item.textContent,/Robô 1 · Governo da Bahia.*Ligado.*Consultando.*ConsigX.*usuário gov.*Bahia.*SAEB.*TJBA/s);
  const slot=doc.querySelectorAll('.cxl-item')[1];assert.match(slot.textContent,/Robô 2.*Disponível.*Configurar robô/s,'Robô contratado sem configuração');
  assert.equal(item.querySelector('[data-cxl-remove]').disabled,true,'Login consultando não é removido');
    // Configurar o Robô 2: consignatária ConsigX, estado e só o convênio ainda sem robô vem marcado; validação antes de enviar.
  doc.querySelector('[data-cxl-new="2"]').click();
  assert.equal(doc.querySelector('#cxlFormTitle').textContent,'Configurar o Robô 2');
  assert.equal(doc.querySelector('#cxlConsignataria').value,'consigx');
  assert.equal(doc.querySelector('#cxlUf').value,'BA');
  assert.equal(doc.querySelector('#cxlList').hidden,true);
  assert.equal(doc.querySelector('#cxlForm').hidden,false);
  const checked=()=>[...doc.querySelectorAll('#cxlConvs input:checked')].map(b=>b.value);
  assert.deepEqual(checked(),['suprev']);
  assert.match(doc.querySelector('#cxlConvs').textContent,/Já está no Robô 1/);
  doc.querySelector('#cxlForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();
  assert.equal(doc.querySelector('#cxlStatus').textContent,'Informe o usuário do ConsigX.');
  doc.querySelector('#cxlApelido').value='Previdência';doc.querySelector('#cxlUsuario').value='prev';
  doc.querySelector('#cxlForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();
  assert.equal(doc.querySelector('#cxlSenha').getAttribute('aria-invalid'),'true','Login novo exige senha');
  assert.equal(calls.length,1,'Nada enviado com erro');
  doc.querySelector('#cxlSenha').value='s2';
  // Outro estado: só os convênios dele aparecem e as marcações saem.
  doc.querySelector('#cxlUf').value='XX';doc.querySelector('#cxlUf').dispatchEvent(new w.Event('change'));
  assert.deepEqual([...doc.querySelectorAll('#cxlConvs input')].map(b=>b.value),['pmssa']);assert.deepEqual(checked(),[]);
  doc.querySelector('#cxlUf').value='BA';doc.querySelector('#cxlUf').dispatchEvent(new w.Event('change'));
  doc.querySelector('#cxlConvs input[value="suprev"]').checked=true;
  doc.querySelector('#cxlForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(12);
  assert.deepEqual(calls[1],{p_input:{acao:'salvar',apelido:'Previdência',usuario:'prev',senha:'s2',ativo:true,convenios:['suprev'],convenios_outros:[]}});
  assert.equal(doc.querySelector('#cxlSenha').value,'','Senha some do formulário');
  assert.equal(doc.querySelector('#cxlForm').hidden,true);
  assert.equal(doc.querySelectorAll('.cxl-item').length,2);
  assert.equal(doc.querySelector('#cxlSemLogin').hidden,true);
  assert.equal(doc.querySelector('[data-cxl-new]'),null,'Todos os robôs configurados');
  assert.match(doc.querySelector('#cxlAddHint').textContent,/fale com a ApoiarCred/);
  // Editar sem trocar o usuário: senha em branco mantém a atual.
  doc.querySelector('[data-cxl-edit="l2"]').click();
  assert.equal(doc.querySelector('#cxlUsuario').value,'prev');
  assert.equal(doc.querySelector('#cxlFormTitle').textContent,'Editar o Robô 2');
  doc.querySelector('#cxlApelido').value='';
  // Convênio fora da lista: digitado no estado escolhido.
  assert.equal(doc.querySelectorAll('#cxlUf option').length>=27,true,'Todos os estados');
  doc.querySelector('#cxlOutro').value='  Prefeitura de   Salvador ';doc.querySelector('#cxlOutroAdd').click();
  assert.match(doc.querySelector('#cxlConvs').textContent,/Prefeitura de Salvador.*Digitado/s);
  doc.querySelector('#cxlForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(12);
  assert.deepEqual(calls[2].p_input,{acao:'salvar',apelido:'ConsigX · prev',usuario:'prev',senha:'',ativo:true,convenios:['suprev'],convenios_outros:[{uf:'BA',nome:'Prefeitura de Salvador'}],id:'l2'});
  doc.querySelector('[data-cxl-remove="l2"]').click();await tick(12);
  assert.deepEqual(calls[3],{p_input:{acao:'remover',id:'l2'}});
  assert.equal(doc.querySelectorAll('.cxl-item:not(.cxl-slot)').length,1);
  assert.ok(doc.querySelector('[data-cxl-new="2"]'),'Robô volta a ficar disponível');
 }
 {
  // A equipe ApoiarCred usa os mesmos robôs; a tela antiga só volta com o banco sem os robôs.
  const calls=[];
  const {doc,run}=load(u=>{
   if(u.endsWith('/rpc/consigx_logins')){calls.push('logins');return json({contratados:3,pode_editar:true,acesso_antigo:false,convenios,logins:[]});}
  });
  run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'a',email:'a@exemplo.com'}};refreshSession=async()=>{};currentAccess={role:'admin',active:true,services:[]};`);
  await run('loadTjbaSettings()');await tick();
  assert.equal(calls.length,1);
  assert.equal(doc.querySelector('#consigxLogins').hidden,false,'Equipe vê Meus robôs');
  assert.equal(doc.querySelector('#tjbaAccessPicker').hidden,true,'Tela antiga escondida');
  assert.equal(doc.querySelectorAll('[data-cxl-new]').length,3);
 }
 {
  const {doc,run}=load(u=>{
   if(u.endsWith('/rpc/consigx_logins'))return json({code:'PGRST202',message:'not found'},404);
   if(u.endsWith('/rpc/manage_consigx_access'))return json({shared:{configured:false},robots:[]});
  });
  run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'a',email:'a@exemplo.com'}};refreshSession=async()=>{};currentAccess={role:'admin',active:true,services:[]};`);
  await run('loadTjbaSettings()');await tick();
  assert.equal(doc.querySelector('#consigxLogins').hidden,true,'Banco antigo: tela antiga');
 }
 console.log('consigx logins frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
