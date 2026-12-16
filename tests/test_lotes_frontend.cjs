// Consulta em lote por módulo: cada módulo lista e cria só os lotes dele; lote do Master (até 250 por
// lote e por dia); AKI Capital no Saque complementar como consulta por API ainda indisponível.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=body=>({ok:true,status:200,json:async()=>body,text:async()=>JSON.stringify(body)});
(async()=>{
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 assert.ok(scripts.indexOf('lotes.js')>scripts.indexOf('campaigns-swiss.js'),'lotes.js depois de campaigns-swiss.js');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,doc=w.document;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 const calls=[];let lote=null;
 w.fetch=async(u,o)=>{u=String(u);const b=o?.body?JSON.parse(o.body):null;
  if(u.endsWith('/rpc/pedido_lotes_listar'))return json({limite_dia:250,usados_hoje:lote?3:1,restantes_hoje:lote?247:249,
   lotes:lote?[{id:'L1',nome:lote.nome,provedor:'master',total:2,created_at:'2026-12-08T12:00:00Z',abertos:1,com_saldo:1,sem_saldo:0,com_falha:0}]:[]});
  if(u.endsWith('/rpc/pedido_lote_master')){calls.push(b);lote={nome:b.p_nome};return json({lote:'L1',total:b.p_itens.length,restantes_hoje:97});}
  if(u.includes('/rest/v1/pedidos?')&&u.includes('lote_id=eq.L1'))return json([
   {id:'p1',nome:'Ana',cpf:'00000000191',convenio:'Governo da Bahia',valor_parcela:350,status:'concluida',resultado:{saldo_liquidacao:12345.6,total_parcelas:48},respondido_em:'2026-12-08T13:00:00Z'},
   {id:'p2',nome:'Bia',cpf:'00000000272',convenio:'Governo da Bahia',valor_parcela:200,status:'aguardando',resultado:{}}]);
  if(u.endsWith('/rpc/crm_listar_campanhas_amigoz'))return json([{id:'az1',nome:'Lote saque',criado:'2026-12-01T00:00:00Z',leads:10,pendentes:0,concluidas:10,com_saque:2,sem_oferta:8,atencao:0,modo:'saque'}]);
  if(u.endsWith('/rpc/painel_resumo'))return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
  return json([]);};
 const ctx=dom.getInternalVMContext();const run=c=>vm.runInContext(c,ctx);
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 const modulos=[
  {id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,provedores:[{id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true},{id:'master',nome:'Master',tipo:'manual',servico:'master_saldo',individual:true,lote:true}],resultados:[]},
  {id:'margem',nome:'Consulta de margem',descricao:'',icone:'gauge',ordem:3,provedores:[{id:'consigx',nome:'ConsigX',tipo:'robo',servico:'tjba_margem',individual:true,lote:true}],resultados:[]},
  {id:'saque',nome:'Saque complementar',descricao:'',icone:'coin',ordem:4,provedores:[{id:'amigoz',nome:'Amigoz',tipo:'api',servico:'amigoz',individual:true,lote:true}],resultados:[]}];
 const services=[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true},{id:'tjba_margem',enabled:true,allow_individual:true,allow_campaign:true}];
 run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'op@exemplo.com'}};currentAccess=${JSON.stringify({role:'partner',active:true,allow_amigoz:true,services,modulos})};applyAccessUi();navigate('dashboard');`);
 run(`crmOpenClientImport=(...a)=>{window.__import=a;};openAmigozSaqueLote=()=>{window.__import=['saque_cpf'];};`);
 await tick(20);
 assert.equal(doc.querySelector('[data-consultation="campaigns"]').textContent,'Em lote','Aba Em lote');

 // Saldo › Em lote: só Digi+ e Master; o lote Amigoz (saque) não aparece.
 doc.querySelector('aside nav [data-module="saldo"]').click();await tick(20);
 doc.querySelector('[data-consultation="campaigns"]').click();await tick(30);
 assert.equal(doc.querySelector('#campaigns h1').textContent,'Consulta em lote · Consulta de saldo');
 assert.match(doc.querySelector('#pageBreadcrumb').textContent,/Consulta de saldo › Consulta em lote/);
 assert.equal(doc.querySelector('[data-amigoz-campaign]'),null,'Lote de saque fora do módulo de saldo');
 const filterShown=[...doc.querySelectorAll('#campaignServiceFilter option')].filter(o=>o.value&&!o.hidden).map(o=>o.value);
 assert.deepEqual(filterShown,['digimais_saldo_parcela','master_saldo'],'Filtro só com os bancos do saldo');
 const create=doc.querySelector('[data-new-lote]');assert.equal(create.textContent,'Nova consulta em lote');
 create.click();
 const shown=()=>[...doc.querySelectorAll('[data-lote-choice]')].filter(b=>!b.hidden).map(b=>b.dataset.loteChoice);
 assert.deepEqual(shown(),['digimais_saldo_parcela','master_saldo'],'No saldo, só Digi+ ou Master');

 // Planilha do Master: as mesmas regras do banco.
 const read=m=>run('masterLoteReadRows')(m);
 let r=read([['Nome','CPF','Convênio','Valor da parcela'],['Ana','191','Gov BA','350,50'],['Bia','00000000191','Gov BA',10],['','','',''],['Caio','123','',10]]);
 assert.deepEqual(r.itens,[{nome:'Ana',cpf:'00000000191',convenio:'Gov BA',valor_parcela:350.5}]);
 assert.deepEqual(r.erros.map(e=>e.linha+':'+e.mensagem),['3:CPF repetido no lote','5:convênio em branco']);
 assert.match(read([['nome','cpf']]).erros[0].mensagem,/convenio, valor_parcela/);

 // Master: formulário, limite do dia, envio e detalhe do lote.
 doc.querySelector('[data-lote-choice="master_saldo"]').click();await tick(20);
 const dialog=doc.querySelector('.master-lote-dialog');assert.ok(dialog?.open,'Formulário do lote Master');
 assert.match(dialog.querySelector('[data-cota]').textContent,/1 de 250 .*restam 249/);
 const submit=dialog.querySelector('[type=submit]');assert.equal(submit.disabled,true);
 // 101 linhas: recusa no painel.
 const big=[['nome','cpf','convenio','valor_parcela'],...Array.from({length:251},(_,i)=>['C'+i,String(1000+i),'Gov',100])];
 run(`XLSX={read:()=>({SheetNames:['a'],Sheets:{a:1}}),utils:{sheet_to_json:()=>window.__matrix}};`);
 const file=dialog.querySelector('#masterLoteFile'),pick=async m=>{w.__matrix=m;Object.defineProperty(file,'files',{configurable:true,value:[{size:10,arrayBuffer:async()=>new ArrayBuffer(1)}]});file.dispatchEvent(new w.Event('change'));await tick(10);};
 await pick(big);
 assert.match(dialog.querySelector('[data-preview]').textContent,/até 250 clientes/);assert.equal(submit.disabled,true);
 await pick([['nome','cpf','convenio','valor_parcela','telefone'],['Ana','00000000191','Governo da Bahia','350,00','71999999999'],['Bia','00000000272','Governo da Bahia',200,'']]);
 assert.equal(submit.disabled,false);
 dialog.querySelector('#masterLoteNome').value='Bahia dezembro';
 dialog.querySelector('form').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick(30);
 assert.deepEqual(calls[0],{p_nome:'Bahia dezembro',p_itens:[{nome:'Ana',cpf:'00000000191',convenio:'Governo da Bahia',valor_parcela:350,telefone:'71999999999'},{nome:'Bia',cpf:'00000000272',convenio:'Governo da Bahia',valor_parcela:200}]});
 assert.ok(!dialog.isConnected,'Formulário fecha');
 assert.ok(doc.querySelector('[data-master-lote="L1"]'),'Cartão do lote Master na lista');
 const detail=doc.querySelector('#masterLoteDetail');assert.equal(detail.hidden,false,'Detalhe aberto');
 assert.equal(doc.querySelector('#masterLoteTitle').textContent,'Bahia dezembro');
 assert.match(doc.querySelector('#masterLoteRows').textContent,/Ana.*Saldo encontrado.*R\$\s*12\.345,60/s);
 assert.match(doc.querySelector('#masterLoteRows').textContent,/Bia.*Na fila/s);

 // Saque › Em lote: só o lote Amigoz de saque; um só banco, então "Nova consulta em lote" abre direto.
 doc.querySelector('aside nav [data-module="saque"]').click();await tick(30);
 const bank=doc.querySelector('.module-banks label.bank-pending');
 assert.ok(bank,'AKI Capital aparece no Saque complementar');assert.match(bank.textContent,/AKI Capital.*API.*não configurada/s);
 assert.equal(bank.querySelector('input').disabled,true,'AKI não pode ser escolhida');
 doc.querySelector('[data-consultation="campaigns"]').click();await tick(30);
 assert.equal(detail.hidden,true,'Detalhe do Master fechado fora do saldo');
 assert.equal(doc.querySelector('[data-master-lote]'),null,'Lote Master fora do saque');
 assert.ok(doc.querySelector('[data-amigoz-campaign="az1"]'),'Lote Amigoz de saque no Saque complementar');
 doc.querySelector('[data-new-lote]').click();await tick();
 assert.deepEqual([...w.__import],['saque_cpf'],'Abre direto o lote Amigoz de saque só com CPFs');

 // Vindo do Início (sem módulo escolhido): todos os lotes.
 run(`navigate('dashboard');navigate('campaigns');`);await tick(30);
 assert.equal(doc.querySelector('#campaigns h1').textContent,'Consulta em lote');
 assert.ok(doc.querySelector('[data-master-lote="L1"]')&&doc.querySelector('[data-amigoz-campaign="az1"]'),'Sem módulo, todos os lotes');
 console.log('lotes frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
