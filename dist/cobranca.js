// Administração › Cobrança (docs/plano-diretor.md, Fase 9 · MVP de cobrança).
// Sem assinatura: só o boleto é cobrado (Digi+ e Master, preço por boleto). A equipe ApoiarCred escolhe
// quais empresas são cobradas, dá bônus aos parceiros que produzem e configura o Asaas (chave e webhook
// ficam só na VPS; o navegador vê apenas os 4 últimos caracteres da chave).
(function(){
 const panel=$('#settings-cobranca');if(!panel)return;
 const isAdmin=()=>!!(currentAccess?.active&&currentAccess.role==='admin');
 const esc=v=>escapeHTML(v==null?'':String(v));
 const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const when=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'—';
 const BANCO={digimais:'Digi+',master:'Master',higienizacao:'Higienização'};
 const TIPO={compra:'Compra por Pix',bonus:'Bônus',ajuste:'Ajuste',boleto:'Boleto pedido',consulta:'Higienização',estorno:'Crédito devolvido',compra_estornada:'Pix estornado'};
 const AMB={producao:'Produção',sandbox:'Sandbox'};
 let resumo=null,asaasCfg=null,busy=false;
 panel.innerHTML=`<section class="card cob-card"><div class="heading"><div><span class="section-kicker">EQUIPE APOIARCRED · ASAAS</span><h2>Cobrança por Pix</h2>
<p>As empresas compram créditos de boleto por Pix no Asaas. A chave fica só na VPS. O ambiente (Produção ou Sandbox) vem da própria chave.</p></div>
<span id="cobAsaasEstado" class="pill">Carregando…</span></div>
<form id="cobChaveForm"><fieldset id="cobChaveFields" disabled class="cob-fields"><legend>Chave de API do Asaas</legend>
<label class="field" for="cobChave">Chave</label><input id="cobChave" type="password" autocomplete="new-password" maxlength="400" spellcheck="false" placeholder="$aact_prod_… ou $aact_hmlg_…">
<small id="cobChaveInfo" class="muted"></small>
<div class="actions"><button class="primary" type="submit">Salvar e testar</button><button type="button" id="cobRemover" class="danger" hidden>Remover chave</button></div>
</fieldset></form>
<form id="cobWebhookForm"><fieldset id="cobWebhookFields" disabled class="cob-fields"><legend>Webhook (confirmação automática do Pix)</legend>
<div class="cob-grid"><div><label class="field" for="cobWebhookUrl">Endereço</label><input id="cobWebhookUrl" readonly></div>
<div><label class="field" for="cobWebhookEmail">E-mail para avisos do Asaas</label><input id="cobWebhookEmail" type="email" maxlength="160" required></div></div>
<small id="cobWebhookInfo" class="muted"></small>
<div class="actions"><button class="primary" type="submit">Registrar webhook no Asaas</button></div>
</fieldset></form>
<p id="cobAsaasStatus" class="muted" role="status"></p></section>
<section class="card cob-card"><div class="heading"><div><span class="section-kicker">PREÇOS</span><h2>Preços</h2><p>Valem para as próximas compras. Créditos já comprados continuam valendo 1 boleto ou 1 consulta cada.</p></div></div>
<form id="cobPrecos" class="cob-grid cob-precos"><div><label class="field" for="cobPrecoDigi">Boleto Digi+ (R$)</label><input id="cobPrecoDigi" type="number" min="1" max="100000" step="0.01" required></div>
<div><label class="field" for="cobPrecoMaster">Boleto Master (R$)</label><input id="cobPrecoMaster" type="number" min="1" max="100000" step="0.01" required></div>
<div><label class="field" for="cobPrecoHig">Higienização · por CPF (R$)</label><input id="cobPrecoHig" type="number" min="0.01" max="100000" step="0.01" required></div>
<div class="actions"><button class="primary" type="submit">Salvar preços</button></div></form></section>
<section class="card cob-card"><div class="heading"><div><span class="section-kicker">EMPRESAS</span><h2>Quem é cobrado e saldos</h2>
<p>Empresa cobrada usa 1 crédito por boleto pedido ou CPF higienizado e não pede sem crédito. Empresa não cobrada pede à vontade. Use o bônus para os parceiros que produzem com você.</p></div>
<button type="button" id="cobRecarregar">Atualizar</button></div>
<div class="scroll"><table class="cred-table cob-table"><thead><tr><th>Empresa</th><th>Cobrar</th><th>Digi+</th><th>Master</th><th>Higienização</th><th>Recebido</th><th>Ações</th></tr></thead><tbody id="cobEmpresas"></tbody></table></div></section>
<dialog id="cobBonus" aria-labelledby="cobBonusTitulo"><form id="cobBonusForm"><div class="heading"><div><span class="section-kicker">BÔNUS OU AJUSTE</span><h2 id="cobBonusTitulo">Empresa</h2></div>
<button type="button" id="cobBonusFechar">Fechar</button></div>
<div class="cob-grid"><div><label class="field" for="cobBonusBanco">Carteira</label><select id="cobBonusBanco"><option value="digimais">Digi+</option><option value="master">Master</option><option value="higienizacao">Higienização</option></select></div>
<div><label class="field" for="cobBonusQtd">Créditos</label><input id="cobBonusQtd" type="number" min="-100000" max="100000" step="1" value="10" required><small class="muted">Negativo retira créditos.</small></div></div>
<label class="field" for="cobBonusMotivo">Motivo (aparece no extrato da empresa)</label><input id="cobBonusMotivo" maxlength="200" placeholder="Ex.: parceiro produtor · dezembro">
<div class="actions"><button class="primary" type="submit">Lançar</button><span id="cobBonusStatus" class="muted" role="status"></span></div></form></dialog>
<dialog id="cobExtrato" aria-labelledby="cobExtratoTitulo" class="cob-extrato"><div class="heading"><div><span class="section-kicker">EXTRATO</span><h2 id="cobExtratoTitulo">Empresa</h2></div>
<form method="dialog"><button>Fechar</button></form></div><div id="cobExtratoCorpo"></div></dialog>`;

 async function vps(path,body){
  await refreshSession();
  const r=await fetch(path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(60000)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(v.error?.message||'A VPS não respondeu. Atualize a VPS.');
  return v.data;
 }
 const rpc=(nome,corpo)=>sbRequest('/rest/v1/rpc/'+nome,{method:'POST',body:JSON.stringify(corpo||{})});
 function desenharAsaas(){
  const c=asaasCfg,pill=$('#cobAsaasEstado');
  if(!c){pill.textContent='—';pill.className='pill';return;}
  pill.textContent=c.configurada?'Asaas · '+AMB[c.ambiente]:'Asaas não configurado';pill.className='pill '+(c.configurada?(c.ambiente==='producao'?'ok':'warn'):'err');
  $('#cobChaveInfo').textContent=c.configurada?`Chave salva (${AMB[c.ambiente]}) terminada em ${c.final}. Para trocar, cole a nova chave.`:'Gere a chave em Integrações › Chaves de API, no Asaas.';
  $('#cobRemover').hidden=!c.configurada;
  $('#cobWebhookUrl').value=location.origin+'/api/asaas/webhook';
  if(c.webhook?.email&&!$('#cobWebhookEmail').value)$('#cobWebhookEmail').value=c.webhook.email;
  $('#cobWebhookFields').disabled=!c.configurada;
  $('#cobWebhookInfo').textContent=!c.configurada?'Salve a chave antes.':c.webhook?.registrado&&c.webhook.ambiente===c.ambiente?`Registrado em ${c.webhook.url}. Os pagamentos são confirmados automaticamente.`
   :'Não registrado: o pagamento só é confirmado quando a empresa clicar em "Já paguei".';
 }
 function desenharEmpresas(){
  const r=resumo;if(!r)return;
  $('#cobPrecoDigi').value=r.precos?.digimais??'';$('#cobPrecoMaster').value=r.precos?.master??'';$('#cobPrecoHig').value=r.precos?.higienizacao??'';
  $('#cobEmpresas').innerHTML=(r.empresas||[]).map(e=>`<tr${e.ativa?'':' class="cob-inativa"'}><td><strong>${esc(e.nome)}</strong>${e.ativa?'':'<span class="cell-sub muted">Inativa</span>'}${e.pendentes?`<span class="cell-sub muted">${esc(e.pendentes)} Pix aguardando</span>`:''}</td>
<td><label class="cob-switch"><input type="checkbox" data-cob-cobrar="${esc(e.tenant_id)}" ${e.cobrar?'checked':''}><span>${e.cobrar?'Cobrada':'Não cobrada'}</span></label></td>
<td>${esc(e.digimais)}</td><td>${esc(e.master)}</td><td>${esc(e.higienizacao??0)}</td><td>${money(e.recebido)}</td>
<td><div class="actions"><button type="button" data-cob-bonus="${esc(e.tenant_id)}">Bônus</button><button type="button" data-cob-extrato="${esc(e.tenant_id)}">Extrato</button></div></td></tr>`).join('')
   ||'<tr><td colspan="7" class="empty">Nenhuma empresa.</td></tr>';
 }
 async function carregar(){
  if(!isAdmin()||panel.hidden)return;
  const e=authEpoch;
  rpc('admin_cobranca_resumo').then(r=>{if(e!==authEpoch)return;resumo=r;desenharEmpresas();}).catch(err=>{if(e===authEpoch)toast('Cobrança: '+err.message);});
  vps('/api/admin/cobranca').then(c=>{if(e!==authEpoch)return;asaasCfg=c;desenharAsaas();$('#cobChaveFields').disabled=false;$('#cobAsaasStatus').textContent='';})
   .catch(err=>{if(e===authEpoch){$('#cobAsaasEstado').textContent='VPS indisponível';$('#cobAsaasStatus').textContent=err.message;}});
 }
 $('#cobRecarregar').onclick=carregar;
 $('#cobChaveForm').onsubmit=async ev=>{ev.preventDefault();const chave=$('#cobChave').value.trim();if(!chave)return $('#cobAsaasStatus').textContent='Cole a chave do Asaas.';
  $('#cobChaveFields').disabled=true;$('#cobAsaasStatus').textContent='Testando a chave no Asaas…';
  try{asaasCfg=await vps('/api/admin/cobranca/credencial',{chave});$('#cobChave').value='';desenharAsaas();$('#cobAsaasStatus').textContent='';toast('Chave do Asaas salva ('+AMB[asaasCfg.ambiente]+').');}
  catch(err){$('#cobAsaasStatus').textContent=err.message;}finally{$('#cobChaveFields').disabled=false;}};
 $('#cobRemover').onclick=async()=>{if(!confirm('Remover a chave do Asaas? As empresas não conseguirão comprar créditos até salvar outra.'))return;
  try{asaasCfg=await vps('/api/admin/cobranca/credencial',{remover_chave:true});desenharAsaas();toast('Chave removida.');}catch(err){$('#cobAsaasStatus').textContent=err.message;}};
 $('#cobWebhookForm').onsubmit=async ev=>{ev.preventDefault();$('#cobWebhookFields').disabled=true;$('#cobAsaasStatus').textContent='Registrando o webhook no Asaas…';
  try{asaasCfg=await vps('/api/admin/cobranca/webhook',{url:$('#cobWebhookUrl').value,email:$('#cobWebhookEmail').value.trim()});desenharAsaas();$('#cobAsaasStatus').textContent='';toast('Webhook registrado no Asaas.');}
  catch(err){$('#cobAsaasStatus').textContent=err.message;}finally{$('#cobWebhookFields').disabled=!asaasCfg?.configurada;}};
 $('#cobPrecos').onsubmit=async ev=>{ev.preventDefault();
  try{resumo=await rpc('admin_cobranca_config',{p_precos:{digimais:Number($('#cobPrecoDigi').value),master:Number($('#cobPrecoMaster').value),higienizacao:Number($('#cobPrecoHig').value)}});desenharEmpresas();toast('Preços salvos.');}
  catch(err){toast(err.message);}};
 $('#cobEmpresas').onchange=async ev=>{const c=ev.target.closest('[data-cob-cobrar]');if(!c||busy)return;busy=true;
  try{resumo=await rpc('admin_cobranca_config',{p_tenant:c.dataset.cobCobrar,p_cobrar:c.checked});desenharEmpresas();toast(c.checked?'Empresa passa a ser cobrada.':'Empresa sem cobrança.');}
  catch(err){c.checked=!c.checked;toast(err.message);}finally{busy=false;}};
 let bonusTenant=null;
 const nome=id=>resumo?.empresas?.find(e=>e.tenant_id===id)?.nome||'Empresa';
 $('#cobEmpresas').onclick=async ev=>{
  const b=ev.target.closest('[data-cob-bonus]');
  if(b){bonusTenant=b.dataset.cobBonus;$('#cobBonusTitulo').textContent=nome(bonusTenant);$('#cobBonusStatus').textContent='';$('#cobBonusMotivo').value='';$('#cobBonus').showModal();return;}
  const x=ev.target.closest('[data-cob-extrato]');if(!x)return;
  $('#cobExtratoTitulo').textContent=nome(x.dataset.cobExtrato);$('#cobExtratoCorpo').innerHTML='<p class="muted">Carregando…</p>';$('#cobExtrato').showModal();
  try{const r=await rpc('admin_cobranca_extrato',{p_tenant:x.dataset.cobExtrato});
   $('#cobExtratoCorpo').innerHTML=`<h3>Compras por Pix</h3>${(r.pagamentos||[]).length?`<ul class="cred-list">${r.pagamentos.map(g=>`<li><div><strong>${esc(g.quantidade)} ${g.provedor==='higienizacao'?'consulta(s)':'boleto(s)'} ${esc(BANCO[g.provedor])}</strong> · ${money(g.valor)}<br><small class="muted">${when(g.criado_em)} · ${esc(AMB[g.ambiente]||'—')}${g.falha?' · '+esc(g.falha):''}</small></div><span class="pill">${esc(g.status)}</span></li>`).join('')}</ul>`:'<p class="muted">Nenhuma compra.</p>'}
<h3>Movimentos</h3><div class="scroll"><table class="cred-table"><thead><tr><th>Data</th><th>Carteira</th><th>Movimento</th><th>Créditos</th><th>Saldo</th></tr></thead><tbody>${(r.movimentos||[]).map(m=>`<tr><td>${when(m.criado_em)}</td><td>${esc(BANCO[m.provedor])}</td><td>${esc(TIPO[m.tipo]||m.tipo)}<span class="cell-sub muted">${esc(m.descricao||'')}</span></td><td class="${m.quantidade>0?'cred-mais':'cred-menos'}">${m.quantidade>0?'+':''}${esc(m.quantidade)}</td><td>${esc(m.saldo_apos)}</td></tr>`).join('')||'<tr><td colspan="5" class="empty">Nenhum movimento.</td></tr>'}</tbody></table></div>`;}
  catch(err){$('#cobExtratoCorpo').innerHTML=`<p class="muted">${esc(err.message)}</p>`;}
 };
 $('#cobBonusFechar').onclick=()=>$('#cobBonus').close();
 $('#cobBonusForm').onsubmit=async ev=>{ev.preventDefault();const q=Math.trunc(Number($('#cobBonusQtd').value));
  const lim=$('#cobBonusBanco').value==='higienizacao'?100000:1000;
  if(!q||Math.abs(q)>lim)return $('#cobBonusStatus').textContent=`De 1 a ${lim.toLocaleString('pt-BR')} créditos (negativo retira).`;
  try{resumo=await rpc('admin_cobranca_bonus',{p_tenant:bonusTenant,p_provedor:$('#cobBonusBanco').value,p_quantidade:q,p_motivo:$('#cobBonusMotivo').value.trim()||null});
   desenharEmpresas();$('#cobBonus').close();toast(q>0?`${q} crédito(s) de bônus lançados.`:`${-q} crédito(s) retirados.`);}
  catch(err){$('#cobBonusStatus').textContent=err.message;}};
 const baseSwitch=switchSettings;
 switchSettings=function(id,...rest){const r=baseSwitch(id,...rest);if(id==='cobranca')carregar();return r;};
 const baseAccess=applyAccessUi;
 applyAccessUi=function(...args){
  const r=baseAccess.apply(this,args);
  const tab=$('#settings-tab-cobranca');if(tab)tab.hidden=!isAdmin();
  if(!isAdmin()&&!panel.hidden)switchSettings('account');
  return r;
 };
 const baseLogin=showLogin;
 showLogin=function(...args){resumo=null;asaasCfg=null;$('#cobEmpresas').innerHTML='';desenharAsaas();return baseLogin(...args);};
})();
