// Configurações › Meus robôs: a promotora contrata robôs; cada robô é direcionado a uma consignatária (por enquanto
// só a ConsigX), com o login e a senha da promotora e os convênios que esse login consulta (um robô por login;
// banco: upgrade_consigx_logins.sql e upgrade_consigx_logins_uf.sql).
// Um login do ConsigX atende vários convênios do mesmo estado (ex.: na Bahia, Governo, TJBA, EMBASA, SAEB e
// SUPREV); outros convênios usam outro login. A equipe ApoiarCred define quantos robôs a promotora contratou e
// quais convênios ela tem; aqui a promotora cadastra cada login na ordem Estado → convênios → usuário e senha.
// A tela antiga (tjba.js) só aparece se o banco ainda não tiver os robôs. Carrega depois de tjba.js.
(()=>{
 const card=$('#tjbaCredentials')?.closest('.portal-card');if(!card)return;
 const esc=v=>escapeHTML(v);
 const UFS={AC:'Acre',AL:'Alagoas',AP:'Amapá',AM:'Amazonas',BA:'Bahia',CE:'Ceará',DF:'Distrito Federal',ES:'Espírito Santo',GO:'Goiás',MA:'Maranhão',MT:'Mato Grosso',MS:'Mato Grosso do Sul',MG:'Minas Gerais',PA:'Pará',PB:'Paraíba',PR:'Paraná',PE:'Pernambuco',PI:'Piauí',RJ:'Rio de Janeiro',RN:'Rio Grande do Norte',RS:'Rio Grande do Sul',RO:'Rondônia',RR:'Roraima',SC:'Santa Catarina',SP:'São Paulo',SE:'Sergipe',TO:'Tocantins',BR:'Federal'};
 const ufName=uf=>!uf?'Outros':UFS[uf]||uf;
 const box=document.createElement('div');box.id='consigxLogins';box.className='cxl';box.hidden=true;
 box.innerHTML=`<dl class="cxl-stats" aria-label="Resumo dos logins">
  <div><dt>Robôs contratados</dt><dd id="cxlContratados">0</dd></div>
  <div><dt>Robôs configurados</dt><dd id="cxlCount">0</dd></div>
  <div id="cxlFaltaBox"><dt>Convênios sem robô</dt><dd id="cxlFalta">0</dd></div></dl>
 <p id="cxlSemLogin" class="cxl-alert" hidden></p>
 <ul id="cxlList" class="cxl-list" aria-label="Robôs da promotora"></ul>
 <div class="cxl-add"><small id="cxlAddHint" class="muted"></small></div>
 <form id="cxlForm" class="cxl-form" hidden novalidate aria-labelledby="cxlFormTitle">
  <h3 id="cxlFormTitle">Configurar robô</h3>
  <section class="cxl-step"><span class="cxl-step-n" aria-hidden="true">1</span><div class="cxl-step-body">
   <h4>Consignatária</h4><p class="muted">Onde o robô vai consultar.</p>
   <label class="field" for="cxlConsignataria">Consignatária</label><select id="cxlConsignataria"><option value="consigx">ConsigX</option></select>
   <small class="muted">Por enquanto o robô consulta só na ConsigX.</small>
  </div></section>
  <section class="cxl-step"><span class="cxl-step-n" aria-hidden="true">2</span><div class="cxl-step-body">
   <h4>Login e senha</h4><p class="muted">O mesmo usuário e senha que a promotora usa para entrar no ConsigX.</p>
   <div class="cxl-grid">
    <div><label class="field" for="cxlUsuario">Usuário do ConsigX</label><input id="cxlUsuario" maxlength="160" autocomplete="off" spellcheck="false"></div>
    <div><label class="field" for="cxlSenha">Senha do ConsigX</label><div class="cxl-pass"><input id="cxlSenha" type="password" maxlength="512" autocomplete="new-password"><button type="button" id="cxlShow" aria-controls="cxlSenha" aria-pressed="false">Mostrar</button></div><small id="cxlSenhaHint" class="muted"></small></div>
    <div class="cxl-wide"><label class="field" for="cxlApelido">Nome do robô <span class="muted">(opcional)</span></label><input id="cxlApelido" maxlength="80" placeholder="Ex.: Governo da Bahia" autocomplete="off"><small class="muted">Só para você reconhecer o robô nesta lista.</small></div>
   </div>
  </div></section>
  <section class="cxl-step"><span class="cxl-step-n" aria-hidden="true">3</span><div class="cxl-step-body">
   <h4>Estado e convênios deste login</h4><p class="muted">Escolha o estado e marque ou digite os convênios em que esse usuário entra no ConsigX.</p>
   <label class="field" for="cxlUf">Estado</label><select id="cxlUf"></select>
   <fieldset class="cxl-convs"><legend>Convênios <span id="cxlConvCount" class="muted"></span></legend>
    <div id="cxlConvs" class="cxl-conv-grid"></div>
    <p id="cxlConvsEmpty" class="muted cxl-convs-empty" hidden>Nenhum convênio deste estado na lista. Digite abaixo os convênios do login.</p>
    <button type="button" id="cxlAll" class="cxl-link">Marcar todos</button></fieldset>
   <label class="field" for="cxlOutro">Outro convênio deste estado</label>
   <div class="cxl-pass"><input id="cxlOutro" maxlength="120" placeholder="Ex.: Prefeitura de Salvador" autocomplete="off"><button type="button" id="cxlOutroAdd">Adicionar</button></div>
   <small class="muted">Convênio digitado fica salvo neste robô. O robô passa a consultá-lo assim que a ApoiarCred ativar a consulta automática desse convênio.</small>
  </div></section>
  <div class="cxl-step-foot">
   <label class="cxl-switch"><input id="cxlAtivo" type="checkbox" role="switch" checked><span><strong>Robô ligado</strong><small class="muted">Desligue para o robô parar de consultar sem apagar a configuração.</small></span></label>
  </div>
  <div class="actions"><button type="submit" class="primary" id="cxlSave">Salvar robô</button><button type="button" id="cxlCancel">Cancelar</button></div>
 </form>
 <p id="cxlStatus" role="status" class="cxl-status"></p>`;
 card.append(box);
 const legacy=['#tjbaAccessPicker','#tjbaCredentialStatus','#editTjbaAccess','#tjbaCredentials'];
 const intro=card.querySelector(':scope > p');
 let state=null,editing=null,busy=false;
 const conv=code=>state?.convenios.find(c=>c.codigo===code);
 const nameOf=code=>conv(code)?.nome||(typeof convenioLabel==='function'?convenioLabel(code):code);
 const ufs=()=>[...new Set(state.convenios.map(c=>c.uf||''))].sort((a,b)=>ufName(a).localeCompare(ufName(b),'pt-BR'));
 const status=t=>{$('#cxlStatus').textContent=t||'';};
 const rpc=body=>sbRequest('/rest/v1/rpc/consigx_logins',{method:'POST',body:JSON.stringify(body===undefined?{}:{p_input:body})});

 function showLegacy(on){
  for(const s of legacy){const el=$(s);if(el&&!on)el.hidden=true;}
  box.hidden=on;
  if(intro)intro.textContent=on?'Cadastre e habilite os acessos ao portal ConsigX.'
   :'Cada robô contratado consulta numa consignatária com o login e a senha da promotora, nos convênios que você marcar.';
 }
 const defaultName=usuario=>'ConsigX · '+usuario;
 function render(){
  const s=state,used=s.logins.length,contrato=s.contratados||0;
  const missing=s.convenios.filter(c=>!c.atendido);
  $('#cxlContratados').textContent=contrato;
  $('#cxlCount').textContent=`${Math.min(used,contrato)} de ${contrato}`;
  $('#cxlFalta').textContent=missing.length;
  $('#cxlFaltaBox').classList.toggle('is-warn',missing.length>0);
  $('#cxlSemLogin').hidden=!missing.length||!s.convenios.length;
  $('#cxlSemLogin').innerHTML=missing.length?`<strong>Sem robô:</strong> ${missing.map(c=>esc(c.nome)).join(', ')}. As consultas desses convênios ficam na fila até um robô ligado consultá-los.`:'';
  const robots=s.logins.map((l,i)=>{
   const [label,tone]=!l.ativo?['Desligado','neu']:!l.no_contrato?['Sem robô contratado','warn']:['Ligado','ok'];
   const estados=[...new Set([...l.convenios.map(c=>ufName(conv(c)?.uf)),...(l.convenios_outros||[]).map(o=>ufName(o.uf))])].join(', ');
   const nome=l.apelido&&l.apelido!==defaultName(l.usuario)?` · ${esc(l.apelido)}`:'';
   return `<li class="cxl-item${l.ativo&&l.no_contrato?'':' is-off'}">
    <div class="cxl-main"><div class="cxl-title"><strong>Robô ${i+1}${nome}</strong><span class="pill ${tone}">${label}</span>${l.em_uso?'<span class="pill run">Consultando</span>':''}</div>
     <small class="cxl-meta"><strong>ConsigX</strong> · usuário ${esc(l.usuario)} · ${esc(estados)}</small>
     <ul class="cxl-chips" aria-label="Convênios">${l.convenios.map(c=>`<li>${esc(nameOf(c))}</li>`).join('')}${(l.convenios_outros||[]).map(o=>`<li class="is-pending" title="O robô ainda não consulta este convênio">${esc(o.nome)} · aguardando</li>`).join('')}</ul></div>
    ${s.pode_editar?`<div class="cxl-actions"><button type="button" data-cxl-edit="${esc(l.id)}">Editar</button><button type="button" class="danger" data-cxl-remove="${esc(l.id)}"${l.em_uso?' disabled title="Consultando agora"':''}>Remover</button></div>`:''}
   </li>`;
  });
  for(let n=used+1;n<=contrato;n++)robots.push(`<li class="cxl-item cxl-slot">
    <div class="cxl-main"><div class="cxl-title"><strong>Robô ${n}</strong><span class="pill neu">Disponível</span></div>
     <small class="cxl-meta">Ainda não configurado. Escolha a consignatária e coloque o login, a senha e os convênios.</small></div>
    ${s.pode_editar?`<div class="cxl-actions"><button type="button" class="primary" data-cxl-new="${n}">Configurar robô</button></div>`:''}
   </li>`);
  $('#cxlList').innerHTML=robots.join('')||'<li class="cxl-empty"><strong>Nenhum robô contratado</strong><span class="muted">Fale com a ApoiarCred para contratar um robô. Depois, configure aqui a consignatária, o login e os convênios.</span></li>';
  $('#cxlAddHint').textContent=!s.pode_editar?'Só quem cuida dos acessos da promotora altera os robôs.'
   :contrato&&used>=contrato?'Todos os robôs contratados estão configurados. Para mais um robô, fale com a ApoiarCred.':'';
 }
 // Convênios do estado escolhido; ao trocar de estado, as marcações do outro estado saem.
 let typed=[];
 function renderConvs(selected){
  const uf=$('#cxlUf').value,taken=new Map();
  state.logins.forEach((l,i)=>{if(l.id!==editing?.id&&l.ativo)for(const c of l.convenios)if(!taken.has(c))taken.set(c,i+1);});
  const list=state.convenios.filter(c=>(c.uf||'')===uf);
  $('#cxlConvs').innerHTML=list.map(c=>`<label class="cxl-conv"><input type="checkbox" value="${esc(c.codigo)}"${selected.has(c.codigo)?' checked':''}>
   <span>${esc(c.nome)}${taken.has(c.codigo)?`<small class="muted">Já está no Robô ${taken.get(c.codigo)}</small>`:''}</span></label>`).join('')
   +typed.map((t,i)=>`<label class="cxl-conv is-typed"><input type="checkbox" data-outro="${i}"${t.on?' checked':''}>
   <span>${esc(t.nome)}<small class="muted">Digitado · o robô ainda não consulta</small></span></label>`).join('');
  $('#cxlConvsEmpty').hidden=list.length+typed.length>0;
  countConvs();
 }
 function countConvs(){
  for(const b of $('#cxlConvs').querySelectorAll('[data-outro]'))typed[b.dataset.outro].on=b.checked;
  const all=[...$('#cxlConvs').querySelectorAll('input')],on=all.filter(b=>b.checked).length;
  $('#cxlConvCount').textContent=all.length?`· ${on} de ${all.length} marcado${all.length===1?'':'s'}`:'';
  $('#cxlAll').textContent=all.length&&on===all.length?'Desmarcar todos':'Marcar todos';
  $('#cxlAll').hidden=all.length<2;
 }
 function openForm(login){
  editing=login||null;
  const n=login?state.logins.indexOf(login)+1:state.logins.length+1;
  $('#cxlFormTitle').textContent=`${login?'Editar':'Configurar'} o Robô ${n}`;
  $('#cxlApelido').value=login&&login.apelido!==defaultName(login.usuario)?login.apelido:'';$('#cxlUsuario').value=login?.usuario||'';$('#cxlSenha').value='';
  $('#cxlSenha').type='password';$('#cxlShow').textContent='Mostrar';$('#cxlShow').setAttribute('aria-pressed','false');
  $('#cxlSenhaHint').textContent=login?'Deixe em branco para manter a senha atual. Se trocar o usuário, informe a senha.':'';
  $('#cxlAtivo').checked=login?login.ativo:true;
  const taken=new Set(state.logins.filter(l=>l.id!==login?.id&&l.ativo).flatMap(l=>l.convenios));
  const selected=new Set(login?login.convenios:state.convenios.filter(c=>!taken.has(c.codigo)).map(c=>c.codigo));
  // Estado inicial: o do login, senão o primeiro com convênio ainda sem robô, senão Bahia.
  const first=login?(conv(login.convenios[0])?.uf||login.convenios_outros?.[0]?.uf||'BA'):(state.convenios.find(c=>selected.has(c.codigo))?.uf??ufs()[0]??'BA');
  const list=[...new Set([...Object.keys(UFS),...ufs().filter(Boolean)])].sort((a,b)=>ufName(a).localeCompare(ufName(b),'pt-BR'));
  $('#cxlUf').innerHTML=list.map(u=>`<option value="${esc(u)}">${esc(ufName(u))} (${esc(u)})</option>`).join('');
  $('#cxlUf').value=first;
  typed=(login?.convenios_outros||[]).filter(o=>o.uf===first).map(o=>({nome:o.nome,on:true}));$('#cxlOutro').value='';
  renderConvs(new Set([...selected].filter(c=>(conv(c)?.uf||'')===first)));
  for(const el of $('#cxlForm').querySelectorAll('[aria-invalid]'))el.removeAttribute('aria-invalid');
  $('#cxlForm').hidden=false;$('#cxlList').hidden=true;$('#cxlAddHint').hidden=true;status('');
  $('#cxlForm').scrollIntoView?.({block:'nearest'});
  $('#cxlUsuario').focus?.();
 }
 function closeForm(){editing=null;$('#cxlForm').hidden=true;$('#cxlSenha').value='';$('#cxlList').hidden=false;$('#cxlAddHint').hidden=false;if(state)render();}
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
   showLegacy(false);state=null;$('#cxlList').innerHTML='';
   status('Não foi possível carregar os robôs: '+(error.message||'erro'));
  }
 }
 $('#cxlCancel').onclick=closeForm;
 $('#cxlUf').onchange=()=>{typed=[];renderConvs(new Set());};
 function addTyped(){
  const nome=$('#cxlOutro').value.replace(/\s+/g,' ').trim();if(nome.length<2){$('#cxlOutro').focus?.();return;}
  const same=typed.find(t=>t.nome.toLowerCase()===nome.toLowerCase());if(same)same.on=true;else typed.push({nome,on:true});
  const keep=new Set([...$('#cxlConvs').querySelectorAll('input:not([data-outro]):checked')].map(b=>b.value));
  $('#cxlOutro').value='';renderConvs(keep);$('#cxlOutro').focus?.();
 }
 $('#cxlOutroAdd').onclick=addTyped;
 $('#cxlOutro').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();addTyped();}});
 $('#cxlConvs').addEventListener('change',countConvs);
 $('#cxlAll').onclick=()=>{const all=[...$('#cxlConvs').querySelectorAll('input')],on=!all.every(b=>b.checked);for(const b of all)b.checked=on;countConvs();};
 $('#cxlShow').onclick=()=>{const show=$('#cxlSenha').type==='password';$('#cxlSenha').type=show?'text':'password';$('#cxlShow').textContent=show?'Ocultar':'Mostrar';$('#cxlShow').setAttribute('aria-pressed',String(show));};
 $('#cxlList').addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t||busy||!state)return;
  if(t.dataset.cxlNew)openForm(null);
  else if(t.dataset.cxlEdit)openForm(state.logins.find(l=>l.id===t.dataset.cxlEdit));
  else if(t.dataset.cxlRemove){
   const l=state.logins.find(x=>x.id===t.dataset.cxlRemove);if(!l)return;
   const ok=typeof askConfirm==='function'?await askConfirm(`O robô deixa de consultar com o usuário ${l.usuario} e fica disponível para outra configuração. As consultas dos convênios dele esperam outro robô.`,{title:'Remover a configuração deste robô?',confirmLabel:'Remover configuração',danger:true}):confirm('Remover a configuração deste robô?');
   if(!ok)return;
   busy=true;t.disabled=true;
   try{state=await rpc({acao:'remover',id:l.id});closeForm();toast('Configuração do robô removida.');}
   catch(error){status(error.message||'Não foi possível remover.');t.disabled=false;}
   finally{busy=false;}
  }
 });
 $('#cxlForm').onsubmit=async e=>{
  e.preventDefault();if(busy)return;
  const convenios=[...$('#cxlConvs').querySelectorAll('input:not([data-outro]):checked')].map(b=>b.value);
  const uf=$('#cxlUf').value,convenios_outros=typed.filter(t=>t.on).map(t=>({uf,nome:t.nome}));
  const usuario=$('#cxlUsuario').value.trim();
  const input={acao:'salvar',apelido:$('#cxlApelido').value.trim()||defaultName(usuario),usuario,senha:$('#cxlSenha').value,ativo:$('#cxlAtivo').checked,convenios,convenios_outros};
  if(editing)input.id=editing.id;
  const userChanged=editing&&editing.usuario.toLowerCase()!==input.usuario.toLowerCase();
  const problem=!input.usuario?['#cxlUsuario','Informe o usuário do ConsigX.']:(!editing||userChanged)&&!input.senha?['#cxlSenha','Informe a senha desse usuário do ConsigX.']
   :!convenios.length&&!convenios_outros.length?['#cxlOutro','Marque ou digite os convênios que este login consulta.']:null;
  for(const el of $('#cxlForm').querySelectorAll('[aria-invalid]'))el.removeAttribute('aria-invalid');
  if(problem){const el=$('#cxlForm').querySelector(problem[0]);el?.setAttribute('aria-invalid','true');el?.focus?.();status(problem[1]);return;}
  busy=true;$('#cxlSave').disabled=true;status('Salvando o robô…');
  try{state=await rpc(input);closeForm();status('');toast('Robô configurado.');}
  catch(error){status(error.message||'Não foi possível salvar o robô.');}
  finally{input.senha='';$('#cxlSenha').value='';busy=false;$('#cxlSave').disabled=false;}
 };

 const baseLoad=loadTjbaSettings;
 // Equipe ApoiarCred e promotoras usam os mesmos robôs; a tela antiga só volta se o banco não tiver os robôs.
 loadTjbaSettings=function(){return load();};
 const baseReset=resetTjbaSettings;
 resetTjbaSettings=function(...args){
  state=null;editing=null;$('#cxlForm').hidden=true;$('#cxlList').innerHTML='';status('');box.hidden=true;
  return baseReset(...args);
 };
 window.consigxLoginsState=()=>state;
})();
