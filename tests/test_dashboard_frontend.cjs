const fs=require('fs'),vm=require('vm'),assert=require('assert');const {setup}=require('./test_frontend.cjs');
(async()=>{
 const t=setup();const run=code=>vm.runInContext(code,t.ctx);
 // setup() ran app.js, supabase.js and the first part of partners.js; Início builds on them.
 run(fs.readFileSync('dist/dashboard.js','utf8'));
 assert.equal(run('currentPage'),'dashboard','Panel opens on Início');
 assert.equal(t.get('#dashboard').classList.contains('hide'),false);
 assert.equal(t.get('#home').classList.contains('hide'),true);
 assert.equal(t.get('#pageBreadcrumb').textContent,'Início');
 assert.equal(t.window.document.querySelector('aside nav button').dataset.page,'dashboard','Início is the first menu item');

 const now=new Date().toISOString(),old='2020-01-01T12:00:00Z';
 run(`currentAccess={role:'partner',active:true,daily_limit:100,remaining:40,shared_quota:true,services:[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true}]};
 campaigns=[{id:'c1',nome:'Servidores SP',servico:'digimais_saldo_parcela',created_at:'${now}',paused:false},
  {id:'c2',nome:'Lista antiga',servico:'digimais_saldo_parcela',created_at:'${old}',paused:false}];
 records=[
  {id:'r1',lote_id:'c1',status:'Aguardando',servico:'digimais_saldo_parcela',nome:'A',cpf:'1',date:'${now}'},
  {id:'r2',lote_id:'c1',status:'Processando',servico:'digimais_saldo_parcela',nome:'B',cpf:'2',date:'${now}'},
  {id:'r3',lote_id:'c1',status:'Concluída',servico:'digimais_saldo_parcela',nome:'C',cpf:'3',date:'${now}'},
  {id:'r4',lote_id:'c2',status:'Concluída',servico:'digimais_saldo_parcela',nome:'D',cpf:'4',date:'${old}'},
  {id:'r5',lote_id:'solo',status:'Erro',servico:'digimais_saldo_parcela',nome:'Cliente com erro',cpf:'00000000191',date:'${now}'}];
 renderDashboard();`);
 assert.equal(run('dashboardSummary().queue'),2);assert.equal(run('dashboardSummary().running'),1);
 assert.equal(t.get('#dashAttention').textContent,'1');
 assert.equal(run('dashboardSummary().doneToday'),1,'Only today counts');
 assert.equal(t.get('#dashCampaigns').textContent,'1','Finished campaigns are not in progress');
 assert.match(t.get('#dashCampaignList').textContent,/Servidores SP/);assert.match(t.get('#dashCampaignList').textContent,/1 de 3/);
 assert.doesNotMatch(t.get('#dashCampaignList').textContent,/Lista antiga/);
 assert.match(t.get('#dashboardQuota').textContent,/40 de 100 consultas disponíveis hoje/);
 // Swiss design: seções numeradas; 02 é a carteira do CRM e 04 os gráficos (sem tabela repetindo o 01).
 assert.deepEqual([...t.window.document.querySelectorAll('#dashboard .sw-idx')].map(e=>e.textContent),['01','02','03','04']);
 assert.equal(t.get('#dashErrors').textContent,'1');assert.equal(t.get('#dashReview').textContent,'0');
 assert.equal(t.get('#dashNumbersTitle').textContent,'Sua carteira');assert.equal(t.get('#dashChartsTitle').textContent,'Desempenho');
 assert.equal(t.window.document.querySelector('#dashAttentionList'),null,'Sem a lista repetida de atenção');
 assert.equal(t.window.document.querySelector('#dashSemSaldo'),null,'Saldo indisponível é do módulo, não do Início');
 assert.equal(t.window.document.querySelectorAll('#dashboard .page-actions .primary').length,1,'Uma só ação verde');

 // A record that needs attention opens the individual list filtered on it.
 run("openRecordFromDashboard('r5')");
 assert.equal(run('currentPage'),'home');assert.equal(t.get('#filter').value,'Erro');assert.equal(t.get('#search').value,'00000000191');
 assert.match(t.get('#rows').textContent,/Cliente com erro/);
 assert.equal(t.get('#dashboard').classList.contains('hide'),true);

 // Clickable counters on the individual consultation filter the list.
 t.window.document.querySelector('[data-stat-filter="grupo:atencao"]').click();
 assert.equal(t.get('#filter').value,'grupo:atencao');assert.equal(t.get('#search').value,'');
 assert.equal(t.window.document.querySelector('[data-stat-filter="grupo:atencao"]').getAttribute('aria-pressed'),'true');
 assert.match(t.get('#rows').textContent,/Cliente com erro/);

 // A campaign opens its detail.
 run("navigate('dashboard')");
 t.get('[data-dashboard-campaign="c1"]').click();
 assert.equal(run('currentPage'),'campaigns');assert.equal(run('activeCampaign'),'c1');

 // Admin: no quota banner; unlimited partner: says so.
 run("navigate('dashboard');currentAccess={...currentAccess,role:'admin'};renderDashboard()");
 assert.equal(t.get('#dashboardQuota').hidden,true);
 run("currentAccess={...currentAccess,role:'partner',daily_limit:null,remaining:null};renderDashboard()");
 assert.match(t.get('#dashboardQuota').textContent,/ilimitadas/);
 console.log('dashboard frontend ok');
})().catch(error=>{console.error(error);process.exit(1);});
