// Configurações › Integrações: APIs dos bancos, individualizadas por empresa.
// O administrador da empresa cadastra a própria credencial; a senha vai só para a VPS (um arquivo por
// empresa) e nunca volta para o navegador. Sem credencial própria, vale o que a ApoiarCred liberou.
// A API do próprio sistema (tokens e webhooks) fica na aba "API e webhook".
// Bancos e acessos: um bloco por banco contratado, com o modo (API, robô ou atendimento), quem fornece o
// acesso e a situação; os bancos não contratados ficam numa lista no fim.
(()=>{
 const root=$('#settings-integrations');if(!root)return;
 const esc=v=>escapeHTML(v==null?'':String(v));
 let state=null,busy=false,epoch=0;
 const canSee=()=>Boolean(authenticated&&currentAccess?.active&&currentAccess.tenant?.role==='administrador');
 root.innerHTML=`<section class="card integrations-card">
  <header class="settings-card-head"><span class="section-kicker">Empresa · Integrações</span><h2>Bancos e acessos</h2>
  <p>Um bloco por banco contratado. Cada empresa usa o próprio acesso de cada banco; consultas individuais, em lote e a fila usam o acesso desta empresa.</p></header>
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
 const when=v=>v?' em '+new Date(v).toLocaleString('pt-BR'):'';
 function statusOf(a){
  if(a.credencial==='propria'&&a.teste_ok===false)return ['err','Último teste falhou'+when(a.testado_em)];
  if(a.credencial==='propria')return ['ok','Credencial própria · conectada'+when(a.testado_em)];
  if(a.credencial==='apoiarcred')return ['run','Usando a credencial da ApoiarCred'];
  return ['warn','Não configurada'];
 }
function head(b,tone,text){
  return `<div class="integration-head"><div><h3>${esc(b.nome)}</h3><p>${esc(b.servicos)}</p><small class="integration-mode">${esc(b.modo)}</small></div>
   <span class="pill ${tone}">${esc(text)}</span></div>`;
 }
 function amigozBlock(b){
  const a=state.amigoz||{},[tone,text]=statusOf(a),own=a.credencial==='propria';
  return `<article class="integration-item" data-provider="amigoz">${head(b,tone,text)}
   ${a.liberado?'':'<p class="integration-note">O Amigoz ainda não foi liberado para a sua empresa. Você pode cadastrar a credencial agora; as consultas aparecem quando a ApoiarCred liberar.</p>'}
   ${a.credencial==='apoiarcred'?'<p class="integration-info">Sua empresa usa a credencial da ApoiarCred. Para usar a própria, preencha abaixo.</p>':''}
   <form id="integrationAmigozForm" class="integration-form" autocomplete="off">
    <div class="integration-fields">
     <div><label class="field" for="intAmigozUrl">Endereço da API (HTTPS)</label><input id="intAmigozUrl" type="url" required maxlength="300" placeholder="https://api.amigoz.com.br" value="${esc(a.url||'')}"></div>
     <div><label class="field" for="intAmigozUser">Usuário</label><input id="intAmigozUser" required maxlength="200" value="${esc(a.usuario||'')}" autocomplete="off"></div>
     <div><label class="field" for="intAmigozPass">Senha</label><input id="intAmigozPass" type="password" maxlength="512" autocomplete="new-password"${own?' placeholder="Deixe em branco para manter"':' required'}></div>
    </div>
    <small class="muted">Antes de salvar, o sistema entra na Amigoz com esses dados. Só grava se o login funcionar. A senha não aparece de novo.</small>
    <div class="actions"><button class="primary" type="submit">${own?'Salvar e testar':'Conectar'}</button>${own||a.credencial==='apoiarcred'?'<button type="button" id="intAmigozTest">Testar conexão</button>':''}${own?'<button type="button" class="danger" id="intAmigozRemove">Remover credencial</button>':''}</div>
   </form>
  </article>`;
 }
 function consigxBlock(b){
  const robos=Number(b.robos)||0,ativos=Number(b.logins_ativos)||0;
  const [tone,text]=!robos?['warn','Nenhum robô contratado']:ativos>=robos?['ok',`${ativos} de ${robos} robôs com login`]:['warn',`${ativos} de ${robos} robôs com login`];
  return `<article class="integration-item" data-provider="consigx">${head(b,tone,text)}
   <p class="${robos>ativos?'integration-note':'integration-info'}">Cada robô entra na consignatária com um login da sua empresa. ${robos>ativos?'Cadastre os logins que faltam para os robôs começarem a consultar.':'Os logins e as senhas ficam em Meus robôs.'}</p>
   <div class="actions"><button type="button" data-goto-settings="operation">Gerenciar logins em Meus robôs</button></div></article>`;
 }
 function sharedBlock(b){
  const text=b.id==='master'?'Atendido pela ApoiarCred':'Acesso da ApoiarCred';
  return `<article class="integration-item" data-provider="${esc(b.id)}">${head(b,'ok',text)}
   <p class="integration-info">${b.id==='master'?'Os pedidos vão para um atendente, com os dados já preenchidos. Nada a configurar.':'A ApoiarCred mantém o acesso a este banco para a sua empresa. Nada a configurar.'}</p></article>`;
 }
 function render(){
  const list=$('#integrationsList');
  if(!state){list.innerHTML='<p class="muted">Carregando…</p>';return;}
  // VPS antiga, sem a lista de bancos: só o Amigoz, como antes.
  const banks=state.bancos||[{id:'amigoz',nome:'Amigoz',modo:'API',servicos:'Saque complementar e margem consignável',liberado:true},{id:'aki',nome:'AKI Capital',modo:'API',servicos:'Saque complementar pela API da AKI Capital',acesso:'em_breve'}];
  const soon=banks.filter(b=>b.acesso==='em_breve'),on=banks.filter(b=>b.acesso!=='em_breve'&&(b.liberado||b.id==='amigoz')),off=banks.filter(b=>b.acesso!=='em_breve'&&!b.liberado&&b.id!=='amigoz');
  list.innerHTML=on.map(b=>b.id==='amigoz'?amigozBlock(b):b.id==='consigx'?consigxBlock(b):sharedBlock(b)).join('')
   +soon.map(b=>`<article class="integration-item integration-soon">${head(b,'muted','Em breve')}</article>`).join('')
   +(off.length?`<p class="integration-off muted">Não contratados: ${off.map(b=>esc(b.nome)).join(', ')}. Para contratar, fale com a ApoiarCred.</p>`:'');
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
  const go=e.target.closest?.('[data-goto-settings]');
  if(go){switchSettings(go.dataset.gotoSettings);return;}
  if(e.target.id==='intAmigozTest'&&!busy){
   busy=true;e.target.disabled=true;const mine=epoch;$('#integrationsStatus').textContent='Testando a conexão com a Amigoz…';
   try{state=await request('/amigoz/testar',{});if(mine===epoch){render();$('#integrationsStatus').textContent='Conexão com a Amigoz funcionando.';}}
   catch(error){if(mine===epoch){if(state?.amigoz?.credencial==='propria'){state.amigoz={...state.amigoz,teste_ok:false,testado_em:new Date().toISOString()};render();}$('#integrationsStatus').textContent=error.message;}}
   finally{busy=false;e.target.disabled=false;}
   return;
  }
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
