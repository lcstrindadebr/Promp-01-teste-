let amigozCampaignRows=[],amigozCampaignEpoch=-1,amigozActive=null;
const campaignFeedback=document.createElement('p');
campaignFeedback.className='muted';
campaignFeedback.setAttribute('role','status');
$('#campaignList').before(campaignFeedback);

function amigozCampaignCards(groups,{query,phase,service,allowed}){
 if(amigozCampaignEpoch!==authEpoch||(service&&service!=='amigoz'))return;
 for(const row of amigozCampaignRows){
  if(allowed&&!(row.modo==='ambos'?allowed.some(x=>x.startsWith('amigoz_')):allowed.includes('amigoz_'+(row.modo||'saque'))))continue;
  const state=row.pendentes?'active':'done';
  if((phase&&phase!==state)||(query&&!row.nome.toLowerCase().includes(query)))continue;
  const key='amigoz:'+state;
  if(!groups.has(key))groups.set(key,[]);
  const processed=row.leads-row.pendentes;
  const pct=row.leads?Math.round(100*processed/row.leads):0;
  groups.get(key).push(`<button type="button" class="campaign-item ${amigozActive===row.id?'selected':''}" data-amigoz-campaign="${escapeHTML(row.id)}">
   <div class="campaign-card-top">${amigozCardState(row)}<span>${pct}%</span></div>
   <b>${escapeHTML(row.nome)}</b><span class="campaign-service">Amigoz</span>
   <progress max="100" value="${pct}" aria-label="Progresso da campanha"></progress>
   <small>${processed} de ${row.leads} leads processados · ${amigozResultSummary(row)} · ${row.atencao} para revisar</small>
  </button>`);
 }
}

// Ao vivo, como nas outras campanhas: consultando agora, posição na fila, pausada ou terminada.
const amigozFmt=new Intl.NumberFormat('pt-BR');
function amigozLiveState(row){
 const running=Array.isArray(row.consultando)?row.consultando:[];
 if(running.length)return {state:'running',running};
 if(!row.pendentes)return {state:row.atencao?'failed':'done'};
 if(row.posicao)return {state:'queued',posicao:row.posicao,antes:Number(row.consultas_antes)||0};
 return {state:'paused'};  // tudo o que falta está adiado (pausa ou nova tentativa agendada)
}
function amigozCardState(row){
 const s=amigozLiveState(row);
 if(s.state==='running')return '<span class="sw-livetag"><i class="live-dot" aria-hidden="true"></i>Consultando agora</span>';
 if(s.state==='queued')return `<span>Na fila · ${amigozFmt.format(s.posicao)}ª</span>`;
 if(s.state==='paused')return '<span>Pausada</span>';
 return `<span>${s.state==='failed'?'Finalizada com falhas':'Concluída'}</span>`;
}
function amigozLiveText(row){
 const s=amigozLiveState(row);
 if(s.state==='running')return s.running.map(r=>'Consultando agora: '+(r.nome||'Cliente')+' · '+formatCpf(r.cpf)).join(' | ');
 if(s.state==='queued')return s.antes?`Aguardando a vez na fila: ${amigozFmt.format(s.antes)} consulta(s) antes desta campanha (${amigozFmt.format(s.posicao)}ª na fila).`
  :'Começando: esta campanha é a próxima da fila.';
 if(s.state==='paused')return 'Campanha pausada: as consultas que faltam estão adiadas e não entram na fila agora.';
 return s.state==='failed'?'Processamento finalizado com falhas. Use "Refazer com falha" para consultar de novo.':'Processamento finalizado.';
}

// Saque: "com saque disponível" e "sem oferta" são resultados diferentes (o banco conta cada um).
const amigozHasSaque=row=>row.modo!=='margem'&&row.com_saque!=null;
function amigozResultSummary(row){
 return amigozHasSaque(row)?`${row.com_saque} com saque disponível · ${row.sem_oferta} sem oferta${row.nao_cliente?` · ${row.nao_cliente} não são clientes`:''}`:`${row.concluidas} concluídos`;
}

async function refreshAmigozCampaignList(){
 if(!authenticated||currentPage!=='campaigns')return;
 const epoch=authEpoch;
 if(amigozCampaignEpoch!==epoch)campaignFeedback.textContent='Carregando campanhas Amigoz…';  // a atualização a cada 15 s não pisca
 try{
  const rows=await crmRpc('crm_listar_campanhas_amigoz',{});
  if(epoch!==authEpoch||currentPage!=='campaigns')return;
  amigozCampaignRows=rows;amigozCampaignEpoch=epoch;
  campaignFeedback.textContent='';
  renderCampaignList();
  if(amigozActive)renderAmigozDetailHead();
 }catch(error){
  if(epoch===authEpoch&&currentPage==='campaigns')campaignFeedback.textContent='Amigoz: '+error.message;
 }
}

$('#campaignServiceFilter').add(new Option('Amigoz','amigoz'));
// Nova consulta em lote: só os bancos do módulo aberto (lotes.js diz quais); fora de um módulo, todos os liberados.
const newCampaign=document.createElement('button');
newCampaign.type='button';newCampaign.className='primary';newCampaign.textContent='Nova consulta em lote';newCampaign.dataset.newLote='';
const choices=document.createElement('div');
choices.className='actions';choices.hidden=true;
const loteChoices=[['Digi+','digimais_saldo_parcela'],['Master','master_saldo'],['ConsigX','tjba_margem'],['Amigoz · margem','amigoz_margem'],['Amigoz · saque','amigoz_saque']];
function openLoteChoice(service){
 choices.hidden=true;newCampaign.setAttribute('aria-expanded','false');
 // Saque: só CPFs (sem estado e convênio). Margem: importação com estado e convênio.
 if(service==='amigoz_saque'&&typeof openAmigozSaqueLote==='function'){openAmigozSaqueLote();return;}
 if(service==='amigoz_margem'||service==='amigoz_saque'){crmOpenClientImport(true,service);return;}
 if(service==='master_saldo'){if(typeof openMasterLote==='function')openMasterLote();return;}
 const select=$('#serviceSelect');
 select.value=service;select.onchange?.();
 const panel=$('#newCampaignPanel');
 panel.open=true;panel.scrollIntoView({block:'nearest'});
}
function loteChoiceAllowed(service){
 const inModule=typeof moduleLoteChoices==='function'?moduleLoteChoices():null;
 if(inModule)return inModule.includes(service);
 if(service.startsWith('amigoz_'))return !!(currentAccess?.active&&(currentAccess.role==='admin'||(currentAccess.allow_amigoz&&!currentAccess.trial_expired)));
 if(service==='master_saldo')return !!moduleById('saldo')?.provedores.some(p=>p.id==='master'&&p.lote);
 return [...$('#serviceSelect').options].some(option=>option.value===service&&!option.disabled);
}
for(const [label,service] of loteChoices){
 const choice=document.createElement('button');
 choice.type='button';choice.textContent=label;choice.dataset.loteChoice=service;
 choice.onclick=()=>openLoteChoice(service);
 choices.append(choice);
}
newCampaign.setAttribute('aria-expanded','false');
newCampaign.onclick=()=>{
 const visible=[];
 for(const choice of choices.children){choice.hidden=!loteChoiceAllowed(choice.dataset.loteChoice);if(!choice.hidden)visible.push(choice.dataset.loteChoice);}
 // Um só banco no módulo: abre direto.
 if(visible.length===1&&choices.hidden){openLoteChoice(visible[0]);return;}
 if(!visible.length){toast('Nenhum banco deste módulo tem consulta em lote liberada.');return;}
 choices.hidden=!choices.hidden;
 newCampaign.setAttribute('aria-expanded',String(!choices.hidden));
};
$('#refreshCampaigns').before(newCampaign,choices);
const navigateBeforeAmigozCampaigns=navigate;
navigate=function(page){
 navigateBeforeAmigozCampaigns(page);
 if(currentPage==='campaigns')refreshAmigozCampaignList();
 else{amigozCampaignRows=[];amigozCampaignEpoch=-1;campaignFeedback.textContent='';choices.hidden=true;newCampaign.setAttribute('aria-expanded','false');closeAmigozCampaign();}
};

// Detalhe da campanha Amigoz: números, lista dos clientes (paginada no banco), filtro, busca e exportação.
const AMIGOZ_PAGE=50;
const amigozDetail=document.createElement('section');
amigozDetail.id='amigozCampaignDetail';amigozDetail.className='amigoz-campaign-detail';amigozDetail.hidden=true;
amigozDetail.setAttribute('aria-labelledby','amigozCampaignTitle');
amigozDetail.innerHTML=`<div class="heading amigoz-detail-head"><div><span class="section-kicker">CAMPANHA AMIGOZ</span><h2 id="amigozCampaignTitle"></h2><p id="amigozCampaignMeta" class="muted"></p></div>
<div class="campaign-head-actions"><button type="button" id="amigozCampaignRetry" hidden>Refazer com falha</button><button type="button" id="amigozCampaignExport">Exportar resultados</button><button type="button" id="amigozCampaignClose">Fechar</button></div></div>
<div class="amigoz-detail-progress"><div><strong id="amigozCampaignPct">0% processado</strong><span id="amigozCampaignCount" class="muted"></span></div><progress id="amigozCampaignBar" max="100" value="0" aria-label="Progresso da campanha"></progress></div>
<p id="amigozCampaignLive" class="campaign-live" role="status" aria-live="polite"></p>
<div class="amigoz-detail-stats" id="amigozCampaignStats"></div>
<div class="card tablecard"><div class="tablehead"><div><h2>Clientes da campanha</h2><p class="muted">Resultado de cada CPF consultado na Amigoz.</p></div>
<div class="filters"><input id="amigozCampaignSearch" placeholder="CPF" aria-label="Buscar por CPF" inputmode="numeric">
<select id="amigozCampaignFilter" aria-label="Filtrar resultado"><option value="">Todos os resultados</option><option value="fila">Na fila ou consultando</option><option value="com_saque">Com saque disponível</option><option value="sem_oferta">Sem oferta</option><option value="nao_cliente">Não é cliente</option><option value="concluida">Concluídas (todas)</option><option value="falha">Com falha</option></select></div></div>
<div class="scroll"><table><thead><tr><th>Cliente</th><th>Resultado</th><th>Saque disponível</th><th>Convênio · matrícula</th><th>Detalhe</th><th>Consultado em</th></tr></thead><tbody id="amigozCampaignRows"></tbody></table></div>
<div class="actions amigoz-detail-pager"><button type="button" id="amigozCampaignPrev">Anterior</button><span id="amigozCampaignPage" class="muted"></span><button type="button" id="amigozCampaignNext">Próxima</button></div></div>`;
$('#campaignDetail').after(amigozDetail);
let amigozPage=1,amigozRequest=0,amigozLoaded=[];
const amigozMoney=v=>Number.isFinite(Number(v))?Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';
function amigozOffers(r){return (r.resultado?.saque?.dados?.ofertas||[]).filter(o=>o&&!o.erro_informado);}
// Convênio e matrícula vêm da resposta da Amigoz (a consulta de saque vai só com o CPF).
function amigozOfferPlace(o){return o?[o.convenio_nome||o.convenio_cliente,o.numero_matricula||o.numeroMatricula].filter(Boolean).join(' · '):'';}
function amigozOffer(r){
 const offers=amigozOffers(r);
 const eligible=offers.filter(o=>String(o.elegivel).toLowerCase()==='sim'&&Number(o.valor_saque_disponivel)>0);
 return eligible.sort((a,b)=>b.valor_saque_disponivel-a.valor_saque_disponivel)[0]||null;
}
function amigozRowStatus(r){
 if(r.status==='aguardando')return r.tentativas>0?['Nova tentativa','wait']:['Na fila','wait'];
 if(r.status==='processando')return ['Consultando','run'];
 if(r.status==='concluida')return r.modo==='margem'?['Concluída','ok']:amigozOffer(r)?['Com saque disponível','ok']:['Sem oferta','muted'];
 if(r.status==='nao_cliente')return ['Não é cliente','muted'];
 return [r.status==='revisao'?'Revisão':'Erro','err'];
}
function amigozRowDetail(r){
 const offer=amigozOffer(r);
 if(r.status==='nao_cliente')return 'A Amigoz não localizou o CPF.';
 const total=amigozOffers(r).length;
 if(offer)return [offer.nome_oferta,offer.limite_cartao!=null?'limite '+amigozMoney(offer.limite_cartao):'',total>1?total+' ofertas':''].filter(Boolean).join(' · ');
 if(r.status==='aguardando')return r.tentativas>0?r.message||'':'';
 // Motivo informado pela Amigoz quando ela recusa a consulta.
 const reason=r.resultado?.saque?.detalhe?' Amigoz: '+r.resultado.saque.detalhe:'';
 return (r.resultado?.saque?.mensagem||r.resultado?.margem?.mensagem||(r.status==='concluida'&&r.modo!=='margem'?'Nenhuma oferta de saque para este CPF.':'')||r.message||'')+reason;
}
function renderAmigozDetailHead(){
 const row=amigozCampaignRows.find(x=>x.id===amigozActive);if(!row)return;
 const processed=row.leads-row.pendentes,pct=row.leads?Math.round(100*processed/row.leads):0,fmt=new Intl.NumberFormat('pt-BR');
 $('#amigozCampaignTitle').textContent=row.nome;
 $('#amigozCampaignMeta').textContent='Criada em '+new Date(row.criado).toLocaleString('pt-BR');
 $('#amigozCampaignPct').textContent=pct+'% processado';$('#amigozCampaignBar').value=pct;
 $('#amigozCampaignCount').textContent=fmt.format(processed)+' de '+fmt.format(row.leads)+' clientes';
 const stat=(label,value,filter)=>`<button type="button" class="campaign-group-stat" data-amigoz-filter="${filter}" ${value?'':'disabled'}><span>${label}</span><strong>${fmt.format(value)}</strong></button>`;
 $('#amigozCampaignStats').innerHTML=stat('Leads',row.leads,'')+stat('Na fila ou consultando',row.pendentes,'fila')
  +(amigozHasSaque(row)?stat('Com saque disponível',row.com_saque,'com_saque')+stat('Sem oferta',row.sem_oferta,'sem_oferta')+stat('Não é cliente',row.nao_cliente||0,'nao_cliente'):stat('Concluídas',row.concluidas,'concluida'))
  +stat('Com falha',row.atencao,'falha');
 const live=amigozLiveText(row);if($('#amigozCampaignLive').textContent!==live)$('#amigozCampaignLive').textContent=live;
 const retry=$('#amigozCampaignRetry');retry.hidden=!row.atencao;
 retry.textContent='Refazer '+fmt.format(row.atencao)+' com falha';
}
function amigozQuery(id,page,size){
 const filter=$('#amigozCampaignFilter').value,cpf=$('#amigozCampaignSearch').value.replace(/\D/g,'');
 let q='/rest/v1/amigoz_jobs?select=id,nome,cpf,status,message,resultado,consultado_em,modo,tentativas&import_id=eq.'+encodeURIComponent(id);
 if(session?.user?.id)q+='&user_id=eq.'+encodeURIComponent(session.user.id);
 if(filter==='fila')q+='&status=in.(aguardando,processando)';else if(filter==='concluida')q+='&status=eq.concluida';
 else if(filter==='com_saque')q+='&com_saque=is.true';else if(filter==='sem_oferta')q+='&status=eq.concluida&com_saque=is.false';else if(filter==='falha')q+='&status=in.(erro,revisao)';else if(filter==='nao_cliente')q+='&status=eq.nao_cliente';
 if(cpf)q+='&cpf=like.'+encodeURIComponent(cpf+'*');
 return q+'&order=created_at.asc,id.asc&limit='+size+'&offset='+((page-1)*(size-1));
}
async function loadAmigozPage(){
 const id=amigozActive;if(!id)return;const request=++amigozRequest,epoch=authEpoch;
 const body=$('#amigozCampaignRows');
 if(!amigozLoaded.length)body.innerHTML='<tr><td colspan="6" class="empty">Carregando clientes…</td></tr>';
 try{
  const rows=await sbRequest(amigozQuery(id,amigozPage,AMIGOZ_PAGE+1));
  if(request!==amigozRequest||epoch!==authEpoch||id!==amigozActive)return;
  amigozLoaded=rows.slice(0,AMIGOZ_PAGE);
  body.innerHTML=amigozLoaded.map(r=>{const [label,tone]=amigozRowStatus(r),offer=amigozOffer(r);
   return `<tr><td><strong>${escapeHTML(r.nome||'CPF '+formatCpf(r.cpf))}</strong><span class="cell-sub">${escapeHTML(formatCpf(r.cpf))}</span></td>
   <td><span class="pill ${tone}">${escapeHTML(label)}</span></td><td class="amount">${offer?amigozMoney(offer.valor_saque_disponivel):'—'}</td><td><span class="cell-sub">${escapeHTML(amigozOfferPlace(offer||amigozOffers(r)[0])||'—')}</span></td>
   <td><span class="cell-sub">${escapeHTML(amigozRowDetail(r))}</span></td><td>${r.consultado_em?new Date(r.consultado_em).toLocaleString('pt-BR'):'—'}</td></tr>`;}).join('')
   ||'<tr><td colspan="6" class="empty">Nenhum cliente com esses filtros.</td></tr>';
  $('#amigozCampaignPrev').disabled=amigozPage<=1;$('#amigozCampaignNext').disabled=rows.length<=AMIGOZ_PAGE;
  $('#amigozCampaignPage').textContent='Página '+amigozPage;
 }catch(error){if(request===amigozRequest&&epoch===authEpoch)body.innerHTML=`<tr><td colspan="6" class="empty">Não foi possível carregar: ${escapeHTML(error.message)}</td></tr>`;}
}
function openAmigozCampaign(id){
 activeCampaign=null;amigozActive=id;amigozPage=1;amigozLoaded=[];
 $('#amigozCampaignSearch').value='';$('#amigozCampaignFilter').value='';
 renderCampaigns();amigozDetail.hidden=false;renderAmigozDetailHead();loadAmigozPage();
 amigozDetail.scrollIntoView?.({block:'start'});
}
function closeAmigozCampaign(){amigozActive=null;amigozLoaded=[];amigozDetail.hidden=true;amigozRequest++;}
$('#campaignList').addEventListener('click',e=>{
 const card=e.target.closest('[data-amigoz-campaign]');
 if(card){openAmigozCampaign(card.dataset.amigozCampaign);return;}
 if(e.target.closest('[data-campaign]')){closeAmigozCampaign();renderCampaignList();}
});
$('#amigozCampaignClose').onclick=()=>{closeAmigozCampaign();renderCampaignList();};
$('#amigozCampaignStats').onclick=e=>{const b=e.target.closest('[data-amigoz-filter]');if(!b)return;$('#amigozCampaignFilter').value=b.dataset.amigozFilter;amigozPage=1;loadAmigozPage();};
$('#amigozCampaignFilter').onchange=()=>{amigozPage=1;loadAmigozPage();};
let amigozSearchTimer=0;$('#amigozCampaignSearch').oninput=()=>{clearTimeout(amigozSearchTimer);amigozSearchTimer=setTimeout(()=>{amigozPage=1;loadAmigozPage();},300);};
$('#amigozCampaignPrev').onclick=()=>{if(amigozPage>1){amigozPage--;loadAmigozPage();}};
$('#amigozCampaignNext').onclick=()=>{amigozPage++;loadAmigozPage();};
// Refazer: as consultas com erro ou em revisão voltam para a fila.
$('#amigozCampaignRetry').onclick=async()=>{
 const id=amigozActive,button=$('#amigozCampaignRetry'),row=amigozCampaignRows.find(x=>x.id===id);if(!id||!row||button.disabled)return;
 const ok=await askConfirm(`As ${row.atencao.toLocaleString('pt-BR')} consultas com falha voltam para a fila e serão consultadas de novo na Amigoz.`,{title:'Refazer consultas com falha',confirmLabel:'Refazer'});
 if(!ok||id!==amigozActive)return;
 button.disabled=true;
 try{
  const n=Number(await sbRequest('/rest/v1/rpc/crm_refazer_falhas_amigoz',{method:'POST',body:JSON.stringify({p_import_id:id})}))||0;
  toast(n.toLocaleString('pt-BR')+' consultas voltaram para a fila.');
  await refreshAmigozCampaignList();renderAmigozDetailHead();amigozPage=1;loadAmigozPage();
 }catch(error){toast('Não foi possível refazer: '+error.message);}
 finally{button.disabled=false;}
};
// Exportar a campanha inteira em partes de 1.000.
$('#amigozCampaignExport').onclick=async()=>{
 const id=amigozActive,button=$('#amigozCampaignExport');if(!id||button.disabled)return;
 button.disabled=true;const all=[],epoch=authEpoch;
 try{
  for(let offset=0;;offset+=1000){
   let q='/rest/v1/amigoz_jobs?select=nome,cpf,telefone,convenio,numero_matricula,status,message,resultado,consultado_em,modo&import_id=eq.'+encodeURIComponent(id);
   if(session?.user?.id)q+='&user_id=eq.'+encodeURIComponent(session.user.id);
   const rows=await sbRequest(q+'&order=created_at.asc,id.asc&limit=1000&offset='+offset);
   if(epoch!==authEpoch)return;all.push(...rows);button.textContent='Preparando '+all.length.toLocaleString('pt-BR')+'…';
   if(rows.length<1000)break;
  }
  // Mesma planilha das outras campanhas: telefone e simulação Amigoz por tabela no fim de cada linha.
  const cell=v=>{const t=String(v??'').replace(/^[=+@\-]/,"'$&");return /[;"\n]/.test(t)?'"'+t.replace(/"/g,'""')+'"':t;};
  let rows=[['Nome','CPF','Telefone','Resultado','Saque disponível','Oferta','Convênio','Matrícula','Detalhe','Consultado em'],...all.map(r=>{
   const offer=amigozOffer(r);return [r.nome,formatCpf(r.cpf),r.telefone||'',amigozRowStatus(r)[0],offer?String(offer.valor_saque_disponivel).replace('.',','):'',offer?.nome_oferta||'',(offer||amigozOffers(r)[0])?.convenio_nome||'',(offer||amigozOffers(r)[0])?.numero_matricula||(offer||amigozOffers(r)[0])?.numeroMatricula||'',amigozRowDetail(r),r.consultado_em?new Date(r.consultado_em).toLocaleString('pt-BR'):''];})];
  if(typeof higTelefonesExport==='function'){rows=await higTelefonesExport(rows,all.map(r=>r.cpf));if(epoch!==authEpoch)return;}
  if(typeof amigozAppendExport==='function'){
   button.textContent='Simulando '+all.length.toLocaleString('pt-BR')+'…';
   rows=await amigozAppendExport(rows,all.map(r=>{const o=amigozOffer(r)||amigozOffers(r)[0];return {cpf:r.cpf,convenio:o?.convenio||r.convenio||'',matricula:o?.numero_matricula||o?.numeroMatricula||r.numero_matricula||undefined};}));
   if(epoch!==authEpoch)return;
   if(typeof amigozCsvCells==='function')rows=[rows[0],...rows.slice(1).map(amigozCsvCells)];
  }
  const lines=rows.map(row=>row.map(cell).join(';'));
  const url=URL.createObjectURL(new Blob(['\ufeff'+lines.join('\n')],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='campanha-amigoz.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }catch(error){if(epoch===authEpoch)toast('Não foi possível exportar: '+error.message);}
 finally{button.disabled=false;button.textContent='Exportar resultados';}
};
// Enquanto aberto e visível, os números e a página se atualizam.
// Com campanha Amigoz em andamento, a lista (cartões "Consultando agora") também se atualiza.
setInterval(()=>{
 if(currentPage!=='campaigns'||document.visibilityState==='hidden')return;
 if(amigozActive){refreshAmigozCampaignList();loadAmigozPage();}
 else if(amigozCampaignRows.some(r=>r.pendentes))refreshAmigozCampaignList();
},15000);
