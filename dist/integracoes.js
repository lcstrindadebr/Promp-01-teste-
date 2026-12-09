// Configurações › Integrações: APIs dos bancos, individualizadas por empresa.
// O administrador da empresa cadastra a própria credencial; a senha vai só para a VPS (um arquivo por
// empresa) e nunca volta para o navegador. Sem credencial própria, vale o que a ApoiarCred liberou.
// A API do próprio sistema (tokens e webhooks) fica na aba "API e webhook".
(()=>{
 const root=$('#settings-integrations');if(!root)return;
 const esc=v=>escapeHTML(v==null?'':String(v));
 const pending=[{id:'aki',nome:'AKI Capital',texto:'Saque complementar pela API da AKI Capital.'}];
 let state=null,busy=false,epoch=0;
 const canSee=()=>Boolean(authenticated&&currentAccess?.active&&currentAccess.tenant?.role==='administrador');
 root.innerHTML=`<section class="card integrations-card">
  <header class="settings-card-head"><span class="section-kicker">Empresa · Integrações</span><h2>APIs dos bancos</h2>
  <p>Cada empresa usa a própria credencial de cada banco. Consultas individuais, em lote e a fila usam a credencial desta empresa.</p></header>
  <div id="integrationsList" class="integrations-list" aria-live="polite"></div>
  <p id="integrationsStatus" role="status"></p>
 </section>`;
 async function request(path,body){
  await refreshSession();
  const response=await fetch('/api/admin/integracoes'+path,{method:body?'POST':'GET',
   headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
   ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(60000)});
  let value;try{value=await response.json();}catch{throw Error('A VPS não respondeu. Atualize a VPS pelo instalador.');}
  if(!response.ok)throw Error(value.error?.message||'Não foi possível salvar a integração.');
  return value.data;
 }
 function statusOf(a){
  if(a.credencial==='propria')return ['ok','Credencial própria · conectada'+(a.testado_em?' em '+new Date(a.testado_em).toLocaleString('pt-BR'):'')];
  if(a.credencial==='apoiarcred')return ['run','Usando a credencial da ApoiarCred'];
  return ['warn','Não configurada'];
 }
 function render(){
  const list=$('#integrationsList');
  if(!state){list.innerHTML='<p class="muted">Carregando…</p>';return;}
  const a=state.amigoz||{},[tone,text]=statusOf(a),own=a.credencial==='propria';
  list.innerHTML=`<article class="integration-item" data-provider="amigoz">
   <div class="integration-head"><div><h3>Amigoz</h3><p>Saque complementar e margem consignável.</p></div>
    <span class="pill ${tone}">${esc(text)}</span></div>
   ${a.liberado?'':'<p class="integration-note">O Amigoz ainda não foi liberado para a sua empresa. Você pode cadastrar a credencial agora; as consultas aparecem quando a ApoiarCred liberar.</p>'}
   <form id="integrationAmigozForm" class="integration-form" autocomplete="off">
    <div class="integration-fields">
     <div><label class="field" for="intAmigozUrl">Endereço da API (HTTPS)</label><input id="intAmigozUrl" type="url" required maxlength="300" placeholder="https://api.amigoz.com.br" value="${esc(a.url||'')}"></div>
     <div><label class="field" for="intAmigozUser">Usuário</label><input id="intAmigozUser" required maxlength="200" value="${esc(a.usuario||'')}" autocomplete="off"></div>
     <div><label class="field" for="intAmigozPass">Senha</label><input id="intAmigozPass" type="password" maxlength="512" autocomplete="new-password"${own?' placeholder="Deixe em branco para manter"':' required'}></div>
    </div>
    <small class="muted">Antes de salvar, o sistema entra na Amigoz com esses dados. Só grava se o login funcionar. A senha não aparece de novo.</small>
    <div class="actions"><button class="primary" type="submit">${own?'Salvar e testar':'Conectar'}</button>${own?'<button type="button" class="danger" id="intAmigozRemove">Remover credencial</button>':''}</div>
   </form>
  </article>`+pending.map(p=>`<article class="integration-item integration-soon"><div class="integration-head"><div><h3>${esc(p.nome)}</h3><p>${esc(p.texto)}</p></div>
   <span class="pill muted">Em breve</span></div></article>`).join('');
 }
 async function load(){
  if(!canSee()||busy)return;
  const mine=++epoch;$('#integrationsStatus').textContent='';
  try{const data=await request('');if(mine===epoch){state=data;render();}}
  catch(error){if(mine===epoch){state={amigoz:{}};render();$('#integrationsStatus').textContent=error.message;}}
 }
 root.addEventListener('submit',async e=>{
  if(e.target.id!=='integrationAmigozForm')return;e.preventDefault();if(busy)return;
  const button=e.target.querySelector('button[type="submit"]'),mine=epoch;
  busy=true;button.disabled=true;$('#integrationsStatus').textContent='Testando o login na Amigoz…';
  try{
   state=await request('/amigoz',{url:$('#intAmigozUrl').value.trim(),usuario:$('#intAmigozUser').value.trim(),senha:$('#intAmigozPass').value});
   if(mine!==epoch)return;render();$('#integrationsStatus').textContent='Amigoz conectado com a credencial da sua empresa.';
  }catch(error){if(mine===epoch){$('#integrationsStatus').textContent=error.message;$('#intAmigozPass').value='';}}
  finally{busy=false;button.disabled=false;}
 });
 root.addEventListener('click',async e=>{
  if(e.target.id!=='intAmigozRemove'||busy)return;
  if(!(await askConfirm('As consultas Amigoz da sua empresa param até uma nova credencial ser cadastrada (ou a ApoiarCred liberar a dela).',{title:'Remover a credencial Amigoz?',confirmLabel:'Remover',danger:true})))return;
  busy=true;e.target.disabled=true;const mine=epoch;
  try{state=await request('/amigoz/remover',{});if(mine===epoch){render();$('#integrationsStatus').textContent='Credencial removida.';}}
  catch(error){if(mine===epoch)$('#integrationsStatus').textContent=error.message;}
  finally{busy=false;e.target.disabled=false;}
 });
 function sync(){
  const tab=$('#settings-tab-integrations');if(!tab)return;
  const allowed=canSee();tab.hidden=!allowed;
  if(!allowed&&!root.hidden&&typeof switchSettings==='function')switchSettings('account');
 }
 const baseSwitch=switchSettings;
 switchSettings=function(id,...rest){if(id==='integrations'&&!canSee())return;const r=baseSwitch(id,...rest);if(id==='integrations')load();return r;};
 const baseApply=applyAccessUi;applyAccessUi=function(...args){const r=baseApply(...args);sync();return r;};
 const baseReset=resetPartnerSettings;resetPartnerSettings=function(...args){epoch++;state=null;busy=false;root.querySelector('#integrationsList').innerHTML='';$('#integrationsStatus').textContent='';return baseReset(...args);};
 sync();
})();
