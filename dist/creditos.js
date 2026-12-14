// Configurações › Créditos (docs/plano-diretor.md, Fase 9 · MVP de cobrança).
// Três carteiras por empresa: boletos Digi+ e Master (um crédito = um boleto) e Higienização (um crédito = uma consulta por CPF). Todos da empresa
// veem o saldo e o extrato; só o administrador compra, por Pix (Asaas, pela VPS). O crédito volta sozinho
// quando o boleto é recusado, dá erro ou o pedido é cancelado na fila.
(function(){
 const panel=$('#settings-creditos');if(!panel)return;
 const esc=v=>escapeHTML(v==null?'':String(v));
 const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const when=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'—';
 const BANCO={digimais:'Digi+',master:'Master',higienizacao:'Higienização'};
 const UNID=(p,n)=>p==='higienizacao'?(Math.abs(n)===1?'consulta':'consultas'):(Math.abs(n)===1?'boleto':'boletos');
 const MAX=p=>p==='higienizacao'?50000:500;
 const ORDEM={digimais:1,master:2,higienizacao:3};
 const TIPO={compra:'Compra por Pix',bonus:'Bônus',ajuste:'Ajuste',boleto:'Boleto pedido',consulta:'Higienização',estorno:'Crédito devolvido',compra_estornada:'Pix estornado'};
 const COMPRA={pendente:['warn','Aguardando pagamento'],pago:['ok','Pago'],expirado:['','Vencido'],cancelado:['','Cancelado'],estornado:['err','Estornado'],falhou:['err','Não gerado']};
 const canSee=()=>Boolean(authenticated&&currentAccess?.active&&currentAccess.tenant);
 let state=null,epoch=-1,poll=null,aberto=null;
 panel.innerHTML=`<section class="card cred-card"><div class="heading"><div><span class="section-kicker">EMPRESA · CRÉDITOS</span><h2>Créditos</h2>
<p>Cada boleto pedido usa 1 crédito da carteira do banco; cada CPF higienizado usa 1 crédito da Higienização. Boleto recusado, com erro ou cancelado na fila e consulta sem resultado devolvem o crédito.</p></div>
<span id="credSituacao" class="pill">Carregando…</span></div>
<div id="credCarteiras" class="cred-wallets" aria-live="polite"></div>
<form id="credCompra" class="cred-buy" hidden><fieldset id="credCompraFields"><legend>Comprar créditos por Pix</legend>
<div class="cred-buy-grid">
<div><label class="field" for="credBanco">Carteira</label><select id="credBanco"><option value="digimais">Digi+</option><option value="master">Master</option><option value="higienizacao">Higienização</option></select></div>
<div><label class="field" for="credQtd" id="credQtdLabel">Boletos</label><input id="credQtd" type="number" min="1" max="500" step="1" value="10" required inputmode="numeric"></div>
<div><label class="field" for="credDoc">CPF ou CNPJ de quem paga</label><input id="credDoc" maxlength="18" inputmode="numeric" autocomplete="off" placeholder="Somente na primeira compra"></div>
<div class="cred-total"><span class="muted">Total</span><strong id="credTotal">—</strong></div>
</div>
<div class="actions"><button class="primary" type="submit" id="credGerar">Gerar Pix</button><span id="credStatus" class="muted" role="status"></span></div>
</fieldset></form>
<p id="credSoAdmin" class="muted" hidden>Para comprar créditos, fale com o administrador da sua empresa.</p></section>
<section class="card cred-card"><div class="heading"><div><span class="section-kicker">PIX</span><h2>Compras</h2><p>Os créditos entram assim que o Asaas confirma o pagamento.</p></div>
<button type="button" id="credRecarregar">Atualizar</button></div><div id="credCompras"></div></section>
<section class="card cred-card"><div class="heading"><div><span class="section-kicker">EXTRATO</span><h2>Movimentos das carteiras</h2><p>Últimos 100 movimentos.</p></div></div>
<div class="scroll"><table class="cred-table"><thead><tr><th>Data</th><th>Carteira</th><th>Movimento</th><th>Créditos</th><th>Saldo</th></tr></thead><tbody id="credExtrato"></tbody></table></div></section>
<dialog id="credPix" aria-labelledby="credPixTitulo" class="cred-pix"><div class="heading"><div><span class="section-kicker">PAGUE COM PIX</span><h2 id="credPixTitulo">Pix</h2></div>
<form method="dialog"><button>Fechar</button></form></div>
<div class="cred-pix-body"><img id="credPixImg" alt="QR Code do Pix" width="220" height="220">
<div><p id="credPixResumo"></p><label class="field" for="credPixCodigo">Pix copia e cola</label><textarea id="credPixCodigo" rows="4" readonly></textarea>
<div class="actions"><button type="button" class="primary" id="credPixCopiar">Copiar código</button><button type="button" id="credPixVerificar">Já paguei</button></div>
<p id="credPixEstado" role="status" class="cred-pix-estado"></p><small id="credPixValidade" class="muted"></small></div></div></dialog>`;

 async function vps(path,body){
  await refreshSession();
  const r=await fetch(path,{method:'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(v.error?.message||'A VPS não respondeu. Atualize a VPS.');
  return v.data;
 }
 const preco=p=>Number(state?.carteiras?.find(c=>c.provedor===p)?.preco||0);
 function total(){const b=$('#credBanco').value;$('#credQtdLabel').textContent=b==='higienizacao'?'Consultas':'Boletos';$('#credQtd').max=MAX(b);const q=Math.max(0,Math.trunc(Number($('#credQtd').value)||0));$('#credTotal').textContent=q?money(q*preco($('#credBanco').value)):'—';}
 function desenhar(){
  const s=state;if(!s){$('#credCarteiras').innerHTML='';return;}
  const pill=$('#credSituacao');pill.textContent=s.cobrar?'Empresa cobrada':'Sem cobrança';pill.className='pill '+(s.cobrar?'':'ok');
  $('#credCarteiras').innerHTML=[...(s.carteiras||[])].sort((a,b)=>(ORDEM[a.provedor]||9)-(ORDEM[b.provedor]||9)).map(c=>`<article class="cred-wallet${c.saldo<=0&&s.cobrar?' vazia':''}"><span class="cred-wallet-banco">${esc(BANCO[c.provedor])}</span>
<strong>${Number(c.saldo).toLocaleString('pt-BR')}</strong><span>${UNID(c.provedor,c.saldo)}</span><small class="muted">${money(c.preco)} por ${UNID(c.provedor,1)}</small></article>`).join('')
   +(s.cobrar?'':'<p class="cred-free muted">Sua empresa não é cobrada no momento: boletos e consultas não usam créditos.</p>');
  $('#credCompra').hidden=!s.pode_comprar;$('#credSoAdmin').hidden=s.pode_comprar;
  if(s.documento&&!$('#credDoc').value)$('#credDoc').placeholder='Cadastrado: '+s.documento.replace(/^(\d{3})\d+(\d{2})$/,'$1…$2');
  total();
  const p=s.pagamentos||[];
  $('#credCompras').innerHTML=p.length?`<ul class="cred-list">${p.map(g=>{const [tom,txt]=COMPRA[g.status]||['',g.status];
   return `<li><div><strong>${esc(g.quantidade)} ${UNID(g.provedor,g.quantidade)} ${esc(BANCO[g.provedor])}</strong> · ${money(g.valor)}<br><small class="muted">${when(g.criado_em)}${g.pago_em?' · pago '+when(g.pago_em):''}</small></div>
<div class="actions"><span class="pill ${tom}">${esc(txt)}</span>${g.status==='pendente'&&s.pode_comprar?`<button type="button" data-cred-ver="${esc(g.id)}">Ver Pix</button>`:''}</div></li>`;}).join('')}</ul>`:'<p class="muted">Nenhuma compra ainda.</p>';
  const m=s.movimentos||[];
  $('#credExtrato').innerHTML=m.map(x=>`<tr><td>${when(x.criado_em)}</td><td>${esc(BANCO[x.provedor])}</td><td>${esc(TIPO[x.tipo]||x.tipo)}<span class="cell-sub muted">${esc(x.descricao||'')}</span></td>
<td class="${x.quantidade>0?'cred-mais':'cred-menos'}">${x.quantidade>0?'+':''}${esc(x.quantidade)}</td><td>${esc(x.saldo_apos)}</td></tr>`).join('')||'<tr><td colspan="5" class="empty">Nenhum movimento ainda.</td></tr>';
 }
 async function carregar(){
  if(!canSee()||panel.hidden)return;
  const e=authEpoch;
  try{const r=await sbRequest('/rest/v1/rpc/creditos_resumo',{method:'POST',body:'{}'});if(e!==authEpoch)return;state=r;epoch=e;desenhar();}
  catch(error){if(e===authEpoch)$('#credSituacao').textContent='Não foi possível carregar';toast('Créditos: '+error.message);}
 }
 function pararPoll(){if(poll){clearInterval(poll);poll=null;}}
 function mostrarPix(g){
  aberto=g;const d=$('#credPix');
  $('#credPixTitulo').textContent=`${g.quantidade} ${UNID(g.provedor,g.quantidade)} ${BANCO[g.provedor]||''} · ${money(g.valor)}`;
  $('#credPixResumo').textContent='Abra o app do banco, escolha Pix e leia o QR Code ou cole o código.';
  $('#credPixImg').src=g.pix_imagem?'data:image/png;base64,'+g.pix_imagem:'';$('#credPixImg').hidden=!g.pix_imagem;
  $('#credPixCodigo').value=g.pix_copia_cola||'';
  $('#credPixValidade').textContent=g.expira_em?'Válido até '+when(g.expira_em):'';
  estadoPix(g.status);
  if(!d.open)d.showModal();
  pararPoll();let n=0;poll=setInterval(()=>{if(++n>180||!d.open)return pararPoll();verificar(true);},5000);
 }
 function estadoPix(status){
  const el=$('#credPixEstado');
  el.textContent=status==='pago'?'Pagamento confirmado. Créditos adicionados.':status==='pendente'?'Aguardando o pagamento…':'Situação: '+(COMPRA[status]?.[1]||status);
  el.className='cred-pix-estado '+(status==='pago'?'ok':status==='pendente'?'':'err');
 }
 async function verificar(silencioso){
  if(!aberto)return;
  try{const g=await vps('/api/admin/creditos/verificar',{pagamento_id:aberto.id});estadoPix(g.status);
   if(g.status!=='pendente'){pararPoll();aberto=null;if(g.status==='pago')toast('Pagamento confirmado. Créditos adicionados.');carregar();}
   else if(!silencioso)toast('Ainda não recebemos o pagamento. Pode levar alguns segundos.');}
  catch(error){if(!silencioso)toast(error.message);}
 }
 $('#credPix').addEventListener('close',()=>{pararPoll();aberto=null;carregar();});
 $('#credPixCopiar').onclick=async()=>{try{await navigator.clipboard.writeText($('#credPixCodigo').value);toast('Código Pix copiado.');}catch{$('#credPixCodigo').select();toast('Selecione e copie o código.');}};
 $('#credPixVerificar').onclick=()=>verificar(false);
 $('#credBanco').onchange=total;$('#credQtd').oninput=total;
 $('#credRecarregar').onclick=carregar;
 $('#credCompras').onclick=async e=>{const b=e.target.closest('[data-cred-ver]');if(!b)return;b.disabled=true;
  try{const g=await vps('/api/admin/creditos/verificar',{pagamento_id:b.dataset.credVer});if(g.status==='pendente')mostrarPix(g);else{toast(COMPRA[g.status]?.[1]||g.status);carregar();}}
  catch(error){toast(error.message);}finally{b.disabled=false;}};
 $('#credCompra').onsubmit=async e=>{
  e.preventDefault();if(!state?.pode_comprar)return;
  const qtd=Math.trunc(Number($('#credQtd').value)),doc=$('#credDoc').value.replace(/\D/g,'');
  const banco=$('#credBanco').value;
  if(!(qtd>=1&&qtd<=MAX(banco)))return $('#credStatus').textContent=`Compre de 1 a ${MAX(banco).toLocaleString('pt-BR')} ${UNID(banco,2)} por vez.`;
  if(qtd*preco(banco)<5)return $('#credStatus').textContent='O Pix precisa ser de pelo menos R$ 5,00. Aumente a quantidade.';
  if(doc&&!/^(\d{11}|\d{14})$/.test(doc))return $('#credStatus').textContent='CPF com 11 números ou CNPJ com 14.';
  if(!doc&&!state.documento)return $('#credStatus').textContent='Informe o CPF ou o CNPJ de quem paga.';
  $('#credCompraFields').disabled=true;$('#credStatus').textContent='Gerando o Pix no Asaas…';
  try{const g=await vps('/api/admin/creditos/comprar',{provedor:banco,quantidade:qtd,...(doc?{documento:doc}:{})});
   $('#credStatus').textContent='';$('#credDoc').value='';mostrarPix(g);carregar();}
  catch(error){$('#credStatus').textContent=error.message;}
  finally{$('#credCompraFields').disabled=false;}
 };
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
 showLogin=function(...args){state=null;epoch=-1;pararPoll();aberto=null;if($('#credPix').open)$('#credPix').close();desenhar();return baseLogin(...args);};
})();
