// Operations workspace: plain-language choices, stable campaign order, pause/resume.
let changingCampaign=false;
const campaignPageSize=50;
let campaignPage=1,campaignPageKey='';
function orderedClients(rows){return [...rows].sort((a,b)=>Number(a.queue_order??Number.MAX_SAFE_INTEGER)-Number(b.queue_order??Number.MAX_SAFE_INTEGER)||new Date(a.created_at||a.date)-new Date(b.created_at||b.date)||String(a.id).localeCompare(String(b.id)));}
const originalCampaignRecords=campaignRecords;
// Ordered copy cached per campaign array, so sorting happens once per sync, not once per call.
const orderedCampaignCache=new WeakMap();
campaignRecords=function(id){
 const rows=originalCampaignRecords(id);
 let ordered=orderedCampaignCache.get(rows);
 if(!ordered){ordered=orderedClients(rows);orderedCampaignCache.set(rows,ordered);}
 return ordered;
};
function campaignPhase(c,rows){return c.paused?(rows.some(r=>r.status==='Processando')?'active':'paused'):rows.some(r=>['Aguardando','Processando'].includes(r.status))?'active':'done';}
function campaignPhaseLabel(c,rows){const running=rows.filter(r=>r.status==='Processando').length;return c.paused?(running?'Pausando · consultas em andamento terminando':'Pausada'):campaignPhase(c,rows)==='done'?'Finalizada':running?'Em andamento':'Na fila';}
// Ritmo das conclusões dos últimos 10 minutos desta campanha, incluindo as que pedem revisão.
function campaignPace(rows,now=Date.now()){
 const windowMs=10*60_000;
 let count=0,first=now,last=0;
 for(const row of rows){
  if(row.status==='Aguardando'||row.status==='Processando')continue;
  const finished=Date.parse(row.consultado_em);
  if(!Number.isFinite(finished)||finished<now-windowMs||finished>now)continue;
  count++;
  first=Math.min(first,finished);
  last=Math.max(last,finished);
 }
 return {count,first,last,total:rows.length};
}
// pace vem pronto do banco (campaign-server.js) ou é calculado das consultas carregadas.
function campaignEta(campaign, rows, pending, running, now=Date.now(), pace=null){
 pace=pace||campaignPace(rows,now);
 if(!pending)return pace.total?'Campanha finalizada.':'';
 if(campaign.paused)return 'Previsão suspensa enquanto o lote estiver pausado.';
 if(!running)return 'Previsão disponível quando o processamento estiver em andamento.';
 const {count,first,last}=pace;
 if(count<3||last-first<30_000||now-last>2*60_000){
  return 'Calculando previsão com as próximas consultas.';
 }
 const interval=(now-first)/(count-1);
 const minutes=Math.max(1,Math.ceil(pending*interval/60_000));
 const finish=new Date(now+minutes*60_000);
 const hours=Math.floor(minutes/60),remaining=minutes%60;
 const duration=hours?hours+' h'+(remaining?' '+remaining+' min':''):minutes+' min';
 const time=finish.toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'});
 const date=finish.toDateString()===new Date(now).toDateString()?'':finish.toLocaleDateString('pt-BR')+' às ';
 return 'Conclusão estimada em '+duration+' ('+date+time+').';
}
// Números de uma campanha: do banco quando disponível (campaign-server.js), senão das consultas carregadas.
// phaseRows só serve para campaignPhase/campaignPhaseLabel, que olham se há consulta na fila ou em andamento.
function campaignSummary(c){
 const server=typeof serverCampaignSummary==='function'?serverCampaignSummary(c):null;
 if(server)return server;
 const rows=campaignRecords(c.id),running=rows.filter(r=>r.status==='Processando');
 return {n:campaignStats(rows),runningCount:running.length,running:running.slice(0,3).map(r=>({nome:r.nome,cpf:r.cpf})),
  phaseRows:rows,pace:null,rows};
}
// Uma página de clientes da campanha: do banco (campaign-server.js) ou filtrada das consultas carregadas.
function campaignClientPage(c,search,filter,page){
 const server=typeof serverCampaignClientPage==='function'?serverCampaignClientPage(c,search,filter,page):null;
 if(server)return server;
 const filtered=[];
 campaignRecords(c.id).forEach((row,index)=>{
  const matchesSearch=matchesLeadSearch(row,search);
  const matchesStatus=!filter||(filter==='attention'?['Erro','Revisão','Consulta interrompida'].includes(row.status):filter==='inadimplencia'?['Inadimplência administrativa','Inadimplência jurídica'].includes(row.status):row.status===filter);
  if(matchesSearch&&matchesStatus)filtered.push({row,rank:index+1});
 });
 const start=(page-1)*campaignPageSize;
 return {items:filtered.slice(start,start+campaignPageSize),total:filtered.length};
}
function queryDescription(c){return serviceLabel(c.servico)+(c.servico==='tjba_margem'?' · '+convenioLabel(c.convenio):'');}
function resultProgress(r){const p=Math.max(0,Math.min(100,Number(r.progress)||0));return ['Aguardando','Processando'].includes(r.status)?`<div class="progress-line"><progress max="100" value="${p}" aria-label="Progresso da consulta"></progress><small>${p}%</small></div>`:'';}
function canOpenConsultationLog(row) {
 return Boolean(authenticated && currentAccess?.active && currentAccess.role==='admin' &&
  ['Revisão','Consulta interrompida'].includes(row?.status));
}
function consultationLogActions(row) {
 if (!canOpenConsultationLog(row)) return '';
 const id=escapeHTML(row.id);
 return `<button type="button" data-open-consultation-log="${id}">Abrir log</button><button type="button" data-download-consultation-log="${id}">Baixar log TXT</button>`;
}
function consultationLogText(row) {
 const lines=[
  `${new Date(row.date).toLocaleString('pt-BR')} | CPF: ${row.cpf} | ${serviceLabel(row.servico)}`,
  `Consulta: ${row.id} | ${row.status} | ${Number(row.progress)||0}%`,
  row.lote_id && `Lote: ${row.lote_id}`,
  row.execution_mode==='api' ? `Executor: API ${row.api_slot??'sem identificação'}` :
   row.robot_slot && `Executor: Robô ${row.robot_slot}`,
  row.stage, row.message
 ];
 function appendResult(label, result) {
  if (!result) return;
  lines.push('', label, result.etapa || result.stage, result.status, result.codigo,
   result.message, result.motivo_interrupcao, result.erro, result.rota, result.recuperacao);
  if (result.http_status) lines.push(`HTTP: ${result.http_status}`);
  if (result.diagnostico) lines.push([result.diagnostico.codigo, result.diagnostico.etapa].filter(Boolean).join(' | '));
  for (const event of Array.isArray(result.eventos) ? result.eventos : []) {
   lines.push([event.horario,event.etapa,event.status].filter(Boolean).join(' | '));
  }
  const messages=Array.isArray(result.todasMensagens) && result.todasMensagens.length ?
   result.todasMensagens : [result.mensagemCompleta];
  lines.push(...messages.filter(message=>typeof message==='string'));
 }
 appendResult('Saldo',row.resultado_saldo);
 appendResult('Parcela',row.resultado_parcela);
 appendResult('Margem ConsigX',row.resultado_tjba);
 if (row.api_handoff) {
  lines.push('', row.api_handoff.message, `API ${row.api_handoff.api_slot} | ${new Date(row.api_handoff.date).toLocaleString('pt-BR')}`);
  appendResult('API · saldo',row.api_handoff.resultado_saldo);
  appendResult('API · parcela',row.api_handoff.resultado_parcela);
 }
 return lines.filter(line=>line==='' || line).join('\n');
}
const consultationLogDialog=$('#consultationLogDialog');
function clearConsultationLogDialog() {
 $('#consultationLogDialogText').textContent='';
 delete consultationLogDialog.dataset.jobId;
 if (consultationLogDialog.open) consultationLogDialog.close();
}
consultationLogDialog.addEventListener('close',clearConsultationLogDialog);
async function downloadRowConsultationLog(id) {
 const row=findRecord(id);
 if(!canOpenConsultationLog(row))return;
 const epoch=authEpoch;
 try{
  const detail=await loadConsultationLogDetail(row);
  if(epoch===authEpoch&&canOpenConsultationLog(row))downloadConsultationLog(consultationLogText(detail),`log-consulta-${row.id}`);
 }catch{if(epoch===authEpoch)toast('Não foi possível carregar o log.');}
}
$('#consultationLogDialogDownload').onclick=()=>downloadRowConsultationLog(consultationLogDialog.dataset.jobId);
document.addEventListener('click',async event=>{
 const button=event.target.closest('[data-open-consultation-log],[data-download-consultation-log]');
 if(!button)return;
 if(button.dataset.downloadConsultationLog){
  await downloadRowConsultationLog(button.dataset.downloadConsultationLog);
  return;
 }
 const row=findRecord(button.dataset.openConsultationLog);
 if(!canOpenConsultationLog(row))return;
 const epoch=authEpoch,output=$('#consultationLogDialogText');
 consultationLogDialog.dataset.jobId=row.id;
 output.textContent='Carregando log…';
 if(!consultationLogDialog.open)consultationLogDialog.showModal();
 const current=()=>epoch===authEpoch&&consultationLogDialog.open&&consultationLogDialog.dataset.jobId===row.id&&canOpenConsultationLog(row);
 try{
  const detail=await loadConsultationLogDetail(row);
  if(current())output.textContent=consultationLogText(detail);
 }catch{if(current())output.textContent='Não foi possível carregar o log. Tente abrir novamente.';}
});
// Coluna "Ação" igual em todos os módulos: uma ação principal visível e as demais em "Mais".
// Ordem da ação principal: tentar de novo (falha) › boleto (saldo encontrado) › simular (cliente com convênio).
function actionParts(r){
 const primary=[],more=[],id=escapeHTML(r.id);
 if(r._pedido){if(typeof pedidoRowActions==='function')pedidoRowActions(r,primary,more);return {primary,more};}
 if(['Erro','Revisão','Consulta interrompida'].includes(r.status))primary.push(`<button data-retry="${id}">Tentar novamente</button>`);
 if(typeof boletoRowActions==='function')boletoRowActions(r,primary,more);
 const sims=(typeof amigozAction==='function'?amigozAction(r):'').match(/<button[\s\S]*?<\/button>/g)||[];
 for(const b of sims)(primary.length?more:primary).push(b);
 if(r.servico==='tjba_margem')more.push(`<button data-tjba-history="${id}">Histórico</button>`);
 const log=consultationLogActions(r);if(log)more.push(log);
 more.push(`<button class="danger" data-delete-job="${id}">Excluir</button>`);
 return {primary,more};
}
function resultActions(r){const {primary,more}=actionParts(r);return primary.concat(more).join('');}
function actionCell(r){
 const {primary,more}=actionParts(r),id=escapeHTML(r.id);
 const open=document.querySelector('[data-actions="'+String(r.id).replace(/["\\]/g,'\\$&')+'"]')?.open?' open':'';
 return `<div class="row-action">${primary[0]||'<span class="row-action-none" aria-hidden="true">—</span>'}${primary.length>1||more.length?`<details class="row-actions" data-actions="${id}"${open}><summary aria-label="Mais ações" title="Mais ações">⋯</summary><div>${primary.slice(1).concat(more).join('')}</div></details>`:''}</div>`;
}
setTableHead=function(service,id){const columns=['Cliente','Resultado',...(service==='tjba_margem'?['Empréstimo','Cartão','Vínculo']:['Saldo devedor','Parcela','Consultado em']),'Ação'];$('#'+id).innerHTML='<tr>'+columns.map(x=>`<th>${x}</th>`).join('')+'</tr>';};
rowsHTML=function(rows){return rows.map(r=>{const margin=r.servico==='tjba_margem';return `<tr><td><strong>${escapeHTML(r.nome)}</strong><span class="cell-sub">${escapeHTML(formatCpf(r.cpf))}</span><span class="cell-sub">${escapeHTML(margin?convenioLabel(r.convenio):r._pedido?'Master'+(r.convenio_nome?' · '+r.convenio_nome:''):'Digi+')}</span></td><td><span class="pill ${statusTone(r.status)}">${escapeHTML(margin&&r.status==='Aguardando'&&consigxHorario(r.convenio)?.aberto===false?'Agendada · começa às '+consigxHorarios[r.convenio].abre:statusLabel(r.status,r))}</span>${r._pedido?'':resultProgress(r)}${(r._pedido?r.message:resultMessage(r))?`<small class="cell-sub">${escapeHTML(r._pedido?r.message:resultMessage(r))}</small>`:''}</td>${margin?`<td class="amount">${moneyTjba(r.emprestimo_disponivel)}</td><td class="amount">${cardTjba(r,r.cartao_disponivel)}</td><td><strong>${escapeHTML(r.matricula||'—')}</strong><span class="cell-sub">${escapeHTML(r.situacao_atual||'—')}</span><span class="cell-sub">${escapeHTML(r.tipo_servidor||'')}</span></td>`:`<td class="amount">${moneyTjba(r.saldo)}</td><td class="amount">${moneyTjba(r.valorParcela)}<span class="cell-sub">${r.parcelas==null?'':escapeHTML(r.parcelas)+' parcelas'}</span></td><td>${r.consultado_em?new Date(r.consultado_em).toLocaleString('pt-BR'):'—'}</td>`}<td>${actionCell(r)}</td></tr>`;}).join('')||'<tr><td colspan="7" class="empty">Nenhum resultado com esses filtros.</td></tr>';};
const campaignGroups=[
 ['digimais_saldo_parcela','Digi+ · Saldo e parcela'],['master_saldo','Master · Saldo'],
 ['tjba_margem','ConsigX · Margem'],['amigoz','Amigoz']
];
const campaignPhases=[['active','Em andamento'],['paused','Pausadas'],['done','Concluídas']];
function renderCampaignList(){
 const query=$('#campaignSearch').value.trim().toLowerCase();
 const phase=$('#campaignStatus').value;
 const service=$('#campaignServiceFilter').value;
 // Dentro de um módulo, só os lotes dele (lotes.js diz quais serviços).
 const allowed=typeof moduleLoteServices==='function'?moduleLoteServices():null;
 const groups=new Map();
 const list=[...campaigns].sort((a,b)=>new Date(a.created_at)-new Date(b.created_at)||a.id.localeCompare(b.id));
 for(const campaign of list){
  const type=campaign.servico||'digimais_saldo_parcela';
  if((allowed&&!allowed.includes(type))||(service&&type!==service)||(query&&!campaign.nome.toLowerCase().includes(query)))continue;
  const summary=campaignSummary(campaign),rows=summary.phaseRows;
  const state=campaignPhase(campaign,rows);
  if(phase&&state!==phase)continue;
  const key=type+':'+state;
  if(!groups.has(key))groups.set(key,[]);
  const totals=summary.n;
  const processed=totals.total-totals.waiting;
  const pct=totals.total?Math.round(100*processed/totals.total):0;
  groups.get(key).push(`<button class="campaign-item ${activeCampaign===campaign.id?'selected':''}" data-campaign="${escapeHTML(campaign.id)}">
   <div class="campaign-card-top"><span>${escapeHTML(campaignPhaseLabel(campaign,rows))}</span><span>${pct}%</span></div>
   <b>${escapeHTML(campaign.nome)}</b><span class="campaign-service">${escapeHTML(queryDescription(campaign))}</span>
   <progress max="100" value="${pct}" aria-label="Progresso da campanha"></progress>
   <small>${processed} de ${totals.total} processados · ${totals.errors+totals.review+totals.interrupted} para revisar</small></button>`);
 }
 if(typeof amigozCampaignCards==='function')amigozCampaignCards(groups,{query,phase,service,allowed});
 if(typeof masterLoteCards==='function')masterLoteCards(groups,{query,phase,service,allowed});
 const sections=campaignGroups.map(([type,title])=>{
  const states=campaignPhases.map(([state,label])=>{
   const cards=groups.get(type+':'+state);
   return cards?`<div class="campaign-group-phase"><h4>${label} <span class="campaign-group-count">${cards.length}</span></h4>${cards.join('')}</div>`:'';
  }).join('');
  return states?`<section class="campaign-group"><h3>${title}</h3>${states}</section>`:'';
 }).join('');
 $('#campaignList').innerHTML=sections||'<p class="empty">Nenhum lote encontrado. Crie uma nova consulta em lote ou ajuste os filtros.</p>';
}
const legacyCampaigns=renderCampaigns;
renderCampaigns=function(){
 legacyCampaigns(false);
 $('#retryCampaign').textContent='Repetir consultas com falha';
 renderCampaignList();
 const c=campaigns.find(c=>c.id===activeCampaign);if(!c)return;
 const summary=campaignSummary(c),n=summary.n,pct=n.total?Math.round(100*(n.total-n.waiting)/n.total):0;
 $('#campaignState').textContent=queryDescription(c)+' · '+campaignPhaseLabel(c,summary.phaseRows);
 $('#campaignProgress').innerHTML=`<div><strong>${pct}% processado</strong><span>${n.total-n.waiting} de ${n.total} clientes</span></div><progress max="100" value="${pct}" aria-label="Progresso total da campanha"></progress>`;
 const running=summary.running,runningCount=summary.runningCount;$('#campaignLive').textContent=c.auto_paused?'Pausa automática após 10 erros ou pedidos de revisão consecutivos. '+(runningCount?'As consultas em andamento vão terminar. ':'')+'Retome o lote após conferir o log.':runningCount?running.map(r=>'Consultando: '+r.nome+' · '+r.cpf).join(' | '):c.paused?'Campanha pausada. Retome para continuar pelos clientes pendentes.':n.waiting?'Aguardando sua vez na fila. Campanhas anteriores são processadas primeiro.':'Processamento finalizado. Confira os resultados ou repita apenas erros e revisões.';
 const eta=campaignEta(c,summary.rows||[],n.waiting,runningCount,Date.now(),summary.pace);
 if($('#campaignEta').textContent!==eta)$('#campaignEta').textContent=eta;
 $('#pauseCampaign').disabled=changingCampaign||(c.paused&&runningCount>0)||(!n.waiting&&!runningCount&&!c.paused);$('#pauseCampaign').textContent=c.paused?(runningCount?'Pausando…':'Retomar lote'):'Pausar lote';
 const search=$('#campaignClientSearch').value.trim().toLowerCase(),filter=$('#campaignClientStatus').value;
 const key=JSON.stringify([c.id,search,filter]);
 if(key!==campaignPageKey){campaignPage=1;campaignPageKey=key;}
 let page=campaignClientPage(c,search,filter,campaignPage);
 const pages=Math.max(1,Math.ceil(page.total/campaignPageSize));
 if(campaignPage>pages){campaignPage=pages;page=campaignClientPage(c,search,filter,campaignPage);}
 const start=(campaignPage-1)*campaignPageSize;
 const visible=page.items;
 $('#campaignPrevPage').disabled=campaignPage===1;
 $('#campaignNextPage').disabled=campaignPage===pages;
 const label=page.loading?'Carregando clientes…':page.total?`Página ${campaignPage} de ${pages} · ${start+1}–${start+visible.length} de ${page.total}`:'Nenhum cliente encontrado';
 if($('#campaignPageStatus').textContent!==label)$('#campaignPageStatus').textContent=label;
 setTableHead(c.servico,'campaignHead');
 let index=0;
 $('#campaignRows').innerHTML=rowsHTML(visible.map(item=>item.row))
  .replace(/<button data-retry="[^"]+">Tentar novamente<\/button>/g,'<span class="cell-sub">Use “Repetir consultas com falha” do lote.</span>')
  .replace(/<tr><td>/g,()=>'<tr><td><span class="row-number">'+visible[index++].rank+'</span>');
};
const refreshCampaignsButton=$('#refreshCampaigns');
if(refreshCampaignsButton)refreshCampaignsButton.onclick=async()=>{
 refreshCampaignsButton.disabled=true;
 refreshCampaignsButton.textContent='Atualizando…';
 try{await Promise.all([loadCloud(),typeof refreshAmigozCampaignList==='function'?refreshAmigozCampaignList():null]);}
 finally{
  refreshCampaignsButton.disabled=false;
  refreshCampaignsButton.textContent='Atualizar';
 }
};
$('#campaignPrevPage').onclick=()=>{campaignPage--;renderCampaigns();};
$('#campaignNextPage').onclick=()=>{campaignPage++;renderCampaigns();};
$('#pauseCampaign').onclick=async()=>{const c=campaigns.find(c=>c.id===activeCampaign);if(!c||changingCampaign)return;changingCampaign=true;renderCampaigns();try{await sbRequest('/rest/v1/rpc/set_campaign_paused',{method:'POST',body:JSON.stringify({p_campaign_id:c.id,p_service:c.servico||'digimais_saldo_parcela',p_paused:!c.paused})});toast(c.paused?'Campanha retomada.':'Pausa solicitada. Consultas já iniciadas vão terminar.');await loadCloud();}catch(e){toast(e.message)}finally{changingCampaign=false;renderCampaigns();}};
for(const id of ['#campaignSearch','#campaignClientSearch'])$(id).oninput=renderCampaigns;
for(const id of ['#campaignStatus','#campaignServiceFilter','#campaignClientStatus'])$(id).onchange=renderCampaigns;
const oldNavigate=navigate;
navigate=function(page){oldNavigate(page);syncQueryContext();};
function syncQueryContext(){const context=$('#serviceContext');context.classList.toggle('hide',!['home','campaigns'].includes(currentPage)||(currentPage==='campaigns'&&!$('#newCampaignPanel').open));}
$('#newCampaignPanel').ontoggle=syncQueryContext;
const originalServiceChange=$('#serviceSelect').onchange;
$('#serviceSelect').onchange=()=>{originalServiceChange();syncQueryContext();};
$('#convenioSelect').onchange=()=>{if(selectedService()==='tjba_margem'){$('#singleServiceLabel').textContent=queryDescription({servico:'tjba_margem',convenio:selectedConvenio()});updateServiceCopy();
  if(currentPage==='campaigns' && ($('#file').value || readingImport)){
   importGeneration++;
   pending=[];
   readingImport=false;
   importError='';
   $('#file').value='';
   $('#preview').classList.add('hide');
   syncImportButton('Convênio alterado. Selecione a planilha novamente.');
  }
 }};
// The selector affects new requests. Existing campaigns retain their saved service.
updateServiceCopy=function(){const margin=selectedService()==='tjba_margem';$('#serviceAvailability').textContent=margin&&selectedConvenio()!=='tjba'?'Em homologação':'Pronto para consultar';$('#singleDescription').textContent=margin?'Informe o CPF. Nome e telefone são opcionais.':'Informe nome, CPF e telefone com DDD.';$('#resultsDescription').textContent='Resultados das consultas individuais do tipo selecionado.';$('#resultsFootnote').textContent='— significa informação não retornada. Erros e revisões podem ser tratados na coluna Ação.';};
updateServiceCopy();syncQueryContext();render();

// Reuse the existing inputs and handlers inside a three-step campaign flow.
const creationPanel=$('#newCampaignPanel'),creationContent=creationPanel.querySelector(':scope > div');
const contextAnchor=document.createElement('div');$('#serviceContext').before(contextAnchor);
const originalCreationNodes=[...creationContent.childNodes];
creationContent.innerHTML='<div class="wizard-steps" aria-label="Etapas do lote"><button type="button" data-step="1">1 <span>Consulta</span></button><button type="button" data-step="2">2 <span>Planilha</span></button><button type="button" data-step="3">3 <span>Conferir</span></button></div><div id="campaignStep1" class="wizard-stage"><h3>Defina o tipo de consulta</h3><p>Selecione a consulta disponível. Para margem, confira o estado e o convênio antes de enviar a planilha.</p></div><div id="campaignStep2" class="wizard-stage" hidden><h3>Nomeie o lote e envie os clientes</h3></div><div id="campaignStep3" class="wizard-stage" hidden><h3>Confira antes de iniciar</h3><div id="campaignConfirmation"></div></div><p id="wizardFeedback" class="wizard-feedback" role="status"></p><div class="wizard-navigation"><button id="wizardBack" type="button">Voltar</button><button id="wizardNext" type="button" class="primary">Continuar →</button></div>';
for(const node of originalCreationNodes){const lastStep=['import'].includes(node.id);$('#campaignStep'+(lastStep?'3':'2')).appendChild(node);}
let creationStep=1;
function drawCreationStep(moveFocus=false){
 $('#wizardFeedback').textContent='';
 if(moveFocus){
  const title=$('#campaignStep'+creationStep).querySelector('h3');
  title.tabIndex=-1;
  requestAnimationFrame(()=>title.focus());
 }
 for(let i=1;i<=3;i++)$('#campaignStep'+i).hidden=i!==creationStep;
 creationContent.querySelectorAll('[data-step]').forEach(b=>{b.classList.toggle('current',Number(b.dataset.step)===creationStep);b.disabled=Number(b.dataset.step)>creationStep;b.setAttribute('aria-current',Number(b.dataset.step)===creationStep?'step':'false');});
 $('#wizardBack').hidden=creationStep===1;$('#wizardNext').hidden=creationStep===3;
 if(creationStep===3)$('#campaignConfirmation').innerHTML=`<div class="confirmation-title"><strong>${escapeHTML($('#campaignName').value)}</strong><span>${escapeHTML(queryDescription({servico:selectedService(),convenio:selectedConvenio()}))}</span></div><div class="confirmation-count">${pending.length}<small>clientes válidos na fila</small></div><p>Os clientes começam na ordem da planilha. Você pode pausar e retomar pelo painel do lote.</p><p class="muted">${pending.slice(0,4).map(r=>escapeHTML(r.nome)+' · '+escapeHTML(formatCpf(r.cpf))).join('<br>')}</p>`;
}
function moveQueryContext(){if(currentPage==='campaigns')$('#campaignStep1').appendChild($('#serviceContext'));else if(currentPage==='home'&&$('#individualServiceContext'))$('#individualServiceContext').appendChild($('#serviceContext'));else contextAnchor.after($('#serviceContext'));syncQueryContext();}
const workspaceNavigate=navigate;navigate=function(page){workspaceNavigate(page);moveQueryContext();};
creationPanel.ontoggle=()=>{if(!creationPanel.open){creationStep=1;drawCreationStep();}moveQueryContext();};
$('#wizardNext').onclick=()=>{if(creationStep===2){if(!$('#campaignName').value.trim()){$('#wizardFeedback').textContent='Informe o nome do lote.';$('#campaignName').focus();return;}const quotaError=typeof campaignImportError==='function'?campaignImportError(pending.length):'';if(readingImport||!pending.length||importError||quotaError){$('#wizardFeedback').textContent=quotaError||importError||(readingImport?'Aguarde a leitura da planilha.':'Envie uma planilha válida antes de continuar.');return;}}creationStep=Math.min(3,creationStep+1);drawCreationStep(true);};
$('#wizardBack').onclick=()=>{creationStep=Math.max(1,creationStep-1);drawCreationStep(true);};
creationContent.querySelectorAll('[data-step]').forEach(b=>b.onclick=()=>{creationStep=Number(b.dataset.step);drawCreationStep(true);});
drawCreationStep();moveQueryContext();

const workspaceShowLogin=showLogin;
showLogin=function(message=''){clearConsultationLogDialog();creationStep=1;$('#campaignConfirmation').innerHTML='';for(const id of ['#campaignSearch','#campaignStatus','#campaignServiceFilter','#campaignClientSearch','#campaignClientStatus'])$(id).value='';drawCreationStep();workspaceShowLogin(message);};
const workspaceServiceChange=$('#serviceSelect').onchange;
function simplifyMarginForm(){const margin=selectedService()==='tjba_margem';$('#nameLabel').hidden=margin;$('#nome').hidden=margin;$('#phoneLabel').parentElement.hidden=margin;$('#importHint').textContent=margin?'Preencha apenas a coluna cpf. Substitua a linha de exemplo e preserve os zeros à esquerda. As margens serão preenchidas pelo robô.':'Preencha nome, cpf e telefone. Substitua a linha de exemplo; mantenha CPF e telefone como texto. O robô preenche saldo e parcela.';}
$('#serviceSelect').onchange=()=>{workspaceServiceChange();simplifyMarginForm();};
simplifyMarginForm();

// The header "Nova campanha" button is the single entry point. The panel gets its own
// title and a Cancel button, added after the wizard took over the panel's content div.
{
 const head=document.createElement('div');head.className='new-campaign-head';
 head.innerHTML='<h2>Nova consulta em lote</h2><button type="button" id="closeNewCampaign">Cancelar</button>';
 creationPanel.querySelector(':scope > summary').after(head);
 $('#closeNewCampaign').onclick=()=>{creationPanel.open=false;};
}

// Action menus (e.g. Clientes → Exportar) close after a choice or a click elsewhere.
document.addEventListener('click',event=>{
 for(const menu of document.querySelectorAll('details.action-menu[open]')){
  if(!menu.contains(event.target)||event.target.closest('.action-menu-list > button, .action-menu-list > a'))menu.open=false;
 }
});
