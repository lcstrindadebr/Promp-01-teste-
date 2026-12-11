// Administração › IA do boleto (docs/plano-diretor.md, Fase 8).
// O robô do Digi+ pede o atendente e a IA conversa com ele para solicitar o boleto. Aqui a equipe
// ApoiarCred escreve o prompt, liga/desliga a IA, testa o prompt num chat (fazendo o papel do atendente)
// e confere as últimas conversas. Fornecedor (Claude, GPT, Gemini, Grok), modelo e chave: salvos só na VPS.
// O sistema não acrescenta nada ao prompt: os dados do cliente entram pelas variáveis {{nome}}, {{cpf}}…
(function(){
 const panel=$('#settings-ia-boleto');if(!panel)return;
 const isAdmin=()=>!!(currentAccess?.active&&currentAccess.role==='admin');
 const SITUACAO={conversando:'Conversando',boleto_enviado:'Boleto enviado',encaminhar_humano:'Equipe assume',encerrado:'Encerrado',em_andamento:'Em andamento',falhou:'Falhou'};
 const TOM={boleto_enviado:'ok',encaminhar_humano:'warn',encerrado:'',falhou:'err',em_andamento:'',conversando:''};
 const CLIENTE={nome:'Maria de Teste',cpf:'00000000191',telefone:'71999990000',email:'maria.teste@exemplo.com',produto:'Empréstimo consignado',convenio:'Governo da Bahia',valor_parcela:'350,00',data_nascimento:'1980-05-31'};
 const VARIAVEIS=[['nome','Nome'],['cpf','CPF'],['telefone','Telefone'],['email','E-mail'],['produto','Produto'],['convenio','Convênio'],['valor_parcela','Valor da parcela'],['data_nascimento','Data de nascimento']];
 const dataBr=v=>{const t=String(v||'').trim(),m=t.match(/^(\d{4})-(\d{2})-(\d{2})/);return m?`${m[3]}/${m[2]}/${m[1]}`:(/^\d{2}\/\d{2}\/\d{4}$/.test(t)?t:'');};
 const reais=v=>{let t=String(v??'').replace(/[^\d,.-]/g,'');if(!t)return '';if(t.includes(','))t=t.replace(/\./g,'').replace(',','.');const n=Number(t);return Number.isFinite(n)?n.toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'';};
 panel.innerHTML=`<section class="card ia-card"><div class="heading"><div><span class="section-kicker">EQUIPE APOIARCRED · DIGI+</span><h2>IA do boleto</h2>
<p>O robô abre o chat do Digi+, informa o CPF e pede o atendente. A partir daí, a IA conversa com o atendente para solicitar o boleto, seguindo o prompt abaixo.</p></div>
<span id="iaEstado" class="pill">Carregando…</span></div>
<form id="iaCredForm" class="ia-provider"><fieldset id="iaCredFields" disabled><legend>Fornecedor da IA</legend>
<div class="ia-provider-grid">
<div><label class="field" for="iaProvedor">Fornecedor</label><select id="iaProvedor"></select></div>
<div><label class="field" for="iaModelo">Modelo</label><div class="ia-inline"><input id="iaModelo" list="iaModelosLista" maxlength="128" required autocomplete="off"><button type="button" id="iaCarregarModelos">Carregar modelos</button></div><datalist id="iaModelosLista"></datalist></div>
<div class="ia-provider-key"><label class="field" for="iaChaveInput">Chave da API</label><input id="iaChaveInput" type="password" autocomplete="new-password" maxlength="400" spellcheck="false"><small id="iaChaveInfo" class="muted"></small></div>
</div>
<div class="actions"><button class="primary" type="submit">Salvar fornecedor</button><button type="button" id="iaRemoverChave" class="danger">Remover chave</button><span id="iaCredStatus" class="muted" role="status"></span></div>
</fieldset></form>
<form id="iaForm"><fieldset id="iaFields" disabled>
<label class="field" for="iaPrompt">Prompt da IA</label>
<div class="ia-vars" role="group" aria-label="Inserir variável no prompt"><span class="muted">Inserir variável:</span>${VARIAVEIS.map(([v,l])=>`<button type="button" class="ia-var" data-var="${v}" title="Insere {{${v}}}">${l}</button>`).join('')}</div>
<textarea id="iaPrompt" rows="12" maxlength="20000" spellcheck="true" placeholder="Escreva o prompt. Use as variáveis para os dados do cliente, ex.: o cliente é {{nome}}, CPF {{cpf}}."></textarea>
<p class="ia-hint muted"><span id="iaConta">0</span> / 20.000 caracteres · O sistema envia o prompt exatamente como está aqui. Os dados do cliente entram só onde você puser as variáveis.</p>
<details class="ia-rules"><summary>Prévia com o cliente de teste</summary><pre id="iaPrevia" class="ia-preview"></pre></details>
<details class="ia-rules"><summary>Como o robô lê a resposta da IA</summary><p>A resposta volta pelo formato estruturado do fornecedor (fora do prompt), com três campos: a mensagem para o atendente, a situação e uma observação para a equipe. Diga no prompt quando usar cada situação:</p><ul>
<li><strong>conversando</strong>: a conversa continua.</li>
<li><strong>boleto_enviado</strong>: o pedido fica como emitido.</li>
<li><strong>encaminhar_humano</strong> ou <strong>encerrado</strong>: o pedido volta para a fila do Atendimento, com a observação.</li></ul></details>
<div class="ia-grid">
<div><label class="field" for="iaOpcao">Texto do botão que chama o atendente</label><input id="iaOpcao" maxlength="300" required><small class="muted">Expressão regular. Ex.: atendente|especialista|outros assuntos</small></div>
<div><label class="field" for="iaTurnos">Máximo de mensagens da IA</label><input id="iaTurnos" type="number" min="2" max="60" step="1" required><small class="muted">Passou disso, a equipe assume.</small></div>
</div>
<label class="portal-enable ia-toggle"><input id="iaAtivo" type="checkbox"> <span>IA ativa: atender os pedidos de boleto Digi+ de segunda a sexta, das <span id="iaHoras">8h às 18h</span></span></label>
<div class="actions"><button class="primary" type="submit">Salvar</button><span id="iaStatus" class="muted" role="status"></span></div>
</fieldset></form></section>
<section class="card ia-card"><div class="heading"><div><span class="section-kicker">VALIDAR O PROMPT</span><h2>Chat de teste</h2>
<p>Você faz o papel do atendente do Digi+. A IA responde com o prompt do campo acima, mesmo antes de salvar. Nada é enviado ao banco.</p></div>
<button type="button" id="iaRecomecar">Recomeçar</button></div>
<div class="ia-test">
<fieldset class="ia-client"><legend>Cliente de teste</legend>
<label class="field" for="iaCliNome">Nome</label><input id="iaCliNome" maxlength="160">
<label class="field" for="iaCliCpf">CPF</label><input id="iaCliCpf" maxlength="14" inputmode="numeric">
<label class="field" for="iaCliTelefone">Telefone</label><input id="iaCliTelefone" maxlength="13" inputmode="numeric">
<label class="field" for="iaCliEmail">E-mail</label><input id="iaCliEmail" maxlength="160" type="email">
<label class="field" for="iaCliProduto">Produto</label><input id="iaCliProduto" maxlength="120">
<label class="field" for="iaCliConvenio">Convênio</label><input id="iaCliConvenio" maxlength="120">
<label class="field" for="iaCliParcela">Valor da parcela</label><input id="iaCliParcela" maxlength="20" inputmode="decimal">
<label class="field" for="iaCliNascimento">Data de nascimento</label><input id="iaCliNascimento" type="date">
</fieldset>
<div class="ia-chat"><ol id="iaMensagens" class="ia-log" aria-live="polite" aria-label="Conversa de teste"></ol>
<form id="iaTesteForm" class="ia-compose"><label class="sr-only" for="iaTexto">Mensagem do atendente</label>
<textarea id="iaTexto" rows="2" maxlength="4000" placeholder="Escreva como atendente do Digi+ (Enter envia, Shift+Enter quebra a linha)"></textarea>
<div class="ia-compose-actions"><button class="primary" type="submit" id="iaEnviar">Enviar</button></div></form>
<p id="iaTesteStatus" class="muted" role="status"></p></div></div></section>
<section class="card ia-card"><div class="heading"><div><span class="section-kicker">HISTÓRICO</span><h2>Últimas conversas com o Digi+</h2>
<p>Conversas reais da IA com os atendentes. Abra uma para ler.</p></div><button type="button" id="iaHistRecarregar">Atualizar</button></div>
<div id="iaHistorico"><p class="muted">Nenhuma conversa ainda.</p></div></section>`;

 let config=null,epoch=-1,mensagens=[],ocupado=false;
 const fmt=d=>d?new Date(d).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'';
 const cliente=()=>({nome:$('#iaCliNome').value.trim(),cpf:$('#iaCliCpf').value.replace(/\D/g,''),telefone:$('#iaCliTelefone').value.replace(/\D/g,''),email:$('#iaCliEmail').value.trim(),
  produto:$('#iaCliProduto').value.trim(),convenio:$('#iaCliConvenio').value.trim(),valor_parcela:$('#iaCliParcela').value.trim(),data_nascimento:$('#iaCliNascimento').value});
 function preencherCliente(){$('#iaCliParcela').value=CLIENTE.valor_parcela;$('#iaCliNascimento').value=CLIENTE.data_nascimento;$('#iaCliNome').value=CLIENTE.nome;$('#iaCliCpf').value=CLIENTE.cpf;$('#iaCliTelefone').value=CLIENTE.telefone;$('#iaCliEmail').value=CLIENTE.email;$('#iaCliProduto').value=CLIENTE.produto;$('#iaCliConvenio').value=CLIENTE.convenio;}
 preencherCliente();
 async function vps(path,body){
  await refreshSession();
  const response=await fetch(path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
   ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(180000)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw Error(result.error?.message||'A VPS não respondeu.');
  return result.data;
 }
 function estado(){
  const pill=$('#iaEstado');if(!config){pill.textContent='—';pill.className='pill';return;}
  pill.textContent=config.ativo?'Ativa':'Desligada';pill.className='pill '+(config.ativo?'ok':'');
  $('#iaHoras').textContent=`${config.hora_inicio}h às ${config.hora_fim}h`;
 }
 function aplicar(c){
  config=c;$('#iaPrompt').value=c.prompt||'';$('#iaOpcao').value=c.opcao_atendente;$('#iaTurnos').value=c.max_turnos;$('#iaAtivo').checked=!!c.ativo;
  $('#iaConta').textContent=($('#iaPrompt').value.length).toLocaleString('pt-BR');previa();
  $('#iaStatus').textContent=c.atualizado_em?'Salvo em '+fmt(c.atualizado_em)+(c.fila?` · ${c.fila} pedido(s) Digi+ aguardando a IA`:''):'';
  estado();
 }
 async function carregar(){
  if(!isAdmin()||panel.hidden)return;
  const e=authEpoch;$('#iaFields').disabled=true;
  try{
   const c=await sbRequest('/rest/v1/rpc/admin_ia_boleto_config',{method:'POST',body:JSON.stringify({p_input:null})});
   if(e!==authEpoch)return;aplicar(c);epoch=e;$('#iaFields').disabled=false;
  }catch(error){if(e===authEpoch)$('#iaStatus').textContent='Não foi possível carregar: '+error.message;}
  $('#iaCredFields').disabled=true;
  vps('/api/admin/ia-boleto').then(p=>{if(e!==authEpoch)return;aplicarProvedor(p);$('#iaCredFields').disabled=false;})
   .catch(error=>{if(e===authEpoch)$('#iaCredStatus').textContent='Não foi possível ler o fornecedor na VPS: '+error.message;});
  historico();
 }

 // Fornecedor, modelo e chave (salvos só na VPS; a chave nunca volta ao navegador).
 let provedores=null;
 const atual=()=>provedores?.provedores.find(p=>p.id===$('#iaProvedor').value);
 function infoChave(){
  const p=atual();if(!p)return;
  $('#iaChaveInfo').textContent=p.configurada?`Chave salva, terminada em ${p.final}. Deixe em branco para manter.`:'Nenhuma chave salva para este fornecedor.';
  $('#iaChaveInput').placeholder=p.configurada?'•••• '+p.final:'Cole a chave da API';
  $('#iaRemoverChave').hidden=!p.configurada;
 }
 function aplicarProvedor(p){
  provedores=p;const sel=$('#iaProvedor');
  sel.innerHTML=p.provedores.map(x=>`<option value="${x.id}">${escapeHTML(x.nome)}${x.configurada?' · chave salva':''}</option>`).join('');
  sel.value=p.provedor;$('#iaModelo').value=p.modelo;$('#iaChaveInput').value='';$('#iaModelosLista').innerHTML='';infoChave();
  const ativo=p.provedores.find(x=>x.id===p.provedor);
  $('#iaCredStatus').textContent=p.configurada?`Em uso: ${ativo.nome} · ${p.modelo}.`:`Salve a chave de ${ativo.nome} para a IA funcionar.`;
  $('#iaCredStatus').classList.toggle('ia-key-missing',!p.configurada);
 }
 $('#iaProvedor').onchange=()=>{const p=atual();$('#iaModelo').value=p.modelo||p.modelo_padrao;$('#iaModelosLista').innerHTML='';$('#iaChaveInput').value='';infoChave();};
 $('#iaCarregarModelos').onclick=async()=>{
  const status=$('#iaCredStatus'),b=$('#iaCarregarModelos');b.disabled=true;status.textContent='Carregando modelos…';
  try{
   const r=await vps('/api/admin/ia-boleto/modelos',{provedor:$('#iaProvedor').value,...($('#iaChaveInput').value.trim()?{chave:$('#iaChaveInput').value.trim()}:{})});
   $('#iaModelosLista').innerHTML=r.modelos.map(m=>`<option value="${escapeHTML(m)}">`).join('');
   status.textContent=r.modelos.length?`Chave aceita · ${r.modelos.length} modelo(s). Escolha no campo Modelo.`:'Chave aceita, mas o fornecedor não listou modelos de texto.';
   status.classList.remove('ia-key-missing');$('#iaModelo').focus();
  }catch(error){status.textContent=error.message;}
  finally{b.disabled=false;}
 };
 async function salvarProvedor(extra){
  const status=$('#iaCredStatus');status.textContent='Salvando…';$('#iaCredFields').disabled=true;
  try{
   const p=await vps('/api/admin/ia-boleto/credencial',{provedor:$('#iaProvedor').value,modelo:$('#iaModelo').value.trim(),...extra});
   aplicarProvedor(p);toast(extra.remover_chave?'Chave removida.':'Fornecedor da IA salvo.');
  }catch(error){status.textContent='Não foi possível salvar: '+error.message;}
  finally{$('#iaCredFields').disabled=false;}
 }
 $('#iaCredForm').onsubmit=ev=>{ev.preventDefault();const chave=$('#iaChaveInput').value.trim();salvarProvedor(chave?{chave}:{});};
 $('#iaRemoverChave').onclick=()=>{if(confirm('Remover a chave salva de '+atual().nome+'?'))salvarProvedor({remover_chave:true});};

 // Variáveis do prompt: inseridas onde está o cursor; a prévia mostra o prompt com o cliente de teste.
 function previa(){
  const dados=cliente();dados.cpf=dados.cpf.length===11?dados.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/,'$1.$2.$3-$4'):dados.cpf;
  $('#iaPrevia').textContent=$('#iaPrompt').value.replace(/\{\{\s*([A-Za-z_]+)\s*\}\}/g,(m,v)=>VARIAVEIS.some(([k])=>k===v.toLowerCase())?(v.toLowerCase()==='valor_parcela'?reais(dados.valor_parcela):v.toLowerCase()==='data_nascimento'?dataBr(dados.data_nascimento):(dados[v.toLowerCase()]||'')):m)||'(prompt vazio)';
 }
 panel.querySelector('.ia-vars').onclick=ev=>{
  const b=ev.target.closest('[data-var]');if(!b)return;const t=$('#iaPrompt'),tag='{{'+b.dataset.var+'}}';
  const i=t.selectionStart??t.value.length,j=t.selectionEnd??i;t.setRangeText(tag,i,j,'end');t.focus();t.dispatchEvent(new Event('input'));
 };
 $('#iaPrompt').addEventListener('input',()=>{$('#iaConta').textContent=$('#iaPrompt').value.length.toLocaleString('pt-BR');previa();});
 panel.querySelector('.ia-client').addEventListener('input',previa);
 $('#iaForm').onsubmit=async ev=>{
  ev.preventDefault();const e=authEpoch,status=$('#iaStatus');status.textContent='Salvando…';$('#iaFields').disabled=true;
  try{
   const c=await sbRequest('/rest/v1/rpc/admin_ia_boleto_config',{method:'POST',body:JSON.stringify({p_input:{prompt:$('#iaPrompt').value,
    opcao_atendente:$('#iaOpcao').value,max_turnos:Number($('#iaTurnos').value),ativo:$('#iaAtivo').checked}})});
   if(e!==authEpoch)return;aplicar(c);toast(c.ativo?'IA do boleto salva e ativa.':'IA do boleto salva (desligada).');
  }catch(error){if(e===authEpoch)status.textContent='Não foi possível salvar: '+error.message;}
  finally{if(e===authEpoch)$('#iaFields').disabled=false;}
 };

 // Chat de teste.
 function desenhar(){
  const log=$('#iaMensagens');
  log.innerHTML=mensagens.length?mensagens.map(m=>`<li class="ia-msg ia-msg-${m.de}"><span class="ia-who">${m.de==='ia'?'IA':'Atendente (você)'}</span><p>${escapeHTML(m.texto||'(sem mensagem)')}</p>${m.situacao&&m.situacao!=='conversando'||m.observacao?`<small class="ia-meta">${m.situacao?`<span class="pill ${TOM[m.situacao]||''}">${SITUACAO[m.situacao]||m.situacao}</span>`:''}${m.observacao?' '+escapeHTML(m.observacao):''}</small>`:''}</li>`).join('')
   :'<li class="ia-empty muted">Escreva a primeira mensagem como atendente do Digi+. A IA responde em seguida.</li>';
  log.scrollTop=log.scrollHeight;
  const fim=mensagens.some(m=>m.de==='ia'&&m.situacao&&m.situacao!=='conversando');
  $('#iaTexto').disabled=$('#iaEnviar').disabled=ocupado||fim;
  if(fim)$('#iaTesteStatus').textContent='A IA encerrou a conversa. Clique em Recomeçar para testar de novo.';
 }
 async function perguntar(){
  if(ocupado)return;ocupado=true;const status=$('#iaTesteStatus');status.textContent='A IA está escrevendo…';desenhar();
  try{
   const r=await vps('/api/admin/ia-boleto/teste',{prompt:$('#iaPrompt').value,pedido:cliente(),mensagens:mensagens.map(({de,texto})=>({de,texto}))});
   mensagens.push({de:'ia',texto:r.mensagem,situacao:r.situacao,observacao:r.observacao});status.textContent='';
  }catch(error){status.textContent=error.message;}
  finally{ocupado=false;desenhar();$('#iaTexto').focus();}
 }
 $('#iaTesteForm').onsubmit=ev=>{
  ev.preventDefault();const texto=$('#iaTexto').value.trim();if(!texto||ocupado)return;
  mensagens.push({de:'atendente',texto});$('#iaTexto').value='';perguntar();
 };
 $('#iaTexto').addEventListener('keydown',ev=>{if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();$('#iaTesteForm').requestSubmit();}});
 $('#iaRecomecar').onclick=()=>{if(ocupado)return;mensagens=[];$('#iaTesteStatus').textContent='';desenhar();$('#iaTexto').focus();};
 desenhar();

 // Histórico.
 async function historico(){
  const e=authEpoch,box=$('#iaHistorico');
  try{
   const rows=await sbRequest('/rest/v1/rpc/admin_ia_boleto_conversas',{method:'POST',body:JSON.stringify({p_limit:30})});
   if(e!==authEpoch)return;
   box.innerHTML=rows.length?rows.map(r=>`<details class="ia-conv"><summary><strong>${escapeHTML(r.nome)}</strong><span class="muted">${escapeHTML(r.empresa||'')} · ${fmt(r.iniciado_em)}</span><span class="pill ${TOM[r.situacao]||''}">${SITUACAO[r.situacao]||escapeHTML(r.situacao)}</span></summary>
${r.observacao?`<p class="ia-conv-obs">${escapeHTML(r.observacao)}</p>`:''}<ol class="ia-log ia-log-static">${(r.mensagens||[]).filter(m=>m.de!=='sistema').map(m=>`<li class="ia-msg ia-msg-${m.de==='ia'?'ia':'atendente'}"><span class="ia-who">${m.de==='ia'?'IA':'Atendente Digi+'}</span><p>${escapeHTML(m.texto)}</p></li>`).join('')||'<li class="muted">Sem mensagens.</li>'}</ol></details>`).join('')
    :'<p class="muted">Nenhuma conversa ainda.</p>';
  }catch(error){if(e===authEpoch)box.innerHTML=`<p class="muted">Não foi possível carregar: ${escapeHTML(error.message)}</p>`;}
 }
 $('#iaHistRecarregar').onclick=()=>historico();

 // Aba só para a equipe; recarrega ao entrar.
 const baseSwitch=switchSettings;
 switchSettings=function(id,...rest){const r=baseSwitch(id,...rest);if(id==='ia-boleto')carregar();return r;};
 const baseAccess=applyAccessUi;
 applyAccessUi=function(...args){
  baseAccess(...args);
  const tab=$('#settings-tab-ia-boleto');if(tab)tab.hidden=!isAdmin();
  if(!isAdmin()&&!panel.hidden)switchSettings('account');
 };
 const baseLogin=showLogin;
 showLogin=function(...args){config=null;epoch=-1;mensagens=[];desenhar();return baseLogin(...args);};
})();
