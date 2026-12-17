// Saldo da empresa e recarga por Pix (upgrade_saldo_recarga.sql).
// O saldo aparece ao lado do nome, no topo; o menu da conta tem "Fazer recarga", que abre um pop-up para
// informar o valor e gerar o Pix. A empresa da recarga é definida no banco pelo usuário logado; o navegador
// só envia o valor. Os créditos entram quando o Asaas confirma o pagamento (webhook ou "Já paguei").
(function(){
 const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const when=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'';
 const SITUACAO={pago:'Pagamento confirmado. O valor já está no saldo.',pendente:'Aguardando o pagamento…',expirado:'Pix vencido. Gere outro.',
  cancelado:'Pix cancelado.',estornado:'Pix estornado.',falhou:'Não foi possível gerar o Pix.',divergente:'Pagamento divergente: nada foi creditado. Fale com a ApoiarCred.'};
 let info=null,aberto=null,poll=null,epoch=-1;

 const dialog=document.createElement('dialog');dialog.id='recargaDialog';dialog.className='recarga-dialog';dialog.setAttribute('aria-labelledby','recargaTitulo');
 dialog.innerHTML=`<div class="heading"><div><span class="section-kicker">SALDO DA EMPRESA</span><h2 id="recargaTitulo">Fazer recarga</h2></div>
<button type="button" class="recarga-fechar" data-recarga-fechar aria-label="Fechar">×</button></div>
<form id="recargaForm" class="recarga-form" novalidate>
 <p class="recarga-saldo">Saldo atual: <strong id="recargaSaldoAtual">—</strong></p>
 <label class="field" for="recargaValor">Valor da recarga (R$)</label>
 <input id="recargaValor" inputmode="decimal" autocomplete="off" placeholder="0,00" required>
 <div class="recarga-sugestoes" role="group" aria-label="Valores sugeridos">${[100,350,500,1000].map(v=>`<button type="button" data-recarga-valor="${v}">${money(v)}</button>`).join('')}</div>
 <div id="recargaDocBox"><label class="field" for="recargaDoc">CPF ou CNPJ de quem paga</label>
 <input id="recargaDoc" inputmode="numeric" maxlength="18" autocomplete="off" placeholder="Somente na primeira recarga"></div>
 <p class="muted recarga-nota">De R$ 5,00 a R$ 50.000,00. O valor entra no saldo da sua empresa assim que o pagamento for confirmado e é usado nos boletos e nas consultas.</p>
 <div class="actions"><button type="submit" class="primary" id="recargaGerar">Gerar Pix</button><span id="recargaStatus" class="muted" role="status"></span></div>
</form>
<div id="recargaPix" class="cred-pix-body" hidden>
 <img id="recargaPixImg" alt="QR Code do Pix" width="220" height="220">
 <div><p id="recargaPixResumo"></p><label class="field" for="recargaPixCodigo">Pix copia e cola</label><textarea id="recargaPixCodigo" rows="4" readonly></textarea>
 <div class="actions"><button type="button" class="primary" id="recargaCopiar">Copiar código</button><button type="button" id="recargaVerificar">Já paguei</button></div>
 <p id="recargaEstado" role="status" class="cred-pix-estado"></p><small id="recargaValidade" class="muted"></small></div>
</div>`;
 document.body.append(dialog);
 const $d=s=>dialog.querySelector(s);

 // Valor digitado em reais ("1.234,56", "1234.56", "350") -> número com 2 casas, ou null.
 function valorDigitado(texto){
  let t=String(texto||'').replace(/[R$\s]/g,'');
  if(!t)return null;
  if(t.includes(','))t=t.replace(/\./g,'').replace(',','.');
  if(!/^\d+(\.\d{1,2})?$/.test(t))return null;
  return Math.round(Number(t)*100)/100;
 }

 async function vps(path,body){
  await refreshSession();
  const r=await fetch(path,{method:'POST',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(60000)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(v.error?.message||'A VPS não respondeu. Atualize a VPS.');
  return v.data;
 }

 // Saldo no topo e item no menu da conta.
 const chip=document.createElement('button');chip.type='button';chip.className='saldo-chip';chip.id='saldoChip';chip.hidden=true;
 chip.title='Saldo da empresa · clique para fazer uma recarga';
 const item=document.createElement('button');item.type='button';item.setAttribute('role','menuitem');item.id='recargaMenu';item.textContent='Fazer recarga';item.hidden=true;
 function montarTopo(){
  const trigger=document.getElementById('accountMenuButton'),menu=document.getElementById('accountMenu');
  if(trigger&&!chip.isConnected)trigger.before(chip);
  if(menu&&!item.isConnected){const head=menu.querySelector('.account-menu-head');if(head)head.after(item);else menu.prepend(item);}
 }
 function desenharSaldo(){
  montarTopo();
  const ativo=Boolean(info?.cobrar);chip.hidden=!ativo;item.hidden=!ativo;
  if(!ativo)return;
  const v=Number(info.saldo||0);
  const retido=Number(info.retido||0);
  chip.innerHTML=`<span class="saldo-chip-rotulo">Saldo</span><strong>${money(v)}</strong>${retido>0?`<small class="saldo-chip-retido">${money(retido)} retido</small>`:''}`;
  chip.classList.toggle('negativo',v<0);
  chip.setAttribute('aria-label','Saldo disponível da empresa: '+money(v)+(retido>0?', '+money(retido)+' retido em boletos em andamento':'')+'. Fazer recarga');
  chip.title=retido>0?`Disponível ${money(v)} · ${money(retido)} retido em boletos que ainda não foram emitidos`:'Saldo da empresa · clique para fazer uma recarga';
  $d('#recargaSaldoAtual').textContent=money(v)+(retido>0?` (mais ${money(retido)} retido em boletos em andamento)`:'');
 }
 async function carregarSaldo(){
  if(!authenticated||!session?.access_token){info=null;desenharSaldo();return;}
  const e=authEpoch;
  try{const r=await sbRequest('/rest/v1/rpc/saldo_empresa',{method:'POST',body:'{}'});if(e!==authEpoch)return;info=r;epoch=e;desenharSaldo();}
  catch{if(e===authEpoch){info=null;desenharSaldo();}}
 }

 function pararPoll(){if(poll){clearInterval(poll);poll=null;}}
 function estado(status){
  const el=$d('#recargaEstado');el.textContent=SITUACAO[status]||('Situação: '+status);
  el.className='cred-pix-estado '+(status==='pago'?'ok':status==='pendente'?'':'err');
 }
 function abrir(){
  pararPoll();aberto=null;
  $d('#recargaForm').hidden=false;$d('#recargaPix').hidden=true;$d('#recargaTitulo').textContent='Fazer recarga';
  $d('#recargaStatus').textContent='';$d('#recargaValor').value='';$d('#recargaDoc').value='';
  $d('#recargaDocBox').hidden=Boolean(info?.documento);
  desenharSaldo();
  if(!dialog.open)dialog.showModal();
  $d('#recargaValor').focus();
  carregarSaldo();
 }
 function mostrarPix(g){
  aberto=g;
  $d('#recargaForm').hidden=true;$d('#recargaPix').hidden=false;
  $d('#recargaTitulo').textContent=(g.provedor==='saldo'?'Recarga de ':'Pix de ')+money(g.valor);
  $d('#recargaPixResumo').textContent='Abra o app do banco, escolha Pix e leia o QR Code ou cole o código.';
  const img=$d('#recargaPixImg');img.src=g.pix_imagem?'data:image/png;base64,'+g.pix_imagem:'';img.hidden=!g.pix_imagem;
  $d('#recargaPixCodigo').value=g.pix_copia_cola||'';
  $d('#recargaValidade').textContent=g.expira_em?'Válido até '+when(g.expira_em):'';
  estado(g.status);
  if(!dialog.open)dialog.showModal();
  pararPoll();let n=0;poll=setInterval(()=>{if(++n>180||!dialog.open)return pararPoll();verificar(true);},5000);
 }
 async function verificar(silencioso){
  if(!aberto)return;
  try{const g=await vps('/api/admin/creditos/verificar',{pagamento_id:aberto.id});estado(g.status);
   if(g.status!=='pendente'){pararPoll();aberto=null;if(g.status==='pago')toast('Pagamento confirmado. Saldo atualizado.');carregarSaldo();window.creditosRecarregar?.();}
   else if(!silencioso)toast('Ainda não recebemos o pagamento. Pode levar alguns segundos.');}
  catch(error){if(!silencioso)toast(error.message);}
 }

 $d('#recargaForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const status=$d('#recargaStatus'),valor=valorDigitado($d('#recargaValor').value),doc=$d('#recargaDoc').value.replace(/\D/g,'');
  if(valor==null)return status.textContent='Informe o valor, por exemplo 350,00.';
  if(valor<5||valor>50000)return status.textContent='A recarga vai de R$ 5,00 a R$ 50.000,00.';
  if(doc&&!/^(\d{11}|\d{14})$/.test(doc))return status.textContent='CPF com 11 números ou CNPJ com 14.';
  if(!doc&&!info?.documento)return status.textContent='Informe o CPF ou o CNPJ de quem paga.';
  const botao=$d('#recargaGerar');botao.disabled=true;status.textContent='Gerando o Pix…';
  try{const g=await vps('/api/admin/creditos/recarregar',{valor,...(doc?{documento:doc}:{})});status.textContent='';
   if(doc)info={...(info||{}),documento:true};mostrarPix(g);window.creditosRecarregar?.();}
  catch(error){status.textContent=error.message;}
  finally{botao.disabled=false;}
 });
 dialog.addEventListener('click',e=>{
  const v=e.target.closest('[data-recarga-valor]');
  if(v){$d('#recargaValor').value=Number(v.dataset.recargaValor).toLocaleString('pt-BR',{minimumFractionDigits:2});$d('#recargaValor').focus();return;}
  if(e.target.closest('[data-recarga-fechar]')||e.target===dialog)dialog.close();
 });
 dialog.addEventListener('close',()=>{pararPoll();aberto=null;carregarSaldo();});
 $d('#recargaCopiar').onclick=async()=>{try{await navigator.clipboard.writeText($d('#recargaPixCodigo').value);toast('Código Pix copiado.');}catch{$d('#recargaPixCodigo').select();toast('Selecione e copie o código.');}};
 $d('#recargaVerificar').onclick=()=>verificar(false);
 chip.onclick=abrir;
 item.onclick=()=>{document.getElementById('accountMenu')?.setAttribute('hidden','');document.getElementById('accountMenuButton')?.setAttribute('aria-expanded','false');abrir();};

 window.recarga={abrir,mostrarPix,atualizar:carregarSaldo,valorDigitado};
 const baseAccess=applyAccessUi;
 const sincronizar=()=>{if(epoch!==authEpoch)carregarSaldo();else desenharSaldo();};
 applyAccessUi=function(...args){try{return baseAccess.apply(this,args);}finally{sincronizar();}};
 document.addEventListener('apoiarcred:acesso',sincronizar);
 const baseLogin=showLogin;
 showLogin=function(...args){info=null;epoch=-1;pararPoll();aberto=null;if(dialog.open)dialog.close();desenharSaldo();return baseLogin(...args);};
 setInterval(()=>{if(document.visibilityState!=='hidden'&&authenticated)carregarSaldo();},60000);
 montarTopo();
})();
