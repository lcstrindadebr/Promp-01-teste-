// Início: o que está acontecendo agora e o que precisa de atenção, com atalhos para agir.
// Lê os mesmos dados já carregados pelo painel (records, campaigns, currentAccess); não faz consultas próprias.
const dashboardAttention=['Erro','Revisão','Consulta interrompida'];
const dashboardQueue=['Aguardando','Processando'];
let dashboardTimer=0,dashboardLastRender=0;

const dashboardSection=document.createElement('section');
dashboardSection.id='dashboard';dashboardSection.className='hide';dashboardSection.setAttribute('aria-labelledby','dashboardTitle');
// Swiss design (docs/diretrizes/estilo-visual.md): a página se lê na ordem
// onde estou → 01 o que exige ação → 02 a carteira (CRM) → 03 o que está andando → 04 o desempenho (gráficos).
dashboardSection.innerHTML=`<header class="dashboard-header page-head"><div><h1 id="dashboardTitle">Início</h1><p id="dashboardDate"></p></div>
<div class="dashboard-actions page-actions"><button type="button" data-dashboard-go="clients">Importar clientes</button><button type="button" data-dashboard-go="campaign">Nova consulta em lote</button><button type="button" class="primary" data-dashboard-go="individual">Nova consulta individual</button></div></header>
<div id="dashboardQuota" class="dashboard-quota" hidden></div>
<section class="sw-sec" id="dashAttentionPanel" data-dashboard-tile="attention" aria-labelledby="dashAttentionTitle">
 <div class="sw-sec-head"><span class="sw-idx">01</span><h2 id="dashAttentionTitle">Exige sua atenção</h2><p><b id="dashAttention">0</b> no total · resolva isto primeiro</p></div>
 <div class="sw-sec-body">
  <div class="sw-alerts">
   <div class="sw-alert" data-tone="warn" id="dashReviewCard"><span class="st st-warn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" aria-hidden="true"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg>Revisão</span><strong class="sw-num" id="dashReview">0</strong><p>consultas precisam de conferência manual.</p><button type="button" class="sw-link" data-dashboard-go="review">Revisar agora<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></div>
   <div class="sw-alert" data-tone="warn" id="dashErrorsCard"><span class="st st-warn"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5"/></svg>Erro</span><strong class="sw-num" id="dashErrors">0</strong><p>consultas com erro ou interrompidas podem ser refeitas.</p><button type="button" class="sw-link" data-dashboard-go="errors">Ver e refazer<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></div>
  </div>
 </div>
</section>
<section class="sw-sec" aria-labelledby="dashNumbersTitle">
 <div class="sw-sec-head"><span class="sw-idx">02</span><h2 id="dashNumbersTitle">Sua carteira</h2><p>Clientes e oportunidades do CRM</p></div>
 <div class="sw-sec-body">
  <div class="sw-kpis">
   <div class="sw-kpi" data-dashboard-tile="clients"><span>Clientes na base</span><strong class="sw-num" id="dashClients">—</strong><button type="button" class="sw-link" data-dashboard-go="clients">Ver clientes<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></div>
   <div class="sw-kpi" data-dashboard-tile="opportunities"><span>Oportunidades abertas</span><strong class="sw-num" id="dashOpportunities">—</strong><small id="dashOpportunitiesSub">No funil do CRM</small><button type="button" class="sw-link" data-dashboard-go="opportunities">Ver oportunidades<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></div>
   <div class="sw-kpi"><span>Novas oportunidades</span><strong class="sw-num" id="dashNewOps">—</strong><small>nos últimos 7 dias</small></div>
   <div class="sw-kpi"><span>Negócios ganhos</span><strong class="sw-num" id="dashWon">—</strong><small id="dashWonSub">no funil do CRM</small></div>
  </div>
 </div>
</section>
<section class="sw-sec" aria-labelledby="dashCampaignsTitle" data-dashboard-tile="campaigns">
 <div class="sw-sec-head"><span class="sw-idx">03</span><h2 id="dashCampaignsTitle">Em andamento</h2><p><b id="dashCampaigns">0</b> campanha(s) · <span id="dashCampaignsSub">Nenhuma consultando agora</span></p></div>
 <div class="sw-sec-body" id="dashCampaignList"></div>
</section>
<section class="sw-sec" aria-labelledby="dashChartsTitle">
 <div class="sw-sec-head"><span class="sw-idx">04</span><h2 id="dashChartsTitle">Desempenho</h2><p>Resultados das consultas e andamento do funil</p></div>
 <div class="sw-sec-body sw-charts">
  <figure class="sw-card sw-chart"><figcaption><h3>Consultas por dia</h3><p>Terminadas nos últimos 14 dias, em todos os módulos</p></figcaption><div id="dashChartConsultas"><div class="sw-empty"><b>Carregando…</b></div></div></figure>
  <figure class="sw-card sw-chart"><figcaption><h3>Funil de oportunidades</h3><p>Abertas, por etapa</p></figcaption><div id="dashChartFunil"><div class="sw-empty"><b>Carregando…</b></div></div></figure>
 </div>
</section>`;
$('#home').before(dashboardSection);

const dashboardNav=document.createElement('button');
dashboardNav.type='button';dashboardNav.dataset.page='dashboard';dashboardNav.title='Início';dashboardNav.setAttribute('aria-label','Início');
dashboardNav.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M3 11l9-7 9 7 M5 10v10h5v-6h4v6h5V10"/></svg><span>Início</span>';
dashboardNav.onclick=()=>navigate('dashboard');
document.querySelector('aside nav').prepend(dashboardNav);

const dashboardNumber=new Intl.NumberFormat('pt-BR');
function dashboardDay(value){const d=new Date(value);return isNaN(d)?'':d.toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'});}
// Um único passe pelos registros: contadores, campanhas e lista de atenção.
function dashboardSummary(){
 const today=dashboardDay(Date.now()),byCampaign=new Map(),campaignIds=new Set(campaigns.map(c=>c.id)),attention=[];
 let queue=0,running=0,attentionCount=0,doneToday=0;
 const counts={review:0,errors:0,clients:0,semSaldo:0,inad:0};
 for(const r of records){
  const inQueue=dashboardQueue.includes(r.status);
  if(inQueue){queue++;if(r.status==='Processando')running++;}
  if(dashboardAttention.includes(r.status)){attentionCount++;attention.push(r);}
  if(r.status==='Concluída'&&dashboardDay(r.date)===today)doneToday++;
  if(r.status==='Revisão')counts.review++;else if(r.status==='Erro'||r.status==='Consulta interrompida')counts.errors++;
  else if(r.status==='Concluída')counts.clients++;else if(r.status==='Cliente · saldo indisponível')counts.semSaldo++;
  else if(String(r.status).startsWith('Inadimplência'))counts.inad++;
  if(campaignIds.has(r.lote_id)){
   let n=byCampaign.get(r.lote_id);if(!n){n={total:0,pending:0};byCampaign.set(r.lote_id,n);}
   n.total++;if(inQueue)n.pending++;
  }
 }
 attention.sort((a,b)=>new Date(b.date)-new Date(a.date));
 const active=campaigns.map(c=>({c,n:byCampaign.get(c.id)||{total:0,pending:0}})).filter(x=>x.n.pending>0)
  .sort((a,b)=>Number(a.c.paused)-Number(b.c.paused)||new Date(b.c.created_at)-new Date(a.c.created_at));
 return {queue,running,attentionCount,attention:attention.slice(0,6),doneToday,active,counts};
}
function renderDashboard(){
 if(currentPage!=='dashboard')return;
 dashboardLastRender=Date.now();
 const s=dashboardSummary();
 const day=new Date().toLocaleDateString('pt-BR',{weekday:'long',day:'numeric',month:'long',timeZone:'America/Sao_Paulo'});
 $('#dashboardDate').textContent=day.charAt(0).toUpperCase()+day.slice(1);
 $('#dashAttention').textContent=dashboardNumber.format(s.attentionCount);
 $('[data-dashboard-tile="attention"]').classList.toggle('has-items',s.attentionCount>0);
 $('#dashCampaigns').textContent=dashboardNumber.format(s.active.length);
 if(typeof renderCrmTotais==='function')renderCrmTotais();
 $('#dashCampaignsSub').textContent=s.active.length?`${dashboardNumber.format(s.active.filter(x=>x.c.paused).length)} pausada(s)`:'Nenhuma consultando agora';
 const a=currentAccess,quota=$('#dashboardQuota');
 quota.hidden=!a||a.role==='admin';
 if(!quota.hidden){
  if(a.trial_expired)quota.innerHTML='<strong>Período de teste encerrado.</strong> O histórico continua disponível; novas consultas dependem de renovação.';
  else if(a.daily_limit==null)quota.innerHTML='<strong>Consultas ilimitadas hoje.</strong> Campanhas e consultas individuais usam a mesma cota da empresa.';
  else{
   const used=Math.max(0,a.daily_limit-(a.remaining??0)),pct=a.daily_limit?Math.min(100,Math.round(used/a.daily_limit*100)):100;
   quota.innerHTML=`<div><strong>${dashboardNumber.format(a.remaining??0)} de ${dashboardNumber.format(a.daily_limit)} consultas disponíveis hoje</strong><small>A cota é da empresa e renova à meia-noite, no horário de Brasília.</small></div><progress max="100" value="${pct}" aria-label="Cota usada hoje: ${pct}%"></progress>`;
  }
 }
 // 01: contadores por status (do banco quando disponíveis, senão das consultas carregadas).
 const k=s.counts||{};
 $('#dashReview').textContent=dashboardNumber.format(k.review||0);
 $('#dashErrors').textContent=dashboardNumber.format(k.errors||0);
 $('#dashReviewCard').dataset.empty=String(!k.review);$('#dashErrorsCard').dataset.empty=String(!k.errors);
 // 03: a campanha da vez em destaque e as próximas ao lado.
 const fmt=n=>dashboardNumber.format(n),[first,...next]=s.active;
 if(!first)$('#dashCampaignList').innerHTML='<div class="sw-empty"><b>Nenhuma campanha consultando agora</b>Use "Nova consulta em lote" para enviar uma lista.</div>';
 else{
  const {c,n}=first,done=n.total-n.pending,pct=n.total?Math.round(done/n.total*100):0;
  $('#dashCampaignList').innerHTML=`<div class="sw-run"><div class="sw-card sw-run-main">
   <div class="sw-card-head"><button type="button" class="sw-title-link" data-dashboard-campaign="${escapeHTML(c.id)}">${escapeHTML(c.nome)}</button>
    ${c.paused?'<span class="st st-neu">Pausada</span>':'<span class="sw-livetag"><i class="live-dot" aria-hidden="true"></i>Consultando agora</span>'}</div>
   <p class="sw-meta">${escapeHTML(serviceLabel(c.servico))}</p>
   <div class="sw-bar" role="img" aria-label="${pct}% concluído"><i style="width:${pct}%"></i></div>
   <p class="sw-meta"><b class="sw-num-sm">${pct}%</b> concluído · ${fmt(done)} de ${fmt(n.total)} consultadas</p>
   <div class="sw-facts"><div><span>Na fila</span><b class="sw-num-sm">${fmt(n.pending)}</b></div><div><span>Consultadas</span><b class="sw-num-sm">${fmt(done)}</b></div><div><span>Total</span><b class="sw-num-sm">${fmt(n.total)}</b></div></div>
  </div><div class="sw-card"><div class="sw-card-head"><h3>Próximas na fila</h3><button type="button" class="sw-link" data-dashboard-go="campaigns">Ver todas</button></div>
   ${next.length?`<ol class="sw-queue">${next.slice(0,4).map(({c,n},i)=>`<li><span class="sw-pos">${i+2}</span><button type="button" class="sw-queue-name" data-dashboard-campaign="${escapeHTML(c.id)}">${escapeHTML(c.nome)}${c.paused?' · Pausada':''}</button><span class="sw-num-sm">${fmt(n.pending)}</span></li>`).join('')}</ol>`
    :'<p class="sw-meta">Nenhuma outra campanha na fila.</p>'}
  </div></div>`;
 }
}
// O painel chama render() a cada sincronização; o Início acompanha sem recalcular a cada evento.
function scheduleDashboard(){
 if(currentPage!=='dashboard'||dashboardTimer)return;
 const wait=Math.max(0,1500-(Date.now()-dashboardLastRender));
 dashboardTimer=setTimeout(()=>{dashboardTimer=0;renderDashboard();},wait);
}
function chooseService(id){
 const select=$('#serviceSelect'),value=id||'digimais_saldo_parcela';
 if(select.value!==value&&[...select.options].some(o=>o.value===value&&!o.disabled)){select.value=value;select.onchange?.();}
}
function openCampaignFromDashboard(id){
 const c=campaigns.find(c=>c.id===id);if(!c)return;
 chooseService(c.servico);activeCampaign=id;navigate('campaigns');render();
 $('#campaignDetail')?.scrollIntoView({block:'start'});
}
function openRecordFromDashboard(id){
 const r=records.find(r=>r.id===id);if(!r)return;
 if(campaigns.some(c=>c.id===r.lote_id))return openCampaignFromDashboard(r.lote_id);
 chooseService(r.servico);navigate('home');
 $('#filter').value=r.status;$('#search').value=r.cpf||'';$('#filter').onchange?.();
 $('#results').scrollIntoView({block:'start'});
}
dashboardSection.addEventListener('click',e=>{
 const target=e.target.closest('[data-dashboard-go],[data-dashboard-campaign],[data-dashboard-record]');if(!target)return;
 const go=target.dataset.dashboardGo;
 if(target.dataset.dashboardCampaign)return openCampaignFromDashboard(target.dataset.dashboardCampaign);
 if(target.dataset.dashboardRecord)return openRecordFromDashboard(target.dataset.dashboardRecord);
 if(go==='individual'){navigate('home');$('#nome').focus();return;}
 if(go==='campaign'){navigate('campaigns');const panel=$('#newCampaignPanel');if(panel){panel.open=true;panel.scrollIntoView({block:'start'});}return;}
 if(go==='review'||go==='errors'){
  navigate('home');$('#search').value='';$('#filter').value=go==='review'?'Revisão':'grupo:atencao';$('#filter').onchange?.();
  $('#results').scrollIntoView({block:'start'});return;
 }
 if(go==='opportunities'){navigate('opportunities');return;}
 if(go==='campaigns'){navigate('campaigns');return;}
 if(go==='clients'){navigate('clients');return;}

});

const dashboardBaseNavigate=navigate;
navigate=function(page){
 dashboardBaseNavigate(page);
 const on=page==='dashboard';
 dashboardSection.classList.toggle('hide',!on);
 dashboardNav.classList.toggle('active',on);
 // A cota já aparece no Início; o aviso do topo some aqui para não repetir.
 document.body.classList.toggle('on-dashboard',on);
 if(on){$('#pageBreadcrumb').textContent='Início';renderDashboard();}
};
const dashboardBaseRender=render;
render=function(){dashboardBaseRender();scheduleDashboard();};
// O painel abre no Início.
navigate('dashboard');

// Consulta individual: os contadores filtram a lista abaixo.
document.querySelector('.consultation-summary')?.addEventListener('click',e=>{
 const button=e.target.closest('[data-stat-filter]');if(!button)return;
 $('#filter').value=button.dataset.statFilter;$('#search').value='';$('#filter').onchange?.();
 $('#results').scrollIntoView({block:'start'});
});
function syncStatFilters(){
 const value=$('#filter').value;
 document.querySelectorAll('[data-stat-filter]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.statFilter===value)));
}
const dashboardFilterChange=$('#filter').onchange;
$('#filter').onchange=()=>{dashboardFilterChange?.();syncStatFilters();};
syncStatFilters();
