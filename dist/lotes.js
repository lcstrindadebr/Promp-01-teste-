// Consulta em lote por módulo (docs/plano-diretor.md, seção 16.7).
// - Cada módulo mostra e cria só os lotes dele: Saldo (Digi+ e Master), Margem (ConsigX e Amigoz margem)
//   e Saque complementar (Amigoz saque);
// - Lote do Master: planilha com nome, CPF, convênio e parcela; até 250 clientes por lote e 250 pedidos
//   ao Master por dia (banco: upgrade_lotes_modulo.sql). Cada cliente vira um pedido ao atendimento.
// Carrega depois de modules.js, pedidos.js e campaigns-swiss.js.
(function(){
 const page=$('#campaigns');if(!page)return;
 const esc=v=>escapeHTML(v);
 const rpc=(name,body)=>sbRequest('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(body||{})});
 const money=v=>v==null||v===''?'—':Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const fmt=n=>Number(n||0).toLocaleString('pt-BR');

 // ---------- Lotes do módulo aberto ----------
 const LOTE={saldo:[['digimais','digimais_saldo_parcela'],['master','master_saldo']],
  margem:[['consigx','tjba_margem'],['amigoz','amigoz_margem']],
  saque:[['amigoz','amigoz_saque']]};
 const moduleTitle={saldo:'Consulta de saldo',margem:'Consulta de margem',saque:'Saque complementar'};
 // Só vale o módulo aberto pelo menu; vindo do Início (sem módulo), a lista mostra todos os lotes.
 let chosen=null;
 const inModule=()=>currentPage==='campaigns'&&chosen&&LOTE[chosen]&&typeof currentModule!=='undefined'&&currentModule===chosen?chosen:null;
 // Serviços cujos lotes aparecem na lista (todos os do módulo, mesmo sem permissão para criar).
 window.moduleLoteServices=()=>{const m=inModule();return m?LOTE[m].map(([,s])=>s):null;};
 // Módulo aberto pelo menu (para o endereço da página).
 window.chosenModule=()=>chosen&&typeof currentModule!=='undefined'&&currentModule===chosen?chosen:null;
 // Bancos em que a pessoa pode criar um lote neste módulo.
 window.moduleLoteChoices=()=>{
  const id=inModule();if(!id)return null;
  const m=typeof moduleById==='function'?moduleById(id):null;if(!m)return [];
  return LOTE[id].filter(([prov])=>m.provedores.some(p=>p.id===prov&&p.lote)).map(([,s])=>s);
 };
 const h1=page.querySelector('h1'),intro=h1?.nextElementSibling?.tagName==='P'?h1.nextElementSibling:null;
 const introText=intro?.textContent||'';
 function syncTitle(){
  const m=inModule();
  if(h1)h1.textContent=m?'Consulta em lote · '+moduleTitle[m]:'Consulta em lote';
  if(intro)intro.textContent=m==='saldo'?'Lotes do Digi+ (resposta automática) e do Master (atendente, até 250 clientes por lote e por dia).'
   :m==='margem'?'Lotes de margem: ConsigX (convênios da Bahia) e Amigoz.'
   :m==='saque'?'Lotes de saque complementar no Amigoz.':introText;
  // O filtro de tipo só oferece os bancos do módulo.
  const allowed=moduleLoteServices(),select=$('#campaignServiceFilter');
  if(select){
   for(const o of select.options)o.hidden=!!(allowed&&o.value&&!allowed.some(s=>s===o.value||(o.value==='amigoz'&&s.startsWith('amigoz_'))));
   if(select.selectedOptions[0]?.hidden)select.value='';
   const shown=[...select.options].filter(o=>o.value&&!o.hidden).length;select.hidden=shown<2;
  }
  // No formulário de lote Digi+/ConsigX, o tipo de consulta também fica no módulo.
  const kind=$('#serviceSelect');
  if(kind){
   for(const o of kind.options)o.hidden=!!(allowed&&!allowed.includes(o.value));
   for(const g of kind.querySelectorAll('optgroup'))g.hidden=[...g.children].every(o=>o.hidden);
  }
 }

 // ---------- Lotes do Master ----------
 const filter=$('#campaignServiceFilter');
 if(filter&&![...filter.options].some(o=>o.value==='master_saldo'))filter.add(new Option('Master · Saldo','master_saldo'),filter.options[2]||null);
 let lotes=[],cota=null,loadedEpoch=-1,active=null,detailRows=[],detailRequest=0,loading=false;
 const masterAllowed=()=>{const a=moduleLoteServices();return !a||a.includes('master_saldo');};
 const hasMaster=()=>typeof moduleById==='function'&&!!moduleById('saldo')?.provedores.some(p=>p.id==='master'&&(p.lote||p.individual));
 async function refreshLotes(){
  if(!authenticated||currentPage!=='campaigns'||loading||!masterAllowed()||!hasMaster())return;
  loading=true;const epoch=authEpoch;
  try{
   const data=await rpc('pedido_lotes_listar');
   if(epoch!==authEpoch)return;
   lotes=data.lotes||[];cota=data;loadedEpoch=epoch;
   if(typeof renderCampaignList==='function')renderCampaignList();
   if(active)renderDetailHead();
  }catch(error){if(epoch===authEpoch&&error.status===404){lotes=[];loadedEpoch=epoch;}}
  finally{loading=false;}
 }
 window.masterLoteCards=function(groups,{query,phase,service,allowed}){
  if(loadedEpoch!==authEpoch||(allowed&&!allowed.includes('master_saldo'))||(service&&service!=='master_saldo'))return;
  for(const l of lotes){
   const state=l.abertos?'active':'done';
   if((phase&&phase!==state)||(query&&!l.nome.toLowerCase().includes(query)))continue;
   const key='master_saldo:'+state;if(!groups.has(key))groups.set(key,[]);
   const done=l.total-l.abertos,pct=l.total?Math.round(100*done/l.total):0;
   groups.get(key).push(`<button type="button" class="campaign-item ${active===l.id?'selected':''}" data-master-lote="${esc(l.id)}">
    <div class="campaign-card-top"><span>${l.abertos?'Com o atendente':'Respondido'}</span><span>${pct}%</span></div>
    <b>${esc(l.nome)}</b><span class="campaign-service">Master · Saldo</span>
    <progress max="100" value="${pct}" aria-label="Progresso do lote"></progress>
    <small>${fmt(done)} de ${fmt(l.total)} respondidos · ${fmt(l.com_saldo)} com saldo · ${fmt(l.com_falha)} com falha</small></button>`);
  }
 };

 // Detalhe do lote do Master.
 const results={aguardando:['Na fila','neu'],processando:['Em atendimento','run'],concluida:['Saldo encontrado','ok'],
  saldo_indisponivel:['Saldo indisponível','neu'],nao_cliente:['Não é cliente','neu'],ja_vendeu:['Já vendeu','neu'],
  inadimplencia_administrativa:['Inadimplência adm.','err'],inadimplencia_juridica:['Inadimplência jurídica','err'],erro:['Não foi possível consultar','warn']};
 const detail=document.createElement('section');detail.id='masterLoteDetail';detail.className='amigoz-campaign-detail';detail.hidden=true;
 detail.setAttribute('aria-labelledby','masterLoteTitle');
 detail.innerHTML=`<div class="heading amigoz-detail-head"><div><span class="section-kicker">LOTE MASTER · SALDO</span><h2 id="masterLoteTitle"></h2><p id="masterLoteMeta" class="muted"></p></div>
 <div class="campaign-head-actions"><button type="button" id="masterLoteExport">Exportar resultados</button><button type="button" id="masterLoteClose">Fechar</button></div></div>
 <div class="amigoz-detail-progress"><div><strong id="masterLotePct">0% respondido</strong><span id="masterLoteCount" class="muted"></span></div><progress id="masterLoteBar" max="100" value="0" aria-label="Progresso do lote"></progress></div>
 <div class="amigoz-detail-stats" id="masterLoteStats"></div>
 <div class="card tablecard"><div class="tablehead"><div><h2>Clientes do lote</h2><p class="muted">Cada cliente é um pedido ao atendente do Master. O saldo aparece aqui quando ele responde.</p></div></div>
 <div class="scroll"><table><thead><tr><th>Cliente</th><th>Convênio · parcela informada</th><th>Resultado</th><th>Saldo devedor</th><th>Respondido em</th></tr></thead><tbody id="masterLoteRows"></tbody></table></div></div>`;
 ($('#amigozCampaignDetail')||$('#campaignDetail'))?.after(detail);
 function renderDetailHead(){
  const l=lotes.find(x=>x.id===active);if(!l)return;
  const done=l.total-l.abertos,pct=l.total?Math.round(100*done/l.total):0;
  $('#masterLoteTitle').textContent=l.nome;
  $('#masterLoteMeta').textContent='Criado em '+new Date(l.created_at).toLocaleString('pt-BR')+' · '+fmt(l.total)+' clientes';
  $('#masterLotePct').textContent=pct+'% respondido';$('#masterLoteBar').value=pct;
  $('#masterLoteCount').textContent=fmt(done)+' de '+fmt(l.total)+' clientes';
  const stat=(label,v)=>`<div class="campaign-group-stat"><span>${label}</span><strong>${fmt(v)}</strong></div>`;
  $('#masterLoteStats').innerHTML=stat('Com o atendente',l.abertos)+stat('Saldo encontrado',l.com_saldo)+stat('Sem saldo para operar',l.sem_saldo)+stat('Não foi possível consultar',l.com_falha);
 }
 async function loadDetail(){
  const id=active;if(!id)return;const req=++detailRequest,epoch=authEpoch,body=$('#masterLoteRows');
  if(!detailRows.length)body.innerHTML='<tr><td colspan="5" class="empty">Carregando clientes…</td></tr>';
  try{
   const rows=await sbRequest('/rest/v1/pedidos?select=id,nome,cpf,telefone,convenio,valor_parcela,status,resultado,resposta,respondido_em&lote_id=eq.'+encodeURIComponent(id)+'&order=created_at.asc,id.asc&limit=250');
   if(req!==detailRequest||epoch!==authEpoch||id!==active)return;
   detailRows=rows;
   body.innerHTML=rows.map(p=>{const [label,tone]=results[p.status]||[p.status,'neu'],r=p.resultado||{};
    return `<tr><td><strong>${esc(p.nome)}</strong><span class="cell-sub">${esc(formatCpf(p.cpf))}</span></td>
    <td>${esc(p.convenio||'—')}<span class="cell-sub">Parcela ${money(p.valor_parcela)}</span></td>
    <td><span class="pill ${tone}">${esc(label)}</span>${p.resposta?`<span class="cell-sub">Atendente: ${esc(p.resposta)}</span>`:''}</td>
    <td class="amount">${p.status==='concluida'?money(r.saldo_liquidacao):'—'}${r.total_parcelas?`<span class="cell-sub">${esc(r.total_parcelas)} parcelas</span>`:''}</td>
    <td>${p.respondido_em?new Date(p.respondido_em).toLocaleString('pt-BR'):'—'}</td></tr>`;}).join('')
    ||'<tr><td colspan="5" class="empty">Nenhum cliente neste lote.</td></tr>';
  }catch(error){if(req===detailRequest&&epoch===authEpoch)body.innerHTML=`<tr><td colspan="5" class="empty">Não foi possível carregar: ${esc(error.message)}</td></tr>`;}
 }
 function openLote(id){
  activeCampaign=null;if(typeof closeAmigozCampaign==='function')closeAmigozCampaign();
  active=id;detailRows=[];renderCampaigns();detail.hidden=false;renderDetailHead();loadDetail();
  detail.scrollIntoView?.({block:'start'});
 }
 function closeLote(){active=null;detailRows=[];detail.hidden=true;detailRequest++;}
 $('#campaignList').addEventListener('click',e=>{
  const card=e.target.closest('[data-master-lote]');
  if(card){openLote(card.dataset.masterLote);return;}
  if(e.target.closest('[data-campaign],[data-amigoz-campaign]')&&active){closeLote();renderCampaignList();}
 });
 $('#masterLoteClose').onclick=()=>{closeLote();renderCampaignList();};
 $('#masterLoteExport').onclick=async()=>{
  const l=lotes.find(x=>x.id===active);if(!l)return;
  // Antes de baixar: estados, convênios e tabelas que entram como colunas (export-tabelas.js).
  const tables=typeof escolherTabelasExport==='function'?await escolherTabelasExport():[];
  if(tables===null||active!==l.id)return;
  const cell=v=>{const t=String(v??'').replace(/^[=+@\-]/,"'$&");return /[;"\n]/.test(t)?'"'+t.replace(/"/g,'""')+'"':t;};
  const num=v=>v==null||v===''?'':String(v).replace('.',',');
  let lines=[['Nome','CPF','Telefone','Convênio','Parcela informada','Resultado','Saldo devedor','Parcela','Total de parcelas','Resposta do atendente','Respondido em'],
   ...detailRows.map(p=>{const r=p.resultado||{};return [p.nome,formatCpf(p.cpf),p.telefone||'',p.convenio,num(p.valor_parcela),(results[p.status]||[p.status])[0],
    p.status==='concluida'?num(r.saldo_liquidacao):'',num(r.valor_parcela),r.total_parcelas||'',p.resposta||'',p.respondido_em?new Date(p.respondido_em).toLocaleString('pt-BR'):''];})];
  if(tables.length){
   const extra=tabelasExportColunas(tables,detailRows.map(p=>{const r=p.resultado||{};
    return {parcela:r.valor_parcela??p.valor_parcela,saldo:p.status==='concluida'?r.saldo_liquidacao:null};}));
   lines[0]=lines[0].concat(extra.head);extra.rows.forEach((row,i)=>{lines[i+1]=lines[i+1].concat(row);});
  }
  if(typeof higTelefonesExport==='function')lines=await higTelefonesExport(lines,detailRows.map(p=>p.cpf));
  if(active!==l.id)return;
  const url=URL.createObjectURL(new Blob(['﻿'+lines.map(r=>r.map(cell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
  const a=document.createElement('a');a.href=url;a.download='lote-master.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
 };

 // ---------- Novo lote do Master ----------
 const norm=v=>String(v??'').normalize('NFD').replace(/[̀-ͯ]/g,'').trim().toLowerCase().replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');
 const columns={nome:['nome','nome_completo','cliente'],cpf:['cpf'],convenio:['convenio','orgao'],
  valor_parcela:['valor_parcela','parcela','valor_da_parcela','parcela_atual'],telefone:['telefone','celular','fone']};
 const parseMoney=v=>{if(typeof v==='number')return v;let s=String(v??'').replace(/[R$\s]/g,'');if(!s)return null;if(s.includes(','))s=s.replace(/\./g,'').replace(',','.');const n=Number(s);return Number.isFinite(n)?n:null;};
 // Linhas da planilha → clientes válidos e erros por linha (a mesma regra do banco).
 function readRows(matrix){
  const head=(matrix[0]||[]).map(norm),col={};
  for(const [key,names] of Object.entries(columns))col[key]=head.findIndex(h=>names.includes(h));
  const missing=['nome','cpf','convenio','valor_parcela'].filter(k=>col[k]<0);
  if(missing.length)return {itens:[],erros:[{linha:1,mensagem:'Faltam as colunas: '+missing.join(', ')+'.'}]};
  const itens=[],erros=[],seen=new Set();
  matrix.slice(1).forEach((row,i)=>{
   const line=i+2,get=k=>col[k]<0?'':row[col[k]];
   if(row.every(v=>String(v??'').trim()===''))return;
   let cpf=String(get('cpf')??'').replace(/\D/g,'');if(cpf.length&&cpf.length<11)cpf=cpf.padStart(11,'0');
   const nome=String(get('nome')??'').trim(),convenio=String(get('convenio')??'').trim(),parcela=parseMoney(get('valor_parcela'));
   const telefone=String(get('telefone')??'').replace(/\D/g,'');
   const problem=cpf.length!==11?'CPF inválido':seen.has(cpf)?'CPF repetido no lote':!nome?'nome em branco':!convenio?'convênio em branco'
    :!(parcela>0)?'valor da parcela inválido':telefone&&!/^\d{10,13}$/.test(telefone)?'telefone sem DDD':'';
   if(problem){erros.push({linha:line,mensagem:problem});return;}
   seen.add(cpf);itens.push({nome:nome.slice(0,160),cpf,convenio:convenio.slice(0,120),valor_parcela:Math.round(parcela*100)/100,...(telefone?{telefone}:{})});
  });
  return {itens,erros};
 }
 window.masterLoteReadRows=readRows;
 window.openMasterLote=async function(){
  const epoch=authEpoch;
  const dialog=document.createElement('dialog');dialog.className='crm-dialog master-lote-dialog';dialog.setAttribute('aria-labelledby','masterLoteNewTitle');
  dialog.innerHTML=`<header class="heading"><h2 id="masterLoteNewTitle">Nova consulta em lote · Master</h2><button type="button" data-close>Fechar</button></header>
  <form novalidate>
   <p class="muted">Cada cliente vira um pedido ao atendente do Master, que consulta o saldo e devolve aqui. Limite do Master: <strong>até 250 clientes por lote e 250 pedidos por dia</strong> na sua promotora (os individuais também contam).</p>
   <p data-cota class="master-lote-cota" role="status">Conferindo o limite de hoje…</p>
   <label class="field" for="masterLoteNome">Nome do lote</label><input id="masterLoteNome" required maxlength="160" placeholder="Ex.: Governo da Bahia · dezembro">
   <label class="field" for="masterLoteFile">Planilha</label><input id="masterLoteFile" type="file" accept=".csv,.tsv,.xlsx,.xls">
   <small>Colunas: <b>nome</b>, <b>cpf</b>, <b>convenio</b>, <b>valor_parcela</b> e, se tiver, <b>telefone</b>. Uma linha por cliente; CPF como texto.</small>
   <button type="button" data-model class="download-model">↓ Baixar planilha modelo (.csv)</button>
   <div data-preview></div>
   <footer><button type="button" data-close>Cancelar</button><button type="submit" class="primary" disabled>Enviar lote ao Master</button></footer>
   <p data-status role="status"></p>
  </form>`;
  document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove());dialog.showModal();
  const form=dialog.querySelector('form'),submit=form.querySelector('[type=submit]'),status=form.querySelector('[data-status]'),preview=form.querySelector('[data-preview]');
  for(const b of dialog.querySelectorAll('[data-close]'))b.onclick=()=>dialog.close();
  let itens=[],erros=[],restantes=250,reading=0,sending=false;
  const current=()=>dialog.open&&epoch===authEpoch;
  function refresh(){
   const over=itens.length>250?'O lote do Master aceita até 250 clientes. A planilha tem '+fmt(itens.length)+'.'
    :itens.length>restantes?'Hoje restam '+fmt(restantes)+' pedidos ao Master. Reduza a planilha ou envie amanhã.':'';
   preview.innerHTML=(itens.length||erros.length?`<p><strong>${fmt(itens.length)}</strong> clientes válidos${erros.length?` · <strong>${fmt(erros.length)}</strong> linhas com problema`:''}</p>`:'')
    +(erros.length?`<ul class="master-lote-errors">${erros.slice(0,10).map(e=>`<li>Linha ${e.linha}: ${esc(e.mensagem)}</li>`).join('')}</ul>`:'')
    +(over?`<p class="master-lote-warn">${esc(over)}</p>`:'');
   submit.disabled=sending||reading>0||!itens.length||!!erros.length||!!over;
  }
  form.querySelector('[data-model]').onclick=()=>{
   const csv='nome;cpf;convenio;valor_parcela;telefone\r\nMaria da Silva;00000000191;Governo da Bahia;350,00;71999999999\r\n';
   const url=URL.createObjectURL(new Blob(['﻿'+csv],{type:'text/csv;charset=utf-8'}));
   const a=document.createElement('a');a.href=url;a.download='modelo-lote-master.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  form.querySelector('#masterLoteFile').onchange=async e=>{
   const file=e.target.files[0],mine=++reading;itens=[];erros=[];status.textContent='';
   if(!file){reading=0;refresh();return;}
   status.textContent='Lendo a planilha…';refresh();
   try{
    if(file.size>2*1024*1024)throw Error('A planilha passa de 2 MB.');
    const book=XLSX.read(await file.arrayBuffer(),{type:'array'});
    const matrix=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{header:1,raw:true,defval:''});
    if(mine!==reading||!current())return;
    ({itens,erros}=readRows(matrix));status.textContent='';
   }catch(error){if(mine===reading)status.textContent='Não foi possível ler a planilha: '+error.message;}
   finally{if(mine===reading){reading=0;refresh();}}
  };
  form.onsubmit=async e=>{
   e.preventDefault();if(submit.disabled)return;
   const nome=form.querySelector('#masterLoteNome').value.trim();
   if(!nome){status.textContent='Informe o nome do lote.';form.querySelector('#masterLoteNome').focus();return;}
   sending=true;refresh();status.textContent='Enviando '+fmt(itens.length)+' pedidos ao Master…';
   try{
    const r=await rpc('pedido_lote_master',{p_nome:nome,p_itens:itens});
    if(!current())return;
    dialog.close();toast('Lote enviado ao Master · '+fmt(r.total)+' pedidos. Hoje ainda restam '+fmt(r.restantes_hoje)+'.');
    await refreshLotes();openLote(r.lote);
   }catch(error){if(current())status.textContent=error.message;}
   finally{sending=false;if(current())refresh();}
  };
  try{
   const data=await rpc('pedido_lotes_listar');if(!current())return;
   restantes=data.restantes_hoje;
   form.querySelector('[data-cota]').textContent='Hoje: '+fmt(data.usados_hoje)+' de '+fmt(data.limite_dia)+' pedidos ao Master usados · restam '+fmt(restantes)+'.';
  }catch{if(current())form.querySelector('[data-cota]').textContent='';}
  refresh();
 };

 // ---------- Ligações ----------
 const baseNavigate=navigate;
 navigate=function(...args){
  const result=baseNavigate(...args);
  if(!['home','campaigns'].includes(currentPage))chosen=null;
  if(currentPage!=='campaigns'&&active)closeLote();
  syncTitle();refreshLotes();
  return result;
 };
 const baseRenderCampaigns=renderCampaigns;
 renderCampaigns=function(...args){syncTitle();return baseRenderCampaigns(...args);};
 if(typeof openModule==='function'){
  const baseOpen=openModule;
  window.openModule=async function(id,...rest){chosen=id;const r=await baseOpen(id,...rest);syncTitle();return r;};
 }
 // Trocar de módulo na mesma página: a lista e o título acompanham.
 document.addEventListener('click',e=>{if(e.target.closest('.nav-modules button')){if(active)closeLote();setTimeout(()=>{syncTitle();if(currentPage==='campaigns')renderCampaignList();},0);}});
 setInterval(()=>{if(currentPage==='campaigns'&&document.visibilityState!=='hidden'){refreshLotes();if(active)loadDetail();}},15000);
 const baseShowLogin=showLogin;
 showLogin=function(...args){chosen=null;lotes=[];cota=null;loadedEpoch=-1;closeLote();return baseShowLogin(...args);};
 syncTitle();
})();
