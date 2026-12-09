// Tela de Parceiros (equipe ApoiarCred): convênios em que a promotora pode simular o Saque complementar.
// Plano diretor, seção 16.1 c. Lê e grava em public.admin_promotora_saque; o banco recusa simulação em convênio
// não liberado. Carrega depois de promotora-margem.js; partners-ux.js coloca o bloco na etapa 3.
(()=>{
 const box=document.createElement('fieldset');box.id='partnerSaque';box.className='partner-modules partner-margem';
 box.innerHTML=`<legend>Saque complementar: convênios</legend>
 <p id="psqHint" class="muted">Salve o parceiro para liberar convênios do Saque complementar.</p>
 <div id="psqBody" hidden>
  <p class="muted">Marque os convênios em que a promotora pode simular. Nos outros, o botão Simular não aparece e o servidor recusa.</p>
  <p id="psqCount" class="partner-margem-count"></p>
  <div id="psqStates" class="partner-margem-states"></div>
 </div>
 <p id="psqStatus" role="status" class="muted"></p>`;
 const anchor=$('#partnerMargem')||$('#partnerModules');
 if(anchor)anchor.after(box);else $('#savePartner')?.closest('.actions')?.before(box);
 let state=null,tenant=null,generation=0;
 const esc=v=>escapeHTML(v);
 const tenantOf=id=>partnersList.find(p=>p.user_id===id)?.tenant_id||null;
 const stateName=uf=>uf==='BA'?'Bahia':uf==='BR'?'Federal':typeof amigozStateLabel==='function'?amigozStateLabel(uf):uf;

 function reset(){
  generation++;state=null;tenant=null;
  $('#psqBody').hidden=true;$('#psqHint').hidden=false;$('#psqStatus').textContent='';
  $('#psqHint').textContent='Salve o parceiro para liberar convênios do Saque complementar.';
 }
 const checks=()=>[...$('#psqStates').querySelectorAll('[data-psq-conv]')];
 function counts(){
  const all=checks(),on=all.filter(b=>b.checked);
  $('#psqCount').textContent=on.length?`${on.length} de ${all.length} convênios liberados para simular.`:'Nenhum convênio liberado: a promotora não simula o Saque complementar.';
  for(const group of $('#psqStates').querySelectorAll('[data-psq-uf]')){
   const items=[...group.querySelectorAll('[data-psq-conv]')],n=items.filter(b=>b.checked).length,whole=group.querySelector('[data-psq-all]');
   whole.checked=n===items.length;whole.indeterminate=n>0&&n<items.length;
   group.querySelector('[data-psq-n]').textContent=`${n} de ${items.length}`;
  }
 }
 function render(){
  const byUf=new Map();
  for(const c of state.convenios){if(!byUf.has(c.uf))byUf.set(c.uf,[]);byUf.get(c.uf).push(c);}
  const ufs=[...byUf.keys()].sort((a,b)=>a==='BA'?-1:b==='BA'?1:stateName(a).localeCompare(stateName(b),'pt-BR'));
  $('#psqStates').innerHTML=ufs.map(uf=>{
   const rows=byUf.get(uf),open=rows.some(c=>c.liberado);
   return `<details class="partner-margem-state" data-psq-uf="${esc(uf)}"${open?' open':''}>
    <summary><label class="partner-margem-all" onclick="event.stopPropagation()"><input type="checkbox" data-psq-all aria-label="Todos os convênios de ${esc(stateName(uf))}"></label>
     <strong>${esc(stateName(uf))} (${esc(uf)})</strong><small data-psq-n></small></summary>
    <div class="partner-margem-list">${rows.map(c=>{
     const off=c.bancos.filter(b=>!(c.bancos_liberados||[]).includes(b));
     return `<label class="partner-module-bank"><input type="checkbox" data-psq-conv value="${esc(c.codigo)}" data-uf="${esc(uf)}"${c.liberado?' checked':''}>
      <span><strong>${esc(c.nome)}</strong><small>${esc(c.bancos.join(', '))}</small>${off.length?`<small class="partner-module-warn">${esc(off.join(', '))}: simulador não liberado nesta promotora.</small>`:''}</span></label>`;
    }).join('')}</div></details>`;
  }).join('')||'<p class="muted">Nenhum banco do Saque tem convênio cadastrado.</p>';
  counts();
 }
 $('#psqStates').addEventListener('change',e=>{
  if(e.target.matches('[data-psq-all]')){
   const group=e.target.closest('[data-psq-uf]');for(const b of group.querySelectorAll('[data-psq-conv]'))b.checked=e.target.checked;
   group.open=true;
  }
  counts();
 });
 async function load(id){
  reset();tenant=tenantOf(id);
  if(!tenant){$('#psqHint').textContent='A lista de parceiros não trouxe a promotora. Atualize a VPS pelo instalador.';return;}
  const mine=++generation,epoch=authEpoch;
  $('#psqHint').textContent='Carregando os convênios…';
  try{
   const data=await sbRequest('/rest/v1/rpc/admin_promotora_saque',{method:'POST',body:JSON.stringify({p_tenant:tenant})});
   if(mine!==generation||epoch!==authEpoch)return;
   state=data;render();$('#psqHint').hidden=true;$('#psqBody').hidden=false;
  }catch(error){
   if(mine!==generation)return;
   $('#psqHint').textContent=error?.code==='PGRST202'?'O banco ainda não tem a liberação do Saque por convênio. Aplique a atualização do banco.':'Não foi possível carregar os convênios: '+(error.message||'erro');
  }
 }
 async function persist(){
  if(!state||!tenant)return true;
  const convenios=checks().filter(b=>b.checked).map(b=>b.value);
  $('#psqStatus').textContent='Salvando os convênios do Saque…';
  try{
   state=await sbRequest('/rest/v1/rpc/admin_promotora_saque',{method:'POST',body:JSON.stringify({p_tenant:tenant,p_input:{convenios}})});
   $('#psqStatus').textContent='';return true;
  }catch(error){$('#psqStatus').textContent='Não foi possível salvar os convênios do Saque: '+(error.message||'erro');return false;}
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
