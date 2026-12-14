// Usuários da empresa (quem tem usuarios.gerenciar) e troca obrigatória da senha provisória.
let companyUsers=[],companyInfo=null,companyUsersBusy=false,companyUsersEpoch=0;
const companyCan=key=>Boolean(currentAccess?.active&&currentAccess.tenant?.permissions?.includes(key));

async function companyRequest(path,body){
 await refreshSession();
 const response=await fetch('/api/admin/'+path,{method:body?'POST':'GET',
  headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
  ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(45000)});
 let data;try{data=await response.json();}catch{throw Error('A API da VPS ainda não tem esta função. Atualize a VPS pelo instalador.');}
 if(!response.ok)throw Error(data.error?.message||'Não foi possível concluir. Tente novamente.');
 return data.data;
}

// Senha provisória legível: sem caracteres ambíguos, com letras e números.
function companyTemporaryPassword(){
 const letters='abcdefghjkmnpqrstuvwxyz',upper='ABCDEFGHJKMNPQRSTUVWXYZ',digits='23456789',all=letters+upper+digits;
 const pick=set=>set[crypto.getRandomValues(new Uint32Array(1))[0]%set.length];
 const chars=[pick(upper),pick(digits),pick(letters),...Array.from({length:9},()=>pick(all))];
 for(let i=chars.length-1;i>0;i--){const j=crypto.getRandomValues(new Uint32Array(1))[0]%(i+1);[chars[i],chars[j]]=[chars[j],chars[i]];}
 return chars.join('');
}

$('#settings-users').innerHTML=`<section class="card partner-admin"><div class="heading"><div><span class="section-kicker">EMPRESA</span><h2>Usuários da empresa</h2><p>Crie acessos com senha provisória. No primeiro acesso, cada usuário define a própria senha.</p></div><button id="newCompanyUser" type="button" class="primary">Novo usuário</button></div>
<div class="partner-layout"><div><h3 id="companyUserFormTitle">Novo usuário</h3><form id="companyUserForm"><input id="companyUserId" type="hidden">
<label class="field" for="companyUserName">Nome</label><input id="companyUserName" required maxlength="160" autocomplete="off">
<div id="companyUserCredentials"><label class="field" for="companyUserEmail">E-mail de acesso</label><input id="companyUserEmail" type="email" required maxlength="254" autocomplete="off">
<label class="field" for="companyUserPassword">Senha provisória</label><div class="actions"><input id="companyUserPassword" type="text" minlength="8" maxlength="256" autocomplete="off" spellcheck="false" required><button id="companyUserGenerate" type="button">Gerar</button></div>
<small>O usuário troca esta senha no primeiro acesso.</small></div>
<label class="field" for="companyUserRole">Papel</label><select id="companyUserRole" required></select><small id="companyUserRoleHelp" class="muted"></small>
<label class="partner-check" id="companyUserActiveField" hidden><input id="companyUserActive" type="checkbox" checked> Acesso ativo</label>
<div id="companyUserOverridesPanel" class="cu-acesso"><h4>Acesso aos módulos</h4><p class="muted">O papel marca um ponto de partida. Marque ou desmarque o que este usuário pode usar, dentro do que a empresa contratou.</p><div id="companyUserOverrides"></div><p id="companyUserResumo" class="cu-resumo" role="status"></p></div>
<div class="actions"><button id="saveCompanyUser" class="primary">Criar usuário</button><button id="cancelCompanyUser" type="button">Limpar</button></div></form>
<p id="companyUserStatus" role="status"></p>
<div id="companyUserCreated" class="notice" hidden><strong>Envie estes dados ao usuário</strong><pre id="companyUserCreatedText" class="log-code"></pre><div class="actions"><button id="copyCompanyUserCreated" type="button">Copiar</button><button id="dismissCompanyUserCreated" type="button">Já enviei</button></div><small>A senha não fica guardada no painel.</small></div></div>
<div><div class="heading"><h3>Usuários</h3><button id="reloadCompanyUsers" type="button">Atualizar</button></div><div id="companyUserList"></div></div></div></section>`;

// Acesso por módulo: cada caixa é uma permissão; o papel dá o ponto de partida e as diferenças viram ajustes
// (member_overrides). A mesma permissão pode aparecer em dois módulos (consulta Amigoz: margem e saque).
const companyGroups=[
 {id:'saldo',title:'Consulta de saldo',items:[['consulta.digimais.individual','Digi+ · um cliente por vez'],['consulta.digimais.campanha','Digi+ · em lote'],
  ['consulta.master.individual','Master · um cliente por vez'],['consulta.master.campanha','Master · em lote']]},
 {id:'margem',title:'Consulta de margem',items:[['consulta.consigx.individual','ConsigX · um cliente por vez'],['consulta.consigx.campanha','ConsigX · em lote'],
  ['consulta.amigoz.individual','Amigoz · um cliente por vez'],['consulta.amigoz.campanha','Amigoz · em lote']],
  note:'A consulta Amigoz vale para a margem e para o Saque complementar.'},
 {id:'saque',title:'Saque complementar',module:'modulo.saque',items:[['consulta.amigoz.individual','Consulta Amigoz · um cliente por vez'],['consulta.amigoz.campanha','Consulta Amigoz · em lote'],
  ['simulador.amigoz','Simulador Amigoz'],['simulador.aki_siape','Simulador AKI Capital · SIAPE']]},
 {id:'boleto',title:'Solicitação de boleto',items:[['boleto.solicitar','Pedir boleto de quitação (Digi+ e Master)']]},
 {id:'higienizacao',title:'Higienização de dados',items:[['higienizacao.consultar','Higienizar CPFs (um por vez e em lote)']]},
 // Só aparece na empresa ApoiarCred (a única que pode dar esta permissão).
 {id:'atendimento',title:'Atendimento (equipe ApoiarCred)',items:[['atendimento.atender','Ver e responder os pedidos de saldo e boleto dos parceiros']]},
 {id:'crm',title:'Clientes e oportunidades',items:[['dados.ver_empresa','Ver clientes e consultas de toda a empresa'],['oportunidade.mover','Mover e editar oportunidades'],
  ['clientes.importar','Importar bases de clientes'],['clientes.exportar','Exportar clientes e resultados'],['dados.excluir','Excluir consultas, lotes e oportunidades'],['funil.configurar','Configurar etapas do funil']]},
 {id:'empresa',title:'Configurações da empresa',items:[['acesso.portais','Acessos dos portais (ConsigX, Digi+)'],['integracoes','API e webhooks'],['usuarios.gerenciar','Gerenciar usuários']]}];
let companyState=new Map();
const companyCatalogKeys=()=>new Set((companyInfo?.catalog||[]).map(p=>p.key));
const companyRole=()=>(companyInfo?.roles||[]).find(r=>r.code===$('#companyUserRole').value);
function renderCompanyRoles(selected){
 const select=$('#companyUserRole');select.replaceChildren();
 for(const role of companyInfo?.roles||[]){
  if(role.code==='administrador'&&companyInfo.actor_role!=='administrador'&&selected!=='administrador')continue;
  select.add(new Option(role.name,role.code));
 }
 select.value=selected||'operador';syncCompanyRoleHelp();
}
function syncCompanyRoleHelp(){
 const role=companyRole();
 $('#companyUserRoleHelp').textContent=role?`Ao trocar o papel, as caixas abaixo voltam ao padrão de ${role.name}.`:'';
}
// Estado inicial: padrão do papel + ajustes do usuário.
function renderCompanyOverrides(overrides={}){
 const base=new Set(companyRole()?.permissions||[]);companyState=new Map();
 for(const key of companyCatalogKeys())companyState.set(key,key in overrides?!!overrides[key]:base.has(key));
 drawCompanyAccess();
}
function drawCompanyAccess(){
 const box=$('#companyUserOverrides'),keys=companyCatalogKeys(),listed=new Set();
 const check=(key,label,extra='')=>{listed.add(key);return `<label class="cu-item"><input type="checkbox" data-key="${escapeHTML(key)}"${companyState.get(key)?' checked':''}${extra}> <span>${escapeHTML(label)}</span></label>`;};
 const groups=companyGroups.map(g=>{
  const items=g.items.filter(([k])=>keys.has(k));
  if(g.module&&!keys.has(g.module)||!items.length)return '';
  const on=g.module?!!companyState.get(g.module):items.some(([k])=>companyState.get(k));
  if(g.module)listed.add(g.module);
  const warn=g.module&&on&&!items.some(([k])=>companyState.get(k))?'<p class="cu-aviso">Marque a consulta Amigoz ou um simulador para o módulo aparecer.</p>':'';
  return `<fieldset class="cu-grupo${on?' is-on':''}" data-group="${g.id}"><legend><label class="cu-modulo"><input type="checkbox" data-group-toggle="${g.id}"${on?' checked':''}> ${escapeHTML(g.title)}</label></legend>
   <div class="cu-itens"${on?'':' hidden'}>${items.map(([k,l])=>check(k,l)).join('')}</div>${on&&g.note?`<p class="muted cu-nota">${escapeHTML(g.note)}</p>`:''}${warn}</fieldset>`;
 }).join('');
 const rest=(companyInfo?.catalog||[]).filter(p=>!listed.has(p.key));
 box.innerHTML=groups+(rest.length?`<fieldset class="cu-grupo is-on"><legend>Outras permissões</legend><div class="cu-itens">${rest.map(p=>check(p.key,p.description)).join('')}</div></fieldset>`:'');
 $('#companyUserResumo').textContent=companyResumo();
}
// O que aparece no menu do usuário com o que está marcado (mesma regra do banco, modules_for).
function companyResumo(){
 const on=k=>!!companyState.get(k),parts=[];
 const saldo=[on('consulta.digimais.individual')||on('consulta.digimais.campanha')?'Digi+':'',on('consulta.master.individual')||on('consulta.master.campanha')?'Master':''].filter(Boolean);
 if(saldo.length)parts.push('Consulta de saldo ('+saldo.join(', ')+')');
 const amigoz=on('consulta.amigoz.individual')||on('consulta.amigoz.campanha');
 const margem=[on('consulta.consigx.individual')||on('consulta.consigx.campanha')?'ConsigX':'',amigoz?'Amigoz':''].filter(Boolean);
 if(margem.length)parts.push('Consulta de margem ('+margem.join(', ')+')');
 const sims=[on('simulador.amigoz')?'simulador Amigoz':'',on('simulador.aki_siape')?'simulador AKI':''].filter(Boolean);
 if(on('modulo.saque')&&(amigoz||sims.length))parts.push('Saque complementar ('+[amigoz?'Amigoz':'',...sims].filter(Boolean).join(', ')+')');
 if(on('boleto.solicitar'))parts.push('Solicitação de boleto');
 if(on('atendimento.atender'))parts.push('Atendimento');
 return parts.length?'No menu deste usuário: '+parts.join(' · ')+'.':'Este usuário não verá nenhum módulo de consulta.';
}
$('#companyUserOverrides').addEventListener('change',e=>{
 const t=e.target,keys=companyCatalogKeys();
 if(t.dataset.key){
  companyState.set(t.dataset.key,t.checked);
  // Marcar algo dentro do Saque liga o módulo.
  if(t.checked&&t.closest('[data-group="saque"]')&&keys.has('modulo.saque'))companyState.set('modulo.saque',true);
 }else if(t.dataset.groupToggle){
  const g=companyGroups.find(x=>x.id===t.dataset.groupToggle),items=g.items.map(([k])=>k).filter(k=>keys.has(k));
  if(g.module){
   companyState.set(g.module,t.checked);
   if(t.checked&&!items.some(k=>companyState.get(k)))for(const k of items)if(k.endsWith('.individual')||k.startsWith('simulador.'))companyState.set(k,true);
   if(!t.checked)for(const k of items)if(k.startsWith('simulador.'))companyState.set(k,false);
  }else if(t.checked){const first=items.filter(k=>!k.endsWith('.campanha'));for(const k of first.length?first:items)companyState.set(k,true);}
  else for(const k of items)companyState.set(k,false);
 }
 drawCompanyAccess();
});
function companyOverridesValue(){
 const base=new Set(companyRole()?.permissions||[]),result={};
 for(const [k,v] of companyState)if(v!==base.has(k))result[k]=v;
 return result;
}
function clearCompanyUserForm(){
 $('#companyUserForm').reset();$('#companyUserId').value='';$('#companyUserCredentials').hidden=false;
 $('#companyUserEmail').required=$('#companyUserPassword').required=true;$('#companyUserActiveField').hidden=true;
 $('#companyUserFormTitle').textContent='Novo usuário';$('#saveCompanyUser').textContent='Criar usuário';
 renderCompanyRoles('operador');renderCompanyOverrides();
}
function renderCompanyUsers(){
 const list=$('#companyUserList');
 if(!companyUsers.length){list.innerHTML='<p class="muted">Nenhum usuário.</p>';return;}
 list.innerHTML=companyUsers.map(u=>`<article class="api-token-row"><div><strong>${escapeHTML(u.name)}</strong> <span class="pill ${u.active?'ok':''}">${u.active?escapeHTML(u.role_name):'Desativado'}</span>${u.owner?' <span class="pill">Responsável</span>':''}${u.must_change_password&&u.active?' <span class="pill">Aguardando troca de senha</span>':''}</div><p class="muted">${escapeHTML(u.email)}</p>${u.user_id===currentAccess?.user_id||u.owner?'':`<div class="actions"><button type="button" data-company-edit="${escapeHTML(u.user_id)}">Editar</button><button type="button" data-company-reset="${escapeHTML(u.user_id)}">Nova senha provisória</button><button type="button" class="danger" data-company-delete="${escapeHTML(u.user_id)}">Excluir</button></div>`}</article>`).join('');
}
async function loadCompanyUsers(done=''){
 if(!authenticated||!companyCan('usuarios.gerenciar'))return;
 const epoch=authEpoch,request=++companyUsersEpoch;$('#companyUserStatus').textContent='Carregando usuários…';
 try{
  const data=await companyRequest('usuarios');if(epoch!==authEpoch||request!==companyUsersEpoch)return;
  companyInfo=data.empresa;companyUsers=data.usuarios;$('#companyUserStatus').textContent=done;
  if(!$('#companyUserId').value)clearCompanyUserForm();renderCompanyUsers();
 }catch(error){if(epoch===authEpoch)$('#companyUserStatus').textContent=error.message;}
}
function showCompanyCredentials(user,password){
 $('#companyUserCreatedText').textContent=`Acesso ao ApoiarCred\nEndereço: ${location.origin}\nE-mail: ${user.email}\nSenha provisória: ${password}\nNo primeiro acesso, você vai criar a sua senha.`;
 $('#companyUserCreated').hidden=false;
}
$('#companyUserGenerate').onclick=()=>{$('#companyUserPassword').value=companyTemporaryPassword();};
$('#companyUserRole').onchange=()=>{syncCompanyRoleHelp();renderCompanyOverrides();};
$('#newCompanyUser').onclick=$('#cancelCompanyUser').onclick=()=>{clearCompanyUserForm();$('#companyUserName').focus();};
$('#reloadCompanyUsers').onclick=loadCompanyUsers;
$('#copyCompanyUserCreated').onclick=async()=>{try{await navigator.clipboard.writeText($('#companyUserCreatedText').textContent);toast('Copiado.');}catch{toast('Não foi possível copiar. Selecione e copie o texto.');}};
$('#dismissCompanyUserCreated').onclick=()=>{$('#companyUserCreatedText').textContent='';$('#companyUserCreated').hidden=true;};
$('#companyUserList').onclick=async e=>{
 const editId=e.target.dataset.companyEdit,resetId=e.target.dataset.companyReset,deleteId=e.target.dataset.companyDelete;
 const user=companyUsers.find(u=>u.user_id===(editId||resetId||deleteId));if(!user||companyUsersBusy)return;
 if(deleteId)return openCompanyDelete(user);
 if(editId){
  clearCompanyUserForm();$('#companyUserId').value=user.user_id;$('#companyUserName').value=user.name;
  $('#companyUserCredentials').hidden=true;$('#companyUserEmail').required=$('#companyUserPassword').required=false;
  $('#companyUserActiveField').hidden=false;$('#companyUserActive').checked=user.active;
  renderCompanyRoles(user.role);renderCompanyOverrides(user.overrides);
  $('#companyUserFormTitle').textContent='Editar '+user.name;$('#saveCompanyUser').textContent='Salvar alterações';$('#companyUserName').focus();
  return;
 }
 if(!await askConfirm(`${user.name} recebe uma senha provisória nova e a senha atual deixa de valer na hora.`,{title:'Gerar nova senha provisória?',confirmLabel:'Gerar nova senha'}))return;
 const password=companyTemporaryPassword(),epoch=authEpoch;companyUsersBusy=true;$('#companyUserStatus').textContent='Gerando senha provisória…';
 try{await companyRequest('usuarios/'+user.user_id+'/senha',{password});if(epoch!==authEpoch)return;
  showCompanyCredentials(user,password);await loadCompanyUsers('Senha provisória gerada.');}
 catch(error){if(epoch===authEpoch)$('#companyUserStatus').textContent=error.message;}
 finally{companyUsersBusy=false;}
};
$('#companyUserForm').onsubmit=async e=>{
 e.preventDefault();if(companyUsersBusy)return;
 const id=$('#companyUserId').value,epoch=authEpoch;
 const payload={name:$('#companyUserName').value.trim(),role:$('#companyUserRole').value,overrides:companyOverridesValue()};
 let password='';
 if(id)payload.active=$('#companyUserActive').checked;
 else{password=$('#companyUserPassword').value;Object.assign(payload,{email:$('#companyUserEmail').value.trim(),password});}
 companyUsersBusy=true;$('#saveCompanyUser').disabled=true;$('#companyUserStatus').textContent=id?'Salvando…':'Criando usuário…';
 try{
  const user=await companyRequest(id?'usuarios/'+id:'usuarios',payload);if(epoch!==authEpoch)return;
  clearCompanyUserForm();if(!id)showCompanyCredentials(user,password);
  await loadCompanyUsers(id?'Usuário atualizado.':'Usuário criado.');
 }catch(error){if(epoch===authEpoch)$('#companyUserStatus').textContent=error.message;}
 finally{$('#companyUserPassword').value='';companyUsersBusy=false;$('#saveCompanyUser').disabled=false;}
};

// Excluir usuário: apaga a conta e tudo o que ele criou. Confirmação digitando EXCLUIR.
const companyDeleteDialog=document.createElement('dialog');companyDeleteDialog.id='companyDeleteDialog';
companyDeleteDialog.setAttribute('aria-labelledby','companyDeleteTitle');
companyDeleteDialog.innerHTML=`<form id="companyDeleteForm"><h2 id="companyDeleteTitle">Excluir usuário</h2><p id="companyDeleteText"></p>
<p class="muted">As consultas, campanhas, clientes e cartões que ele criou serão apagados e não podem ser recuperados. Etapas do funil, acesso ConsigX e webhooks que ele cadastrou continuam na empresa.</p>
<label class="field" for="companyDeleteConfirm">Digite EXCLUIR para confirmar</label><input id="companyDeleteConfirm" autocomplete="off" required>
<p id="companyDeleteStatus" role="status"></p><div class="actions"><button id="companyDeleteSave" class="danger">Excluir usuário</button><button type="button" id="companyDeleteCancel">Cancelar</button></div></form>`;
document.body.append(companyDeleteDialog);
$('#companyDeleteCancel').onclick=()=>companyDeleteDialog.close();
function openCompanyDelete(user){
 $('#companyDeleteForm').reset();$('#companyDeleteForm').dataset.user=user.user_id;
 $('#companyDeleteText').textContent=`${user.name} (${user.email}) perde o acesso na hora.`;$('#companyDeleteStatus').textContent='';
 companyDeleteDialog.showModal();
}
$('#companyDeleteForm').onsubmit=async e=>{
 e.preventDefault();const epoch=authEpoch,id=e.target.dataset.user;
 if($('#companyDeleteConfirm').value.trim()!=='EXCLUIR'){$('#companyDeleteStatus').textContent='Digite EXCLUIR, em maiúsculas, para confirmar.';return;}
 companyUsersBusy=true;$('#companyDeleteSave').disabled=true;$('#companyDeleteStatus').textContent='Excluindo…';
 try{
  const r=await companyRequest('usuarios/'+id+'/excluir',{confirmacao:'EXCLUIR'});if(epoch!==authEpoch)return;
  companyDeleteDialog.close();if($('#companyUserId').value===id)clearCompanyUserForm();await loadCompanyUsers(`Usuário excluído, com ${r.registros} registros.`);
 }catch(error){if(epoch===authEpoch)$('#companyDeleteStatus').textContent=error.message;}
 finally{companyUsersBusy=false;$('#companyDeleteSave').disabled=false;}
};

// Primeiro acesso: a senha provisória precisa ser trocada antes de usar o painel.
const passwordDialog=document.createElement('dialog');passwordDialog.id='firstPasswordDialog';
passwordDialog.setAttribute('aria-labelledby','firstPasswordTitle');
passwordDialog.innerHTML=`<form id="firstPasswordForm"><h2 id="firstPasswordTitle">Crie a sua senha</h2><p class="muted">Você entrou com uma senha provisória. Defina uma senha só sua para continuar.</p>
<label class="field" for="firstPasswordNew">Nova senha</label><input id="firstPasswordNew" type="password" minlength="8" maxlength="256" autocomplete="new-password" required>
<label class="field" for="firstPasswordConfirm">Repita a nova senha</label><input id="firstPasswordConfirm" type="password" minlength="8" maxlength="256" autocomplete="new-password" required>
<p id="firstPasswordStatus" role="status"></p><div class="actions"><button id="firstPasswordSave" class="primary">Salvar senha</button><button id="firstPasswordLogout" type="button">Sair</button></div></form>`;
document.body.append(passwordDialog);
passwordDialog.addEventListener('cancel',e=>e.preventDefault());
$('#firstPasswordLogout').onclick=()=>{passwordDialog.close();$('#logout').click();};
$('#firstPasswordForm').onsubmit=async e=>{
 e.preventDefault();const password=$('#firstPasswordNew').value,epoch=authEpoch;
 if(password!==$('#firstPasswordConfirm').value){$('#firstPasswordStatus').textContent='As senhas não conferem.';return;}
 $('#firstPasswordSave').disabled=true;$('#firstPasswordStatus').textContent='Salvando…';
 try{
  await companyRequest('minha-senha',{password});if(epoch!==authEpoch)return;
  if(currentAccess){currentAccess.must_change_password=false;if(currentAccess.tenant)currentAccess.tenant.must_change_password=false;}
  $('#firstPasswordForm').reset();$('#firstPasswordStatus').textContent='';passwordDialog.close();toast('Senha criada. Use-a nos próximos acessos.');
 }catch(error){if(epoch===authEpoch)$('#firstPasswordStatus').textContent=error.message;}
 finally{$('#firstPasswordSave').disabled=false;}
};

function syncCompanyUsersUi(){
 // Importar base de clientes só aparece para quem tem a permissão (o banco também confere).
 const importButton=$('#crmImportClients');
 if(importButton)importButton.hidden=!!currentAccess&&currentAccess.role!=='admin'&&!!currentAccess.tenant&&!companyCan('clientes.importar');
 const allowed=companyCan('usuarios.gerenciar');
 $('#settings-tab-users').hidden=!allowed;
 if(!allowed&&!$('#settings-users').hidden)switchSettings('account');
 if(authenticated&&currentAccess?.must_change_password){if(!passwordDialog.open)passwordDialog.showModal();}
 else if(passwordDialog.open)passwordDialog.close();
}
function resetCompanyUsers(){
 companyUsersEpoch++;companyUsers=[];companyInfo=null;$('#companyUserList').innerHTML='';$('#companyUserStatus').textContent='';
 $('#companyUserCreatedText').textContent='';$('#companyUserCreated').hidden=true;$('#companyUserForm').reset();
 $('#settings-tab-users').hidden=true;$('#firstPasswordForm').reset();if(passwordDialog.open)passwordDialog.close();if(companyDeleteDialog.open)companyDeleteDialog.close();
}
const companyBaseApply=applyAccessUi;
applyAccessUi=function(){companyBaseApply();syncCompanyUsersUi();};
const companyBaseReset=resetPartnerSettings;
resetPartnerSettings=function(){companyBaseReset();resetCompanyUsers();};
const companyBaseSwitch=switchSettings;
switchSettings=function(id){companyBaseSwitch(id);if(id==='users')loadCompanyUsers();};
$('#settings-tab-users').hidden=true;
