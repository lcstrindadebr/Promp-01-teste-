// Revisão pedida pelo atendente: etiqueta no card do Atendimento, pedir/retirar a revisão; o usuário vê o
// aviso que desce do topo e some, o menu "Solicitação de boleto" com o número e corrige os dados na janela.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
const saldoResults=[{codigo:'aguardando',rotulo:'Aguardando',curto:'Na fila',estado:'fila',icone:'clock'},{codigo:'concluida',rotulo:'Cliente com saldo',curto:'Cliente',estado:'positivo',icone:'ok'}];
const modulos=[{id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,resultados:saldoResults,provedores:[
 {id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true},
 {id:'master',nome:'Master',tipo:'manual',servico:'master_saldo',individual:true,lote:false}]}];
const services=[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true}];
function load(state){
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 assert.ok(scripts.indexOf('pedidos.js')>scripts.indexOf('modules.js'),'pedidos.js depois de modules.js');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;state.timers=[];const st=w.setTimeout;w.setTimeout=(f,ms)=>ms>=1000?(state.timers.push(f),0):st(f,ms);w.URL.createObjectURL=()=>'blob:pdf';w.URL.revokeObjectURL=()=>{};
 w.HTMLAnchorElement.prototype.click=function(){state.saved=this.download;};w.HTMLElement.prototype.scrollIntoView=function(){};w.confirm=()=>true;
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async t=>{state.copied=t;}}});
 w.fetch=async(u,o={})=>{
  u=String(u);const body=typeof o.body==='string'?JSON.parse(o.body):null;
  if(u.includes('/storage/v1/object/authenticated/')){(state.downloads=state.downloads||[]).push(u);return {ok:true,status:200,blob:async()=>new w.Blob(['%PDF'],{type:'application/pdf'})};}
  if(u.includes('/storage/v1/object/')){(state.uploads=state.uploads||[]).push({url:u,type:o.headers['Content-Type'],name:o.body?.name});return json({Key:'ok'});}
  if(u.includes('/rest/v1/pedidos?'))return json(state.pedidos);
  const rpc=u.match(/\/rpc\/([a-z_]+)/)?.[1];
  if(rpc&&state.calls){(state.calls[rpc]=state.calls[rpc]||[]).push(body);}
  if(rpc==='pedido_saldo_master'){
   const p={id:'p-new',modulo:'saldo',provedor:'master',nome:body.p_nome,cpf:body.p_cpf,convenio:body.p_convenio,valor_parcela:body.p_valor_parcela,status:'aguardando',resultado:{},created_at:new Date().toISOString()};
   state.pedidos=[p,...state.pedidos];return json(p);
  }
  if(rpc==='pedido_boleto')return json({id:'b-new'});
  if(rpc==='atendimento_listar')return json(body.p_abertos===false?(state.respondidos||[]):(state.fila||[]));
  if(rpc==='atendimento_assumir'){state.fila=state.fila.map(p=>p.id===body.p_id?{...p,status:'solicitado'}:p);return json({});}
  if(rpc==='atendimento_responder'){const p=state.fila.find(x=>x.id===body.p_id);state.fila=state.fila.filter(x=>x.id!==body.p_id);(state.respondidos=state.respondidos||[]).push({...p,status:body.p_status,resultado:body.p_resultado,respondido_em:new Date().toISOString()});return json({});}
  if(rpc==='pedidos_revisao_pendentes')return json(state.pendentes||[]);
  if(rpc==='pedido_revisao_responder'){state.pendentes=[];state.pedidos=state.pedidos.map(p=>p.id===body.p_id?{...p,revisao_respondida_em:now,dados:{...p.dados,...body.p_dados}}:p);return json({});}
  if(rpc==='atendimento_pedir_revisao'){state.fila=state.fila.map(p=>p.id===body.p_id?{...p,revisao_motivo:body.p_motivo,revisao_detalhe:body.p_detalhe||null,revisao_pedida_em:now,revisao_respondida_em:null}:p);return json({});}
  if(rpc==='painel_resumo')return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
  return json([]);
 };
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 vm.runInContext('askConfirm=async()=>true',ctx);
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
const login=(run,access)=>run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'operador@exemplo.com'}};currentAccess=${JSON.stringify(access)};applyAccessUi();navigate('dashboard');`);
const now=new Date().toISOString();
(async()=>{
 const tenant={tenant_id:'t1',role:'operador',active:true,permissions:['boleto.solicitar','consulta.digimais.individual']};
 // 1. Usuário: aviso ao entrar, badge no menu, seção "Precisam da sua ação" e a janela de correção.
 {
  const pedido={id:'b1',modulo:'boleto',provedor:'digimais',nome:'Maria Souza',cpf:'52998224725',status:'solicitado',produto:'cartao_consignado',
   dados:{direto:true,email:'m@x.com',cep:'40000000',logradouro:'Rua A',numero:'10',bairro:'Centro',cidade:'Salvador',uf:'BA'},resultado:{},created_at:now,
   revisao_motivo:'endereco',revisao_detalhe:'O CEP não bate com a rua.',revisao_pedida_em:now};
  const state={pedidos:[pedido],calls:{},pendentes:[{id:'b1',modulo:'boleto',provedor:'digimais',nome:'Maria Souza',motivo:'endereco',detalhe:'O CEP não bate com a rua.',pedida_em:now}]};
  const {w,doc,run}=load(state);
  login(run,{role:'partner',active:true,services,modulos,tenant});await tick(30);
  const nav=doc.querySelector('aside nav button[data-page="boletos"]');
  assert.equal(nav.querySelector('span').textContent,'Solicitação de boleto','Menu renomeado');
  assert.equal(nav.querySelector('.nav-badge').hidden,false);assert.equal(nav.querySelector('.nav-badge').textContent,'1');
  const notice=doc.querySelector('.rev-notice');
  assert.equal(notice.hidden,false,'Aviso aparece ao entrar');assert.ok(notice.classList.contains('is-in'),'Aviso desce');
  assert.match(notice.textContent,/Um pedido precisa da sua ação.*Maria Souza · Endereço incorreto/s);
  // Some sozinho depois de alguns segundos.
  state.timers.splice(0).forEach(f=>f());await tick();
  assert.ok(!notice.classList.contains('is-in'),'Aviso some');
  // Não repete o aviso para o mesmo pedido.
  await run('checkRevisoes()');await tick(10);
  assert.ok(!notice.classList.contains('is-in'),'Sem aviso repetido');
  // Página: seção no topo e o botão Revisar.
  run(`navigate('boletos')`);await tick(20);
  assert.equal(doc.querySelector('#boletosTitle').textContent,'Solicitação de boleto');
  assert.equal(doc.querySelector('#revPendentes').hidden,false);
  assert.match(doc.querySelector('#revPendentes').textContent,/Endereço incorreto.*Maria Souza.*O CEP não bate/s);
  assert.ok(doc.querySelector('#boletosRows tr.rev-row'),'Linha destacada');
  assert.match(doc.querySelector('#boletosRows').textContent,/Precisa da sua ação/);
  doc.querySelector('#revPendentes [data-revisao-open="b1"]').click();await tick(10);
  const dialog=doc.querySelector('dialog.rev-dialog');
  assert.ok(dialog&&dialog.open,'Janela de revisão');
  assert.equal(dialog.querySelector('[name="cep"]').value,'40000-000','Campos do endereço preenchidos');
  assert.equal(dialog.querySelector('[name="numero"]').value,'10');
  assert.equal(dialog.querySelector('.rev-foco [name="cep"]')?.value,'40000-000','Campos do motivo primeiro');
  assert.equal(dialog.querySelector('[name="email"]').value,'m@x.com','Outros dados da proposta também podem ser alterados');
  assert.equal(dialog.querySelector('[name="produto"]').value,'cartao_consignado');
  assert.ok(!dialog.querySelector('[name="cpf"]'),'CPF não muda');
  dialog.querySelector('[data-rev-send]').click();await tick();
  assert.match(dialog.querySelector('.boleto-status').textContent,/Altere algum dado ou escreva/);
  dialog.querySelector('[name="email"]').value='';dialog.querySelector('[data-rev-send]').click();await tick();
  assert.match(dialog.querySelector('.boleto-status').textContent,/Preencha: E-mail/);
  dialog.querySelector('[name="email"]').value='novo@x.com';dialog.querySelector('[name="produto"]').value='cartao_beneficio';
  dialog.querySelector('[name="numero"]').value='620';dialog.querySelector('[name="cep"]').value='41820-020';
  dialog.querySelector('#revResposta').value='Corrigi o número.';
  dialog.querySelector('[data-rev-send]').click();await tick(20);
  assert.deepEqual(state.calls.pedido_revisao_responder[0],{p_id:'b1',p_resposta:'Corrigi o número.',p_dados:{cep:'41820-020',numero:'620',produto:'cartao_beneficio',email:'novo@x.com'}},'Envia só o que mudou');
  assert.ok(!doc.querySelector('dialog.rev-dialog'),'Fecha a janela');
  assert.equal(doc.querySelector('#revPendentes').hidden,true,'Sai da seção');
  assert.equal(nav.querySelector('.nav-badge').hidden,true,'Badge some');
  assert.match(doc.querySelector('#boletosRows').textContent,/Revisão enviada/);
 }
 // 2. Atendimento: etiqueta no card; pedir e retirar a revisão.
 {
  const base={modulo:'boleto',provedor:'digimais',cpf:'52998224725',produto:'cartao_consignado',dados:{email:'m@x.com'},resultado:{},created_at:now,empresa:'Promotora',atendente:'Equipe'};
  const state={pedidos:[],calls:{},fila:[{...base,id:'a1',nome:'Ana',status:'solicitado',revisao_motivo:'endereco',revisao_detalhe:'CEP errado',revisao_pedida_em:now},
   {...base,id:'a2',nome:'Bia',status:'solicitado',revisao_motivo:'contrato',revisao_pedida_em:now,revisao_respondida_em:now,revisao_resposta:'Corrigi o e-mail.'},
   {...base,id:'a3',nome:'Caio',status:'solicitado'}]};
  const {w,doc,run}=load(state);
  login(run,{role:'admin',active:true,services,modulos});await tick(20);
  run(`navigate('atendimento')`);await tick(20);
  const card=id=>doc.querySelector(`.at-card[data-at-item="${id}"]`);
  assert.match(card('a1').querySelector('.rev-tag').textContent,/Aguardando o usuário · Endereço incorreto/);
  assert.match(card('a2').querySelector('.rev-tag').textContent,/Usuário respondeu/);
  assert.ok(!card('a3').querySelector('.rev-tag'));
  assert.match(doc.querySelector('#atResumo').textContent,/1 aguardando o usuário · 1 respondidos por ele/);
  // Detalhe com a resposta do usuário.
  card('a2').querySelector('[data-at-open="a2"]').click();await tick();
  assert.match(doc.querySelector('.at-drawer .at-revisao-box.respondida').textContent,/Corrigi o e-mail/);
  run(`document.querySelector('.at-drawer').close()`);
  // Pedir revisão em a3.
  card('a3').querySelector('[data-at-open="a3"]').click();await tick();
  const form=doc.querySelector('.at-drawer [data-at-revisao="a3"]');
  assert.ok(form,'Formulário de revisão');
  form.dispatchEvent(new w.Event('submit',{cancelable:true,bubbles:true}));await tick();
  assert.match(form.querySelector('[role="status"]').textContent,/Escolha o que precisa/);
  form.querySelector('[name="motivo"]').value='telefone';form.querySelector('[name="detalhe"]').value='Número sem DDD.';
  form.dispatchEvent(new w.Event('submit',{cancelable:true,bubbles:true}));await tick(20);
  assert.deepEqual(state.calls.atendimento_pedir_revisao[0],{p_id:'a3',p_motivo:'telefone',p_detalhe:'Número sem DDD.'});
  assert.match(doc.querySelector('.at-drawer .at-revisao-box.espera').textContent,/Telefone inválido.*Número sem DDD/s);
  // Retirar.
  doc.querySelector('.at-drawer [data-at-revisao-retirar="a3"]').click();await tick(20);
  assert.deepEqual(state.calls.atendimento_pedir_revisao[1],{p_id:'a3',p_motivo:null});
 }
 // 3. Ao entrar, o menu Solicitação de boleto aparece mesmo se um passo anterior da tela falhar.
 {
  const state={pedidos:[],calls:{}};
  const {doc,run,w}=load(state);w.console.error=()=>{};
  run(`updateQuotaNotice=()=>{throw new Error('falha simulada')};`);
  // A falha é registrada no console e não interrompe o resto da tela.
  login(run,{role:'partner',active:true,services,modulos,tenant});await tick(20);
  assert.equal(doc.querySelector('aside nav button[data-page="boletos"]').hidden,false,'menu Solicitação de boleto visível já ao entrar');
  assert.equal(doc.querySelector('aside nav button[data-page="atendimento"]').hidden,true);
  assert.ok(state.calls.pedidos_revisao_pendentes,'o aviso de revisão é verificado mesmo assim');
 }
 // 4. Usuário da equipe (não administrador da plataforma) com a permissão atendimento.atender vê o Atendimento.
 {
  const state={pedidos:[],calls:{},fila:[]};
  const {doc,run}=load(state);
  login(run,{role:'partner',active:true,services,modulos,tenant:{...tenant,permissions:[...tenant.permissions,'atendimento.atender']}});await tick(20);
  assert.equal(doc.querySelector('aside nav button[data-page="atendimento"]').hidden,false,'Equipe com a permissão vê o Atendimento');
  assert.ok(state.calls.atendimento_listar,'Carrega a fila');
  const s2={pedidos:[],calls:{},fila:[]};const b=load(s2);
  login(b.run,{role:'partner',active:true,services,modulos,tenant});await tick(20);
  assert.equal(b.doc.querySelector('aside nav button[data-page="atendimento"]').hidden,true,'Sem a permissão, não vê');
  assert.ok(!s2.calls.atendimento_listar,'Nem carrega a fila');
 }
 console.log('atendimento revisao frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
