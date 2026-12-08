// Tela de Parceiros (equipe ApoiarCred): convênios de margem liberados para cada promotora, por estado.
// Plano diretor, seção 16.1 c. Lê e grava em public.admin_promotora_margem (o banco confere que quem chama
// é da equipe e recusa consulta de margem em convênio não liberado). Carrega depois de promotora-modulos.js.
(()=>{
 const box=document.createElement('fieldset');box.id='partnerMargem';box.className='partner-modules partner-margem';
 box.innerHTML=`<legend>Consulta de margem</legend>
 <p id="pmgHint" class="muted">Salve o parceiro para liberar convênios de margem.</p>
 <div id="pmgBody" hidden>
  <p class="muted">Marque os estados e convênios que a promotora pode consultar. Os outros não aparecem para ela e o servidor recusa.</p>
  <p id="pmgCount" class="partner-margem-count"></p>
  <div id="pmgStates" class="partner-margem-states"></div>
  <div id="pmgConsigx" class="partner-consigx" hidden>
   <div class="partner-consigx-head"><div><strong>Robôs do ConsigX</strong>
    <p class="muted">Um robô por login na consignatária. Convênios que usam o mesmo login (ex.: Governo da Bahia, TJBA, EMBASA, SAEB e SUPREV) precisam de um robô; outro login (ex.: uma prefeitura) precisa de outro.</p></div>
    <div class="partner-consigx-qtd"><label class="field" for="pmgRobos">Robôs contratados</label><input id="pmgRobos" type="number" min="0" max="20" step="1" inputmode="numeric"></div></div>
   <ul id="pmgLogins" class="partner-consigx-logins" aria-label="Logins cadastrados pela promotora"></ul>
  </div>
 </div>
 <p id="pmgStatus" role="status" class="muted"></p>`;
 const anchor=$('#partnerModules')||$('#savePartner')?.closest('.actions')||$('#savePartner');
 if(anchor?.id==='partnerModules')anchor.after(box);else anchor?.before(box);
 let state=null,tenant=null,generation=0;
 const esc=v=>escapeHTML(v);
 const tenantOf=id=>partnersList.find(p=>p.user_id===id)?.tenant_id||null;
 const stateName=uf=>uf==='BA'?'Bahia':uf==='BR'?'Federal':typeof amigozStateLabel==='function'?amigozStateLabel(uf):uf;
 const bankName={consigx:'ConsigX',amigoz:'Amigoz'};

 function reset(){
  generation++;state=null;tenant=null;
  $('#pmgBody').hidden=true;$('#pmgHint').hidden=false;$('#pmgStatus').textContent='';
  $('#pmgHint').textContent='Salve o parceiro para liberar convênios de margem.';
 }
 const checks=()=>[...$('#pmgStates').querySelectorAll('[data-pmg-conv]')];
 function counts(){
  const all=checks(),on=all.filter(b=>b.checked);
  $('#pmgCount').textContent=on.length?`${on.length} de ${all.length} convênios liberados em ${new Set(on.map(b=>b.dataset.uf)).size} estado(s).`:'Nenhum convênio liberado: a promotora não vê a Consulta de margem.';
  for(const group of $('#pmgStates').querySelectorAll('[data-pmg-uf]')){
   const items=[...group.querySelectorAll('[data-pmg-conv]')],n=items.filter(b=>b.checked).length,whole=group.querySelector('[data-pmg-all]');
   whole.checked=n===items.length;whole.indeterminate=n>0&&n<items.length;
   group.querySelector('[data-pmg-n]').textContent=`${n} de ${items.length}`;
  }
 }
 function render(){
  const byUf=new Map();
  for(const c of state.convenios){if(!byUf.has(c.uf))byUf.set(c.uf,[]);byUf.get(c.uf).push(c);}
  const ufs=[...byUf.keys()].sort((a,b)=>a==='BA'?-1:b==='BA'?1:stateName(a).localeCompare(stateName(b),'pt-BR'));
  $('#pmgStates').innerHTML=ufs.map(uf=>{
   const rows=byUf.get(uf),open=rows.some(c=>c.liberado);
   return `<details class="partner-margem-state" data-pmg-uf="${esc(uf)}"${open?' open':''}>
    <summary><label class="partner-margem-all" onclick="event.stopPropagation()"><input type="checkbox" data-pmg-all aria-label="Todos os convênios de ${esc(stateName(uf))}"></label>
     <strong>${esc(stateName(uf))} (${esc(uf)})</strong><small data-pmg-n></small></summary>
    <div class="partner-margem-list">${rows.map(c=>{
     const off=!state[c.provedor];
     return `<label class="partner-module-bank"><input type="checkbox" data-pmg-conv value="${esc(c.codigo)}" data-uf="${esc(uf)}"${c.liberado?' checked':''}>
      <span><strong>${esc(c.nome)}</strong><small>${esc(bankName[c.provedor]||c.provedor)}</small>${off?`<small class="partner-module-warn">A consulta ${esc(bankName[c.provedor]||c.provedor)} não está liberada nesta promotora.</small>`:''}</span></label>`;
    }).join('')}</div></details>`;
  }).join('');
  counts();
  renderConsigx();
 }
 // Robôs contratados e os logins que a promotora já cadastrou (sem senha).
 function renderConsigx(){
  const on=state.consigx&&'consigx_robos' in state;
  $('#pmgConsigx').hidden=!on;if(!on)return;
  $('#pmgRobos').value=state.consigx_robos??0;
  const robos=Number(state.consigx_robos)||0,logins=state.consigx_logins||[];
  const nome=code=>state.convenios.find(c=>c.codigo===code)?.nome||code;
  $('#pmgLogins').innerHTML=logins.map((l,i)=>`<li${l.ativo&&i<robos?'':' class="is-off"'}><strong>${esc(l.apelido)}</strong> <small class="muted">· ${esc(l.usuario)}${!l.ativo?' · desativado':i>=robos?' · sem robô contratado':''}</small><br><small>${l.convenios.map(c=>esc(nome(c))).join(', ')}</small></li>`).join('')
   ||'<li class="muted">A promotora ainda não cadastrou logins. Ela cadastra em Configurações, um por robô contratado.</li>';
 }
 $('#pmgStates').addEventListener('change',e=>{
  if(e.target.matches('[data-pmg-all]')){
   const group=e.target.closest('[data-pmg-uf]');for(const b of group.querySelectorAll('[data-pmg-conv]'))b.checked=e.target.checked;
   group.open=true;
  }
  counts();
 });
 async function load(id){
  reset();tenant=tenantOf(id);
  if(!tenant){$('#pmgHint').textContent='A lista de parceiros não trouxe a promotora. Atualize a VPS pelo instalador.';return;}
  const mine=++generation,epoch=authEpoch;
  $('#pmgHint').textContent='Carregando os convênios…';
  try{
   const data=await sbRequest('/rest/v1/rpc/admin_promotora_margem',{method:'POST',body:JSON.stringify({p_tenant:tenant})});
   if(mine!==generation||epoch!==authEpoch)return;
   state=data;render();$('#pmgHint').hidden=true;$('#pmgBody').hidden=false;
  }catch(error){
   if(mine!==generation)return;
   $('#pmgHint').textContent=error?.code==='PGRST202'?'O banco ainda não tem a liberação de margem por convênio. Aplique a atualização do banco.':'Não foi possível carregar os convênios: '+(error.message||'erro');
  }
 }
 async function persist(){
  if(!state||!tenant)return true;
  const convenios=checks().filter(b=>b.checked).map(b=>b.value),input={convenios};
  if(!$('#pmgConsigx').hidden){
   const robos=Number($('#pmgRobos').value);
   if(!Number.isInteger(robos)||robos<0||robos>20){$('#pmgStatus').textContent='Informe de 0 a 20 robôs do ConsigX.';$('#pmgRobos').focus?.();return false;}
   input.consigx_robos=robos;
  }
  $('#pmgStatus').textContent='Salvando os convênios de margem…';
  try{
   state=await sbRequest('/rest/v1/rpc/admin_promotora_margem',{method:'POST',body:JSON.stringify({p_tenant:tenant,p_input:input})});
   $('#pmgStatus').textContent='';return true;
  }catch(error){$('#pmgStatus').textContent='Não foi possível salvar os convênios de margem: '+(error.message||'erro');return false;}
 }

 const baseClick=$('#partnerList').onclick;
 $('#partnerList').onclick=e=>{const id=e.target.dataset?.editPartner;const result=baseClick?.(e);if(id)load(id);return result;};
 const baseClear=clearPartnerForm;
 clearPartnerForm=function(...args){const result=baseClear(...args);reset();return result;};
 $('#newPartner').onclick=()=>clearPartnerForm();$('#cancelPartnerEdit').onclick=()=>clearPartnerForm();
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
