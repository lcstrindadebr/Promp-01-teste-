// Configurações › Créditos (docs/plano-diretor.md, Fase 9 · cobrança; upgrade_saldo_recarga.sql).
// A empresa tem um saldo em reais, recarregado por Pix de qualquer valor (pop-up de recarga.js). Boletos e
// consultas descontam do saldo pelo preço da empresa; créditos de bônus (por banco) são usados antes.
// O que foi pago volta sozinho quando o boleto é recusado, dá erro, é cancelado, ou a consulta vem sem dados.
(function(){
 const panel=$('#settings-creditos');if(!panel)return;
 const esc=v=>escapeHTML(v==null?'':String(v));
 const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const when=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'—';
 const BANCO={digimais:'Digi+',master:'Master',higienizacao:'Higienização',saldo:'Saldo (R$)'};
 const UNID=(p,n)=>p==='higienizacao'?(Math.abs(n)===1?'consulta':'consultas'):(Math.abs(n)===1?'boleto':'boletos');
 const ORDEM={digimais:1,master:2,higienizacao:3};
 const ITEM={digimais:'Boleto Digi+',master:'Boleto Master',higienizacao:'Higienização (por CPF)'};
 const TIPO={compra:'Compra por Pix',bonus:'Bônus',ajuste:'Ajuste',boleto:'Boleto pedido',consulta:'Higienização',estorno:'Devolvido',
  compra_estornada:'Pix estornado',reserva:'Saldo retido',recarga:'Recarga por Pix',recarga_estornada:'Recarga estornada'};
 const COMPRA={pendente:['warn','Aguardando pagamento'],pago:['ok','Pago'],expirado:['','Vencido'],cancelado:['','Cancelado'],estornado:['err','Estornado'],
  falhou:['err','Não gerado'],divergente:['err','Divergente']};
 const canSee=()=>Boolean(authenticated&&currentAccess?.active&&currentAccess.tenant);
 let state=null;
 panel.innerHTML=`<section class="card cred-card"><div class="heading"><div><span class="section-kicker">EMPRESA · SALDO</span><h2>Saldo da empresa</h2>
<p>Recarregue por Pix o valor que quiser. Para pedir um boleto é preciso ter saldo. No Master, o valor só fica retido quando o pedido entra em atendimento e só é descontado quando o boleto é emitido; no Digi+, fica retido ao pedir. Boleto recusado, com erro ou cancelado libera o valor retido. Cada CPF higienizado desconta do saldo; consulta sem resultado devolve o valor.</p></div>
<span id="credSituacao" class="pill">Carregando…</span></div>
<div class="cred-saldo"><div><span class="muted">Saldo disponível</span><strong id="credSaldo">—</strong><small id="credRetido" class="muted" hidden></small></div>
<button type="button" class="primary" id="credRecarga">Fazer recarga</button></div>
<div id="credCarteiras" class="cred-wallets" aria-live="polite"></div></section>
<section class="card cred-card"><div class="heading"><div><span class="section-kicker">PIX</span><h2>Recargas</h2><p>O valor entra no saldo assim que o Asaas confirma o pagamento.</p></div>
<button type="button" id="credRecarregar">Atualizar</button></div><div id="credCompras"></div></section>
<section class="card cred-card"><div class="heading"><div><span class="section-kicker">EXTRATO</span><h2>Movimentos</h2><p>Últimos 100 movimentos do saldo e dos créditos de bônus.</p></div></div>
<div class="scroll"><table class="cred-table"><thead><tr><th>Data</th><th>Carteira</th><th>Movimento</th><th>Valor</th><th>Saldo</th></tr></thead><tbody id="credExtrato"></tbody></table></div></section>`;

 const qtd=(provedor,n)=>provedor==='saldo'?money(n/100):Number(n).toLocaleString('pt-BR');
 function desenhar(){
  const s=state;if(!s){$('#credCarteiras').innerHTML='';$('#credSaldo').textContent='—';return;}
  const pill=$('#credSituacao');pill.textContent=s.pode_recarregar?'Empresa cobrada':'Sem cobrança';pill.className='pill '+(s.pode_recarregar?'':'ok');
  const saldo=Number(s.saldo_reais||0);
  $('#credSaldo').textContent=money(saldo);$('#credSaldo').classList.toggle('cred-negativo',saldo<0);
  const retido=Number(s.saldo_retido||0);$('#credRetido').hidden=!(retido>0);
  $('#credRetido').textContent=`+ ${money(retido)} retido em boletos em atendimento`;
  $('#credRecarga').hidden=!s.pode_recarregar;
  const carteiras=[...(s.carteiras||[])].sort((a,b)=>(ORDEM[a.provedor]||9)-(ORDEM[b.provedor]||9));
  $('#credCarteiras').innerHTML=(s.pode_recarregar?carteiras.map(c=>`<article class="cred-wallet"><span class="cred-wallet-banco">${esc(ITEM[c.provedor]||c.provedor)}</span>
<strong>${money(c.preco)}</strong><span>por ${UNID(c.provedor,1)}</span>${c.saldo>0?`<small class="muted">+ ${Number(c.saldo).toLocaleString('pt-BR')} ${UNID(c.provedor,c.saldo)} de bônus</small>`:''}</article>`).join(''):'')
   +(s.pode_recarregar?'':'<p class="cred-free muted">Sua empresa não é cobrada no momento: boletos e consultas não usam saldo.</p>');
  const p=s.pagamentos||[];
  $('#credCompras').innerHTML=p.length?`<ul class="cred-list">${p.map(g=>{const [tom,txt]=COMPRA[g.status]||['',g.status];
   const titulo=g.provedor==='saldo'?'Recarga de saldo':`${esc(g.quantidade)} ${UNID(g.provedor,g.quantidade)} ${esc(BANCO[g.provedor])}`;
   return `<li><div><strong>${titulo}</strong> · ${money(g.valor)}<br><small class="muted">${when(g.criado_em)}${g.pago_em?' · pago '+when(g.pago_em):''}</small></div>
<div class="actions"><span class="pill ${tom}">${esc(txt)}</span>${g.status==='pendente'?`<button type="button" data-cred-ver="${esc(g.id)}">Ver Pix</button>`:''}</div></li>`;}).join('')}</ul>`:'<p class="muted">Nenhuma recarga ainda.</p>';
  const m=s.movimentos||[];
  $('#credExtrato').innerHTML=m.map(x=>`<tr><td>${when(x.criado_em)}</td><td>${esc(BANCO[x.provedor])}</td><td>${esc(TIPO[x.tipo]||x.tipo)}<span class="cell-sub muted">${esc(x.descricao||'')}</span></td>
<td class="${x.quantidade>0?'cred-mais':'cred-menos'}">${x.quantidade>0?'+':''}${esc(qtd(x.provedor,x.quantidade))}</td><td>${esc(qtd(x.provedor,x.saldo_apos))}</td></tr>`).join('')||'<tr><td colspan="5" class="empty">Nenhum movimento ainda.</td></tr>';
 }
 async function carregar(){
  if(!canSee()||panel.hidden)return;
  const e=authEpoch;
  try{const r=await sbRequest('/rest/v1/rpc/creditos_resumo',{method:'POST',body:'{}'});if(e!==authEpoch)return;state=r;desenhar();}
  catch(error){if(e===authEpoch)$('#credSituacao').textContent='Não foi possível carregar';toast('Saldo: '+error.message);}
 }
 window.creditosRecarregar=carregar;
 $('#credRecarga').onclick=()=>window.recarga?.abrir();
 $('#credRecarregar').onclick=carregar;
 $('#credCompras').onclick=async e=>{const b=e.target.closest('[data-cred-ver]');if(!b)return;b.disabled=true;
  try{await refreshSession();
   const r=await fetch('/api/admin/creditos/verificar',{method:'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({pagamento_id:b.dataset.credVer}),signal:AbortSignal.timeout(60000)});
   const v=await r.json().catch(()=>({}));if(!r.ok)throw Error(v.error?.message||'A VPS não respondeu. Atualize a VPS.');
   const g=v.data;if(g.status==='pendente')window.recarga?.mostrarPix(g);else{toast(COMPRA[g.status]?.[1]||g.status);carregar();window.recarga?.atualizar();}}
  catch(error){toast(error.message);}finally{b.disabled=false;}};
 const baseSwitch=switchSettings;
 switchSettings=function(id,...rest){const r=baseSwitch(id,...rest);if(id==='creditos')carregar();return r;};
 const baseAccess=applyAccessUi;
 applyAccessUi=function(...args){
  const r=baseAccess.apply(this,args);
  const tab=$('#settings-tab-creditos');if(tab)tab.hidden=!canSee();
  if(!canSee()&&!panel.hidden)switchSettings('account');
  return r;
 };
 const baseLogin=showLogin;
 showLogin=function(...args){state=null;desenhar();return baseLogin(...args);};
})();
