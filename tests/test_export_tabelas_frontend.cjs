// Exportar lote de saldo com tabelas: antes de baixar, o cliente escolhe estados, convênios e tabelas;
// cada tabela vira uma coluna com o valor liberado (parcela ÷ coeficiente − saldo devedor).
// Vale para o lote Digi+ (Saldo e parcela) e para o lote do Master.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=10)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=body=>({ok:true,status:200,json:async()=>body,text:async()=>JSON.stringify(body)});
const catalog=[{uf:'AM',codigo:'amigoz_132',nome:'Governo Amazonas - AM'},{uf:'MA',codigo:'amigoz_39',nome:'Governo do Maranhão - MA'},
 {uf:'PR',codigo:'amigoz_93',nome:'Governo do Paraná - PR'},{uf:'PR',codigo:'amigoz_45',nome:'Prefeitura de Curitiba - PR'}];
const sims=[
 {codigo:'p_neo',nome:'NEO CREDITO',banco:'NEO CREDITO',tipo:'coeficiente',ativo:true,proprio:true,tabelas:[
  {id:'n1',convenio:'amigoz_39',uf:'MA',produto:'compra_divida',nome:'CC-CB COMPRA 399',taxa:3.99,coeficiente:0.0409485},
  {id:'n2',convenio:'amigoz_39',uf:'MA',produto:'compra_divida',nome:'CC-CB COMPRA 299',taxa:2.99,coeficiente:0.031866193},
  {id:'n3',convenio:'amigoz_93',uf:'PR',produto:'compra_divida',nome:'CB COMPRA 399',taxa:3.99,coeficiente:0.0409485},
  {id:'n4',convenio:'amigoz_45',uf:'PR',produto:'emprestimo_novo',nome:'EP 072',taxa:3.09,coeficiente:0.034871174}]},
 {codigo:'p_amigoz',nome:'AMIGOZ',banco:'AMIGOZ',tipo:'coeficiente',ativo:true,proprio:true,tabelas:[
  {id:'a1',convenio:'amigoz_39',uf:'MA',produto:'compra_divida',nome:'GOV MA - BENEFÍCIO - 5,50% - 96X',taxa:5.5,coeficiente:0.058411215}]},
 {codigo:'p_off',nome:'DESLIGADO',banco:'DESLIGADO',tipo:'coeficiente',ativo:false,proprio:true,tabelas:[
  {id:'x1',convenio:'amigoz_132',uf:'AM',produto:'compra_divida',nome:'X',taxa:3,coeficiente:0.04}]}];
(async()=>{
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 assert.ok(scripts.indexOf('export-tabelas.js')>scripts.indexOf('campaign-server.js'),'export-tabelas.js depois de campaign-server.js');
 assert.ok(scripts.indexOf('export-tabelas.js')>scripts.indexOf('lotes.js'),'export-tabelas.js depois de lotes.js');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,doc=w.document;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 // Captura o CSV baixado.
 const downloads=[];
 w.Blob=class{constructor(parts){this.text=parts.join('');}};
 w.URL.createObjectURL=b=>{downloads.push(b.text);return 'blob:x';};w.URL.revokeObjectURL=()=>{};
 w.HTMLAnchorElement.prototype.click=function(){};
 let tenantSims=sims;
 w.fetch=async(u,o)=>{u=String(u);
  if(u.endsWith('/rpc/simuladores_config'))return json(tenantSims);
  if(u.includes('/rest/v1/crm_catalogo_importacao'))return json(catalog);
  if(u.endsWith('/rpc/pedido_lotes_listar'))return json({limite_dia:250,usados_hoje:1,restantes_hoje:249,
   lotes:[{id:'L1',nome:'Lote MA',provedor:'master',total:3,created_at:'2026-12-08T12:00:00Z',abertos:1,com_saldo:1,sem_saldo:0,com_falha:0}]});
  if(u.includes('/rest/v1/pedidos?')&&u.includes('lote_id=eq.L1'))return json([
   {id:'p1',nome:'Ana',cpf:'00000000191',convenio:'Gov MA',valor_parcela:100,status:'concluida',resultado:{saldo_liquidacao:1000,valor_parcela:100,total_parcelas:48},respondido_em:'2026-12-08T13:00:00Z'},
   {id:'p2',nome:'Bia',cpf:'00000000272',convenio:'Gov MA',valor_parcela:100,status:'concluida',resultado:{saldo_liquidacao:5000,valor_parcela:100}},
   {id:'p3',nome:'Caio',cpf:'00000000353',convenio:'Gov MA',valor_parcela:200,status:'aguardando',resultado:{}}]);
  if(u.endsWith('/rpc/painel_resumo'))return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
  return json([]);};
 const ctx=dom.getInternalVMContext();const run=c=>vm.runInContext(c,ctx);
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 const modulos=[{id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,provedores:[{id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true},{id:'master',nome:'Master',tipo:'manual',servico:'master_saldo',individual:true,lote:true}],resultados:[]}];
 const services=[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true}];
 run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'op@exemplo.com'}};currentAccess=${JSON.stringify({role:'partner',active:true,services,modulos})};applyAccessUi();navigate('dashboard');`);
 await tick(20);

 // Conta: parcela ÷ coeficiente (centavos) − saldo; saldo maior que o valor; sem saldo, vazio.
 const cols=run('tabelasExportColunas')([{banco:'NEO',convenioNome:'Gov MA',nome:'T1',coeficiente:0.0409485},{banco:'NEO',convenioNome:'Gov MA',nome:'T2',coeficiente:0.031866193}],
  [{parcela:100,saldo:1000},{parcela:100,saldo:3000},{parcela:100,saldo:null}]);
 assert.deepEqual([...cols.head],['NEO · Gov MA · T1 · valor liberado','NEO · Gov MA · T2 · valor liberado','Melhor tabela','Maior valor liberado']);
 // 100 ÷ 0,0409485 = 2.442,09 → 1.442,09; 100 ÷ 0,031866193 = 3.138,12 → 2.138,12 (a melhor).
 assert.deepEqual(JSON.parse(JSON.stringify(cols.rows)),[['1442,09','2138,12','NEO · Gov MA · T2','2138,12'],
  ['Saldo maior que o valor','138,12','NEO · Gov MA · T2','138,12'],['','','','']]);

 // Janela: estados → convênios → tabelas. Banco desativado fica de fora.
 let choice=run('escolherTabelasExport()');await tick(20);
 let dialog=doc.querySelector('.export-tables-dialog');assert.ok(dialog?.open,'Janela de escolha aberta');
 const labels=sel=>[...dialog.querySelectorAll(sel+' label')].map(l=>l.textContent.replace(/\s+/g,' ').trim());
 assert.deepEqual(labels('[data-ufs]'),['MA 3','PR 2'],'Só estados com tabelas de bancos ativos');
 const ok=dialog.querySelector('[data-ok]');assert.equal(ok.disabled,true);
 const toggle=(sel,value)=>{const i=dialog.querySelector(`${sel} input[value="${value}"]`);i.checked=!i.checked;i.dispatchEvent(new w.Event('change',{bubbles:true}));};
 // Mais de um estado e mais de um convênio.
 toggle('[data-ufs]','MA');toggle('[data-ufs]','PR');
 assert.deepEqual(labels('[data-convenios]'),['Governo do Maranhão - MA 3','Governo do Paraná - PR 1','Prefeitura de Curitiba - PR 1']);
 toggle('[data-convenios]','amigoz_39');toggle('[data-convenios]','amigoz_93');
 assert.equal(ok.textContent,'Exportar com 4 tabelas','Marcar o convênio marca as tabelas dele');
 assert.deepEqual([...dialog.querySelectorAll('[data-tabelas] legend')].map(l=>l.textContent),
  ['Governo do Maranhão - MA — NEO CREDITO','Governo do Paraná - PR — NEO CREDITO','Governo do Maranhão - MA — AMIGOZ']);
 // Desmarcar uma tabela; filtro por produto.
 toggle('[data-tabelas]','n2');assert.equal(ok.textContent,'Exportar com 3 tabelas');
 toggle('[data-convenios]','amigoz_45');assert.equal(ok.textContent,'Exportar com 4 tabelas');
 const produto=dialog.querySelector('[data-produto]');produto.value='compra_divida';produto.dispatchEvent(new w.Event('change'));
 assert.equal(ok.textContent,'Exportar com 3 tabelas','Só as de compra de dívida contam');
 ok.click();await tick();
 assert.deepEqual((await choice).map(t=>t.id),['n1','n3','a1']);
 assert.ok(!dialog.isConnected,'Janela fecha');
 // Cancelar e exportar sem tabelas.
 choice=run('escolherTabelasExport()');await tick(20);
 doc.querySelector('.export-tables-dialog [data-cancel]').click();assert.equal(await choice,null);
 choice=run('escolherTabelasExport()');await tick(20);
 doc.querySelector('.export-tables-dialog [data-plain]').click();assert.deepEqual([...await choice],[]);

 // Lote do Master: escolhe e baixa com as colunas.
 doc.querySelector('aside nav [data-module="saldo"]').click();await tick(20);
 doc.querySelector('[data-consultation="campaigns"]').click();await tick(30);
 doc.querySelector('[data-master-lote="L1"]').click();await tick(30);
 doc.querySelector('#masterLoteExport').click();await tick(20);
 dialog=doc.querySelector('.export-tables-dialog');assert.ok(dialog?.open,'Master pergunta as tabelas');
 toggle('[data-ufs]','MA');toggle('[data-convenios]','amigoz_39');toggle('[data-tabelas]','a1');
 dialog.querySelector('[data-ok]').click();await tick(20);
 let csv=downloads.at(-1).replace(/^﻿/,'').split('\r\n').map(l=>l.split(';'));
 assert.deepEqual(csv[0].slice(-4),['NEO CREDITO · Governo do Maranhão - MA · CC-CB COMPRA 399 · valor liberado','NEO CREDITO · Governo do Maranhão - MA · CC-CB COMPRA 299 · valor liberado','Melhor tabela','Maior valor liberado']);
 assert.deepEqual(csv[1].slice(-4),['1442,09','2138,12','NEO CREDITO · Governo do Maranhão - MA · CC-CB COMPRA 299','2138,12']);
 assert.deepEqual(csv[2].slice(-4),['Saldo maior que o valor','Saldo maior que o valor','',''],'Saldo maior que os dois valores');
 assert.deepEqual(csv[3].slice(-4),['','','',''],'Sem saldo ainda: colunas vazias');
 // Cancelar não baixa.
 const count=downloads.length;
 doc.querySelector('#masterLoteExport').click();await tick(20);
 doc.querySelector('.export-tables-dialog [data-cancel]').click();await tick(10);
 assert.equal(downloads.length,count,'Cancelar não baixa nada');

 // Lote Digi+ (Saldo e parcela): as colunas entram depois das do resultado.
 run(`amigozAppendExport=undefined;serverCampaignsReady=()=>false;campaigns=[{id:'c1',nome:'Digi',servico:'digimais_saldo_parcela'}];activeCampaign='c1';
  campaignRecords=()=>[{id:'j1',nome:'Ana',cpf:'000.000.001-91',telefone:'71999999999',servico:'digimais_saldo_parcela',status:'Concluída',saldo:1000,parcelas:48,valorParcela:100,date:'2026-12-08'}];`);
 doc.querySelector('#exportCampaign').click();await tick(20);
 dialog=doc.querySelector('.export-tables-dialog');assert.ok(dialog?.open,'Digi+ pergunta as tabelas');
 toggle('[data-ufs]','PR');toggle('[data-convenios]','amigoz_93');
 dialog.querySelector('[data-ok]').click();await tick(30);
 csv=downloads.at(-1).replace(/^﻿/,'').split('\r\n').map(l=>l.split(';').map(c=>c.replace(/^"|"$/g,'')));
 assert.equal(csv[0][0],'nome');
 assert.deepEqual(csv[0].slice(-3),['NEO CREDITO · Governo do Paraná - PR · CB COMPRA 399 · valor liberado','Melhor tabela','Maior valor liberado']);
 assert.deepEqual(csv[1].slice(-3),['1442,09','NEO CREDITO · Governo do Paraná - PR · CB COMPRA 399','1442,09']);
 // Exportar sem tabelas: a planilha de sempre.
 doc.querySelector('#exportCampaign').click();await tick(20);
 doc.querySelector('.export-tables-dialog [data-plain]').click();await tick(30);
 assert.ok(!downloads.at(-1).includes('valor liberado'),'Sem tabelas, sem colunas novas');
 // Empresa sem tabelas: baixa direto, sem perguntar.
 tenantSims=[];run('loadSimuladores(true)');await tick(10);
 const before=downloads.length;
 doc.querySelector('#exportCampaign').click();await tick(30);
 assert.equal(doc.querySelector('.export-tables-dialog'),null,'Sem tabelas, sem janela');
 assert.equal(downloads.length,before+1,'Baixou direto');
 console.log('export tabelas frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
