// Administração › IA do boleto (docs/plano-diretor.md, Fase 8).
// O robô do Digi+ pede o atendente e a IA conversa com ele para solicitar o boleto. Aqui a equipe
// ApoiarCred escreve o prompt, liga/desliga a IA, testa o prompt num chat (fazendo o papel do atendente)
// e confere as últimas conversas. Fornecedor (Claude, GPT, Gemini, Grok), modelo e chave: salvos só na VPS.
// O sistema não acrescenta nada ao prompt: os dados do cliente entram pelas variáveis {{nome}}, {{cpf}}…
(function(){
 const panel=$('#settings-ia-boleto');if(!panel)return;
 const isAdmin=()=>!!(currentAccess?.active&&currentAccess.role==='admin');
 const SITUACAO={revisao:'Revisão do cliente',na_fila:'Na fila do robô',cancelado:'Cancelado',conversando:'Conversando',boleto_enviado:'Boleto enviado',encaminhar_humano:'Equipe assume',encerrado:'Encerrado',em_andamento:'Em andamento',falhou:'Falhou'};
 const TOM={revisao:'warn',boleto_enviado:'ok',encaminhar_humano:'warn',encerrado:'',falhou:'err',em_andamento:'',conversando:'',na_fila:'',cancelado:''};
 const MOTIVO={email:'E-mail incorreto',endereco:'Endereço incorreto',contrato:'Dados do contrato incorretos',telefone:'Telefone inválido',dados_cliente:'Dados do cliente incorretos',documento:'Falta um documento',outro:'Outro dado'};
 const situacaoNome=(s,m)=>(SITUACAO[s]||s)+(s==='revisao'&&m?' · '+(MOTIVO[m]||m):'');
 const CLIENTE={nome:'Maria de Teste',cpf:'00000000191',telefone:'71999990000',email:'maria.teste@exemplo.com',produto:'Empréstimo consignado',convenio:'Governo da Bahia',valor_parcela:'350,00',data_nascimento:'1980-05-31',endereco:'Rua das Flores, 120, Apto 3 - Centro, Salvador/BA - CEP 40000-000',cep:'40000000',
  nome_mae:'Joana de Teste',nome_pai:'José de Teste',email_2:'maria.outro@exemplo.com',telefone_2:'71988887777',endereco_2:'Av. Sete de Setembro, 50 - Salvador/BA',informacoes_adicionais:''};
 const VARIAVEIS=[['nome','Nome'],['cpf','CPF'],['telefone','Telefone'],['email','E-mail'],['produto','Produto'],['convenio','Convênio'],['valor_parcela','Valor da parcela'],['data_nascimento','Data de nascimento'],['endereco','Endereço'],['cep','CEP'],
  ['nome_mae','Nome da mãe'],['nome_pai','Nome do pai'],['email_2','Segundo e-mail'],['telefone_2','Segundo telefone'],['endereco_2','Segundo endereço'],['informacoes_adicionais','Outras informações']];
 // Dados adicionais que o atendente acrescenta no pedido (Atendimento) e que a IA pode usar.
 const ADICIONAIS=['nome_mae','nome_pai','email_2','telefone_2','endereco_2','informacoes_adicionais'];
 const telFmt=v=>{const d=String(v||'').replace(/\D/g,'');return d.length===10||d.length===11?`(${d.slice(0,2)}) ${d.slice(2,-4)}-${d.slice(-4)}`:String(v||'');};
 const dataBr=v=>{const t=String(v||'').trim(),m=t.match(/^(\d{4})-(\d{2})-(\d{2})/);return m?`${m[3]}/${m[2]}/${m[1]}`:(/^\d{2}\/\d{2}\/\d{4}$/.test(t)?t:'');};
 const cepFmt=v=>{const d=String(v||'').replace(/\D/g,'');return d.length===8?d.slice(0,5)+'-'+d.slice(5):'';};
 const enderecoDe=d=>{d=d||{};const t=k=>String(d[k]||'').replace(/\s+/g,' ').trim();const rua=[t('logradouro'),t('numero'),t('complemento')].filter(Boolean).join(', ');
  const local=[t('cidade'),t('uf').toUpperCase()].filter(Boolean).join('/'),cep=cepFmt(d.cep);return [rua,t('bairro'),local,cep?'CEP '+cep:''].filter(Boolean).join(' - ');};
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
<li><strong>revisao</strong> (com o motivo: e-mail incorreto, endereço incorreto…): um dado do cliente não confere e não há outro. O pedido fica esperando a correção do cliente, como quando o atendente pede revisão; corrigido, a IA tenta de novo sozinha.</li>
<li><strong>encaminhar_humano</strong> ou <strong>encerrado</strong>: o pedido volta para a fila do Atendimento, com a observação.</li></ul></details>
<div class="ia-grid">
<div><label class="field" for="iaOpcao">Texto do botão que chama o atendente</label><input id="iaOpcao" maxlength="300" required><small class="muted">Expressão regular. Ex.: atendente|especialista|outros assuntos</small></div>
<div><label class="field" for="iaTurnos">Máximo de mensagens da IA</label><input id="iaTurnos" type="number" min="2" max="60" step="1" required><small class="muted">Passou disso, a equipe assume.</small></div>
</div>
<div class="ia-grid ia-grid-half">
<div><label class="field" for="iaSimultaneas">Conversas simultâneas</label><input id="iaSimultaneas" type="number" min="1" max="9" step="1" required><small class="muted">De 1 a 9. Cada conversa usa um navegador próprio na VPS.</small></div>
<div><label class="field" for="iaEspera">Espera pelo atendente (minutos)</label><input id="iaEspera" type="number" min="5" max="180" step="1" required><small class="muted">Sem atendente nesse prazo, o pedido volta para a equipe.</small></div>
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
<label class="field" for="iaCliEndereco">Endereço</label><input id="iaCliEndereco" maxlength="300">
<label class="field" for="iaCliCep">CEP</label><input id="iaCliCep" maxlength="9" inputmode="numeric">
<p class="ia-client-sub muted">Dados adicionais (o atendente acrescenta no Atendimento)</p>
<label class="field" for="iaCliMae">Nome da mãe</label><input id="iaCliMae" maxlength="160">
<label class="field" for="iaCliPai">Nome do pai</label><input id="iaCliPai" maxlength="160">
<label class="field" for="iaCliEmail2">Segundo e-mail</label><input id="iaCliEmail2" maxlength="160" type="email">
<label class="field" for="iaCliTelefone2">Segundo telefone</label><input id="iaCliTelefone2" maxlength="20" inputmode="tel">
<label class="field" for="iaCliEndereco2">Segundo endereço</label><input id="iaCliEndereco2" maxlength="300">
<label class="field" for="iaCliInfo">Outras informações</label><input id="iaCliInfo" maxlength="300">
</fieldset>
<div class="ia-chat"><ol id="iaMensagens" class="ia-log" aria-live="polite" aria-label="Conversa de teste"></ol>
<form id="iaTesteForm" class="ia-compose"><label class="sr-only" for="iaTexto">Mensagem do atendente</label>
<textarea id="iaTexto" rows="2" maxlength="4000" placeholder="Escreva como atendente do Digi+ (Enter envia, Shift+Enter quebra a linha)"></textarea>
<div class="ia-compose-actions"><button class="primary" type="submit" id="iaEnviar">Enviar</button></div></form>
<p id="iaTesteStatus" class="muted" role="status"></p></div></div></section>
<section class="card ia-card" id="iaRealCard"><div class="heading"><div><span class="section-kicker">VALIDAR COM CASO REAL</span><h2>Conversa real com o Digi+</h2>
<p>Escolha um pedido de boleto Digi+ do Atendimento e escreva o prompt deste teste. O robô abre um chat real com o atendente e a IA usa o mesmo fornecedor e modelo. O desfecho vale para o pedido: boleto enviado marca como emitido; qualquer outro devolve para a equipe. Com o chat aberto, você pode <strong>assumir a conversa</strong> e escrever ao atendente no lugar da IA.</p></div>
<button type="button" id="iaRealRecarregar">Atualizar lista</button></div>
<div class="ia-test ia-real">
<form id="iaRealForm" class="ia-real-setup"><fieldset id="iaRealFields">
<label class="field" for="iaRealPedido">Pedido do Atendimento</label><select id="iaRealPedido" required><option value="">Carregando…</option></select>
<p id="iaRealCliente" class="ia-real-client muted"></p>
<label class="field" for="iaRealPrompt">Prompt do teste</label>
<div class="ia-vars" id="iaRealVars" role="group" aria-label="Inserir variável no prompt do teste">${VARIAVEIS.map(([v,l])=>`<button type="button" class="ia-var" data-var="${v}" title="Insere {{${v}}}">${l}</button>`).join('')}</div>
<textarea id="iaRealPrompt" rows="9" maxlength="20000" placeholder="Prompt só para este teste. Use as variáveis para os dados do cliente."></textarea>
<div class="ia-real-tools"><button type="button" id="iaRealCopiar">Copiar o prompt principal</button><span class="muted"><span id="iaRealConta">0</span> / 20.000</span></div>
<details class="ia-rules"><summary>Prévia com este cliente</summary><pre id="iaRealPrevia" class="ia-preview"></pre></details>
<div class="actions"><button class="primary" type="submit" id="iaRealIniciar">Iniciar conversa real</button><span id="iaRealStatus" class="muted" role="status"></span></div>
</fieldset></form>
<div class="ia-chat ia-real-live"><div class="ia-real-head"><div><strong id="iaRealNome">Nenhum teste em andamento</strong><small id="iaRealInfo" class="muted"></small></div><span id="iaRealSituacao" class="pill" hidden></span>
<div class="ia-real-acoes"><button type="button" id="iaRealAssumir" class="primary" hidden>Assumir conversa</button><button type="button" id="iaRealDevolver" hidden>Devolver para a IA</button><button type="button" id="iaRealCancelar" class="danger" hidden>Cancelar</button></div></div>
<ol id="iaRealLog" class="ia-log" aria-live="polite" aria-label="Conversa real em tempo real"><li class="ia-empty muted">Inicie um teste para acompanhar a conversa em tempo real.</li></ol>
<form id="iaRealEquipe" class="ia-compose ia-real-equipe" hidden><label class="sr-only" for="iaRealTexto">Mensagem para o atendente do Digi+</label>
<textarea id="iaRealTexto" rows="2" maxlength="2000" placeholder="Escreva para o atendente do Digi+ (Enter envia, Shift+Enter quebra a linha)"></textarea>
<div class="ia-compose-actions ia-real-fim"><button type="button" id="iaRealConfirmar" title="O pedido fica como emitido e o robô fecha o chat">Boleto confirmado</button><button type="button" id="iaRealEncerrar" title="O pedido volta para a fila do Atendimento e o robô fecha o chat">Encerrar e devolver à equipe</button><button class="primary" type="submit" id="iaRealEnviar">Enviar ao atendente</button></div>
<p id="iaRealEquipeStatus" class="muted" role="status"></p></form></div></div></section>
<section class="card ia-card"><div class="heading"><div><span class="section-kicker">HISTÓRICO</span><h2>Últimas conversas com o Digi+</h2>
<p>Conversas reais da IA com os atendentes. Abra uma para ler.</p></div><button type="button" id="iaHistRecarregar">Atualizar</button></div>
<div id="iaHistorico"><p class="muted">Nenhuma conversa ainda.</p></div></section>`;

 let config=null,epoch=-1,mensagens=[],ocupado=false;
 const fmt=d=>d?new Date(d).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'';
 const cliente=()=>({nome:$('#iaCliNome').value.trim(),cpf:$('#iaCliCpf').value.replace(/\D/g,''),telefone:$('#iaCliTelefone').value.replace(/\D/g,''),email:$('#iaCliEmail').value.trim(),
  produto:$('#iaCliProduto').value.trim(),convenio:$('#iaCliConvenio').value.trim(),valor_parcela:$('#iaCliParcela').value.trim(),data_nascimento:$('#iaCliNascimento').value,endereco:$('#iaCliEndereco').value.trim(),cep:$('#iaCliCep').value.replace(/\D/g,''),
  nome_mae:$('#iaCliMae').value.trim(),nome_pai:$('#iaCliPai').value.trim(),email_2:$('#iaCliEmail2').value.trim(),telefone_2:$('#iaCliTelefone2').value.replace(/\D/g,''),
  endereco_2:$('#iaCliEndereco2').value.trim(),informacoes_adicionais:$('#iaCliInfo').value.trim()});
 function preencherCliente(){$('#iaCliParcela').value=CLIENTE.valor_parcela;$('#iaCliNascimento').value=CLIENTE.data_nascimento;$('#iaCliEndereco').value=CLIENTE.endereco;$('#iaCliCep').value=CLIENTE.cep;$('#iaCliNome').value=CLIENTE.nome;$('#iaCliCpf').value=CLIENTE.cpf;$('#iaCliTelefone').value=CLIENTE.telefone;$('#iaCliEmail').value=CLIENTE.email;$('#iaCliProduto').value=CLIENTE.produto;$('#iaCliConvenio').value=CLIENTE.convenio;
  $('#iaCliMae').value=CLIENTE.nome_mae;$('#iaCliPai').value=CLIENTE.nome_pai;$('#iaCliEmail2').value=CLIENTE.email_2;$('#iaCliTelefone2').value=CLIENTE.telefone_2;$('#iaCliEndereco2').value=CLIENTE.endereco_2;$('#iaCliInfo').value=CLIENTE.informacoes_adicionais;}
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
  config=c;$('#iaPrompt').value=c.prompt||'';$('#iaOpcao').value=c.opcao_atendente;$('#iaTurnos').value=c.max_turnos;$('#iaSimultaneas').value=c.simultaneas??9;$('#iaEspera').value=c.espera_atendente_min??90;$('#iaAtivo').checked=!!c.ativo;
  $('#iaConta').textContent=($('#iaPrompt').value.length).toLocaleString('pt-BR');previa();
  $('#iaStatus').textContent=c.atualizado_em?'Salvo em '+fmt(c.atualizado_em)+(c.fila?` · ${c.fila} pedido(s) Digi+ aguardando a IA`:'')+(c.em_andamento?` · ${c.em_andamento} conversa(s) agora`:''):'';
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
  historico();casos();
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
  $('#iaPrevia').textContent=substituir($('#iaPrompt').value,dados)||'(prompt vazio)';
 }
 function substituir(texto,dados){
  return texto.replace(/\{\{\s*([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g,(m,v)=>{const k=v.toLowerCase();if(!VARIAVEIS.some(([x])=>x===k))return m;
   return k==='valor_parcela'?reais(dados.valor_parcela):k==='data_nascimento'?dataBr(dados.data_nascimento):k==='cep'?cepFmt(dados.cep):k==='telefone_2'?telFmt(dados.telefone_2):(dados[k]||'');});
 }
 panel.querySelectorAll('.ia-vars').forEach(g=>g.onclick=ev=>{
  const b=ev.target.closest('[data-var]');if(!b)return;const t=g.id==='iaRealVars'?$('#iaRealPrompt'):$('#iaPrompt'),tag='{{'+b.dataset.var+'}}';
  const i=t.selectionStart??t.value.length,j=t.selectionEnd??i;t.setRangeText(tag,i,j,'end');t.focus();t.dispatchEvent(new Event('input'));
 });
 $('#iaPrompt').addEventListener('input',()=>{$('#iaConta').textContent=$('#iaPrompt').value.length.toLocaleString('pt-BR');previa();});
 panel.querySelector('.ia-client').addEventListener('input',previa);
 $('#iaForm').onsubmit=async ev=>{
  ev.preventDefault();const e=authEpoch,status=$('#iaStatus');status.textContent='Salvando…';$('#iaFields').disabled=true;
  try{
   const c=await sbRequest('/rest/v1/rpc/admin_ia_boleto_config',{method:'POST',body:JSON.stringify({p_input:{prompt:$('#iaPrompt').value,
    opcao_atendente:$('#iaOpcao').value,max_turnos:Number($('#iaTurnos').value),simultaneas:Number($('#iaSimultaneas').value),
    espera_atendente_min:Number($('#iaEspera').value),ativo:$('#iaAtivo').checked}})});
   if(e!==authEpoch)return;aplicar(c);toast(c.ativo?'IA do boleto salva e ativa.':'IA do boleto salva (desligada).');
  }catch(error){if(e===authEpoch)status.textContent='Não foi possível salvar: '+error.message;}
  finally{if(e===authEpoch)$('#iaFields').disabled=false;}
 };

 // Chat de teste.
 function desenhar(){
  const log=$('#iaMensagens');
  log.innerHTML=mensagens.length?mensagens.map(m=>`<li class="ia-msg ia-msg-${m.de}"><span class="ia-who">${m.de==='ia'?'IA':'Atendente (você)'}</span><p>${escapeHTML(m.texto||'(sem mensagem)')}</p>${m.situacao&&m.situacao!=='conversando'||m.observacao?`<small class="ia-meta">${m.situacao?`<span class="pill ${TOM[m.situacao]||''}">${escapeHTML(situacaoNome(m.situacao,m.motivo))}</span>`:''}${m.observacao?' '+escapeHTML(m.observacao):''}</small>`:''}</li>`).join('')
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
   mensagens.push({de:'ia',texto:r.mensagem,situacao:r.situacao,motivo:r.motivo,observacao:r.observacao});status.textContent='';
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

 // Validação com caso real: pedido do Atendimento + prompt do teste; a conversa é acompanhada em tempo real.
 let lista=[],teste=null,timer=null;
 const ABERTA=s=>s==='na_fila'||s==='em_andamento';
 const fmtCpf=c=>String(c||'').replace(/\D/g,'').replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/,'$1.$2.$3-$4');
 const escolhido=()=>lista.find(c=>c.id===$('#iaRealPedido').value);
 function previaReal(){
  const c=escolhido(),t=$('#iaRealPrompt').value;$('#iaRealConta').textContent=t.length.toLocaleString('pt-BR');
  $('#iaRealCliente').textContent=c?[c.empresa,'CPF '+fmtCpf(c.cpf),c.convenio,'pedido de '+fmt(c.created_at),c.ultima_ia?'última IA: '+(SITUACAO[c.ultima_ia]||c.ultima_ia):''].filter(Boolean).join(' · '):'';
  $('#iaRealPrevia').textContent=c?(substituir(t,{...c,...Object.fromEntries(ADICIONAIS.map(k=>[k,c.adicionais?.[k]||''])),cpf:fmtCpf(c.cpf),endereco:enderecoDe(c.dados),cep:c.dados?.cep})||'(prompt vazio)'):'Escolha um pedido.';
 }
 async function casos(){
  if(!isAdmin()||panel.hidden)return;const e=authEpoch,sel=$('#iaRealPedido'),antes=sel.value;
  try{
   const r=await sbRequest('/rest/v1/rpc/admin_ia_boleto_casos',{method:'POST',body:'{}'});
   if(e!==authEpoch)return;lista=r.casos||[];
   sel.innerHTML=lista.length?'<option value="">Escolha o pedido</option>'+lista.map(c=>`<option value="${c.id}">${escapeHTML(c.nome||'Sem nome')} · ${fmtCpf(c.cpf)}${c.empresa?' · '+escapeHTML(c.empresa):''}</option>`).join('')
    :'<option value="">Nenhum pedido de boleto Digi+ aguardando</option>';
   if(lista.some(c=>c.id===antes))sel.value=antes;previaReal();
   if(r.teste&&r.teste!==teste?.id)acompanhar(r.teste);
  }catch(error){if(e===authEpoch)$('#iaRealStatus').textContent='Não foi possível carregar os pedidos: '+error.message;}
 }
 function desenharReal(){
  const log=$('#iaRealLog'),aberta=teste&&ABERTA(teste.situacao),fim=log.scrollHeight-log.scrollTop-log.clientHeight<40;
  $('#iaRealNome').textContent=teste?(teste.nome||'Cliente')+(teste.empresa?' · '+teste.empresa:''):'Nenhum teste em andamento';
  const pill=$('#iaRealSituacao');pill.hidden=!teste;
  if(teste){pill.textContent=situacaoNome(teste.situacao,teste.motivo);pill.className='pill '+(TOM[teste.situacao]||'')+(aberta?' ia-live':'');}
  // Equipe no comando: a IA para; quem assumiu escreve ao atendente e dá o desfecho.
  const chat=teste?.situacao==='em_andamento',eq=chat&&!!teste.equipe,meu=eq&&!!teste.equipe_eu;
  if(eq){pill.textContent='Equipe no comando · '+(teste.equipe_nome||'equipe');pill.className='pill warn ia-live';}
  $('#iaRealAssumir').hidden=!chat||meu;$('#iaRealAssumir').textContent=eq?'Assumir no lugar de '+(teste.equipe_nome||'quem assumiu'):'Assumir conversa';
  $('#iaRealDevolver').hidden=!eq;$('#iaRealEquipe').hidden=!meu;
  $('#iaRealCancelar').hidden=!aberta;$('#iaRealIniciar').disabled=!!(aberta&&teste.teste);
  $('#iaRealInfo').textContent=teste?(aberta?(teste.teste?'Teste':'Conversa da fila')+' · ao vivo · atualiza a cada 3 segundos · último sinal do robô '+fmtHora(teste.atualizado_em)
   +(eq&&!meu?' · '+teste.equipe_nome+' está escrevendo ao atendente':''):(teste.observacao||'Conversa encerrada.')):'';
  const msgs=teste?.mensagens||[],pendentes=chat?teste.pendentes||[]:[];
  log.innerHTML=msgs.length||pendentes.length?msgs.map(m=>m.de==='sistema'?`<li class="ia-msg ia-msg-sistema"><p>${escapeHTML(m.texto)}${m.em?' · '+fmtHora(m.em*1000):''}</p></li>`
   :`<li class="ia-msg ia-msg-${m.de==='atendente'?'atendente':m.de==='equipe'?'equipe':'ia'}"><span class="ia-who">${quem(m)}${m.em?' · '+fmtHora(m.em*1000):''}</span><p>${escapeHTML(m.texto)}</p></li>`).join('')
   +pendentes.map(m=>`<li class="ia-msg ia-msg-equipe is-pending"><span class="ia-who">${escapeHTML('Equipe · '+(m.por||''))} · enviando…</span><p>${escapeHTML(m.texto)}</p></li>`).join('')
   :`<li class="ia-empty muted">${teste?'Aguardando o robô abrir o chat…':'Inicie um teste para acompanhar a conversa em tempo real.'}</li>`;
  if(fim)log.scrollTop=log.scrollHeight;
 }
 const quem=m=>m.de==='ia'?'IA':m.de==='equipe'?escapeHTML('Equipe · '+(m.por||'')):'Atendente Digi+';
 const fmtHora=d=>d?new Date(d).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit',second:'2-digit'}):'';
 async function acompanhar(id){
  clearTimeout(timer);const e=authEpoch;
  try{
   const r=await sbRequest('/rest/v1/rpc/admin_ia_boleto_acompanhar',{method:'POST',body:JSON.stringify({p_conversa:id})});
   if(e!==authEpoch)return;const eraAberta=teste&&teste.id===id&&ABERTA(teste.situacao);teste=r;desenharReal();
   if(r&&ABERTA(r.situacao)){if(!panel.hidden)timer=setTimeout(()=>acompanhar(id),3000);}
   else if(eraAberta){toast('Teste encerrado: '+(SITUACAO[r?.situacao]||'fim')+'.');historico();casos();}
  }catch(error){if(e===authEpoch){$('#iaRealInfo').textContent='Sem conexão, tentando de novo… ('+error.message+')';timer=setTimeout(()=>acompanhar(id),6000);}}
 }
 $('#iaRealPedido').onchange=previaReal;
 $('#iaRealPrompt').addEventListener('input',previaReal);
 $('#iaRealCopiar').onclick=()=>{const t=$('#iaRealPrompt');if(t.value.trim()&&!confirm('Substituir o prompt do teste pelo prompt principal?'))return;t.value=$('#iaPrompt').value;previaReal();t.focus();};
 $('#iaRealRecarregar').onclick=()=>casos();
 $('#iaRealForm').onsubmit=async ev=>{
  ev.preventDefault();const c=escolhido(),status=$('#iaRealStatus');
  if(!c){status.textContent='Escolha o pedido.';$('#iaRealPedido').focus();return;}
  if(!$('#iaRealPrompt').value.trim()){status.textContent='Escreva o prompt do teste.';$('#iaRealPrompt').focus();return;}
  if(!confirm(`O robô vai abrir um chat real no Digi+ para ${c.nome} e pedir o boleto. O pedido sai da fila da equipe enquanto a conversa durar. Continuar?`))return;
  $('#iaRealFields').disabled=true;status.textContent='Enviando para o robô…';
  try{
   const id=await sbRequest('/rest/v1/rpc/admin_ia_boleto_validar',{method:'POST',body:JSON.stringify({p_pedido:c.id,p_prompt:$('#iaRealPrompt').value})});
   status.textContent='Teste na fila. O robô começa em alguns segundos.';teste=null;acompanhar(id);casos();
  }catch(error){status.textContent='Não foi possível iniciar: '+error.message;}
  finally{$('#iaRealFields').disabled=false;desenharReal();}
 };

 // A equipe assume a conversa: a IA para, as mensagens do painel vão para o chat real (o robô envia).
 async function equipe(rpc,body,msg){
  const e=authEpoch,status=$('#iaRealEquipeStatus');
  try{const r=await sbRequest('/rest/v1/rpc/'+rpc,{method:'POST',body:JSON.stringify({p_conversa:teste.id,...body})});
   if(e!==authEpoch)return null;if(r){teste=r;desenharReal();}if(msg)toast(msg);acompanhar(teste.id);return r;}
  catch(error){if(e===authEpoch){status.textContent=error.message;toast(error.message);}return null;}
 }
 $('#iaRealAssumir').onclick=async()=>{
  if(!teste)return;const b=$('#iaRealAssumir');b.disabled=true;
  const r=await equipe('admin_ia_boleto_assumir',{p_assumir:true},'Você assumiu a conversa. A IA parou de responder.');
  b.disabled=false;if(r)$('#iaRealTexto').focus();
 };
 $('#iaRealDevolver').onclick=async()=>{
  if(!teste||!confirm('Devolver a conversa para a IA? Mensagens que o robô ainda não enviou são descartadas.'))return;
  await equipe('admin_ia_boleto_assumir',{p_assumir:false},'A IA voltou a conduzir a conversa.');
 };
 $('#iaRealEquipe').onsubmit=async ev=>{
  ev.preventDefault();const campo=$('#iaRealTexto'),texto=campo.value.trim(),b=$('#iaRealEnviar');if(!texto||!teste||b.disabled)return;
  b.disabled=true;$('#iaRealEquipeStatus').textContent='Enviando para o robô…';
  const r=await equipe('admin_ia_boleto_enviar',{p_texto:texto});
  b.disabled=false;if(r){campo.value='';$('#iaRealEquipeStatus').textContent='O robô envia em alguns segundos.';campo.focus();}
 };
 $('#iaRealTexto').addEventListener('keydown',ev=>{if(ev.key==='Enter'&&!ev.shiftKey){ev.preventDefault();$('#iaRealEquipe').requestSubmit();}});
 $('#iaRealConfirmar').onclick=()=>{
  if(!teste||!confirm('Confirmar que o atendente enviou o boleto? O pedido fica como emitido e o robô fecha o chat.'))return;
  equipe('admin_ia_boleto_finalizar',{p_situacao:'boleto_enviado'},'Boleto confirmado. Pedido emitido.');
 };
 $('#iaRealEncerrar').onclick=()=>{
  if(!teste)return;const motivo=prompt('Encerrar a conversa e devolver o pedido à fila do Atendimento. Observação para a equipe (opcional):','');
  if(motivo===null)return;equipe('admin_ia_boleto_finalizar',{p_situacao:'encaminhar_humano',p_observacao:motivo.trim()||null},'Conversa encerrada. Pedido devolvido à equipe.');
 };
 $('#iaRealCancelar').onclick=async()=>{
  if(!teste||!confirm('Cancelar o teste? O robô fecha o chat e o pedido volta para a equipe.'))return;
  try{await sbRequest('/rest/v1/rpc/admin_ia_boleto_cancelar',{method:'POST',body:JSON.stringify({p_conversa:teste.id})});acompanhar(teste.id);}
  catch(error){toast('Não foi possível cancelar: '+error.message);}
 };
 desenharReal();

 // Histórico.
 async function historico(){
  const e=authEpoch,box=$('#iaHistorico');
  try{
   const rows=await sbRequest('/rest/v1/rpc/admin_ia_boleto_conversas',{method:'POST',body:JSON.stringify({p_limit:30})});
   if(e!==authEpoch)return;
   box.innerHTML=rows.length?rows.map(r=>`<details class="ia-conv"><summary><strong>${escapeHTML(r.nome)}</strong><span class="muted">${escapeHTML(r.empresa||'')} · ${fmt(r.iniciado_em)}${r.teste?' · teste com caso real':''}</span><span class="pill ${r.equipe&&ABERTA(r.situacao)?'warn':TOM[r.situacao]||''}">${escapeHTML(r.equipe&&ABERTA(r.situacao)?'Equipe no comando · '+(r.equipe_nome||''):situacaoNome(r.situacao,r.motivo))}</span></summary>
${ABERTA(r.situacao)?`<div class="actions"><button type="button" class="primary" data-ia-acompanhar="${escapeHTML(r.id)}">Acompanhar ao vivo e assumir</button></div>`:''}
${r.observacao?`<p class="ia-conv-obs">${escapeHTML(r.observacao)}</p>`:''}<ol class="ia-log ia-log-static">${(r.mensagens||[]).filter(m=>m.de!=='sistema').map(m=>`<li class="ia-msg ia-msg-${m.de==='atendente'?'atendente':m.de==='equipe'?'equipe':'ia'}"><span class="ia-who">${quem(m)}</span><p>${escapeHTML(m.texto)}</p></li>`).join('')||'<li class="muted">Sem mensagens.</li>'}</ol></details>`).join('')
    :'<p class="muted">Nenhuma conversa ainda.</p>';
  }catch(error){if(e===authEpoch)box.innerHTML=`<p class="muted">Não foi possível carregar: ${escapeHTML(error.message)}</p>`;}
 }
 $('#iaHistRecarregar').onclick=()=>historico();
 $('#iaHistorico').addEventListener('click',ev=>{
  const b=ev.target.closest('[data-ia-acompanhar]');if(!b)return;
  teste=null;acompanhar(b.dataset.iaAcompanhar);$('#iaRealCard').scrollIntoView?.({behavior:'smooth',block:'start'});
 });

 // Aba só para a equipe; recarrega ao entrar.
 const baseSwitch=switchSettings;
 switchSettings=function(id,...rest){const r=baseSwitch(id,...rest);if(id==='ia-boleto'){carregar();if(teste&&ABERTA(teste.situacao))acompanhar(teste.id);}else clearTimeout(timer);return r;};
 const baseAccess=applyAccessUi;
 applyAccessUi=function(...args){
  baseAccess(...args);
  const tab=$('#settings-tab-ia-boleto');if(tab)tab.hidden=!isAdmin();
  if(!isAdmin()&&!panel.hidden)switchSettings('account');
 };
 const baseLogin=showLogin;
 showLogin=function(...args){config=null;epoch=-1;mensagens=[];desenhar();clearTimeout(timer);teste=null;lista=[];desenharReal();return baseLogin(...args);};
})();
