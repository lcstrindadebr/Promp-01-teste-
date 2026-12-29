// Pedidos atendidos por uma pessoa: pedido de saldo ao Master (com convênio e parcela), boleto depois do
// saldo (Digi+ e Master) e a tela de Atendimento da equipe ApoiarCred.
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
 w.setInterval=()=>0;w.DecompressionStream=DecompressionStream;w.TextDecoder=TextDecoder;w.URL.createObjectURL=()=>'blob:pdf';w.URL.revokeObjectURL=()=>{};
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
 {
  const state={calls:{},pedidos:[
   {id:'m1',modulo:'saldo',provedor:'master',nome:'Ana Souza',cpf:'00000000353',convenio:'Governo da Bahia',valor_parcela:321.5,status:'concluida',
    resultado:{saldo_liquidacao:8000.4,valor_parcela:321.5,total_parcelas:72,fatura_enquadrada:true,saldo_credor:false},resposta:'Saldo confirmado',created_at:now,respondido_em:now},
   {id:'b1',modulo:'boleto',provedor:'digimais',nome:'Maria',cpf:'00000000191',origem_consulta:'job-1',status:'emitido',saldo_referencia:12345.67,
    resultado:{enviado_para:'maria@exemplo.com',valor:12345.67,vencimento:'2026-12-20'},created_at:now,respondido_em:now},
   {id:'m2',modulo:'saldo',provedor:'master',nome:'Bia Rocha',cpf:'00000000434',convenio:'Prefeitura',valor_parcela:200,status:'concluida',
    resultado:{saldo_liquidacao:5000,valor_parcela:200,fatura_enquadrada:false,saldo_credor:true},created_at:'2000-01-01T00:00:00Z',respondido_em:now},
   {id:'b2',modulo:'boleto',provedor:'master',nome:'Bia Rocha',cpf:'00000000434',origem_pedido:'m2',status:'emitido',saldo_referencia:5000,
    resultado:{arquivos:[{path:'b2/1.pdf',nome:'Boleto Bia.pdf'},{path:'b2/2.pdf',nome:'Fatura Bia.pdf'}]},created_at:now,respondido_em:now}
  ]};
  const {w,doc,run}=load(state);
  login(run,{role:'partner',active:true,services,modulos,tenant:{permissions:['boleto.solicitar','consulta.master.individual','consulta.digimais.individual']}});
  await tick(20);
  assert.equal(doc.querySelector('aside nav button[data-page="atendimento"]').hidden,true,'Atendimento só para a equipe ApoiarCred');

  // Saldo: só a lista e "Solicitar saldo"; o tipo de solicitação aparece depois do clique.
  doc.querySelector('aside nav [data-module="saldo"]').click();await tick(30);
  assert.equal(doc.querySelector('#masterRequest').closest('.master-panel').hidden,true,'Formulário escondido');
  doc.querySelector('[data-request-toggle]').click();await tick(10);
  doc.querySelector('.module-banks input[value="master"]').click();await tick(10);
  const form=doc.querySelector('#masterRequest'),status=doc.querySelector('#masterStatus');
  assert.ok(!form.querySelector('input:disabled,button:disabled'),'Formulário do Master liberado');
  assert.ok(doc.querySelector('#masterConvenio').required&&doc.querySelector('#masterParcela').required,'Convênio e parcela obrigatórios');
  doc.querySelector('#masterNome').value='Carlos Lima';doc.querySelector('#masterCpf').value='123.456.789-09';
  form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(10);
  assert.equal(status.textContent,'Informe o convênio do servidor.');
  assert.equal(state.calls.pedido_saldo_master,undefined,'Nada enviado sem convênio');
  doc.querySelector('#masterConvenio').value='Prefeitura de Salvador';
  form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(10);
  assert.equal(status.textContent,'Informe o valor da parcela.');
  doc.querySelector('#masterParcela').value='1.234,56';doc.querySelector('#masterTelefone').value='(71) 98888-7777';
  form.dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(20);
  assert.deepEqual(state.calls.pedido_saldo_master[0],{p_nome:'Carlos Lima',p_cpf:'12345678909',p_convenio:'Prefeitura de Salvador',p_valor_parcela:1234.56,p_telefone:'71988887777',p_observacao:null});
  assert.match(status.textContent,/Pedido enviado/);
  assert.equal(doc.querySelector('#masterNome').value,'','Formulário limpo depois do envio');
  assert.equal(doc.querySelector('.pedidos-card'),null,'Sem lista separada de pedidos');

  // Uma lista só: consultas Digi+ e pedidos do Master, do mais recente para o mais antigo.
  const older=new Date(Date.now()-3600e3).toISOString(),oldest=new Date(Date.now()-7200e3).toISOString();
  run(`records=[{id:'job-1',servico:'digimais_saldo_parcela',nome:'Maria',cpf:'000.000.001-91',status:'Concluída',saldo:12345.67,valorParcela:456.78,parcelas:10,created_at:'${older}',date:'${older}'},
   {id:'job-2',servico:'digimais_saldo_parcela',nome:'Pedro',cpf:'000.000.002-72',status:'Concluída',saldo:5000,valorParcela:200,parcelas:24,created_at:'${oldest}',date:'${oldest}'},
   {id:'job-3',servico:'digimais_saldo_parcela',nome:'João',cpf:'000.000.003-53',status:'Cliente · saldo indisponível',saldo:0,created_at:'${oldest}',date:'${oldest}'}];render();`);
  await tick(5);
  // Filtro por banco: escolher o Master em "Solicitar saldo" mostra só os pedidos do Master.
  const filtro=doc.querySelector('.saldo-filtro'),names=()=>[...doc.querySelectorAll('#rows tr')].map(r=>r.querySelector('strong')?.textContent);
  assert.equal(filtro.hidden,false,'Filtro aparece com Digi+ e Master');
  assert.equal(filtro.querySelector('[aria-pressed="true"]').dataset.saldoFiltro,'master');
  assert.deepEqual(names(),['Carlos Lima','Ana Souza','Bia Rocha'],'Só Master');
  assert.match(filtro.textContent,/Todos 6.*Digi\+ 3.*Master 3/s,'Contagem por banco');
  assert.match(doc.querySelector('#resultsDescription').textContent,/Pedidos de saldo ao Master/);
  filtro.querySelector('[data-saldo-filtro="digimais"]').click();await tick(5);
  assert.deepEqual(names(),['Maria','Pedro','João'],'Só Digi+');
  // Saindo do saldo (ex.: para a Consulta de margem), o filtro Digi+ / Master não fica na lista de resultados.
  run(`document.querySelector('#home').classList.remove('module-saldo');render();`);await tick(5);
  assert.equal(filtro.hidden,true,'Filtro some fora do módulo de saldo');
  run(`document.querySelector('#home').classList.add('module-saldo');render();`);await tick(5);
  assert.equal(filtro.hidden,false,'Filtro volta no módulo de saldo');
  filtro.querySelector('[data-saldo-filtro="todos"]').click();await tick(5);
  const rows=[...doc.querySelectorAll('#rows tr')];
  assert.deepEqual(rows.map(r=>r.querySelector('strong').textContent),['Carlos Lima','Ana Souza','Maria','Pedro','João','Bia Rocha'],'Todos: ordem de solicitação');
  assert.match(rows[0].textContent,/Master · Prefeitura de Salvador.*Aguardando|Master · Prefeitura de Salvador.*fila/s);
  assert.ok(rows[0].querySelector('.row-action > [data-pedido-cancel="p-new"]'),'Pedido na fila: Cancelar é a ação');
  assert.match(rows[1].textContent,/Saldo confirmado.*R\$\s?8\.000,40.*72 parcelas/s);
  assert.match(rows[1].textContent,/Fatura enquadrada: sim · Saldo credor: não/,'Caixas do saldo Master no resultado');
  const row=id=>doc.querySelector(`#rows [data-actions="${id}"]`)?.closest('tr')||[...doc.querySelectorAll('#rows tr')].find(r=>r.innerHTML.includes(id));
  // Boleto Digi+ emitido: o Digi+ envia ao e-mail do contrato; nada de linha digitável.
  const emitted=row('job-1');
  assert.equal(emitted.querySelector('[data-boleto-consulta]'),null,'Boleto já emitido: sem novo pedido');
  assert.equal(emitted.querySelector('[data-boleto-copy]'),null,'Digi+: sem linha digitável');
  const sent=emitted.querySelector('.row-action > .pill');
  assert.equal(sent.textContent,'Boleto enviado ao e-mail');
  assert.equal(sent.title,'Enviado para maria@exemplo.com');
  // Boleto Master emitido: baixar o PDF anexado pelo atendente (o segundo fica em "Mais").
  const bia=rows.at(-1);
  bia.querySelector('.row-action > [data-boleto-pdf="b2"]').click();await tick(10);
  assert.deepEqual(state.downloads,['https://test.supabase.co/storage/v1/object/authenticated/boletos/b2/1.pdf']);
  assert.equal(state.saved,'Boleto Bia.pdf');
  assert.match(bia.querySelector('.row-actions [data-pdf-index="1"]').textContent,/Fatura Bia\.pdf/);
  // Saldo encontrado: "Solicitar boleto" é a ação principal, no lugar do menu.
  assert.ok(row('job-2').querySelector('.row-action > [data-boleto-consulta="job-2"]'),'Saldo encontrado: pode pedir boleto');
  assert.equal(row('job-3').querySelector('[data-boleto-consulta]'),null,'Sem saldo: sem boleto');
  assert.equal(row('job-3').querySelector('[data-simulate],[data-simulate-coef]'),null,'Sem convênio: sem simulação');

  // Boleto depois do saldo do Master: primeiro o produto; com a fatura enquadrada, o protocolo do 0800 é obrigatório.
  rows[1].querySelector('.row-action > [data-boleto-pedido="m1"]').click();await tick(5);
  let dialog=doc.querySelector('.boleto-dialog');
  assert.ok(dialog?.open,'Diálogo do boleto aberto');
  assert.match(dialog.textContent,/Ana Souza.*R\$\s?8\.000,40.*Fatura enquadrada.*Sim.*Saldo credor.*Não/s);
  const confirm=()=>dialog.querySelector('[data-confirm]');
  assert.equal(confirm().disabled,true,'Sem produto, não envia');
  assert.equal(dialog.querySelector('.boleto-campos').hidden,true,'Campos só depois do produto');
  const pick=v=>{const r=dialog.querySelector(`[name="produto"][value="${v}"]`);r.checked=true;r.dispatchEvent(new w.Event('change',{bubbles:true}));};
  pick('cartao_beneficio');
  assert.equal(dialog.querySelector('.boleto-campos').hidden,false);
  assert.equal(dialog.querySelector('[name="convenio"]').value,'Governo da Bahia');
  assert.match(dialog.textContent,/0800 88 10011/);
  confirm().click();await tick(5);
  assert.match(dialog.querySelector('.boleto-status').textContent,/protocolo do 0800 Master/);
  assert.equal(state.calls.pedido_boleto,undefined,'Nada enviado sem o protocolo');
  dialog.querySelector('[name="protocolo"]').value='2026120812345';
  dialog.querySelector('textarea').value='Enviar por WhatsApp';
  confirm().click();await tick(20);
  assert.deepEqual(state.calls.pedido_boleto[0],{p_pedido:'m1',p_observacao:'Enviar por WhatsApp',p_produto:'cartao_beneficio',
   p_dados:{nome:'Ana Souza',convenio:'Governo da Bahia',protocolo:'2026120812345'}});
  assert.equal(doc.querySelector('.boleto-dialog'),null,'Diálogo fechado depois do pedido');

  // Digi+: dados do cliente e do contrato, todos obrigatórios.
  row('job-2').querySelector('[data-boleto-consulta]').click();await tick(5);
  dialog=doc.querySelector('.boleto-dialog');
  assert.match(dialog.textContent,/Pedro.*R\$\s?5\.000,00/s);
  pick('cartao_consignado');
  assert.match(dialog.textContent,/Dados do contrato Digi\+.*Devem ser iguais aos do contrato no Digi\+\. Confira no extrato de consignação ou no contracheque do cliente\./s);
  const set=(k,v)=>{dialog.querySelector(`[name="${k}"]`).value=v;};
  confirm().click();await tick(5);
  assert.equal(dialog.querySelector('.boleto-status').textContent,'Informe o nome completo do cliente.');
  assert.equal(dialog.querySelector('[name="nome"]').getAttribute('aria-invalid'),'true');
  set('nome','Pedro Alves  Lima');set('convenio','INSS');set('data_nascimento','1965-03-02');set('telefone','(71) 99999-0000');
  confirm().click();await tick(5);
  assert.match(dialog.querySelector('.boleto-status').textContent,/e-mail usado no contrato/);
  set('email','pedro@exemplo.com');set('valor_parcela','420,50');
  const cep=dialog.querySelector('[name="cep"]');cep.value='40010000';cep.dispatchEvent(new w.Event('input'));
  assert.equal(cep.value,'40010-000','CEP com máscara');
  confirm().click();await tick(5);
  assert.match(dialog.querySelector('.boleto-status').textContent,/rua/);
  set('logradouro','Av. Sete');set('numero','100');set('bairro','Centro');set('cidade','Salvador');set('uf','BA');
  confirm().click();await tick(20);
  assert.deepEqual(state.calls.pedido_boleto[1],{p_consulta:'job-2',p_observacao:null,p_produto:'cartao_consignado',
   p_dados:{nome:'Pedro Alves Lima',convenio:'INSS',data_nascimento:'1965-03-02',email:'pedro@exemplo.com',cep:'40010-000',logradouro:'Av. Sete',
    numero:'100',bairro:'Centro',cidade:'Salvador',uf:'BA',telefone:'71999990000',valor_parcela:420.5}});

  // Cancelar pedido na fila.
  doc.querySelector('#rows [data-pedido-cancel="p-new"]').click();await tick(10);
  assert.deepEqual(state.calls.pedido_cancelar[0],{p_id:'p-new'});

  // Sem a permissão de boleto, nenhum botão.
  run(`currentAccess.tenant.permissions=['consulta.master.individual'];render();`);await tick(5);
  assert.equal(doc.querySelector('#rows [data-boleto-consulta]'),null,'Sem permissão de boleto');
 }
 {
  // Equipe ApoiarCred: fila de atendimento.
  const state={calls:{},pedidos:[],fila:[
   {id:'a1',modulo:'saldo',provedor:'master',nome:'Ana',cpf:'00000000353',convenio:'Governo da Bahia',valor_parcela:321.5,status:'aguardando',empresa:'Promotora X',solicitante:'Carla',observacao:'Urgente',created_at:new Date(Date.now()-3*3600000).toISOString(),resultado:{}},
   {id:'a2',modulo:'boleto',provedor:'digimais',nome:'Maria',cpf:'00000000191',saldo_referencia:12345.67,status:'aguardando',empresa:'Promotora Y',solicitante:'Rui',created_at:now,resultado:{},
    produto:'cartao_consignado',valor_parcela:350.9,dados:{data_nascimento:'1970-05-10',email:'maria@exemplo.com',cep:'40000000',logradouro:'Rua A',numero:'10',bairro:'Centro',cidade:'Salvador',uf:'BA'}},
   {id:'a3',modulo:'boleto',provedor:'master',nome:'Bia',cpf:'00000000434',saldo_referencia:5000,status:'solicitado',empresa:'Promotora Y',solicitante:'Rui',created_at:now,resultado:{},
    produto:'cartao_beneficio',dados:{fatura_enquadrada:false,saldo_credor:true}}
  ]};
  const {w,doc,run}=load(state);
  login(run,{role:'admin',active:true,services,modulos});await tick(20);
  const nav=doc.querySelector('aside nav button[data-page="atendimento"]');
  assert.equal(nav.hidden,false,'Equipe vê o Atendimento');
  assert.equal(nav.querySelector('.nav-badge').textContent,'2','Contador de pedidos na fila');
  nav.click();await tick(20);
  assert.equal(doc.querySelector('#atendimento').classList.contains('hide'),false);
  assert.equal(doc.querySelector('#home').classList.contains('hide'),true);
  // Quadro: na fila (o mais antigo primeiro), em atendimento e respondidos.
  const col=id=>[...doc.querySelectorAll(`.at-col-${id} .atendimento-item`)];
  assert.deepEqual(col('fila').map(c=>c.dataset.atItem),['a1','a2'],'Fila: o mais antigo primeiro');
  assert.deepEqual(col('andamento').map(c=>c.dataset.atItem),['a3']);
  assert.ok(col('fila')[0].classList.contains('is-next'),'Próximo da fila em destaque');
  assert.match(col('fila')[0].textContent,/Saldo · Master.*Ana.*Governo da Bahia · Parcela R\$\s?321,50.*Promotora X/s);
  assert.ok(col('fila')[0].querySelector('.at-espera.err'),'Espera de 3 h em vermelho');
  assert.match(doc.querySelector('#atResumo').textContent,/Na fila\s*2\s*1 saldo · 1 boleto.*Espera mais longa\s*3 h.*Em atendimento\s*1/s);
  // Filtro por tipo e busca.
  doc.querySelector('[data-at-tipo="boleto"]').click();await tick();
  assert.deepEqual(col('fila').map(c=>c.dataset.atItem),['a2']);
  doc.querySelector('[data-at-tipo=""]').click();
  const busca=doc.querySelector('#atBusca');busca.value='promotora x';busca.dispatchEvent(new w.Event('input',{bubbles:true}));await tick();
  assert.deepEqual([...doc.querySelectorAll('.atendimento-item')].map(c=>c.dataset.atItem),['a1']);
  busca.value='';busca.dispatchEvent(new w.Event('input',{bubbles:true}));await tick();
  // Detalhe no painel lateral: todos os dados; na fila, assume antes de responder.
  col('fila')[1].querySelector('[data-at-open="a2"]').click();await tick();
  const drawer=doc.querySelector('.at-drawer');
  assert.ok(drawer.open,'Detalhe aberto');
  assert.match(drawer.textContent,/Parcela do cartão.*R\$\s?350,90.*Produto.*Cartão consignado.*Nascimento.*10\/05\/1970.*maria@exemplo\.com.*Rua A, 10, Centro · Salvador\/BA.*40000-000/s,'Dados do boleto para o atendente');
  assert.equal(drawer.querySelector('form[data-at-answer]'),null,'Na fila: sem formulário');
  drawer.querySelector('[data-at-close]').click();assert.equal(drawer.open,false);
  // Saldo Master: "Fatura enquadrada" e "Saldo credor" obrigatórios com saldo encontrado.
  col('fila')[0].querySelector('[data-at-take="a1"]').click();await tick(20);
  assert.ok(drawer.open,'Assumir abre o detalhe para responder');
  assert.match(drawer.textContent,/Carla.*Urgente/s);
  let master=doc.querySelector('form[data-at-answer="a1"]');
  master.querySelector('[name="saldo_liquidacao"]').value='8.000,40';
  master.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick(10);
  assert.match(master.querySelector('[role="status"]').textContent,/fatura está enquadrada/);
  assert.equal(state.calls.atendimento_responder,undefined,'Sem as caixas, não envia');
  master.querySelector('[name="fatura_enquadrada"][value="sim"]').checked=true;master.querySelector('[name="saldo_credor"][value="nao"]').checked=true;
  master.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick(20);
  assert.deepEqual(state.calls.atendimento_responder.shift(),{p_id:'a1',p_status:'concluida',p_resultado:{saldo_liquidacao:8000.4,valor_parcela:321.5,fatura_enquadrada:true,saldo_credor:false},p_resposta:null});
  assert.equal(drawer.open,false,'Respondido: o detalhe fecha');
  col('fila')[0].querySelector('[data-at-take="a2"]').click();await tick(20);
  assert.deepEqual(state.calls.atendimento_assumir.at(-1),{p_id:'a2'});
  const answer=doc.querySelector('form[data-at-answer="a2"]');
  assert.ok(answer,'Pedido assumido: formulário de resposta');
  assert.equal(answer.querySelector('[name="valor"]').value,'12345,67','Valor vem do saldo da consulta');
  assert.equal(answer.querySelector('[name="linha_digitavel"]'),null,'Digi+: sem linha digitável');
  assert.match(answer.querySelector('.boleto-entrega').textContent,/e-mail do contrato: maria@exemplo\.com/);
  assert.equal(answer.querySelector('[name="status"] option').textContent,'Enviado ao e-mail');
  answer.querySelector('[name="vencimento"]').value='2026-12-20';
  answer.querySelector('[name="resposta"]').value='Boleto enviado';
  answer.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick(20);
  assert.deepEqual(state.calls.atendimento_responder[0],{p_id:'a2',p_status:'emitido',
   p_resultado:{valor:12345.67,vencimento:'2026-12-20'},p_resposta:'Boleto enviado'});
  // Boleto Master: anexar o PDF é obrigatório; ele sobe para o Storage antes da resposta.
  doc.querySelector('.at-col-andamento [data-at-open="a3"]').click();await tick();
  const pdf=doc.querySelector('form[data-at-answer="a3"]');
  pdf.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick(10);
  assert.equal(pdf.querySelector('[role="status"]').textContent,'Anexe o PDF do boleto.');
  assert.equal(state.calls.atendimento_responder.length,1,'Sem PDF, não envia');
  const input=pdf.querySelector('input[type="file"][name="arquivos"]');
  Object.defineProperty(input,'files',{value:[new w.File(['x'],'foto.png',{type:'image/png'})],configurable:true});
  pdf.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick(10);
  assert.equal(pdf.querySelector('[role="status"]').textContent,'Anexe só arquivos PDF ou ZIP com PDFs.');
  Object.defineProperty(input,'files',{value:[new w.File(['MZ'],'virus.pdf',{type:'application/pdf'})],configurable:true});
  pdf.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick(10);
  assert.equal(pdf.querySelector('[role="status"]').textContent,'"virus.pdf" não é um PDF de verdade.');
  assert.equal(state.uploads,undefined,'Nada sobe antes de conferir');
  Object.defineProperty(input,'files',{value:[new w.File(['%PDF-1.4'],'Boleto Bia.pdf',{type:'application/pdf'})],configurable:true});
  pdf.dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await tick(30);
  assert.equal(state.uploads.length,1);
  assert.match(state.uploads[0].url,/\/storage\/v1\/object\/boletos\/a3\/[0-9a-f-]{36}\.pdf$/);
  assert.equal(state.uploads[0].type,'application/pdf');
  const sentPdf=state.calls.atendimento_responder[1];
  assert.equal(sentPdf.p_resultado.arquivos[0].path,state.uploads[0].url.split('/boletos/')[1]);
  assert.deepEqual({...sentPdf,p_resultado:{...sentPdf.p_resultado,arquivos:sentPdf.p_resultado.arquivos.map(a=>a.nome)}},
   {p_id:'a3',p_status:'emitido',p_resultado:{valor:5000,arquivos:['Boleto Bia.pdf']},p_resposta:null});
  assert.equal(col('fila').length+col('andamento').length,0,'Respondidos saem da fila');
  assert.deepEqual(col('respondidos').map(c=>c.dataset.atItem).sort(),['a1','a2','a3'],'E vão para Respondidos');
  assert.equal(doc.querySelector('#pageBreadcrumb').textContent,'Atendimento');
 }
 console.log('pedidos ok');
})().catch(e=>{console.error(e);process.exit(1);});
