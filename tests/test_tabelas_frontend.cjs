// Configurações › Tabelas: mesmo formato para qualquer banco (produto, nome, taxa mensal, coeficiente),
// banco → estado → convênio, adicionar, editar, excluir, copiar, modelo e importação (inclusive de outros convênios).
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=10)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
const catalog=[{uf:'BR',codigo:'amigoz_13',nome:'SIAPE'},{uf:'BA',codigo:'amigoz_5',nome:'Governo BA'},{uf:'BA',codigo:'tjba',nome:'TJBA'},{uf:'SP',codigo:'amigoz_33',nome:'Prefeitura SP'}];
function load(state){
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};w.structuredClone=v=>JSON.parse(JSON.stringify(v));
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 w.fetch=async(u,o={})=>{
  u=String(u);const body=o.body?JSON.parse(o.body):null;
  if(u.endsWith('/rpc/margem_convenios'))return json(null);
  if(u.includes('/rest/v1/crm_catalogo_importacao'))return json(catalog);
  const rpc=u.match(/\/rpc\/([a-z_]+)/)?.[1];
  if(rpc)(state.calls[rpc]=state.calls[rpc]||[]).push(body);
  if(rpc==='simuladores_config')return json(state.sims);
  if(rpc==='banco_tabelas_listar')return json(state.tables.filter(t=>t.banco===body.p_banco));
  if(rpc==='admin_banco_tabelas_salvar'){
   const uf=catalog.find(c=>c.codigo===body.p_convenio).uf;
   state.tables=state.tables.filter(t=>!(t.banco===body.p_banco&&t.convenio===body.p_convenio))
    .concat(body.p_tabelas.map(t=>({...t,banco:body.p_banco,convenio:body.p_convenio,uf})));
   return json(state.tables.filter(t=>t.banco===body.p_banco));
  }
  return json([]);
 };
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 vm.runInContext('askConfirm=async()=>true',ctx);
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
const login=(run,access)=>run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'equipe@exemplo.com'}};currentAccess=${JSON.stringify(access)};applyAccessUi();navigate('settings');switchSettings('tables');`);
(async()=>{
 const state={calls:{},
  tables:[{banco:'amigoz',uf:'BR',convenio:'amigoz_13',produto:'cartao_beneficio_saque',nome:'Tabela 3%',taxa:3,coeficiente:0.0333}],
  sims:[{codigo:'amigoz',nome:'Amigoz',banco:'Amigoz',tipo:'amigoz',ativo:true,convenios:['amigoz_13'],tabelas:[]},
   {codigo:'aki_siape',nome:'AKI Capital · SIAPE',banco:'AKI Capital',tipo:'coeficiente',ativo:true,convenios:['amigoz_13'],tabelas:[]}]};
 const {doc,run,w}=load(state);
 const change=(sel,value)=>{const el=doc.querySelector(sel);el.value=value;el.dispatchEvent(new w.Event('change'));};
 login(run,{role:'admin',active:true,services:[]});await tick(30);
 const panel=doc.querySelector('#settings-tables');
 assert.ok(!/comiss|IOF|CET|multiplicador/i.test(panel.textContent),'Sem campos antigos');
 assert.deepEqual([...doc.querySelectorAll('#bankTableBank option')].map(o=>[o.value,o.textContent]),[['amigoz','Amigoz — 1 tabela'],['aki_siape','AKI Capital · SIAPE']]);
 // Resumo do banco: convênios com tabelas, com atalho; estado com tabelas em destaque.
 assert.match(doc.querySelector('#bankTableOverview').textContent,/Amigoz: 1 tabela em 1 convênio/);
 assert.deepEqual([...doc.querySelectorAll('#bankTableOverview [data-open-agreement]')].map(b=>[b.dataset.openAgreement,b.getAttribute('aria-pressed')]),[['amigoz_13','true']]);
 assert.deepEqual([...doc.querySelectorAll('#bankTableUf optgroup')].map(g=>g.label),['Com tabelas','Sem tabelas']);
 assert.equal(doc.querySelector('#bankTableUf option[value="BR"]').textContent,'BR · Federal (1)');
 assert.equal(doc.querySelector('#bankTableUf').value,'BR');assert.equal(doc.querySelector('#bankTableAgreement').value,'amigoz_13');
 assert.deepEqual([...doc.querySelectorAll('#bankTableHead th')].map(th=>th.textContent).slice(0,4),['Produto','Nome da tabela','Taxa mensal (%)','Coeficiente']);
 let rows=[...doc.querySelectorAll('#bankTableRows tr[data-index]')];
 assert.equal(rows.length,1);assert.equal(rows[0].querySelector('[data-f="taxa"]').value,'3');assert.equal(rows[0].querySelector('[data-f="produto"]').value,'cartao_beneficio_saque');

 // Estado filtra os convênios.
 change('#bankTableUf','BA');await tick(10);
 assert.deepEqual([...doc.querySelectorAll('#bankTableAgreement option')].map(o=>o.value),['amigoz_5','tjba']);
 assert.equal(doc.querySelectorAll('#bankTableRows tr[data-index]').length,0);

 // AKI no TJBA: adicionar sem preencher é recusado; preenchido salva o formato uniforme.
 change('#bankTableBank','aki_siape');await tick(10);
 change('#bankTableAgreement','tjba');await tick(10);
 doc.querySelector('#bankTableAdd').click();await tick();
 doc.querySelector('#bankTableSave').click();await tick();
 assert.match(doc.querySelector('#bankTableStatus').textContent,/Tabela 1: escolha o produto/);
 const fill=(tr,values)=>{for(const [f,v] of Object.entries(values))tr.querySelector(`[data-f="${f}"]`).value=v;};
 rows=[...doc.querySelectorAll('#bankTableRows tr[data-index]')];
 fill(rows[0],{produto:'compra_divida',nome:'Normal',taxa:'1,85',coeficiente:'1,5'});
 doc.querySelector('#bankTableSave').click();await tick();
 assert.match(doc.querySelector('#bankTableStatus').textContent,/coeficiente inválido/);
 fill(rows[0],{coeficiente:'0,025'});
 doc.querySelector('#bankTableSave').click();await tick(30);
 assert.deepEqual(state.calls.admin_banco_tabelas_salvar[0],{p_banco:'aki_siape',p_convenio:'tjba',p_tabelas:[{produto:'compra_divida',nome:'Normal',taxa:1.85,coeficiente:0.025}]});
 assert.equal(doc.querySelector('#bankTableStatus').textContent,'Tabelas salvas.');
 assert.equal(doc.querySelector('#bankTableAgreement').value,'tjba');
 assert.match(doc.querySelector('#bankTableAgreement option[value="tjba"]').textContent,/TJBA \(1\)/);
 assert.match(doc.querySelector('#bankTableBank option[value="aki_siape"]').textContent,/— 1 tabela$/,'Contagem do banco atualiza ao salvar');
 // Trocar de banco abre um convênio com tabelas dele (não fica num convênio vazio).
 change('#bankTableUf','SP');await tick(10);
 change('#bankTableBank','amigoz');await tick(10);
 assert.equal(doc.querySelector('#bankTableAgreement').value,'amigoz_13');assert.equal(doc.querySelectorAll('#bankTableRows tr[data-index]').length,1);
 change('#bankTableBank','aki_siape');await tick(10);
 assert.equal(doc.querySelector('#bankTableAgreement').value,'tjba');
 // Atalho do resumo abre o convênio.
 change('#bankTableBank','amigoz');await tick(10);change('#bankTableUf','SP');await tick(10);
 doc.querySelector('#bankTableOverview [data-open-agreement="amigoz_13"]').click();await tick(10);
 assert.equal(doc.querySelector('#bankTableUf').value,'BR');assert.equal(doc.querySelector('#bankTableAgreement').value,'amigoz_13');
 change('#bankTableBank','aki_siape');await tick(10);change('#bankTableUf','BA');await tick(10);change('#bankTableAgreement','tjba');await tick(10);

 // Copiar para outro convênio e salvar.
 change('#bankTableDestination','amigoz_33');doc.querySelector('#bankTableCopyAll').click();await tick(20);
 assert.equal(doc.querySelector('#bankTableUf').value,'SP');assert.equal(doc.querySelector('#bankTableAgreement').value,'amigoz_33');
 doc.querySelector('#bankTableSave').click();await tick(30);
 assert.equal(state.calls.admin_banco_tabelas_salvar[1].p_convenio,'amigoz_33');

 // Planilha: só o convênio aberto vai para a tela (depois Salvar); produto pelo nome ou palavra-chave.
 const sheet=run(`bankTableFromSheet([{'Produto':'Cartão benefício com saque','Nome da tabela':'B1','Taxa mensal':'2,5','Coeficiente':'0,04'},{'Produto':'refin','Nome da tabela':'R1','Taxa mensal':'1,9','Coeficiente':'0,03'}])`);
 assert.deepEqual(JSON.parse(JSON.stringify(sheet)),[{bank:'aki_siape',agreement:'amigoz_33',produto:'cartao_beneficio_saque',nome:'B1',taxa:2.5,coeficiente:0.04},
  {bank:'aki_siape',agreement:'amigoz_33',produto:'refinanciamento',nome:'R1',taxa:1.9,coeficiente:0.03}]);
 assert.throws(()=>run(`bankTableFromSheet([{'Nome':'x'}])`),/Colunas não encontradas/);
 assert.throws(()=>run(`bankTableFromSheet([{'Produto':'xyz','Nome':'x','Taxa':'1','Coeficiente':'0,1'}])`),/produto "xyz" não reconhecido/);
 assert.throws(()=>run(`bankTableFromSheet([{'Convenio':'Nada','Produto':'refin','Nome':'x','Taxa':'1','Coeficiente':'0,1'}])`),/não encontrado no catálogo/);
 // Outros convênios e bancos pela planilha: banco pelo nome, convênio pelo nome e estado.
 const other=run(`bankTableFromSheet([{'Banco':'Amigoz','Estado':'BA','Convênio':'Governo BA','Produto':'Cartão consignado com saque','Nome':'G1','Taxa':'3','Coeficiente':'0,04'},
  {'Banco':'AKI Capital','Estado':'BR','Convênio':'SIAPE','Produto':'Empréstimo novo','Nome':'S1','Taxa':'1,7','Coeficiente':'0,02'}])`);
 assert.deepEqual(JSON.parse(JSON.stringify(other)).map(t=>[t.bank,t.agreement,t.produto]),[['amigoz','amigoz_5','cartao_consignado_saque'],['aki_siape','amigoz_13','emprestimo_novo']]);
 // Importação com vários convênios salva cada um direto.
 const before=state.calls.admin_banco_tabelas_salvar.length;
 run(`XLSX={read:()=>({SheetNames:['T'],Sheets:{T:{}}}),utils:{sheet_to_json:()=>[{banco:'Amigoz',estado:'BA',convenio:'Governo BA',produto:'Cartão consignado com saque',nome_da_tabela:'G1',taxa_mensal:'3',coeficiente:'0,04'},
  {banco:'AKI Capital',estado:'BR',convenio:'SIAPE',produto:'Empréstimo novo',nome_da_tabela:'S1',taxa_mensal:'1,7',coeficiente:'0,02'}]}}`);
 const file=doc.querySelector('#bankTableFile');
 Object.defineProperty(file,'files',{value:[{arrayBuffer:async()=>new ArrayBuffer(0)}],configurable:true});
 file.onchange();await tick(40);
 const imported=state.calls.admin_banco_tabelas_salvar.slice(before);
 assert.deepEqual(imported.map(c=>[c.p_banco,c.p_convenio,c.p_tabelas.length]),[['amigoz','amigoz_5',1],['aki_siape','amigoz_13',1]]);
 assert.match(doc.querySelector('#bankTableStatus').textContent,/2 tabela\(s\) importadas em 2 convênio/);
 // Modelo: as colunas do formato único.
 let written=null;
 run(`XLSX={utils:{aoa_to_sheet:a=>({a}),book_new:()=>({s:[]}),book_append_sheet:(b,s,n)=>b.s.push([n,s])},writeFile:(b,n)=>{window.__book=[n,b];}}`);
 doc.querySelector('#bankTableTemplate').click();written=run('window.__book');
 assert.equal(written[0],'modelo-tabelas.xlsx');
 assert.deepEqual(written[1].s[0][1].a[0],['banco','estado','convenio','produto','nome_da_tabela','taxa_mensal','coeficiente']);

 // Excluir todas as tabelas do convênio.
 change('#bankTableBank','aki_siape');await tick(10);change('#bankTableUf','SP');await tick(10);change('#bankTableAgreement','amigoz_33');await tick(10);
 doc.querySelector('#bankTableRows [data-remove]').click();await tick();
 doc.querySelector('#bankTableSave').click();await tick(30);
 assert.deepEqual(state.calls.admin_banco_tabelas_salvar.at(-1),{p_banco:'aki_siape',p_convenio:'amigoz_33',p_tabelas:[]});

 // Outras contas veem sem editar.
 run(`currentAccess={role:'partner',active:true,services:[]};bankTableState=null;loadAmigozTables(undefined,true)`);await tick(30);
 assert.ok([...panel.querySelectorAll('[data-admin-only]')].every(el=>el.hidden),'Sem botões de edição');
 assert.ok([...panel.querySelectorAll('#bankTableRows [data-f]')].every(el=>el.disabled),'Campos só para leitura');
 // Primeiro banco da lista sem tabelas (como AKI CAPITAL): abre direto no banco que tem.
 state.tables=state.tables.filter(t=>t.banco!=='aki_siape');state.sims=[...state.sims].reverse();
 run(`bankTableState=null;loadAmigozTables(undefined,true)`);await tick(30);
 assert.equal(doc.querySelector('#bankTableBank').value,'amigoz');assert.equal(doc.querySelector('#bankTableAgreement').value,'amigoz_13');
 assert.equal(doc.querySelectorAll('#bankTableRows tr[data-index]').length,1,'Tabelas aparecem sem procurar');
 change('#bankTableBank','aki_siape');await tick(10);
 assert.match(doc.querySelector('#bankTableOverview').textContent,/ainda não tem tabelas/);
 console.log('tabelas ok');
})().catch(e=>{console.error(e);process.exit(1);});
