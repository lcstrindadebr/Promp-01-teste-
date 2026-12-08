const fs=require('fs'),vm=require('vm'),assert=require('assert');const {setup}=require('./test_frontend.cjs');
const json=(data,status=200)=>({ok:status<400,status,json:async()=>data,text:async()=>JSON.stringify(data)});
const tick=async(n=4)=>{for(let i=0;i<n;i++)await new Promise(setImmediate);};
(async()=>{
 const t=setup();const run=code=>vm.runInContext(code,t.ctx);
 run(fs.readFileSync('dist/dashboard.js','utf8'));
 run(fs.readFileSync('dist/inicio-graficos.js','utf8'));
 run(fs.readFileSync('dist/painel-resumo.js','utf8'));
 run(`currentAccess={role:'partner',active:true,daily_limit:null,remaining:null,services:[]};campaigns=[];records=[];
 authenticated=true;session={access_token:'fixture',expires_at:Date.now()/1000+3600};`);
 let calls=0;
 t.handler(async url=>{
  if(String(url).endsWith('/rpc/painel_inicio'))return json({message:'not found'},404);
  if(String(url).endsWith('/rpc/painel_crm_totais')){calls++;return json({clientes:82927,oportunidades:{abertas:17668,ganhas:1,perdidas:3,total:17672}});}
  return json({});
 });
 run("navigate('dashboard')");await tick();
 assert.equal(calls,1);
 assert.equal(t.get('#dashClients').textContent,'82.927');
 assert.equal(t.get('#dashOpportunities').textContent,'17.668');
 assert.equal(t.get('#dashOpportunitiesSub').textContent,'17.672 no total');
 assert.equal(t.get('#dashWon').textContent,'1');assert.equal(t.get('#dashWonSub').textContent,'3 perdidas');
 assert.match(t.get('#dashChartConsultas').textContent,/Atualize o banco/,'Sem a função nova, o gráfico avisa');
 // Counting the whole base is heavier: renders inside the minute do not ask again; other pages never ask.
 run('render()');await tick();assert.equal(calls,1);
 run("navigate('home')");await tick();assert.equal(calls,1);
 // Tiles open the CRM pages.
 run("navigate('dashboard')");await tick();
 t.get('[data-dashboard-go="opportunities"]').click();assert.equal(run('currentPage'),'opportunities');
 run("navigate('dashboard')");t.get('[data-dashboard-tile="clients"] button').click();assert.equal(run('currentPage'),'clients');
 // After logout the previous account's numbers are not shown.
 run('authEpoch++');run("navigate('dashboard')");run('renderCrmTotais()');
 assert.equal(t.get('#dashClients').textContent,'—');
 // Before the migration: the tiles hide and the panel stops asking.
 const t2=setup();const run2=code=>vm.runInContext(code,t2.ctx);
 run2(fs.readFileSync('dist/dashboard.js','utf8'));run2(fs.readFileSync('dist/painel-resumo.js','utf8'));
 run2(`currentAccess={role:'partner',active:true,services:[]};campaigns=[];records=[];authenticated=true;session={access_token:'f',expires_at:Date.now()/1000+3600};`);
 let missing=0;
 t2.handler(async url=>{if(String(url).endsWith('/rpc/painel_inicio'))return json({message:'not found'},404);if(String(url).endsWith('/rpc/painel_crm_totais')){missing++;return json({message:'not found'},404);}return json({});});
 run2("navigate('dashboard')");await tick();assert.equal(t2.get('[data-dashboard-tile="clients"]').hidden,true,'Hidden right after the 404');
 run2("navigate('home');navigate('dashboard')");await tick();
 assert.equal(missing,1);assert.equal(t2.get('[data-dashboard-tile="clients"]').hidden,true);
 // With public.painel_inicio: carteira, funnel and the daily chart come from one call.
 const t3=setup();const run3=code=>vm.runInContext(code,t3.ctx);
 for(const f of ['dashboard.js','inicio-graficos.js','painel-resumo.js'])run3(fs.readFileSync('dist/'+f,'utf8'));
 run3(`currentAccess={role:'partner',active:true,services:[]};campaigns=[];records=[];authenticated=true;session={access_token:'f',expires_at:Date.now()/1000+3600};`);
 const dias=[...Array(14)].map((_,i)=>({dia:'2026-12-'+String(i+1).padStart(2,'0'),positivo:i,neutro:1,atencao:i===13?2:0,bloqueio:0}));
 let inicio=0,old=0;
 t3.handler(async(url,opts)=>{
  if(String(url).endsWith('/rpc/painel_inicio')){inicio++;assert.equal(JSON.parse(opts.body).p_dias,14);
   return json({dias:14,carteira:{clientes:10,abertas:4,ganhas:2,perdidas:1,total:7,novas_7d:3},funil:[{etapa:'Novo',n:3},{etapa:'Em contato',n:1}],consultas_por_dia:dias});}
  if(String(url).endsWith('/rpc/painel_crm_totais'))old++;
  return json({});
 });
 run3("navigate('dashboard')");await tick();
 assert.equal(inicio,1);assert.equal(old,0,'Uma chamada só');
 assert.equal(t3.get('#dashClients').textContent,'10');assert.equal(t3.get('#dashNewOps').textContent,'3');assert.equal(t3.get('#dashWon').textContent,'2');
 const cols=t3.window.document.querySelectorAll('#dashChartConsultas .ch-col');
 assert.equal(cols.length,14,'Uma coluna por dia');
 assert.match(cols[13].getAttribute('aria-label'),/Atenção 2/,'Cada coluna diz os números');
 assert.equal(t3.window.document.querySelectorAll('#dashChartConsultas .ch-legend li').length,4,'Legenda com os 4 estados');
 assert.equal(t3.window.document.querySelectorAll('#dashChartConsultas .ch-table tbody tr').length,14,'Tabela com os mesmos dados');
 cols[13].dispatchEvent(new t3.window.Event('mouseenter'));
 assert.match(t3.get('#dashChartConsultas .ch-tip').textContent,/Total16/,'Dica ao passar o mouse');
 const funil=[...t3.window.document.querySelectorAll('#dashChartFunil li')].map(li=>li.textContent);
 assert.deepEqual(funil,['Novo3','Em contato1'],'Funil na ordem das etapas, valor na ponta');
 console.log('crm totais frontend ok');
})().catch(error=>{console.error(error);process.exit(1);});
