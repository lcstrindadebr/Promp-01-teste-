// Tela de Parceiros (equipe ApoiarCred): Saque complementar, simuladores, API Amigoz e Higienização de dados
// (liberação, cobrança e preço por CPF) de cada promotora.
// Fase 1b do plano diretor (seção 16.1). Lê e grava em public.admin_promotora_modulos, que confere
// no banco que quem chama é da equipe. Carrega depois de partners.js.
(()=>{
 const box=document.createElement('fieldset');box.id='partnerModules';box.className='partner-modules';
 box.innerHTML=`<legend>Saque complementar</legend>
 <p id="pmHint" class="muted">Salve o parceiro para liberar o Saque complementar.</p>
 <div id="pmBody" hidden>
  <label class="portal-enable"><input type="checkbox" id="pmSaque"> Liberar o módulo Saque complementar</label>
  <div id="pmSims" class="partner-modules-banks" role="group" aria-label="Bancos do Saque complementar"></div>
  <label class="field" for="pmAmigozCred">API Amigoz da promotora</label>
  <select id="pmAmigozCred"><option value="">Não configurada</option><option value="apoiarcred">Usar a credencial da ApoiarCred</option><option value="propria" id="pmAmigozOwn" hidden>Credencial própria da promotora</option></select>
  <small class="muted">Sem API configurada, o Amigoz não aparece para a promotora: nem consulta, nem botão Simular.</small>
 </div>
 <p id="pmStatus" role="status" class="muted"></p>`;
 const save=$('#savePartner');(save?.closest('.actions')||save)?.before(box);
 // Higienização de dados: liberada ou bloqueada para a promotora inteira (salva junto com o Saque).
 const hig=document.createElement('fieldset');hig.id='partnerHigienizacao';hig.className='partner-modules';
 hig.innerHTML=`<legend>Higienização de dados</legend>
 <p id="pmHigHint" class="muted">Salve o parceiro para liberar a Higienização de dados.</p>
 <div id="pmHigBody" hidden>
  <label class="portal-enable"><input type="checkbox" id="pmHig"> Liberar o módulo Higienização de dados</label>
  <small class="muted">Desmarcado, o módulo some para a promotora e o banco recusa as consultas de higienização dela.</small>
  <div id="pmHigCob" hidden>
   <label class="field" for="pmHigCobrar">Cobrança por consulta</label>
   <select id="pmHigCobrar"><option value="">Seguir a empresa em Cobrança</option><option value="sim">Cobrar desta promotora</option><option value="nao">Não cobrar desta promotora</option></select>
   <label class="field" for="pmHigPreco">Preço por CPF (R$)</label>
   <input id="pmHigPreco" type="number" min="0.01" max="100000" step="0.01" inputmode="decimal">
   <small id="pmHigCobInfo" class="muted"></small>
  </div>
 </div>`;
 box.after(hig);
 let state=null,tenant=null,generation=0;
 const esc=v=>escapeHTML(v);
 const tenantOf=id=>partnersList.find(p=>p.user_id===id)?.tenant_id||null;

 function reset(){
  generation++;state=null;tenant=null;
  $('#pmBody').hidden=true;$('#pmHint').hidden=false;$('#pmStatus').textContent='';
  $('#pmHint').textContent='Salve o parceiro para liberar o Saque complementar.';
  $('#pmHigBody').hidden=true;$('#pmHigCob').hidden=true;$('#pmHigHint').hidden=false;$('#pmHigHint').textContent='Salve o parceiro para liberar a Higienização de dados.';
 }
 // A pendência do Amigoz depende da API escolhida aqui, antes de salvar.
 function pendencia(s){
  if(s.tipo==='amigoz')return $('#pmAmigozCred').value?null:'A API Amigoz não está configurada nesta promotora.';
  return s.pendencia;
 }
 function render(){
  const on=$('#pmSaque').checked;
  // Só os bancos ativos; a AKI Capital consulta por API, que ainda não existe (aparece sem marcar).
  $('#pmSims').innerHTML=state.simuladores.filter(s=>s.ativo).map(s=>{
   const p=pendencia(s),kind=s.tipo==='amigoz'?'API':'Simulador por tabela, sem API';
   return `<label class="partner-module-bank"><input type="checkbox" data-pm-sim value="${esc(s.codigo)}"${s.liberado?' checked':''}${on?'':' disabled'}>
   <span><strong>${esc(s.nome)}</strong><small>${esc(kind)}${p?'':' · pronto'}</small>${p?'<small class="partner-module-warn">'+esc(p)+'</small>':''}</span></label>`;
  }).join('')+`<div class="partner-module-bank partner-module-pending"><input type="checkbox" disabled aria-label="AKI Capital (indisponível)">
   <span><strong>AKI Capital</strong><small>Consulta pela API da AKI Capital</small><small class="partner-module-warn">A ApoiarCred ainda não tem a API da AKI Capital. Fica disponível quando for configurada.</small></span></div>`;
 }
 async function load(id){
  reset();tenant=tenantOf(id);
  if(!tenant){$('#pmHint').textContent=$('#pmHigHint').textContent='A lista de parceiros não trouxe a promotora. Atualize a VPS pelo instalador.';return;}
  const mine=++generation,epoch=authEpoch;
  $('#pmHint').textContent=$('#pmHigHint').textContent='Carregando a liberação…';
  try{
   const data=await sbRequest('/rest/v1/rpc/admin_promotora_modulos',{method:'POST',body:JSON.stringify({p_tenant:tenant})});
   if(mine!==generation||epoch!==authEpoch)return;
   state=data;$('#pmSaque').checked=!!data.saque;
   const cred=data.amigoz?.credencial;$('#pmAmigozOwn').hidden=cred!=='propria';
   $('#pmAmigozCred').value=cred==='apoiarcred'||cred==='propria'?cred:'';
   render();$('#pmHint').hidden=true;$('#pmBody').hidden=false;
   // Banco sem a liberação da higienização (atualização pendente): o bloco fica oculto e nada é gravado.
   const hasHig=typeof data.higienizacao==='boolean';hig.hidden=!hasHig;
   if(hasHig){$('#pmHig').checked=data.higienizacao;$('#pmHigHint').hidden=true;$('#pmHigBody').hidden=false;}
   // Cobrança da higienização por promotora (banco sem a atualização: os campos ficam ocultos).
   const cob=data.hig_cobranca;$('#pmHigCob').hidden=!cob;
   if(cob){$('#pmHigCobrar').value=cob.cobrar===true?'sim':cob.cobrar===false?'nao':'';$('#pmHigPreco').value=cob.preco??'';higInfo();}
  }catch(error){
   if(mine!==generation)return;
   $('#pmHigHint').textContent='Não foi possível carregar a liberação.';
   $('#pmHint').textContent=error?.code==='PGRST202'?'O banco ainda não tem a liberação por promotora. Aplique a atualização do banco.':'Não foi possível carregar a liberação: '+(error.message||'erro');
  }
 }
 async function persist(){
  if(!state||!tenant)return true;
  const input={saque:$('#pmSaque').checked,
   simuladores:[...$('#pmSims').querySelectorAll('[data-pm-sim]:checked')].map(b=>b.value),
   amigoz_credencial:$('#pmAmigozCred').value||null};
  if(typeof state.higienizacao==='boolean')input.higienizacao=$('#pmHig').checked;
  if(state.hig_cobranca){
   const v=$('#pmHigCobrar').value,raw=$('#pmHigPreco').value.trim(),preco=raw===''?null:Number(raw);
   if(preco!==null&&!(preco>=0.01&&preco<=100000)){$('#pmStatus').textContent='O preço por CPF da higienização vai de R$ 0,01 a R$ 100.000,00. Deixe vazio para usar o padrão.';return false;}
   input.hig_cobranca={cobrar:v==='sim'?true:v==='nao'?false:null,preco};
  }
  if(input.saque&&!input.simuladores.length){$('#pmStatus').textContent='Marque ao menos um banco ou desligue o Saque complementar.';return false;}
  $('#pmStatus').textContent='Salvando a liberação…';
  try{
   state=await sbRequest('/rest/v1/rpc/admin_promotora_modulos',{method:'POST',body:JSON.stringify({p_tenant:tenant,p_input:input})});
   $('#pmStatus').textContent='';return true;
  }catch(error){$('#pmStatus').textContent='Não foi possível salvar a liberação: '+(error.message||'erro');return false;}
 }
 const brl=v=>Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 // Explica o que vale com as escolhas atuais: cobrada ou não, e por qual preço.
 function higInfo(){
  const cob=state?.hig_cobranca;if(!cob)return;
  const v=$('#pmHigCobrar').value,raw=$('#pmHigPreco').value.trim();
  const cobra=v==='sim'||(v===''&&cob.cobrar_empresa);
  const preco=raw!==''&&Number(raw)>0?Number(raw):cob.preco_padrao;
  $('#pmHigPreco').placeholder=cob.preco_padrao!=null?'Padrão: '+brl(cob.preco_padrao):'';
  $('#pmHigCobInfo').textContent=(cobra?`Cobrada: cada CPF novo gasta 1 crédito, vendido a ${preco!=null?brl(preco):'—'} no Pix.`:'Sem cobrança: a promotora consulta sem créditos.')
   +(v===''?` Hoje a empresa ${cob.cobrar_empresa?'é':'não é'} cobrada em Administração › Cobrança.`:'')+' Vazio usa o preço padrão de Cobrança.';
 }
 $('#pmHigCobrar').onchange=higInfo;$('#pmHigPreco').oninput=higInfo;
 $('#pmSaque').onchange=render;$('#pmAmigozCred').onchange=render;

 // Editar abre a liberação; limpar ou criar volta ao aviso.
 const baseClick=$('#partnerList').onclick;
 $('#partnerList').onclick=e=>{const id=e.target.dataset?.editPartner;const result=baseClick?.(e);if(id)load(id);return result;};
 const baseClear=clearPartnerForm;
 clearPartnerForm=function(...args){const result=baseClear(...args);reset();return result;};
 $('#newPartner').onclick=()=>clearPartnerForm();$('#cancelPartnerEdit').onclick=()=>clearPartnerForm();
 // Salvar: primeiro a liberação (o formulário original limpa tudo ao terminar).
 const baseSubmit=$('#partnerForm').onsubmit;
 $('#partnerForm').onsubmit=async e=>{
  e.preventDefault();
  if(partnerSaving)return;
  if(!await persist())return;
  return baseSubmit?.call($('#partnerForm'),e);
 };
 const baseReset=resetPartnerSettings;
 resetPartnerSettings=function(...args){reset();return baseReset(...args);};
})();
