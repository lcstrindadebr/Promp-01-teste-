const convenioLabels={tjba:'TJBA',dpeba:'DPEBA',embasa:'EMBASA',saeb:'Governo BA · SAEB',suprev:'SUPREV',pm_camacari:'Prefeitura de Camaçari',pm_feira_santana:'Prefeitura de Feira de Santana',pm_salvador:'Prefeitura de Salvador'};
// Horário de atendimento no ConsigX (Brasília). Mesmos valores de public.consigx_horarios, que o robô respeita:
// fora do horário as consultas ficam agendadas e voltam sozinhas na abertura.
const consigxHorarios={saeb:{abre:'07:00',fecha:'20:00'},suprev:{abre:'07:00',fecha:'22:00'}};
const consigxClock=new Intl.DateTimeFormat('en-GB',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function consigxHorario(convenio,now=new Date()){
 const h=consigxHorarios[convenio];if(!h)return null;
 const time=consigxClock.format(now);return {...h,aberto:time>=h.abre&&time<h.fecha};
}
function consigxShortName(convenio){return convenio==='saeb'?'SAEB':convenioLabel(convenio);}
function selectedConvenio(){return $('#convenioSelect')?.value||'tjba';}
function convenioLabel(value){return convenioLabels[value||'tjba']||consigxCatalogo?.find(r=>r.codigo===value)?.nome||'Convênio desconhecido';}
// Convênios ConsigX: vêm do catálogo (crm_catalogo_importacao com consigx_margem), não de uma lista fixa no HTML.
// Um convênio novo no catálogo aparece sozinho; a liberação por promotora é aplicada no módulo de margem (modules.js).
// Sem o catálogo (falha de rede), ficam as opções que já estão no HTML.
let consigxCatalogo=null,consigxCatalogoEpoch=-1;
function fillConvenioSelect(rows){
 const select=$('#convenioSelect');if(!select||!rows?.length)return;
 const current=select.value,ufs=[...new Set(rows.map(r=>r.uf))].sort((a,b)=>a==='BA'?-1:b==='BA'?1:a.localeCompare(b));
 select.replaceChildren(...ufs.map(uf=>{
  const g=document.createElement('optgroup');g.label=uf==='BA'?'Bahia (BA)':uf;
  for(const r of rows.filter(x=>x.uf===uf)){const o=new Option(r.nome,r.codigo);o.dataset.uf=r.uf;g.append(o);}
  return g;
 }));
 if([...select.options].some(o=>o.value===current))select.value=current;
 else{select.value=select.options[0]?.value||'';select.onchange?.();}
}
async function loadConsigxConvenios(){
 if(consigxCatalogo&&consigxCatalogoEpoch===authEpoch)return consigxCatalogo;
 const epoch=authEpoch;
 try{
  const rows=await sbRequest('/rest/v1/crm_catalogo_importacao?'+new URLSearchParams({select:'uf,codigo,nome,servicos',servicos:'cs.{consigx_margem}',order:'nome.asc'}));
  if(epoch!==authEpoch||!Array.isArray(rows))return consigxCatalogo;
  consigxCatalogo=rows;consigxCatalogoEpoch=epoch;fillConvenioSelect(rows);
 }catch{}
 return consigxCatalogo;
}
let tjbaAccess=null;
const tjbaStatusLabels={consultado:'Consultado',nao_encontrado:'Não encontrado',revisao_matricula:'Revisão de matrícula',revisao_margens:'Revisão de margens',sessao_expirada:'Acesso ao portal',erro:'Erro'};
function tjbaAccessSlot(){
 return currentAccess?.role==='admin'?Number($('#tjbaAccessSlot').value||1):0;
}
function selectedTjbaAccess(){
 const slot=tjbaAccessSlot();
 return (slot?tjbaAccess?.robots.find(entry=>entry.slot===slot):tjbaAccess?.shared)||{};
}
function closeTjbaAccessEditor(){
 $('#tjbaCredentials').hidden=true;
 $('#tjbaUsername').value='';
 $('#tjbaPassword').value='';
 $('#tjbaEnabled').checked=false;
}
function renderTjbaAccess(){
 closeTjbaAccessEditor();
 const access=selectedTjbaAccess();
 const admin=currentAccess?.role==='admin';
 $('#tjbaAccessPicker').hidden=!admin;
 // O acesso é da empresa: quem não cuida dos acessos vê a situação, sem editar.
 const editable=admin||tjbaAccessSlot()||tjbaAccess?.shared?.can_edit!==false;
 $('#editTjbaAccess').disabled=false;
 $('#editTjbaAccess').hidden=!editable;
 $('#editTjbaAccess').textContent=access.username?'Editar acesso':'Cadastrar acesso';
 if(access.username&&access.enabled){
  $('#tjbaCredentialStatus').textContent='Acesso ativo · '+access.username;
 }else if(tjbaAccessSlot()){
  $('#tjbaCredentialStatus').textContent=access.username
   ? 'Inativo no ConsigX · '+access.username
   : 'Inativo no ConsigX · cadastre e habilite um acesso para este robô.';
 }else{
  $('#tjbaCredentialStatus').textContent=access.username?'Acesso desativado · '+access.username:'Nenhum acesso cadastrado.';
 }
 if(!editable)$('#tjbaCredentialStatus').textContent+=' · Acesso da empresa, alterado pelo administrador.';
}
function resetTjbaSettings(){
 tjbaAccess=null;
 closeTjbaAccessEditor();
 $('#tjbaAccessSlot').value='1';
 $('#tjbaAccessSlot').disabled=false;
 $('#tjbaAccessPicker').hidden=true;
 $('#editTjbaAccess').hidden=false;
 $('#editTjbaAccess').disabled=true;
 $('#editTjbaAccess').textContent='Editar acesso';
 $('#saveTjba').disabled=false;
 $('#cancelTjbaAccess').disabled=false;
 $('#tjbaCredentialStatus').textContent='';
 $('#tjbaHistoryPanel').hidden=true;
 $('#tjbaHistoryRows').innerHTML='';
}
function requestTjbaAccess(input={}){
 return sbRequest('/rest/v1/rpc/manage_consigx_access',{method:'POST',body:JSON.stringify(input)});
}
async function loadTjbaSettings(){
 const epoch=authEpoch;
 $('#editTjbaAccess').disabled=true;
 try{
  const access=await requestTjbaAccess();
  if(epoch!==authEpoch)return;
  if(!access?.shared||!Array.isArray(access.robots))throw Error('Resposta inválida.');
  tjbaAccess=access;
  renderTjbaAccess();
 }catch{
  if(epoch!==authEpoch)return;
  $('#tjbaCredentialStatus').textContent='Não foi possível carregar o acesso ConsigX.';
  $('#editTjbaAccess').textContent='Tentar novamente';
  $('#editTjbaAccess').disabled=false;
 }
}
$('#tjbaAccessSlot').onchange=renderTjbaAccess;
$('#editTjbaAccess').onclick=()=>{
 if(!tjbaAccess)return loadTjbaSettings();
 const access=selectedTjbaAccess(),slot=tjbaAccessSlot();
 $('#tjbaUsername').value=access.username||'';
 $('#tjbaPassword').value='';
 $('#tjbaEnabled').checked=access.enabled??true;
 $('#tjbaEnabledLabel').textContent=slot?'Usar login exclusivo no robô '+slot:'Habilitar acesso ConsigX';
 $('#tjbaPasswordHelp').textContent=access.username?'Deixe a senha em branco para manter a atual. Se trocar o usuário, informe a senha.':'Informe a senha para cadastrar o acesso.';
 $('#editTjbaAccess').hidden=true;
 $('#tjbaCredentials').hidden=false;
 $('#tjbaUsername').focus?.();
};
$('#cancelTjbaAccess').onclick=renderTjbaAccess;
$('#tjbaCredentials').onsubmit=async event=>{
 event.preventDefault();
 const epoch=authEpoch,button=$('#saveTjba');
 if(button.disabled||!tjbaAccess)return;
 const password=$('#tjbaPassword');
 const input={p_slot:tjbaAccessSlot(),p_username:$('#tjbaUsername').value.trim(),p_password:password.value,p_enabled:$('#tjbaEnabled').checked};
 password.value='';
 button.disabled=true;
 $('#tjbaAccessSlot').disabled=true;
 $('#cancelTjbaAccess').disabled=true;
 try{
  const access=await requestTjbaAccess(input);
  if(epoch!==authEpoch)return;
  tjbaAccess=access;
  renderTjbaAccess();
 }catch(error){
  if(epoch===authEpoch)$('#tjbaCredentialStatus').textContent=error.message;
 }finally{
  input.p_password='';
  if(epoch===authEpoch){
   button.disabled=false;
   $('#tjbaAccessSlot').disabled=false;
   $('#cancelTjbaAccess').disabled=false;
  }
 }
};
function setTableHead(service,id){
 const labels=service==='tjba_margem'?['Cliente / CPF','Matrícula','Tipo de servidor','Situação','Empréstimo disponível','Cartão disponível','Empréstimo bruto','Cartão bruto','Status','Data','Observações','Ações']:['Cliente / CPF','Status','Saldo devedor','Total de parcelas','Valor da parcela','Higienização / Data','Ações'];
 $('#'+id).innerHTML='<tr>'+labels.map(l=>'<th>'+l+'</th>').join('')+'</tr>';
}
const moneyTjba=v=>v==null?'—':Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
// SAEB e SUPREV só têm margem de empréstimo no ConsigX.
const tjbaLoanOnly=new Set(['saeb','suprev']);
const cardTjba=(r,v)=>tjbaLoanOnly.has(r.convenio)&&v==null?'Não se aplica':moneyTjba(v);
// Concluída: a observação do robô (por exemplo, matrícula migrada do SAEB) vem antes do motivo da situação.
const tjbaNotes=r=>[r.message,r.motivo_situacao].filter(Boolean).join(' · ');
const originalRowsHTML=rowsHTML;
rowsHTML=function(rows){
 const service=rows[0]?.servico||selectedService();if(service!=='tjba_margem')return originalRowsHTML(rows);
 return rows.map(r=>{const running=['Aguardando','Processando'].includes(r.status),closed=r.status==='Aguardando'&&consigxHorario(r.convenio)?.aberto===false,label=closed?'Agendada · começa às '+consigxHorarios[r.convenio].abre:running?statusLabel(r.status):tjbaStatusLabels[r.tjba_status]||r.status;return `<tr><td><b>${escapeHTML(r.nome)}</b><br><span class="muted">${escapeHTML(r.cpf)}</span><br><small>${escapeHTML(convenioLabel(r.convenio))}</small></td><td>${escapeHTML(r.matricula||r.matricula_busca)||'—'}</td><td>${escapeHTML(r.tipo_servidor)||'—'}</td><td>${escapeHTML(r.situacao_atual)||'—'}</td><td>${moneyTjba(r.emprestimo_disponivel)}</td><td>${cardTjba(r,r.cartao_disponivel)}</td><td>${moneyTjba(r.emprestimo_bruta)}</td><td>${cardTjba(r,r.cartao_bruta)}</td><td><span class="pill ${statusTone(r.status)}">${escapeHTML(label)}</span><div class="progress-line"><progress max="100" value="${Math.max(0,Math.min(100,Number(r.progress)||0))}" aria-label="Progresso da consulta"></progress><small>${Math.max(0,Math.min(100,Number(r.progress)||0))}%</small></div></td><td>${new Date(r.date).toLocaleString('pt-BR')}</td><td>${r.status==='Não encontrado'?'CPF não encontrado no convênio.':['Revisão','Erro'].includes(r.status)?'Consulte o log em Configurações.':escapeHTML(tjbaNotes(r))||'—'}</td><td>${['Erro','Revisão'].includes(r.status)?`<button data-retry="${escapeHTML(r.id)}">Tentar novamente</button>`:''}<button data-tjba-history="${escapeHTML(r.id)}">Histórico</button><button class="danger" data-delete-job="${escapeHTML(r.id)}">Excluir</button></td></tr>`;}).join('')||'<tr><td colspan="12" class="empty">Nenhuma consulta TJBA encontrada.</td></tr>';
};
const originalExportResults=exportResults;
exportResults=async function(items,filename='consultas.csv'){
 if((items[0]?.servico||selectedService())!=='tjba_margem')return originalExportResults(items,filename);
 const safe=v=>'"'+String(v??'').replace(/^[=+@\-]/,"'$&").replaceAll('"','""')+'"';
 let rows=[['nome','cpf','telefone','provedor','convenio','matricula','tipo_servidor','situacao_atual','emprestimo_disponivel','cartao_disponivel','status','data','observacoes','emprestimo_bruta','cartao_bruta'],...items.map(r=>[r.nome,r.cpf,r.telefone,'ConsigX',convenioLabel(r.convenio),r.matricula,r.tipo_servidor,r.situacao_atual,r.emprestimo_disponivel,r.cartao_disponivel,tjbaStatusLabels[r.tjba_status]||statusLabel(r.status),r.date,r.status==='Não encontrado'?'CPF não encontrado.':['Erro','Revisão'].includes(r.status)?'Solicita revisão.':tjbaNotes(r),r.emprestimo_bruta,r.cartao_bruta])];
 if(typeof higTelefonesExport==='function') rows=await higTelefonesExport(rows,items.map(r=>r.cpf));
 if(typeof amigozAppendExport==='function') rows=await amigozAppendExport(rows,items.map(row=>({cpf:row.cpf,convenio:row.convenio||'',matricula:row.matricula||undefined,source:'margin'})));
 if(typeof amigozCsvCells==='function') rows=[rows[0],...rows.slice(1).map(amigozCsvCells)];
 download(filename,rows.map(r=>r.map(safe).join(';')).join('\r\n'));
};
const originalRenderLogs=renderLogs;
let tjbaLogRefresh=0;
renderLogs=async function(){
 originalRenderLogs();
 const request=++tjbaLogRefresh;
 if(!authenticated||currentPage!=='settings'||!$('#consultationLogPanel').open)return;
 const epoch=authEpoch;
 const candidates=consultationLogRecords().filter(row=>row.servico==='tjba_margem')
  .sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,50);
 const results=await Promise.allSettled(candidates.map(loadConsultationLogDetail));
 if(request!==tjbaLogRefresh||epoch!==authEpoch||!$('#consultationLogPanel').open)return;
 const reviews=results.flatMap(entry=>entry.status==='fulfilled'&&entry.value.resultado_tjba?.vinculos?.length?[entry.value]:[]);
 if(reviews.length)$('#consultationLogs').textContent+='\n\nVínculos TJBA recentes para conferência:\n'+reviews.map(row=>row.cpf+'\n'+JSON.stringify(row.resultado_tjba.vinculos,null,2)).join('\n');
};
$('#consultationLogPanel').addEventListener('toggle',()=>{if($('#consultationLogPanel').open)renderLogs();});
function updateServiceCopy(){
 const tjba=selectedService()==='tjba_margem';
 $('#serviceAvailability').textContent=tjba?'Homologação':'Disponível';
 $('#singleDescription').textContent=tjba?'Informe o CPF ou a matrícula. Nome e telefone são opcionais.':'Nome, CPF e telefone com DDD.';
 $('#resultsDescription').textContent=tjba?'Confira as margens de empréstimo e cartão, o vínculo e o histórico.':'Acompanhe o andamento, confira valores e simule a recompra.';
 $('#resultsFootnote').textContent=tjba?'Ausência de resultado aparece como —. Margens zero e negativas são preservadas.':'Saldo e parcelas são exibidos somente quando informados pelo atendimento.';
 document.querySelectorAll('#filter option').forEach(option=>{const val=option.value||option.textContent;option.hidden=tjba?['Não é cliente','Aguardando retorno','Inadimplência administrativa','Inadimplência jurídica','grupo:inadimplencia'].includes(val):val==='Não encontrado'||val.startsWith('tjba:');});
}
// Convênio com horário: mostra o horário e avisa quando a consulta for ficar agendada.
function renderConsigxHours(){
 let hint=$('#consigxHoursHint');
 if(!hint){hint=document.createElement('small');hint.id='consigxHoursHint';hint.className='consigx-hours';$('#convenioBahiaHint')?.after(hint);}
 const convenio=selectedConvenio(),h=consigxHorario(convenio);
 hint.hidden=!h;if(!h)return;
 hint.textContent=`${consigxShortName(convenio)} atende das ${h.abre} às ${h.fecha} (horário de Brasília).`+(h.aberto?'':` Agora está fora do horário: as consultas ficam agendadas e começam às ${h.abre}.`);
}
function consigxScheduledNotice(){
 if(selectedService()!=='tjba_margem')return;
 const convenio=selectedConvenio(),h=consigxHorario(convenio);
 if(h&&!h.aberto)toast(`Agendada: o ${consigxShortName(convenio)} atende das ${h.abre} às ${h.fecha} (horário de Brasília). A consulta começa às ${h.abre}.`);
}
{
 const baseAdd=add,baseCreateCampaign=createCampaign;
 add=async function(...args){const result=await baseAdd(...args);consigxScheduledNotice();return result;};
 createCampaign=async function(...args){const result=await baseCreateCampaign(...args);consigxScheduledNotice();return result;};
}
setInterval(renderConsigxHours,60000);
function selectHygieneService(){
 const tjba=selectedService()==='tjba_margem';$('#convenioPicker').hidden=!tjba;updateServiceCopy();activeCampaign=null;pending=[];importGeneration++;readingImport=false;importError='';$('#file').value='';$('#preview').classList.add('hide');$('#search').value='';$('#filter').value='';
 $('#nome').required=!tjba;$('#cpf').required=!tjba;$('#matriculaField').hidden=!tjba;if(!tjba)$('#matriculaBusca').value='';$('label[for="cpf"]').textContent=tjba?'CPF (ou use a matrícula)':'CPF';$('#telefone').required=!tjba;$('#nameLabel').textContent=tjba?'Nome (opcional)':'Nome completo';$('#phoneLabel').textContent=tjba?'Telefone (opcional)':'Telefone com DDD';
 $('#serviceDescription').textContent=tjba?'Retorna margens de empréstimo e cartão, matrícula e situação do vínculo':'Retorna saldo devedor e valor da parcela';
 $('#singleServiceLabel').textContent=serviceLabel(selectedService());$('#importColumns').textContent=tjba?'Excel, CSV ou TSV. Para consultar margem, a planilha precisa da coluna cpf ou da coluna matricula (pode ter as duas; em cada linha vale o CPF e, sem ele, a matrícula).':'Aceitamos Excel (.xlsx e .xls), CSV e TSV, com as colunas nome, cpf e telefone.';
 $('#downloadModel').href=tjba?'modelo-tjba.csv':'modelo-importacao.csv';renderConsigxHours();syncImportButton();render();
}
$('#serviceSelect').onchange=selectHygieneService;
$('#tjbaHistoryClose').onclick=()=>{$('#tjbaHistoryPanel').hidden=true;};
for(const selector of ['#rows','#campaignRows']){
 const previous=$(selector).onclick;$(selector).onclick=async e=>{
 const id=e.target.dataset.tjbaHistory;if(!id){if(previous)return previous(e);return;}
 const epoch=authEpoch;$('#tjbaHistoryPanel').hidden=false;$('#tjbaHistoryRows').textContent='Carregando histórico…';
 try{const rows=await fetchAll('/rest/v1/consulta_tjba_historico?job_id=eq.'+encodeURIComponent(id)+'&select=id,created_at,resultado&order=created_at.desc,id.desc');if(epoch!==authEpoch)return;
 $('#tjbaHistoryRows').innerHTML=rows.map(h=>`<article class="card"><b>${new Date(h.created_at).toLocaleString('pt-BR')}</b><p>${escapeHTML(tjbaStatusLabels[h.resultado.status]||h.resultado.status)}</p><p>Matrícula: ${escapeHTML(h.resultado.matricula)||'—'} · Empréstimo: ${moneyTjba(h.resultado.emprestimo_disponivel)} · Cartão: ${cardTjba(h.resultado,h.resultado.cartao_disponivel)}</p><p>Margem bruta de empréstimo: ${moneyTjba(h.resultado.emprestimo_bruta)} · Margem bruta de cartão: ${cardTjba(h.resultado,h.resultado.cartao_bruta)}</p>${h.resultado.migrado_de?`<p>${escapeHTML(h.resultado.observacoes||'')}</p>`:''}</article>`).join('')||'Nenhum resultado anterior registrado.';
 }catch{if(epoch===authEpoch)$('#tjbaHistoryRows').textContent='Não foi possível carregar o histórico.';}
 };
}
updateServiceCopy();renderConsigxHours();render();
