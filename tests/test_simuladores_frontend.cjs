const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {setup,response}=require('./test_frontend.cjs');
const tick=async(n=6)=>{for(let i=0;i<n;i++)await new Promise(setImmediate);};
(async()=>{
 const t=setup();const run=code=>vm.runInContext(code,t.ctx);
 run(fs.readFileSync('dist/tjba.js','utf8'));run(fs.readFileSync('dist/exclusao.js','utf8'));
 run(fs.readFileSync('dist/workspace.js','utf8'));
 run('function loadAmigozTables(){};function tickMonitoring(){};function loadApiTokens(){};function loadApiDocs(){};');
 run(fs.readFileSync('dist/settings.js','utf8'));
 run('function applyAccessUi(){};function resetPartnerSettings(){};');
 run(fs.readFileSync('dist/amigoz.js','utf8'));run(fs.readFileSync('dist/amigoz-coefficients.js','utf8'));
 run(fs.readFileSync('dist/simuladores.js','utf8'));
 const config=[
  {codigo:'amigoz',nome:'Amigoz',banco:'Amigoz',tipo:'amigoz',ativo:true,consultas_digimais:true,convenios:['amigoz_13','amigoz_33'],tabelas:[{id:'a1',nome:'Amigoz 3%',produto:'cartao_beneficio_saque',taxa:3,coeficiente:0.04,convenio:'amigoz_13',uf:'BR'}]},
  {codigo:'aki_siape',nome:'AKI Capital · SIAPE',banco:'AKI Capital',tipo:'coeficiente',ativo:true,consultas_digimais:true,convenios:['amigoz_13'],
   tabelas:[{id:'t1',nome:'CC_CP_SIAPE_PQ_F11_CO_CCC',produto:'cartao_consignado_saque',taxa:2.1,coeficiente:0.043297241,convenio:'amigoz_13',uf:'BR'},
    {id:'t2',nome:'CB_CP_SIAPE_PQ_F16_CO_CCC',produto:'cartao_beneficio_saque',taxa:2.6,coeficiente:0.038850608,convenio:'amigoz_13',uf:'BR'}]}];
 const calls=[];let missing=false;
 t.handler(async(url,options)=>{
  const u=String(url),b=options?.body?JSON.parse(options.body):{};
  if(u.endsWith('/rpc/simuladores_config')){calls.push(['config']);return missing?response({code:'PGRST202',message:'missing'},404):response(config);}
  if(u.endsWith('/rpc/simular_coeficientes')){calls.push(['calc',b]);
   const base=b.p_parcela+(b.p_margem||0),tables=config.find(c=>c.codigo===b.p_simulador).tabelas.filter(x=>x.produto===b.p_produto);
   return response({simulador:'aki_siape',nome:'AKI Capital · SIAPE',banco:'AKI Capital',produto:b.p_produto,parcela:b.p_parcela,margem:b.p_margem||0,saldo:b.p_saldo,base,
    tabelas:tables.map(x=>{const bruto=Math.round(base/x.coeficiente*100)/100;return {...x,bruto,liberado:Math.round((bruto-b.p_saldo)*100)/100,saldo_maior:b.p_saldo>bruto};})});}
  if(u.includes('crm_margens_vinculo')){calls.push(['margens',u]);return response([
   {produto:'beneficio',valor:120,convenio:'amigoz_13',matricula:'123',instituicao:'amigoz',observado_em:'2026-11-20T12:00:00Z'},
   {produto:'consignado',valor:80,convenio:'amigoz_13',matricula:'123',instituicao:'amigoz',observado_em:'2026-11-20T12:00:00Z'}]);}
  if(u.endsWith('/rpc/convenios_clientes')){calls.push(['convenios',b]);return response({'00000000191':['amigoz_13']});}
  if(u.includes('crm_catalogo_importacao'))return response([{uf:'BR',codigo:'amigoz_13',nome:'SIAPE'},{uf:'BA',codigo:'tjba',nome:'TJBA'},{uf:'SP',codigo:'amigoz_33',nome:'Prefeitura SP'}]);
  if(u.endsWith('/rpc/admin_simulador_salvar')||u.includes('admin_simulador_tabela')){calls.push([u.split('/rpc/')[1],b]);return response(null);}
  return response([]);
 });
 run("authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600};currentAccess={role:'admin',active:true};");
 await run('loadSimuladores(true)');
 const digi={id:'d1',servico:'digimais_saldo_parcela',status:'Concluída',saldo:5000,valorParcela:300,cpf:'00000000191',nome:'Cliente Digi'};
 const tjba={id:'t1',servico:'tjba_margem',status:'Concluída',convenio:'tjba',cpf:'00000000272',nome:'Cliente TJBA'};
 run(`window.__digi=${JSON.stringify(digi)};window.__tjba=${JSON.stringify(tjba)}`);
 // Digi+ sem convênio no CRM: sem simulação; com convênio (SIAPE): Amigoz e AKI Capital.
 assert.equal(run("amigozAction({...window.__digi,id:'d9',cpf:'00000000999'})"),'','Sem convênio, sem simulação');
 assert.equal(run('amigozAction(window.__digi)'),'','Enquanto o convênio carrega, nada');
 for(let i=0;i<200&&!calls.some(c=>c[0]==='convenios');i++)await tick(5);
 await tick(10);
 assert.deepEqual(calls.find(c=>c[0]==='convenios')[1].p_cpfs.sort(),['00000000191','00000000999']);
 const digiHtml=run('amigozAction(window.__digi)');
 // Um só botão "Simular"; o banco se escolhe na janela.
 assert.equal(digiHtml,'<button data-simulate-coef="" data-job="d1">Simular</button>');
 assert.equal(run('amigozAction(window.__tjba)'),'','No simulator on TJBA');
 assert.equal(run("amigozAction({...window.__digi,status:'Processando'})"),'');
 // CRM: SIAPE client gets both; unknown agreement gets none.
 assert.deepEqual(run("crmSimuladorButtons({cpf:'1',nome:'X'},['amigoz_13']).map(b=>b.textContent)"),['Simular']);
 assert.equal(run("crmSimuladorButtons({cpf:'1',nome:'X'},['tjba']).length"),0);

 // AKI window from a Digi+ consultation: prefilled and calculated on open.
 run("records=[window.__digi];render();");
 await run("openCoefSimulator({simulador:'aki_siape',jobId:'d1',convenio:'amigoz_13',cpf:'00000000191',nome:'Cliente Digi',parcela:300,saldo:5000})");await tick();
 assert.equal(t.get('#coefPanel').hidden,false);assert.equal(t.get('#appShell').inert,true);
 assert.equal(t.get('#coefParcela').value,'300,00');assert.equal(t.get('#coefSaldo').value,'5.000,00');
 let calc=calls.filter(c=>c[0]==='calc').at(-1)[1];
 assert.deepEqual(calc,{p_simulador:'aki_siape',p_produto:'cartao_consignado_saque',p_parcela:300,p_margem:0,p_saldo:5000,p_job_id:'d1',p_convenio:'amigoz_13'});
 assert.match(t.get('#coefCards').textContent,/CC_CP_SIAPE_PQ_F11_CO_CCC/);assert.match(t.get('#coefCards').textContent,/2,1% a\.m\./);assert.match(t.get('#coefCards').textContent,/R\$\s*1\.928,85/);
 assert.deepEqual([...t.get('#coefProduto').options].map(o=>o.value),['cartao_consignado_saque','cartao_beneficio_saque']);
 assert.match(t.get('#coefBase').textContent,/parcela atual/);
 // The client's registered margins are listed; the one for the chosen product comes selected.
 assert.match(calls.find(c=>c[0]==='margens')[1],/cpf=eq\.00000000191/);
 assert.equal(t.get('#coefMargemSelect').options.length,3);assert.equal(t.get('#coefMargemSelect').value,'1','Consignado margin for Cartão consignado');
 // Credit card product: all its tables, best release highlighted, consignado margin preselected.
 t.get('#coefProduto').value='cartao_beneficio_saque';t.get('#coefProduto').onchange();await tick();
 assert.equal(calls.filter(c=>c[0]==='calc').at(-1)[1].p_produto,'cartao_beneficio_saque');
 assert.match(t.get('#coefCards').innerHTML,/Maior valor liberado/);assert.match(t.get('#coefCards').textContent,/R\$\s*2\.721,89/);
 assert.equal(t.get('#coefMargemSelect').value,'0');
 // Aggregation: current installment + chosen margin; results go stale until recalculated.
 t.get('#coefModo').value='aggregate';t.get('#coefModo').onchange();
 assert.equal(t.get('#coefStale').hidden,false);
 assert.equal(t.get('[data-coef-field="margem"]').hidden,false);
 await t.get('#coefForm').onsubmit({preventDefault(){}});await tick();
 calc=calls.filter(c=>c[0]==='calc').at(-1)[1];assert.equal(calc.p_parcela,300);assert.equal(calc.p_margem,120);assert.equal(calc.p_saldo,5000);
 assert.match(t.get('#coefBase').textContent,/parcela R\$\s*300,00 \+ margem R\$\s*120,00/);assert.equal(t.get('#coefStale').hidden,true);
 // Manual margin without a value blocks.
 t.get('#coefMargemSelect').value='manual';t.get('#coefMargemSelect').onchange();
 assert.equal(t.get('#coefMargem').hidden,false);
 let before=calls.length;await t.get('#coefForm').onsubmit({preventDefault(){}});
 assert.equal(calls.length,before,'No call without margin');assert.match(t.get('#coefStatus').textContent,/informe o valor da margem/);
 t.get('#coefMargem').value='50,00';await t.get('#coefForm').onsubmit({preventDefault(){}});await tick();
 assert.equal(calls.filter(c=>c[0]==='calc').at(-1)[1].p_margem,50);
 // Margin only: new card, no debt purchase, no balance.
 t.get('#coefModo').value='margin';t.get('#coefModo').onchange();
 assert.equal(t.get('[data-coef-field="saldo"]').hidden,true);assert.equal(t.get('[data-coef-field="parcela"]').hidden,true);
 await t.get('#coefForm').onsubmit({preventDefault(){}});await tick();
 calc=calls.filter(c=>c[0]==='calc').at(-1)[1];assert.equal(calc.p_parcela,50);assert.equal(calc.p_margem,0);assert.equal(calc.p_saldo,0);
 assert.match(t.get('#coefBase').textContent,/só a margem/);
 // Total installment informed.
 t.get('#coefModo').value='manual';t.get('#coefModo').onchange();
 before=calls.length;await t.get('#coefForm').onsubmit({preventDefault(){}});assert.equal(calls.length,before);
 t.get('#coefTotal').value='400,00';await t.get('#coefForm').onsubmit({preventDefault(){}});await tick();
 calc=calls.filter(c=>c[0]==='calc').at(-1)[1];assert.equal(calc.p_parcela,400);assert.equal(calc.p_margem,0);assert.equal(calc.p_saldo,5000);
 t.get('#coefModo').value='original';t.get('#coefModo').onchange();
 // Balance above gross is flagged.
 t.get('#coefSaldo').value='99.999,00';await t.get('#coefForm').onsubmit({preventDefault(){}});await tick();
 assert.match(t.get('#coefCards').textContent,/Saldo devedor maior que o valor bruto/);
 // Escape closes.
 t.get('#coefPanel').onkeydown({key:'Escape',preventDefault(){}});assert.equal(t.get('#coefPanel').hidden,true);
 // Pela linha da consulta: o convênio do cliente vai junto.
 t.get('#rows').onclick({target:{closest:()=>({dataset:{simulateCoef:'',job:'d1'}})}});await tick(10);
 assert.equal(calls.filter(c=>c[0]==='calc').at(-1)[1].p_convenio,'amigoz_13');
 // Escolha do banco: os dois com tabela no SIAPE; trocar mantém a parcela e calcula no outro banco.
 assert.deepEqual([...t.get('#coefBanco').options].map(o=>o.value),['amigoz','aki_siape']);
 t.get('#coefBanco').value='aki_siape';t.get('#coefBanco').onchange();await tick(10);
 assert.equal(t.get('#coefParcela').value,'300,00');
 assert.equal(calls.filter(c=>c[0]==='calc').at(-1)[1].p_simulador,'aki_siape');
 t.get('#coefPanel').onkeydown({key:'Escape',preventDefault(){}});

 // Settings: admin sees the tab, edits agreements and tables, saves.
 run('applyAccessUi()');assert.equal(t.get('#settings-tab-simuladores').hidden,false);
 run("navigate('settings');switchSettings('simuladores')");await tick(10);
 const card=t.get('#simSettingsList').querySelector('[data-sim="aki_siape"]');
 assert.ok(card);assert.equal(card.querySelector('[data-sim-count]').textContent,'1');
 card.querySelector('[data-sim-convenio][value="amigoz_33"]').checked=true;
 card.querySelector('[data-sim-convenio][value="amigoz_33"]').dispatchEvent(new t.window.Event('change',{bubbles:true}));
 assert.equal(card.querySelector('[data-sim-count]').textContent,'2');
 // As tabelas ficam em Configurações › Tabelas; aqui só convênios e ativo.
 assert.equal(card.querySelector('[data-sim-digimais],[data-t],[data-sim-add-table]'),null);
 calls.length=0;card.querySelector('[data-sim-save]').click();await tick(12);
 const saved=calls.find(c=>c[0]==='admin_simulador_salvar')[1];
 assert.deepEqual(saved,{p_codigo:'aki_siape',p_ativo:true,p_consultas_digimais:true,p_convenios:['amigoz_13','amigoz_33']});
 // Partner: no tab.
 run("currentAccess={role:'partner',active:true};applyAccessUi()");assert.equal(t.get('#settings-tab-simuladores').hidden,true);

 // Banco antigo, sem a lista de simuladores: nenhum botão nas linhas.
 run('showLogin()');run("authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600};currentAccess={role:'admin',active:true};");
 missing=true;await run('loadSimuladores(true)');
 assert.equal(run('amigozAction(window.__digi)'),'');
 // ...nem na ficha: o antigo "Simular Amigoz" sem conferir a promotora não volta.
 assert.equal(run("crmSimuladorButtons({cpf:'1',nome:'X'},['amigoz_13']).length"),0);

 // Amigoz sem API na promotora: a simulação por tabela continua (a API é só para a consulta).
 missing=false;config[0].pronto=false;config[0].pendencia='A API Amigoz não está configurada nesta promotora.';config[1].pronto=true;
 run('showLogin()');run("authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600};currentAccess={role:'partner',active:true};");
 await run('loadSimuladores(true)');
 assert.match(run("amigozAction({...window.__digi,convenio:'amigoz_13'})"),/>Simular</);
 assert.deepEqual(run("crmSimuladorButtons({cpf:'1',nome:'X'},['amigoz_13']).map(b=>b.textContent)"),['Simular']);
 // Banco sem tabela no convênio do cliente: sem botão.
 assert.equal(run("amigozAction({...window.__digi,convenio:'amigoz_33'})"),'');
 // Nenhum simulador liberado: nada.
 config.length=0;await run('loadSimuladores(true)');
 assert.equal(run("crmSimuladorButtons({cpf:'1',nome:'X'},['amigoz_13']).length"),0);
 console.log('simuladores frontend ok');
})().catch(error=>{console.error(error);process.exit(1);});
