// Pedidos atendidos por uma pessoa (docs/plano-diretor.md, seções 3.1 e 3.2; banco: upgrade_atendimento.sql).
// - Consulta de saldo no Master: o formulário do módulo de saldo envia nome, CPF, convênio e parcela.
// - Solicitação de boleto: depois de um saldo encontrado (consulta Digi+ ou pedido Master concluído).
// - "Pedidos ao atendimento" no módulo de saldo: situação, resultado e ações de cada pedido.
// - Tela "Atendimento" (equipe ApoiarCred): fila, assumir e responder.
// Carrega depois de modules.js.
(function(){
 const home=$('#home');if(!home)return;
 const money=v=>v==null||v===''?'—':Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const esc=v=>escapeHTML(v);
 const cpfText=v=>typeof formatCpf==='function'?formatCpf(v):v;
 const day=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'—';
 const phone=v=>String(v||'').replace(/^(\d{2})(\d{4,5})(\d{4})$/,'($1) $2-$3');
 const dateOnly=v=>v?String(v).split('-').reverse().join('/'):'—';
 const linhaText=v=>String(v||'').replace(/(\d{5})(\d{5})(\d{5})(\d{6})(\d{5})(\d{6})(\d)(\d+)/,'$1.$2 $3.$4 $5.$6 $7 $8');
 const rpc=(name,body)=>sbRequest('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(body||{})});
 // Resultados de cada pedido (os mesmos do catálogo dos módulos, com o tom da etiqueta).
 const results={
  saldo:{aguardando:['Na fila','neu'],processando:['Em atendimento','run'],concluida:['Saldo encontrado','ok'],
   saldo_indisponivel:['Saldo indisponível','neu'],nao_cliente:['Não é cliente','neu'],ja_vendeu:['Já vendeu','neu'],
   inadimplencia_administrativa:['Inadimplência adm.','err'],inadimplencia_juridica:['Inadimplência jurídica','err'],erro:['Não foi possível consultar','warn']},
  boleto:{aguardando:['Na fila','neu'],solicitado:['Em atendimento','run'],emitido:['Boleto emitido','ok'],
   recusado:['Recusado pelo banco','err'],erro:['Não foi possível emitir','warn'],vencido:['Vencido','neu']}
 };
 const pill=p=>{const [label,tone]=results[p.modulo]?.[p.status]||[p.status,'neu'];return `<span class="pill ${tone}">${esc(label)}</span>`;};
 const bankName=id=>({digimais:'Digi+',master:'Master'})[id]||id;
 const kind=p=>p.modulo==='boleto'?'Boleto · '+bankName(p.provedor):'Saldo · '+bankName(p.provedor);
 const open=p=>['aguardando','processando','solicitado'].includes(p.status);
 const access=()=>typeof currentAccess==='object'&&currentAccess?currentAccess:null;
 const isAdmin=()=>authenticated&&access()?.role==='admin'&&access()?.active;
 const can=key=>authenticated&&(isAdmin()||Boolean(access()?.active&&access()?.tenant?.permissions?.includes(key)));

 // ---------- Pedidos do usuário ----------
 let pedidos=[],loaded=false,loading=false,epoch=-1,lastStatus=new Map();
 const byConsulta=new Map(),byPedido=new Map();
 function index(){
  byConsulta.clear();byPedido.clear();
  for(const p of pedidos){
   if(p.modulo!=='boleto'||!['aguardando','solicitado','emitido'].includes(p.status))continue;
   if(p.origem_consulta)byConsulta.set(p.origem_consulta,p);
   if(p.origem_pedido)byPedido.set(p.origem_pedido,p);
  }
 }
 async function loadPedidos(force){
  if(!authenticated||loading)return;
  if(epoch!==authEpoch){pedidos=[];loaded=false;lastStatus.clear();epoch=authEpoch;}
  if(!force&&loaded&&!visible())return;
  loading=true;const at=authEpoch;
  try{
   const rows=await sbRequest('/rest/v1/pedidos?select=*&order=created_at.desc&limit=200');
   if(at!==authEpoch)return;
   const answered=loaded?rows.filter(p=>!open(p)&&open({status:lastStatus.get(p.id)||''})):[];
   pedidos=rows;loaded=true;index();
   lastStatus=new Map(rows.map(p=>[p.id,p.status]));
   if(answered.length)toast(answered.length===1?`Pedido respondido: ${kind(answered[0])} de ${answered[0].nome}.`:`${answered.length} pedidos foram respondidos.`);
   if(typeof render==='function'&&['home','campaigns'].includes(currentPage))render();
  }catch(error){
   if(at===authEpoch&&error.status===404){loaded=true;pedidos=[];}
  }finally{loading=false;}
 }
 const visible=()=>authenticated&&document.visibilityState!=='hidden'&&['home','campaigns'].includes(currentPage);

 function resultCell(p){
  const r=p.resultado||{},parts=[];
  if(p.modulo==='saldo'&&p.status==='concluida')parts.push(`<strong>${money(r.saldo_liquidacao)}</strong><span class="cell-sub">Parcela ${money(r.valor_parcela)}${r.total_parcelas?' · '+esc(r.total_parcelas)+' parcelas':''}</span>`);
  else if(p.modulo==='boleto'&&p.status==='emitido')parts.push(`<code class="boleto-linha">${esc(linhaText(r.linha_digitavel))}</code><span class="cell-sub">${money(r.valor)} · vence em ${esc(dateOnly(r.vencimento))}</span>`);
  else if(open(p))parts.push(`<span class="cell-sub">${p.modulo==='saldo'?'Convênio '+esc(p.convenio||'—')+' · parcela '+money(p.valor_parcela):'Saldo de referência '+money(p.saldo_referencia)}</span>`);
  if(p.resposta)parts.push(`<span class="cell-sub">Atendente: ${esc(p.resposta)}</span>`);
  return parts.join('')||'—';
 }
 // Pedidos de saldo no Master entram na mesma lista das consultas do módulo de saldo, como linhas.
 const saldoModule=()=>currentPage==='home'&&home.classList.contains('module-saldo');
 function masterRow(p){
  const r=p.resultado||{},done=p.status==='concluida';
  return {id:'pedido:'+p.id,_pedido:p,servico:'master_saldo',lote_id:null,nome:p.nome,cpf:cpfText(p.cpf),telefone:p.telefone,
   created_at:p.created_at,date:p.respondido_em||p.created_at,consultado_em:p.respondido_em,
   status:statusNames[p.status]||p.status,progress:open(p)?(p.status==='processando'?50:0):100,convenio_nome:p.convenio,
   saldo:done&&r.saldo_liquidacao!=null?Number(r.saldo_liquidacao):null,
   valorParcela:done&&r.valor_parcela!=null?Number(r.valor_parcela):(p.valor_parcela==null?null:Number(p.valor_parcela)),
   parcelas:done?r.total_parcelas??null:null,
   message:[open(p)?'Atendimento manual':'',p.resposta?'Atendente: '+p.resposta:''].filter(Boolean).join(' · ')};
 }
 const baseIndividual=individualRecords;
 individualRecords=function(...args){
  const rows=baseIndividual(...args);
  if(!saldoModule()||selectedService()!=='digimais_saldo_parcela')return rows;
  const master=pedidos.filter(p=>p.modulo==='saldo'&&p.provedor==='master'&&!p.lote_id).map(masterRow);
  if(!master.length)return rows;
  // Ordem de solicitação: o pedido mais recente primeiro, consultas Digi+ e pedidos Master juntos.
  return rows.concat(master).sort((a,b)=>String(b.created_at||b.date).localeCompare(String(a.created_at||a.date)));
 };

 // Consultas Digi+: botão de boleto e situação do boleto na própria linha do resultado.
 const isDigiSaldo=r=>(r.servico||'digimais_saldo_parcela')==='digimais_saldo_parcela'&&r.status==='Concluída'&&Number(r.saldo)>0;
 // Situação do boleto no lugar do botão: na fila/em atendimento, emitido (copiar linha) ou o botão de pedir.
 function boletoParts(b,request,primary,more){
  if(b){
   const [label,tone]=results.boleto[b.status]||[b.status,'neu'];
   if(b.status==='emitido'){
    primary.push(`<button type="button" class="primary" data-boleto-copy="${esc(b.id)}" title="${esc(linhaText(b.resultado?.linha_digitavel))}">Copiar linha digitável</button>`);
    if(b.resultado?.link)more.push(`<a class="button" href="${esc(b.resultado.link)}" target="_blank" rel="noopener noreferrer">Abrir boleto</a>`);
   }else primary.push(`<span class="pill ${tone} action-state">Boleto: ${esc(label)}</span>`);
   if(b.status==='aguardando')more.push(`<button type="button" data-pedido-cancel="${esc(b.id)}">Cancelar pedido de boleto</button>`);
   return;
  }
  if(request&&can('boleto.solicitar'))primary.push(request);
 }
 window.boletoRowActions=function(r,primary,more){
  if((r.servico||'digimais_saldo_parcela')!=='digimais_saldo_parcela')return;
  boletoParts(byConsulta.get(r.id),isDigiSaldo(r)?`<button type="button" class="primary" data-boleto-consulta="${esc(r.id)}">Solicitar boleto</button>`:'',primary,more);
 };
 window.pedidoRowActions=function(r,primary,more){
  const p=r._pedido;
  if(p.status==='concluida')boletoParts(byPedido.get(p.id),`<button type="button" class="primary" data-boleto-pedido="${esc(p.id)}">Solicitar boleto</button>`,primary,more);
  if(p.status==='aguardando')primary.push(`<button type="button" data-pedido-cancel="${esc(p.id)}">Cancelar pedido</button>`);
 };
 window.boletoAction=r=>{const primary=[],more=[];boletoRowActions(r,primary,more);return primary.concat(more).join('');};
 window.boletoBadge=()=>'';

 // Diálogo de confirmação do boleto.
 function boletoDialog(origem){
  const dialog=document.createElement('dialog');dialog.className='boleto-dialog';dialog.setAttribute('aria-labelledby','boletoDialogTitle');
  dialog.innerHTML=`<form method="dialog"><h2 id="boletoDialogTitle">Solicitar boleto de quitação</h2>
  <p class="muted">O pedido vai para um atendente, que emite o boleto no ${esc(bankName(origem.banco))} e devolve aqui a linha digitável.</p>
  <dl class="boleto-resumo"><div><dt>Cliente</dt><dd>${esc(origem.nome)}</dd></div><div><dt>CPF</dt><dd>${esc(cpfText(origem.cpf))}</dd></div>
  <div><dt>Banco</dt><dd>${esc(bankName(origem.banco))}</dd></div><div><dt>Saldo devedor</dt><dd>${money(origem.saldo)}</dd></div>
  ${origem.parcela!=null?`<div><dt>Parcela</dt><dd>${money(origem.parcela)}</dd></div>`:''}</dl>
  <label class="field" for="boletoObservacao">Observação para o atendente <small>(opcional)</small></label><textarea id="boletoObservacao" maxlength="500" rows="2"></textarea>
  <p class="boleto-status" role="status"></p>
  <div class="actions"><button type="submit" value="cancel">Voltar</button><button type="button" class="primary" data-confirm>Solicitar boleto</button></div></form>`;
  document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove());
  const status=dialog.querySelector('.boleto-status'),confirm=dialog.querySelector('[data-confirm]');
  confirm.onclick=async()=>{
   confirm.disabled=true;status.textContent='Enviando pedido…';
   try{
    await rpc('pedido_boleto',{...(origem.consulta?{p_consulta:origem.consulta}:{p_pedido:origem.pedido}),p_observacao:dialog.querySelector('textarea').value.trim()||null});
    dialog.close();toast('Boleto solicitado. A linha digitável aparece na coluna Ação quando for emitido.');
    await loadPedidos(true);
   }catch(error){status.textContent=error.message||'Não foi possível solicitar o boleto.';confirm.disabled=false;}
  };
  if(typeof dialog.showModal==='function')dialog.showModal();else dialog.open=true;
  dialog.querySelector('textarea').focus();
  return dialog;
 }
 window.boletoDialog=boletoDialog;
 document.addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t)return;
  if(t.dataset.boletoConsulta){
   const r=records.find(x=>x.id===t.dataset.boletoConsulta);if(!r)return;
   boletoDialog({consulta:r.id,banco:'digimais',nome:r.nome,cpf:String(r.cpf).replace(/\D/g,''),saldo:r.saldo,parcela:r.valorParcela});
  }else if(t.dataset.boletoPedido){
   const p=pedidos.find(x=>x.id===t.dataset.boletoPedido);if(!p)return;
   boletoDialog({pedido:p.id,banco:p.provedor,nome:p.nome,cpf:p.cpf,saldo:p.resultado?.saldo_liquidacao,parcela:p.resultado?.valor_parcela??p.valor_parcela});
  }else if(t.dataset.pedidoCancel){
   const ok=typeof askConfirm==='function'?await askConfirm('O pedido ainda não foi pego por um atendente.',{title:'Cancelar pedido?',confirmLabel:'Cancelar pedido',danger:true}):confirm('Cancelar este pedido?');
   if(!ok)return;
   t.disabled=true;
   try{await rpc('pedido_cancelar',{p_id:t.dataset.pedidoCancel});toast('Pedido cancelado.');await loadPedidos(true);}
   catch(error){toast(error.message||'Não foi possível cancelar.');t.disabled=false;}
  }else if(t.dataset.boletoCopy){
   const p=pedidos.find(x=>x.id===t.dataset.boletoCopy);if(!p?.resultado?.linha_digitavel)return;
   try{await navigator.clipboard.writeText(p.resultado.linha_digitavel);toast('Linha digitável copiada.');}
   catch{toast('Não foi possível copiar. Selecione a linha digitável e copie manualmente.');}
  }
 });

 // Formulário do Master.
 const parseMoney=v=>{let s=String(v||'').replace(/[R$\s]/g,'');if(s.includes(','))s=s.replace(/\./g,'').replace(',','.');const n=Number(s);return Number.isFinite(n)?n:NaN;};
 const form=$('#masterRequest');
 if(form){
  const list=$('#masterConvenios');
  const fill=()=>{
   const names=new Set(['INSS','SIAPE','Governo do Estado','Prefeitura','Forças Armadas']);
   for(const o of $('#convenioSelect')?.options||[])names.add(o.textContent.split(' — ').pop());
   list.innerHTML=[...names].map(n=>`<option value="${esc(n)}"></option>`).join('');
  };
  fill();
  $('#masterCpf').addEventListener('blur',e=>{const d=e.target.value.replace(/\D/g,'');if(d.length===11)e.target.value=cpfText(d);});
  form.onsubmit=async e=>{
   e.preventDefault();
   const status=$('#masterStatus'),button=form.querySelector('button[type="submit"]'),data=Object.fromEntries(new FormData(form));
   const valor=parseMoney(data.valor_parcela),cpf=String(data.cpf||'').replace(/\D/g,'');
   const problem=!String(data.nome||'').trim()?'Informe o nome do cliente.':cpf.length!==11?'Informe o CPF com 11 dígitos.'
    :!String(data.convenio||'').trim()?'Informe o convênio do servidor.':!(valor>0)?'Informe o valor da parcela.':'';
   if(problem){status.textContent=problem;return;}
   button.disabled=true;status.textContent='Enviando pedido…';
   try{
    await rpc('pedido_saldo_master',{p_nome:data.nome.trim(),p_cpf:cpf,p_convenio:data.convenio.trim(),p_valor_parcela:Math.round(valor*100)/100,
     p_telefone:String(data.telefone||'').replace(/\D/g,'')||null,p_observacao:String(data.observacao||'').trim()||null});
    form.reset();status.textContent='Pedido enviado. Ele aparece no topo da lista de resultados.';
    toast('Pedido enviado ao atendimento do Master.');
    await loadPedidos(true);
   }catch(error){status.textContent=error.message||'Não foi possível enviar o pedido.';}
   finally{button.disabled=false;}
  };
 }

 // ---------- Atendimento (equipe ApoiarCred) ----------
 const nav=document.querySelector('aside nav');
 const navButton=document.createElement('button');navButton.type='button';navButton.dataset.page='atendimento';
 navButton.title='Atendimento';navButton.setAttribute('aria-label','Atendimento');navButton.hidden=true;
 navButton.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 13a8 8 0 0 1 16 0M4 13v4a2 2 0 0 0 2 2h1v-6H4zM20 13v4a2 2 0 0 1-2 2h-1v-6h3z"/></svg><span>Atendimento</span><b class="nav-badge" hidden></b>';
 navButton.onclick=()=>navigate('atendimento');
 const settingsButton=nav?.querySelector('button[data-page="settings"]');
 if(settingsButton)settingsButton.before(navButton);else nav?.append(navButton);
 const badge=navButton.querySelector('.nav-badge');

 const page=document.createElement('section');page.id='atendimento';page.className='hide';page.setAttribute('aria-labelledby','atendimentoTitle');
 page.innerHTML=`<header class="page-head"><div><h1 id="atendimentoTitle">Atendimento</h1><p>Pedidos de saldo no Master e de boleto. Pegue o próximo da fila, consulte no banco e lance o resultado.</p></div>
 <div class="page-actions"><div class="segmented" role="group" aria-label="Pedidos"><button type="button" data-at-view="abertos" aria-pressed="true">Abertos <b id="atendimentoAbertos">0</b></button><button type="button" data-at-view="respondidos" aria-pressed="false">Respondidos (30 dias)</button></div><button type="button" data-at-refresh>Atualizar</button></div></header>
 <p id="atendimentoStatus" class="muted" role="status"></p><div id="atendimentoLista" class="atendimento-lista"></div>`;
 $('#settings')?.before(page);
 let view='abertos',fila=[],busyAt=false,filaLoaded=false;
 const finals={saldo:['concluida','saldo_indisponivel','nao_cliente','ja_vendeu','inadimplencia_administrativa','inadimplencia_juridica','erro'],
  boleto:['emitido','recusado','erro']};
 function waited(v){const m=Math.max(0,Math.round((Date.now()-new Date(v))/60000));return m<60?m+' min':m<1440?Math.floor(m/60)+' h '+(m%60)+' min':Math.floor(m/1440)+' dia(s)';}
 function answerForm(p){
  const opts=finals[p.modulo].map(c=>`<option value="${c}">${esc(results[p.modulo][c][0])}</option>`).join('');
  const fields=p.modulo==='saldo'
   ?`<div class="three"><div><label class="field">Saldo devedor (R$)<input name="saldo_liquidacao" inputmode="decimal" placeholder="0,00"></label></div>
    <div><label class="field">Valor da parcela (R$)<input name="valor_parcela" inputmode="decimal" value="${p.valor_parcela==null?'':esc(Number(p.valor_parcela).toFixed(2).replace('.',','))}"></label></div>
    <div><label class="field">Total de parcelas<input name="total_parcelas" inputmode="numeric" maxlength="3"></label></div></div>`
   :`<label class="field">Linha digitável<input name="linha_digitavel" inputmode="numeric" maxlength="60" placeholder="00000.00000 00000.000000 00000.000000 0 00000000000000"></label>
    <div class="three"><div><label class="field">Valor do boleto (R$)<input name="valor" inputmode="decimal" value="${p.saldo_referencia==null?'':esc(Number(p.saldo_referencia).toFixed(2).replace('.',','))}"></label></div>
    <div><label class="field">Vencimento<input name="vencimento" type="date"></label></div>
    <div><label class="field">Link do PDF <small>(opcional)</small><input name="link" type="url" placeholder="https://"></label></div></div>`;
  return `<form class="atendimento-resposta" data-at-answer="${esc(p.id)}"><label class="field">Resultado<select name="status">${opts}</select></label>${fields}
   <label class="field">Mensagem para quem pediu <small>(opcional)</small><textarea name="resposta" maxlength="1000" rows="2"></textarea></label>
   <div class="actions"><button type="submit" class="primary">Enviar resposta</button><span class="muted" role="status"></span></div></form>`;
 }
 function renderFila(){
  const list=$('#atendimentoLista'),abertos=fila.filter(open);
  if(view==='abertos')$('#atendimentoAbertos').textContent=abertos.length;
  const rows=view==='abertos'?abertos:fila;
  list.innerHTML=rows.map(p=>`<article class="card atendimento-item" data-at-item="${esc(p.id)}">
   <header><div><span class="section-kicker">${esc(kind(p))}</span><h2>${esc(p.nome)} <small>${esc(cpfText(p.cpf))}</small></h2></div>${pill(p)}</header>
   <dl class="atendimento-dados">
    <div><dt>Empresa</dt><dd>${esc(p.empresa||'—')}</dd></div><div><dt>Pedido por</dt><dd>${esc(p.solicitante||'—')}</dd></div>
    <div><dt>Recebido</dt><dd>${esc(day(p.created_at))}${open(p)?' · há '+esc(waited(p.created_at)):''}</dd></div>
    ${p.telefone?`<div><dt>Telefone</dt><dd>${esc(phone(p.telefone))}</dd></div>`:''}
    ${p.convenio?`<div><dt>Convênio</dt><dd>${esc(p.convenio)}</dd></div>`:''}
    ${p.valor_parcela!=null?`<div><dt>Parcela informada</dt><dd>${money(p.valor_parcela)}</dd></div>`:''}
    ${p.saldo_referencia!=null?`<div><dt>Saldo da consulta</dt><dd>${money(p.saldo_referencia)}</dd></div>`:''}
    ${p.atendente?`<div><dt>Atendente</dt><dd>${esc(p.atendente)}</dd></div>`:''}
   </dl>
   ${p.observacao?`<p class="atendimento-obs"><b>Observação:</b> ${esc(p.observacao)}</p>`:''}
   ${open(p)?(p.status==='aguardando'?`<div class="actions"><button type="button" class="primary" data-at-take="${esc(p.id)}">Assumir pedido</button></div>`:answerForm(p))
    :`<div class="atendimento-final">${resultCell(p)}</div>`}
  </article>`).join('')||`<div class="sw-empty"><b>${view==='abertos'?'Nenhum pedido esperando':'Nenhum pedido respondido nos últimos 30 dias'}</b>${view==='abertos'?'Os pedidos novos aparecem aqui.':''}</div>`;
 }
 async function loadFila(){
  if(!isAdmin()||busyAt)return;
  busyAt=true;const at=authEpoch;
  try{
   const data=await rpc('atendimento_listar',{p_abertos:view==='abertos'});
   if(at!==authEpoch)return;
   fila=Array.isArray(data)?data:[];filaLoaded=true;
   if(view==='abertos')setBadge(fila.filter(open).length);
   $('#atendimentoStatus').textContent='';
   if(currentPage==='atendimento')renderFila();
  }catch(error){if(at===authEpoch)$('#atendimentoStatus').textContent=error.status===404?'Atualize o banco de dados para usar o atendimento.':(error.message||'Não foi possível carregar a fila.');}
  finally{busyAt=false;}
 }
 function setBadge(n){badge.hidden=!n;badge.textContent=n>99?'99+':String(n);navButton.setAttribute('aria-label',n?`Atendimento, ${n} pedido(s) esperando`:'Atendimento');}
 page.addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t)return;
  if(t.dataset.atView){view=t.dataset.atView;for(const b of page.querySelectorAll('[data-at-view]'))b.setAttribute('aria-pressed',String(b===t));fila=[];renderFila();loadFila();}
  else if(t.matches('[data-at-refresh]'))loadFila();
  else if(t.dataset.atTake){
   t.disabled=true;
   try{await rpc('atendimento_assumir',{p_id:t.dataset.atTake});await loadFila();}
   catch(error){$('#atendimentoStatus').textContent=error.message||'Não foi possível assumir o pedido.';t.disabled=false;}
  }
 });
 page.addEventListener('submit',async e=>{
  const f=e.target.closest('[data-at-answer]');if(!f)return;
  e.preventDefault();
  const data=Object.fromEntries(new FormData(f)),status=f.querySelector('[role="status"]'),button=f.querySelector('button[type="submit"]');
  const num=v=>v===''||v==null?null:parseMoney(v);
  const resultado={};
  for(const k of ['saldo_liquidacao','valor_parcela','valor'])if(k in data&&num(data[k])!=null&&!Number.isNaN(num(data[k])))resultado[k]=num(data[k]);
  if(data.total_parcelas)resultado.total_parcelas=Number(data.total_parcelas);
  for(const k of ['linha_digitavel','vencimento','link'])if(data[k])resultado[k]=data[k].trim();
  button.disabled=true;status.textContent='Enviando…';
  try{
   await rpc('atendimento_responder',{p_id:f.dataset.atAnswer,p_status:data.status,p_resultado:resultado,p_resposta:data.resposta?.trim()||null});
   toast('Resposta enviada.');await loadFila();
  }catch(error){status.textContent=error.message||'Não foi possível responder.';button.disabled=false;}
 });

 // ---------- Navegação, acesso e atualização ----------
 const baseNavigate=navigate;
 navigate=function(target,...rest){
  const result=baseNavigate(target,...rest);
  const on=target==='atendimento';
  page.classList.toggle('hide',!on);navButton.classList.toggle('active',on);
  if(on){$('#pageBreadcrumb').textContent='Atendimento';renderFila();loadFila();}
  if(['home','campaigns'].includes(target))loadPedidos();
  return result;
 };
 const baseAccess=applyAccessUi;
 applyAccessUi=function(...args){
  const result=baseAccess(...args);
  navButton.hidden=!isAdmin();
  if(!isAdmin()&&currentPage==='atendimento')navigate('dashboard');
  if(authenticated&&!loaded)loadPedidos(true);
  if(isAdmin()&&!filaLoaded)loadFila();
  return result;
 };
 setInterval(()=>{
  if(document.visibilityState==='hidden'||!authenticated)return;
  if(visible())loadPedidos(true);
  if(isAdmin())loadFila();
 },30000);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='hidden'&&visible())loadPedidos(true);});
 window.pedidosRefresh=()=>loadPedidos(true);
 window.atendimentoRefresh=loadFila;
 window.pedidosLista=()=>pedidos;
})();
