// Configurações › Tabelas: banco e convênio, adicionar, editar, excluir, copiar, importar planilha, sem comissão.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=10)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
const table=(taxa,id)=>({id,nome:'Tabela '+taxa,taxa,cet:taxa+0.2,multiplicador:25,iof_referencia:1200,parcela_quitacao:0,parcela_saque:0});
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
  if(u.includes('/rest/v1/amigoz_model_versions'))return json([{id:state.version,config:structuredClone(state.config)}]);
  if(u.includes('/rest/v1/crm_catalogo_importacao'))return json([{uf:'BR',codigo:'amigoz_13',nome:'SIAPE'},{uf:'BA',codigo:'amigoz_5',nome:'Governo BA'},{uf:'SP',codigo:'amigoz_33',nome:'Prefeitura SP'}]);
  const rpc=u.match(/\/rpc\/([a-z_]+)/)?.[1];
  if(rpc)(state.calls[rpc]=state.calls[rpc]||[]).push(body);
  if(rpc==='simuladores_config')return json(state.sims);
  if(rpc==='amigoz_save_tables'){state.version++;state.config=body.p_config||state.config;return json(state.version);}
  if(rpc==='admin_simulador_tabelas_salvar'){
   const sim=state.sims.find(s=>s.codigo===body.p_simulador);
   sim.tabelas=sim.tabelas.filter(t=>t.convenio!==body.p_convenio).concat(body.p_tabelas.map(t=>({...t,convenio:body.p_convenio})));
   return json(sim);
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
 const state={calls:{},version:7,
  config:{prazo:96,default_convenio:'amigoz_13',tabelas:[],eligibilidade:[
   {convenio:'amigoz_13',nome:'SIAPE',produtos:['cartao'],instituicoes:['amigoz'],taxas:[3,3.25],tabelas:[table(3,'legacy-3'),table(3.25,'legacy-3.25')]}]},
  sims:[{codigo:'amigoz',nome:'Amigoz',banco:'Amigoz',tipo:'amigoz',ativo:true,convenios:['amigoz_13'],tabelas:[]},
   {codigo:'aki_siape',nome:'AKI Capital · SIAPE',banco:'AKI Capital',tipo:'coeficiente',ativo:true,convenios:['amigoz_13'],
    tabelas:[{codigo:'30077',nome:'CC_F11',produto:'cartao_credito',coeficiente:0.043297241,ativa:true,convenio:''}]}]};
 const {doc,run}=load(state);
 login(run,{role:'admin',active:true,services:[]});await tick(30);
 const panel=doc.querySelector('#settings-tables');
 assert.ok(!/comiss/i.test(panel.textContent),'Sem comissão na tela');
 assert.deepEqual([...doc.querySelectorAll('#bankTableBank option')].map(o=>o.value),['amigoz','aki_siape'],'Bancos: Amigoz e os por coeficiente');
 assert.equal(doc.querySelector('#bankTableAgreement').value,'amigoz_13');
 let rows=[...doc.querySelectorAll('#bankTableRows tr[data-index]')];
 assert.equal(rows.length,2);
 assert.equal(rows[1].querySelector('[data-f="taxa"]').value,'3,25');

 // Amigoz: editar uma taxa, excluir uma tabela e adicionar outra; salva a configuração inteira, sem comissões.
 rows[0].querySelector('[data-f="taxa"]').value='3,1';rows[0].querySelector('[data-f="taxa"]').dispatchEvent(new doc.defaultView.Event('input',{bubbles:true}));
 rows[1].querySelector('[data-remove]').click();await tick();
 doc.querySelector('#bankTableAdd').click();await tick();
 rows=[...doc.querySelectorAll('#bankTableRows tr[data-index]')];
 assert.equal(rows.length,2);
 doc.querySelector('#bankTableSave').click();await tick();
 assert.match(doc.querySelector('#bankTableStatus').textContent,/Tabela 2: informe tabela/,'Tabela nova sem nome é recusada');
 const fill=(tr,values)=>{for(const [f,v] of Object.entries(values))tr.querySelector(`[data-f="${f}"]`).value=v;};
 fill(rows[1],{nome:'Tabela nova',taxa:'3,5',cet:'3,7',multiplicador:'24',iof_referencia:'1100',parcela_quitacao:'0',parcela_saque:'0'});
 doc.querySelector('#bankTableSave').click();await tick(20);
 const saved=state.calls.amigoz_save_tables[0];
 assert.equal(saved.p_version,7);assert.deepEqual(saved.p_comissoes,[]);
 const rule=saved.p_config.eligibilidade[0];
 assert.deepEqual(rule.tabelas.map(t=>[t.nome,t.taxa]),[['Tabela 3',3.1],['Tabela nova',3.5]]);
 assert.deepEqual(rule.taxas,[3.1,3.5]);
 assert.match(rule.tabelas[1].id,/^[0-9a-f-]{36}$/);
 assert.equal(doc.querySelector('#bankTableStatus').textContent,'Tabelas salvas.');

 // Amigoz num convênio novo: copiar as tabelas do SIAPE cria o convênio ao salvar.
 doc.querySelector('#bankTableDestination').value='amigoz_33';
 doc.querySelector('#bankTableCopyAll').click();await tick(20);
 assert.equal(doc.querySelector('#bankTableAgreement').value,'amigoz_33');
 assert.equal(doc.querySelectorAll('#bankTableRows tr[data-index]').length,2);
 doc.querySelector('#bankTableSave').click();await tick(20);
 const created=state.calls.amigoz_save_tables[1].p_config.eligibilidade.find(r=>r.convenio==='amigoz_33');
 assert.ok(created&&created.tabelas.length===2&&created.produtos.includes('cartao'),'Convênio criado com a elegibilidade do de referência');

 // Banco por coeficiente: tabelas gerais e tabelas próprias de um convênio.
 const bank=doc.querySelector('#bankTableBank');bank.value='aki_siape';bank.dispatchEvent(new doc.defaultView.Event('change'));await tick(20);
 assert.equal(doc.querySelector('#bankTableAgreement').value,'','Começa nas tabelas gerais');
 assert.match(doc.querySelector('#bankTableScope').textContent,/todos os convênios/);
 assert.deepEqual([...doc.querySelectorAll('#bankTableHead th')].map(th=>th.textContent).slice(0,5),['Código','Tabela','Produto','Coeficiente','Ativa']);
 const agreement=doc.querySelector('#bankTableAgreement');agreement.value='amigoz_13';agreement.dispatchEvent(new doc.defaultView.Event('change'));await tick(20);
 assert.match(doc.querySelector('#bankTableScope').textContent,/usa as tabelas gerais/);
 assert.equal(doc.querySelectorAll('#bankTableRows tr[data-index]').length,0);
 // Planilha: cabeçalhos com acento e coeficiente com vírgula.
 const imported=run(`bankTableFromSheet('coeficiente',[{'Código':'900','Nome':'SIAPE própria','Produto':'Cartão Benefício','Coeficiente':'0,038850608','Ativa':'sim'},{'Código':'901','Nome':'SIAPE 2','Produto':'cartao_credito','Coeficiente':'0,04','Ativa':'não'}])`);
 assert.deepEqual(JSON.parse(JSON.stringify(imported)),[{codigo:'900',nome:'SIAPE própria',produto:'cartao_beneficio',coeficiente:0.038850608,ativa:true},{codigo:'901',nome:'SIAPE 2',produto:'cartao_credito',coeficiente:0.04,ativa:false}]);
 assert.throws(()=>run(`bankTableFromSheet('coeficiente',[{'Nome':'x'}])`),/Colunas não encontradas/);
 run(`bankTableState.rows=bankTableFromSheet('coeficiente',[{codigo:'900',nome:'SIAPE própria',produto:'beneficio',coeficiente:'1,5'}]);bankTableState.dirty=true;bankTableRender();`);
 doc.querySelector('#bankTableSave').click();await tick();
 assert.match(doc.querySelector('#bankTableStatus').textContent,/Coeficiente inválido/);
 doc.querySelector('#bankTableRows [data-f="coeficiente"]').value='0,038850608';
 doc.querySelector('#bankTableSave').click();await tick(20);
 assert.deepEqual(state.calls.admin_simulador_tabelas_salvar[0],{p_simulador:'aki_siape',p_convenio:'amigoz_13',
  p_tabelas:[{codigo:'900',nome:'SIAPE própria',produto:'cartao_beneficio',coeficiente:0.038850608,ativa:true}]});
 assert.match(doc.querySelector('#bankTableScope').textContent,/só as tabelas abaixo/);
 // Excluir todas as tabelas próprias: o convênio volta às gerais.
 doc.querySelector('#bankTableRows [data-remove]').click();await tick();
 doc.querySelector('#bankTableSave').click();await tick(20);
 assert.deepEqual(state.calls.admin_simulador_tabelas_salvar[1].p_tabelas,[]);

 // Outras contas veem sem editar.
 run(`currentAccess={role:'partner',active:true,services:[]};bankTableState=null;loadAmigozTables(undefined,true)`);await tick(30);
 assert.ok([...panel.querySelectorAll('[data-admin-only]')].every(el=>el.hidden),'Sem botões de edição');
 assert.ok([...panel.querySelectorAll('#bankTableRows [data-f]')].every(el=>el.disabled),'Campos só para leitura');
 console.log('tabelas ok');
})().catch(e=>{console.error(e);process.exit(1);});
