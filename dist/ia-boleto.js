// Administração › IA do boleto (docs/plano-diretor.md, Fase 8).
// O robô do Digi+ pede o atendente e a IA conversa com ele para solicitar o boleto. Aqui a equipe
// ApoiarCred escreve o prompt, liga/desliga a IA, testa o prompt num chat (fazendo o papel do atendente)
// e confere as últimas conversas. A chave da IA fica só na VPS (instalador, opção 9).
(function(){
 const panel=$('#settings-ia-boleto');if(!panel)return;
 const isAdmin=()=>!!(currentAccess?.active&&currentAccess.role==='admin');
 const SITUACAO={conversando:'Conversando',boleto_enviado:'Boleto enviado',encaminhar_humano:'Equipe assume',encerrado:'Encerrado',em_andamento:'Em andamento',falhou:'Falhou'};
 const TOM={boleto_enviado:'ok',encaminhar_humano:'warn',encerrado:'',falhou:'err',em_andamento:'',conversando:''};
 const CLIENTE={nome:'Maria de Teste',cpf:'00000000191',email:'maria.teste@exemplo.com',produto:'Empréstimo consignado',convenio:'Governo da Bahia'};
 panel.innerHTML=`<section class="card ia-card"><div class="heading"><div><span class="section-kicker">EQUIPE APOIARCRED · DIGI+</span><h2>IA do boleto</h2>
<p>O robô abre o chat do Digi+, informa o CPF e pede o atendente. A partir daí, a IA conversa com o atendente para solicitar o boleto, seguindo o prompt abaixo.</p></div>
<span id="iaEstado" class="pill">Carregando…</span></div>
<p id="iaChave" class="ia-key muted" role="status"></p>
<form id="iaForm"><fieldset id="iaFields" disabled>
<label class="field" for="iaPrompt">Prompt da IA</label>
<textarea id="iaPrompt" rows="12" maxlength="20000" spellcheck="true" placeholder="Ex.: Cumprimente o atendente, diga que é assistente da correspondente e peça a segunda via do boleto de quitação do contrato do cliente, enviado ao e-mail dele. Se pedirem o número do contrato, informe que não tem…"></textarea>
<p class="ia-hint muted"><span id="iaConta">0</span> / 20.000 caracteres · Os dados do cliente (nome, CPF, e-mail, produto) entram sozinhos no fim do prompt.</p>
<details class="ia-rules"><summary>Regras fixas, que valem sempre</summary><ul>
<li>A IA se apresenta como assistente da correspondente, com autorização do cliente. Nunca diz ser o cliente nem uma pessoa.</li>
<li>Usa só os dados do pedido. Não inventa CPF, e-mail, contrato, valores ou datas.</li>
<li>Fala só do boleto. Se faltar algo, devolve o pedido para a equipe ("Equipe assume").</li>
<li>Termina em: Boleto enviado (pedido emitido), Equipe assume ou Encerrado (o pedido volta para a fila do atendimento).</li></ul></details>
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
<label class="field" for="iaCliEmail">E-mail</label><input id="iaCliEmail" maxlength="160" type="email">
<label class="field" for="iaCliProduto">Produto</label><input id="iaCliProduto" maxlength="120">
<label class="field" for="iaCliConvenio">Convênio</label><input id="iaCliConvenio" maxlength="120">
</fieldset>
<div class="ia-chat"><ol id="iaMensagens" class="ia-log" aria-live="polite" aria-label="Conversa de teste"></ol>
<form id="iaTesteForm" class="ia-compose"><label class="sr-only" for="iaTexto">Mensagem do atendente</label>
<textarea id="iaTexto" rows="2" maxlength="4000" placeholder="Escreva como atendente do Digi+ (Enter envia, Shift+Enter quebra a linha)"></textarea>
<div class="ia-compose-actions"><button type="button" id="iaIaComeca">A IA começa</button><button class="primary" type="submit" id="iaEnviar">Enviar</button></div></form>
<p id="iaTesteStatus" class="muted" role="status"></p></div></div></section>
<section class="card ia-card"><div class="heading"><div><span class="section-kicker">HISTÓRICO</span><h2>Últimas conversas com o Digi+</h2>
<p>Conversas reais da IA com os atendentes. Abra uma para ler.</p></div><button type="button" id="iaHistRecarregar">Atualizar</button></div>
<div id="iaHistorico"><p class="muted">Nenhuma conversa ainda.</p></div></section>`;

 let config=null,epoch=-1,mensagens=[],ocupado=false;
 const fmt=d=>d?new Date(d).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'';
 const cliente=()=>({nome:$('#iaCliNome').value.trim(),cpf:$('#iaCliCpf').value.replace(/\D/g,''),email:$('#iaCliEmail').value.trim(),
  produto:$('#iaCliProduto').value.trim(),convenio:$('#iaCliConvenio').value.trim()});
 function preencherCliente(){$('#iaCliNome').value=CLIENTE.nome;$('#iaCliCpf').value=CLIENTE.cpf;$('#iaCliEmail').value=CLIENTE.email;$('#iaCliProduto').value=CLIENTE.produto;$('#iaCliConvenio').value=CLIENTE.convenio;}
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
  $('#iaConta').textContent=($('#iaPrompt').value.length).toLocaleString('pt-BR');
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
  vps('/api/admin/ia-boleto').then(k=>{if(e!==authEpoch)return;
   $('#iaChave').textContent=k.configurada?`Chave da IA configurada na VPS · modelo ${k.modelo}.`:'A chave da IA ainda não está na VPS. Configure no instalador: sudo bash /opt/apoiarcred-src/instalar.sh, opção 9.';
   $('#iaChave').classList.toggle('ia-key-missing',!k.configurada);
  }).catch(()=>{if(e===authEpoch)$('#iaChave').textContent='Não foi possível consultar a chave da IA na VPS (atualize a VPS para esta versão).';});
  historico();
 }
 $('#iaPrompt').addEventListener('input',()=>{$('#iaConta').textContent=$('#iaPrompt').value.length.toLocaleString('pt-BR');});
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
   :'<li class="ia-empty muted">Escreva a primeira mensagem como atendente, ou clique em "A IA começa".</li>';
  log.scrollTop=log.scrollHeight;
  const fim=mensagens.some(m=>m.de==='ia'&&m.situacao&&m.situacao!=='conversando');
  $('#iaIaComeca').hidden=mensagens.length>0;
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
 $('#iaIaComeca').onclick=()=>perguntar();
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
