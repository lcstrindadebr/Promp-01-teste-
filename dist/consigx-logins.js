// Configurações · logins do ConsigX da promotora (um robô por login; banco: upgrade_consigx_logins.sql).
// Um login do ConsigX atende vários convênios (ex.: Governo da Bahia, TJBA, EMBASA, SAEB e SUPREV); outros
// convênios usam outro login. A equipe ApoiarCred define quantos robôs a promotora contratou; aqui a promotora
// cadastra um login por robô e marca os convênios de cada um. A equipe continua com o acesso por robô (tjba.js).
// Carrega depois de tjba.js.
(()=>{
 const card=$('#tjbaCredentials')?.closest('.portal-card');if(!card)return;
 const esc=v=>escapeHTML(v);
 const box=document.createElement('div');box.id='consigxLogins';box.className='cxl';box.hidden=true;
 box.innerHTML=`<div class="cxl-head"><div><h3>Logins do ConsigX</h3>
  <p class="muted">Cada login usa um robô. Um mesmo login pode atender vários convênios; convênios com outro usuário no ConsigX precisam de outro login.</p></div>
  <span id="cxlCount" class="pill neu"></span></div>
 <p id="cxlSemLogin" class="boleto-aviso" hidden></p>
 <ul id="cxlList" class="cxl-list" aria-label="Logins do ConsigX"></ul>
 <div class="actions cxl-add"><button id="cxlAdd" type="button" class="primary">Adicionar login</button><small id="cxlAddHint" class="muted"></small></div>
 <form id="cxlForm" class="cxl-form" hidden novalidate>
  <h4 id="cxlFormTitle">Novo login</h4>
  <div class="cxl-grid">
   <div><label class="field" for="cxlApelido">Nome do login</label><input id="cxlApelido" maxlength="80" placeholder="Ex.: Governo da Bahia" autocomplete="off"></div>
   <div><label class="field" for="cxlUsuario">Usuário do ConsigX</label><input id="cxlUsuario" maxlength="160" autocomplete="off"></div>
   <div><label class="field" for="cxlSenha">Senha do ConsigX</label><input id="cxlSenha" type="password" maxlength="512" autocomplete="new-password"><small id="cxlSenhaHint" class="muted"></small></div>
  </div>
  <fieldset class="cxl-convs"><legend>Convênios que este login atende</legend><div id="cxlConvs"></div></fieldset>
  <label class="portal-enable"><input id="cxlAtivo" type="checkbox" checked> Login ativo (o robô usa nas consultas)</label>
  <div class="actions"><button type="submit" class="primary" id="cxlSave">Salvar login</button><button type="button" id="cxlCancel">Cancelar</button></div>
 </form>
 <p id="cxlStatus" role="status" class="cxl-status"></p>`;
 card.append(box);
 const legacy=['#tjbaAccessPicker','#tjbaCredentialStatus','#editTjbaAccess','#tjbaCredentials'];
 const intro=card.querySelector(':scope > p');
 let state=null,editing=null,busy=false;
 const isAdmin=()=>currentAccess?.role==='admin';
 const nameOf=code=>state?.convenios.find(c=>c.codigo===code)?.nome||(typeof convenioLabel==='function'?convenioLabel(code):code);
 const status=t=>{$('#cxlStatus').textContent=t||'';};
 const rpc=body=>sbRequest('/rest/v1/rpc/consigx_logins',{method:'POST',body:JSON.stringify(body===undefined?{}:{p_input:body})});

 function showLegacy(on){
  for(const s of legacy){const el=$(s);if(el&&!on)el.hidden=true;}
  box.hidden=on;
  if(intro)intro.textContent=on?'Cadastre e habilite os acessos ao portal ConsigX.':'Os robôs consultam a margem no ConsigX com os logins da sua promotora.';
 }
 function render(){
  const s=state,used=s.logins.length,contrato=s.contratados||0;
  $('#cxlCount').textContent=`${Math.min(used,contrato)} de ${contrato} robô${contrato===1?'':'s'} contratado${contrato===1?'':'s'} em uso`;
  $('#cxlCount').className='pill '+(contrato&&used>=contrato?'ok':'neu');
  const missing=s.convenios.filter(c=>!c.atendido);
  $('#cxlSemLogin').hidden=!missing.length||!s.convenios.length;
  $('#cxlSemLogin').innerHTML=missing.length?`<strong>Sem login ativo:</strong> ${missing.map(c=>esc(c.nome)).join(', ')}. As consultas desses convênios ficam na fila até um login atendê-los.`:'';
  $('#cxlList').innerHTML=s.logins.map(l=>{
   const [label,tone]=!l.ativo?['Desativado','neu']:!l.no_contrato?['Sem robô contratado','warn']:['Ativo','ok'];
   return `<li class="cxl-item${l.ativo&&l.no_contrato?'':' is-off'}">
    <div class="cxl-main"><div class="cxl-title"><strong>${esc(l.apelido)}</strong><span class="pill ${tone}">${label}</span>${l.em_uso?'<span class="pill run">Consultando</span>':''}</div>
     <small class="muted">Usuário ${esc(l.usuario)}</small>
     <ul class="cxl-chips" aria-label="Convênios">${l.convenios.map(c=>`<li>${esc(nameOf(c))}</li>`).join('')}</ul></div>
    ${s.pode_editar?`<div class="cxl-actions"><button type="button" data-cxl-edit="${esc(l.id)}">Editar</button><button type="button" class="danger" data-cxl-remove="${esc(l.id)}"${l.em_uso?' disabled title="Consultando agora"':''}>Remover</button></div>`:''}
   </li>`;
  }).join('')||`<li class="cxl-empty">${contrato?'Nenhum login cadastrado. Adicione o primeiro login do ConsigX.':'A promotora ainda não contratou robôs do ConsigX. Fale com a ApoiarCred.'}</li>`;
  const full=used>=contrato;
  $('#cxlAdd').hidden=!s.pode_editar;$('#cxlAdd').disabled=full||!s.convenios.length;
  $('#cxlAddHint').textContent=!s.pode_editar?'':!s.convenios.length?'Nenhum convênio do ConsigX liberado para a promotora.'
   :full?(contrato?'Todos os robôs contratados já têm login. Para outro login, fale com a ApoiarCred.':''):`Você pode cadastrar mais ${contrato-used} login${contrato-used===1?'':'s'}.`;
 }
 function openForm(login){
  editing=login||null;
  $('#cxlFormTitle').textContent=login?'Editar login':'Novo login';
  $('#cxlApelido').value=login?.apelido||'';$('#cxlUsuario').value=login?.usuario||'';$('#cxlSenha').value='';
  $('#cxlSenhaHint').textContent=login?'Deixe em branco para manter a senha atual. Se trocar o usuário, informe a senha.':'';
  $('#cxlAtivo').checked=login?login.ativo:true;
  const taken=new Set(state.logins.filter(l=>l.id!==login?.id&&l.ativo).flatMap(l=>l.convenios));
  $('#cxlConvs').innerHTML=state.convenios.map(c=>`<label class="cxl-conv"><input type="checkbox" value="${esc(c.codigo)}"${login?.convenios.includes(c.codigo)||(!login&&!taken.has(c.codigo))?' checked':''}>
   <span>${esc(c.nome)}${taken.has(c.codigo)?'<small class="muted">Também em outro login</small>':''}</span></label>`).join('');
  for(const el of $('#cxlForm').querySelectorAll('[aria-invalid]'))el.removeAttribute('aria-invalid');
  $('#cxlForm').hidden=false;$('#cxlAdd').hidden=true;status('');
  $('#cxlApelido').focus?.();
 }
 function closeForm(){editing=null;$('#cxlForm').hidden=true;$('#cxlSenha').value='';if(state)render();}
 async function load(){
  const epoch=authEpoch;
  try{
   const data=await rpc();
   if(epoch!==authEpoch)return;
   state=data;showLegacy(false);closeForm();
  }catch(error){
   if(epoch!==authEpoch)return;
   // Banco sem os logins por robô: continua com o acesso único.
   if(error?.code==='PGRST202'||error?.status===404){showLegacy(true);return baseLoad();}
   showLegacy(false);state=null;$('#cxlList').innerHTML='';$('#cxlAdd').hidden=true;
   status('Não foi possível carregar os logins do ConsigX: '+(error.message||'erro'));
  }
 }
 $('#cxlAdd').onclick=()=>openForm(null);
 $('#cxlCancel').onclick=closeForm;
 $('#cxlList').addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t||busy||!state)return;
  if(t.dataset.cxlEdit)openForm(state.logins.find(l=>l.id===t.dataset.cxlEdit));
  else if(t.dataset.cxlRemove){
   const l=state.logins.find(x=>x.id===t.dataset.cxlRemove);if(!l)return;
   const ok=typeof askConfirm==='function'?await askConfirm(`O robô deixa de consultar com o usuário ${l.usuario}. As consultas dos convênios dele esperam outro login.`,{title:`Remover o login ${l.apelido}?`,confirmLabel:'Remover login',danger:true}):confirm('Remover este login?');
   if(!ok)return;
   busy=true;t.disabled=true;
   try{state=await rpc({acao:'remover',id:l.id});closeForm();toast('Login removido.');}
   catch(error){status(error.message||'Não foi possível remover.');t.disabled=false;}
   finally{busy=false;}
  }
 });
 $('#cxlForm').onsubmit=async e=>{
  e.preventDefault();if(busy)return;
  const convenios=[...$('#cxlConvs').querySelectorAll('input:checked')].map(b=>b.value);
  const input={acao:'salvar',apelido:$('#cxlApelido').value.trim(),usuario:$('#cxlUsuario').value.trim(),senha:$('#cxlSenha').value,ativo:$('#cxlAtivo').checked,convenios};
  if(editing)input.id=editing.id;
  const userChanged=editing&&editing.usuario.toLowerCase()!==input.usuario.toLowerCase();
  const problem=!input.apelido?['#cxlApelido','Dê um nome ao login (ex.: Governo da Bahia).']:!input.usuario?['#cxlUsuario','Informe o usuário do ConsigX.']
   :(!editing||userChanged)&&!input.senha?['#cxlSenha','Informe a senha desse usuário do ConsigX.']:!convenios.length?['#cxlConvs input','Marque os convênios que este login atende.']:null;
  for(const el of $('#cxlForm').querySelectorAll('[aria-invalid]'))el.removeAttribute('aria-invalid');
  if(problem){const el=$('#cxlForm').querySelector(problem[0]);el?.setAttribute('aria-invalid','true');el?.focus?.();status(problem[1]);return;}
  busy=true;$('#cxlSave').disabled=true;status('Salvando o login…');
  try{state=await rpc(input);closeForm();status('');toast('Login do ConsigX salvo.');}
  catch(error){status(error.message||'Não foi possível salvar o login.');}
  finally{input.senha='';$('#cxlSenha').value='';busy=false;$('#cxlSave').disabled=false;}
 };

 const baseLoad=loadTjbaSettings;
 loadTjbaSettings=function(...args){
  if(isAdmin()){showLegacy(true);return baseLoad(...args);}
  return load();
 };
 const baseReset=resetTjbaSettings;
 resetTjbaSettings=function(...args){
  state=null;editing=null;$('#cxlForm').hidden=true;$('#cxlList').innerHTML='';status('');box.hidden=true;
  return baseReset(...args);
 };
 window.consigxLoginsState=()=>state;
})();
