// Consulta individual Amigoz (Saque complementar e Margem): as consultas feitas e os resultados ficam
// listados abaixo do formulário, como no saldo e na margem ConsigX. Lê public.amigoz_jobs (individual),
// que já respeita a empresa e o "ver dados dos colegas" pela política de leitura.
(()=>{
 const panel=document.querySelector('.amigoz-consult-card');if(!panel)return;
 const pageSize=20;
 const card=document.createElement('section');card.className='card amigoz-history-card';card.hidden=true;
 card.innerHTML=`<div class="heading"><div><h2 id="amigozHistoryTitle">Consultas</h2><p id="amigozHistoryText">Consultas individuais da mais recente para a mais antiga. Clique em Ver resultado para abrir a resposta.</p></div>
  <button type="button" id="amigozHistoryReload">Atualizar</button></div>
  <div class="table-wrap"><table class="amigoz-history-table"><thead><tr><th>Data</th><th>CPF</th><th>Situação</th><th>Resultado</th><th>Ação</th></tr></thead><tbody id="amigozHistoryRows"></tbody></table></div>
  <div class="actions"><button type="button" id="amigozHistoryMore" hidden>Carregar mais</button></div>
  <p id="amigozHistoryStatus" role="status" class="muted"></p>`;
 panel.after(card);
 let rows=[],mode='',busy=false,generation=0,more=false;
 const esc=v=>escapeHTML(v==null?'':String(v));
 const money=new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'});
 const cpfText=c=>String(c||'').replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/,'$1.$2.$3-$4');
 const modes=()=>$('#amigozMode')?.value==='saque'?['saque']:['margem','ambos'];
 const situations={concluida:['ok','Concluída'],nao_cliente:['muted','Não é cliente'],revisao:['warn','Revisar'],erro:['err','Erro'],processando:['run','Consultando'],aguardando:['wait','Na fila']};
 function summary(r){
  const res=r.resultado||{};
  if(res.situacao==='nao_cliente')return 'Não é cliente da Amigoz';
  const parts=[];
  if(res.saque){
   if(res.saque.status!=='respondido')parts.push(res.saque.mensagem||'Sem resposta do saque');
   else{const offers=(res.saque.dados?.ofertas||[]).filter(o=>o&&!o.erro_informado);
    const best=offers.reduce((m,o)=>Math.max(m,Number(o.valor_saque_disponivel)||0),0);
    parts.push(offers.length?offers.length+(offers.length>1?' ofertas':' oferta')+(best?' · até '+money.format(best):''):'Nenhuma oferta de saque');}
  }
  if(res.margem){
   if(res.margem.status!=='respondido')parts.push(res.margem.mensagem||'Sem resposta da margem');
   else{const d=res.margem.dados||{},v=d.margem_disponivel??d.margemDisponivel??d.margem;parts.push(v!=null&&!isNaN(Number(v))?'Margem '+money.format(Number(v)):'Margem consultada');}
  }
  return parts.join(' · ')||r.message||'';
 }
 function render(){
  $('#amigozHistoryRows').innerHTML=rows.length?rows.map((r,i)=>{
   const state=r.resultado?.situacao==='nao_cliente'?'nao_cliente':r.status,[tone,label]=situations[state]||['muted',state||'—'];
   return `<tr><td>${esc(new Date(r.consultado_em||r.created_at).toLocaleString('pt-BR'))}</td><td>${esc(cpfText(r.cpf))}${r.nome?'<br><small>'+esc(r.nome)+'</small>':''}</td>
   <td><span class="pill ${tone}">${esc(label)}</span></td><td>${esc(summary(r))}</td>
   <td>${r.resultado?`<button type="button" data-amigoz-history="${i}">Ver resultado</button>`:''}</td></tr>`;}).join('')
   :'<tr><td colspan="5" class="muted">Nenhuma consulta ainda. As consultas feitas aqui aparecem nesta lista.</td></tr>';
  $('#amigozHistoryMore').hidden=!more;
 }
 async function load(reset=true){
  if(busy&&!reset)return;
  const mine=++generation,want=modes().join(',');busy=true;
  if(reset){rows=[];mode=want;}
  $('#amigozHistoryStatus').textContent=reset&&!rows.length?'Carregando…':'';
  try{
   const page=await sbRequest('/rest/v1/amigoz_jobs?select=id,cpf,nome,status,message,resultado,created_at,consultado_em,modo&individual=eq.true&modo=in.('+want+')&order=created_at.desc&limit='+(pageSize+1)+'&offset='+rows.length);
   if(mine!==generation)return;
   more=page.length>pageSize;rows=rows.concat(page.slice(0,pageSize));render();$('#amigozHistoryStatus').textContent='';
  }catch(error){if(mine===generation)$('#amigozHistoryStatus').textContent='Não foi possível carregar as consultas: '+(error.message||'erro');}
  finally{if(mine===generation)busy=false;}
 }
 function sync(){
  const show=!panel.hidden&&authenticated;
  const saque=$('#amigozMode')?.value==='saque';
  $('#amigozHistoryTitle').textContent=saque?'Consultas de saque complementar':'Consultas de margem';
  if(card.hidden!==!show)card.hidden=!show;
  if(show&&(mode!==modes().join(',')||!rows.length&&!busy))load(true);
 }
 card.addEventListener('click',e=>{
  const i=e.target.dataset?.amigozHistory;
  if(i!==undefined){const r=rows[Number(i)];if(r&&typeof showAmigozResult==='function'){showAmigozResult({...r.resultado,cpf:cpfText(r.cpf)});$('#amigozConsultStatus').textContent='Resultado da consulta de '+cpfText(r.cpf)+'.';$('#amigozConsultResults').scrollIntoView({behavior:'smooth',block:'start'});}}
 });
 $('#amigozHistoryReload').onclick=()=>load(true);
 $('#amigozHistoryMore').onclick=()=>load(false);
 new MutationObserver(sync).observe(panel,{attributes:true,attributeFilter:['hidden']});
 $('#amigozMode')?.addEventListener('change',sync);
 // Trocar de módulo (saque ↔ margem) muda o modo sem esconder o formulário.
 new MutationObserver(sync).observe($('#home'),{attributes:true,attributeFilter:['class']});
 // Depois de uma consulta nova, a lista se atualiza sozinha.
 let timer=0;
 new MutationObserver(()=>{if(!panel.hidden&&!$('#amigozConsultStatus').textContent.startsWith('Resultado da consulta de')){clearTimeout(timer);timer=setTimeout(()=>load(true),800);}})
  .observe($('#amigozConsultResults'),{childList:true});
 const baseReset=typeof resetPartnerSettings==='function'?resetPartnerSettings:null;
 if(baseReset)resetPartnerSettings=function(...args){generation++;rows=[];mode='';busy=false;$('#amigozHistoryRows').innerHTML='';card.hidden=true;return baseReset(...args);};
 sync();
})();
