// Higienização de dados por CPF (banco: upgrade_higienizacao.sql; VPS: vps/higienizacao.py).
// - Página "Higienização de dados": um CPF por vez ou em lote (planilha ou clientes do CRM), com prévia de custo.
// - Resultado: melhor telefone, telefones com nota (0 a 100) e selo, motivos, dados do titular e endereços.
//   Dados de outras pessoas são descartados na VPS (LGPD) e nunca chegam aqui.
// - Administração › Higienização (equipe ApoiarCred): liga o módulo, prazo de guarda e a requisição da API
//   (método e URL com {{cpf}}; autorização, cabeçalhos e corpo só se precisar), com teste por CPF.
// Carrega depois de pedidos.js (usa o botão "Solicitação de boleto" como referência no menu).
(function(){
 const settingsPage=$('#settings');if(!settingsPage)return;
 const esc=v=>escapeHTML(v==null?'':String(v));
 const rpc=(nome,corpo)=>sbRequest('/rest/v1/rpc/'+nome,{method:'POST',body:JSON.stringify(corpo||{})});
 const money=v=>Number(v||0).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const when=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'—';
 const num=v=>Number(v||0).toLocaleString('pt-BR');
 const cpfTxt=v=>String(v||'').replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/,'$1.$2.$3-$4');
 const fone=v=>String(v||'').replace(/^(\d{2})(\d{4,5})(\d{4})$/,'($1) $2-$3');
 const dataBR=v=>v?String(v).slice(0,10).split('-').reverse().join('/'):'—';
 const mesBR=v=>v?String(v).slice(0,7).split('-').reverse().join('/'):'—';
 const access=()=>typeof currentAccess==='object'&&currentAccess?currentAccess:null;
 const isAdmin=()=>Boolean(authenticated&&access()?.active&&access()?.role==='admin');
 const SELO={otimo:['Ótimo','otimo','#0F7A50'],bom:['Bom','bom','#2563A8'],duvidoso:['Duvidoso','duv','#B7791F'],descartar:['Descartar','desc','#B23A2B']};
 const STATUS={fila:['Na fila',''],processando:['Consultando','run'],concluido:['Concluída','ok'],sem_dados:['Sem dados',''],erro:['Erro','warn']};
 const selo=s=>SELO[s]?`<span class="hig-selo ${SELO[s][1]}">${SELO[s][0]}</span>`:'<span class="muted">—</span>';
 const situacao=h=>{const [t,c]=STATUS[h.status]||[h.status,''];return `<span class="pill ${c}">${esc(t)}</span>`+(h.reaproveitada?'<span class="cell-sub muted">Reaproveitada · sem custo</span>':'');};
 const nota=t=>`<span class="hig-nota" style="--n:${Math.max(0,Math.min(100,t.score))}%;--c:${SELO[t.selo]?.[2]||'#888'}"><i></i><b>${esc(t.score)}</b></span>`;

 // ---------- Menu e página ----------
 const nav=document.querySelector('aside nav');
 const navBtn=document.createElement('button');navBtn.type='button';navBtn.dataset.page='higienizacao';navBtn.hidden=true;
 navBtn.title='Higienização de dados';navBtn.setAttribute('aria-label','Higienização de dados');
 navBtn.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z"/><path d="M9 12l2 2 4-4"/></svg><span>Higienização</span>';
 navBtn.onclick=()=>navigate('higienizacao');
 const ref=nav?.querySelector('button[data-page="boletos"]')||nav?.querySelector('.nav-modules');
 if(ref)ref.after(navBtn);else nav?.querySelector('button[data-page="settings"]')?.before(navBtn);

 const page=document.createElement('section');page.id='higienizacao';page.className='hide hig';page.setAttribute('aria-labelledby','higTitle');
 page.innerHTML=`<header class="page-head"><div><h1 id="higTitle">Higienização de dados</h1>
 <p>Informe o CPF e receba os telefones do cliente com nota e selo, além de endereços e e-mails. Telefones Ótimos ou Bons vão sozinhos para a ficha do cliente no CRM.</p></div>
 <div class="page-actions"><span id="higCreditos" class="pill"></span><button type="button" data-hig-refresh>Atualizar</button></div></header>
 <div class="segmented" role="group" aria-label="Tipo de consulta"><button type="button" data-hig-aba="individual" aria-pressed="true">Um CPF</button><button type="button" data-hig-aba="lote" aria-pressed="false">Em lote</button></div>
 <div id="higIndividual">
  <section class="card"><form id="higForm" class="hig-linha" novalidate><div><label class="field" for="higCpf">CPF do cliente</label>
   <input id="higCpf" inputmode="numeric" maxlength="14" placeholder="000.000.000-00" autocomplete="off" required></div>
   <button class="primary" type="submit">Higienizar</button><p id="higStatus" class="muted" role="status"></p></form></section>
  <section class="card"><div class="heading"><div><h2>Consultas recentes</h2><p>Abra uma consulta para ver todos os telefones, a nota de cada um e os motivos.</p></div></div>
   <div class="table-wrap"><table class="hig-tabela"><thead><tr><th>Data</th><th>Cliente</th><th>Melhor telefone</th><th>Selo</th><th>Situação</th><th>Ação</th></tr></thead><tbody id="higRows"></tbody></table></div></section>
 </div>
 <div id="higLote" hidden>
  <section class="card" id="higNovoLote"><div class="heading"><div><h2>Novo lote</h2><p>Até 10.000 CPFs. CPFs já higienizados dentro do prazo de guarda são reaproveitados sem custo.</p></div></div>
   <div class="segmented" role="group" aria-label="Origem dos CPFs"><button type="button" data-hig-origem="planilha" aria-pressed="true">Planilha</button><button type="button" data-hig-origem="crm" aria-pressed="false">Clientes do CRM</button></div>
   <div id="higOrigemPlanilha"><label class="hig-drop" for="higArquivo"><strong>Arraste a planilha aqui ou clique para escolher</strong>
    <span class="muted">Excel (.xlsx) ou CSV. Usamos a coluna "CPF" (ou a primeira coluna com CPFs).</span><span id="higArquivoNome" class="hig-arquivo"></span>
    <input id="higArquivo" type="file" accept=".xlsx,.xls,.csv,.txt" hidden></label>
    <details class="hig-colar"><summary>Ou cole os CPFs</summary><textarea id="higColar" rows="4" placeholder="Um CPF por linha"></textarea></details></div>
   <div id="higOrigemCrm" hidden><p class="hig-crm-info" id="higCrmInfo"></p></div>
   <div class="hig-linha"><div><label class="field" for="higLoteNome">Nome do lote</label><input id="higLoteNome" maxlength="120" placeholder="Ex.: Base SIAPE dezembro"></div></div>
   <div id="higPrevia" class="hig-previa" hidden></div>
   <div class="actions"><button type="button" class="primary" id="higEnviarLote" disabled>Enviar lote</button><span id="higLoteStatus" class="muted" role="status"></span></div></section>
  <section class="card" id="higLotesCard"><div class="heading"><div><h2>Lotes</h2><p>Quantos telefones saíram em cada selo. Abra o lote para ver os CPFs ou baixe o resultado em planilha.</p></div></div>
   <div class="table-wrap"><table class="hig-tabela"><thead><tr><th>Lote</th><th>Progresso</th><th>Ótimo</th><th>Bom</th><th>Duvidoso</th><th>Descartar</th><th>Sem dados</th><th>Ação</th></tr></thead><tbody id="higLotesRows"></tbody></table></div></section>
  <section class="card" id="higLoteDetalhe" hidden></section>
 </div>`;
 settingsPage.before(page);
 page.addEventListener('click',e=>{if(e.target.closest('[data-hig-recarga]'))window.recarga?.abrir();});
 const drawer=document.createElement('dialog');drawer.className='hig-drawer';drawer.setAttribute('aria-labelledby','higDrawerTitulo');document.body.append(drawer);

 let info=null,infoEpoch=-1,aba='individual',origem='planilha',cpfsPlanilha=[],previa=null,lotes=[],consultas=[],loteAberto=null,loteDados=null,ocupado=false;
 const visivel=()=>authenticated&&currentPage==='higienizacao'&&document.visibilityState!=='hidden';
 function desenharCreditos(){
  const el=$('#higCreditos');if(!info){el.textContent='';return;}
  if(!info.cobrar){el.textContent='Sem cobrança';el.className='pill ok';return;}
  el.textContent=`Saldo ${money(info.saldo_reais??0)} · ${money(info.preco)} por CPF`;el.className='pill '+(info.saldo>0?'':'warn');
 }
 async function carregarInfo(force){
  if(!authenticated)return;
  if(!force&&infoEpoch===authEpoch&&info)return;
  const e=authEpoch;
  try{const r=await rpc('higienizacao_info');if(e!==authEpoch)return;info=r;infoEpoch=e;}
  catch{if(e===authEpoch){info=null;infoEpoch=-1;}}
  navBtn.hidden=!info?.disponivel;
  if(navBtn.hidden&&currentPage==='higienizacao')navigate('dashboard');
  desenharCreditos();
 }

 // ---------- Um CPF ----------
 $('#higCpf').oninput=e=>{const d=e.target.value.replace(/\D/g,'').slice(0,11);e.target.value=d.replace(/^(\d{3})(\d)/,'$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/,'$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/,'.$1-$2');};
 $('#higForm').onsubmit=async e=>{
  e.preventDefault();if(ocupado)return;
  const cpf=$('#higCpf').value.replace(/\D/g,'');
  if(cpf.length!==11)return $('#higStatus').textContent='Informe os 11 números do CPF.';
  ocupado=true;$('#higStatus').textContent='Enviando…';
  try{const r=await rpc('higienizacao_solicitar',{p_cpf:cpf});
   $('#higCpf').value='';$('#higStatus').textContent=r.reaproveitados?'CPF já higienizado: resultado reaproveitado sem custo.':'Na fila. O resultado aparece abaixo em alguns segundos.';
   await carregarConsultas();carregarInfo(true);if(r.reaproveitados&&r.id)abrir(r.id);}
  catch(error){$('#higStatus').textContent=error.message;}
  finally{ocupado=false;}
 };
 async function carregarConsultas(){
  const e=authEpoch;
  try{const r=await rpc('higienizacao_listar',{p_limit:50});if(e!==authEpoch)return;consultas=r||[];}
  catch(error){if(e===authEpoch)$('#higRows').innerHTML=`<tr><td colspan="6" class="empty">${esc(error.message)}</td></tr>`;return;}
  $('#higRows').innerHTML=consultas.map(h=>`<tr><td>${when(h.criado_em)}</td><td><strong>${esc(h.nome||'—')}</strong><span class="cell-sub muted">${cpfTxt(h.cpf)}</span></td>
<td>${h.melhor_telefone?`<strong class="hig-fone">${fone(h.melhor_telefone)}</strong>${h.no_crm?'<span class="cell-sub muted">Na ficha do CRM</span>':''}`:'<span class="muted">—</span>'}</td>
<td>${selo(h.melhor_selo)}</td><td>${situacao(h)}${h.erro&&h.status!=='concluido'?`<span class="cell-sub muted">${esc(h.erro)}</span>`:''}</td>
<td>${h.status==='concluido'&&h.tem_resultado?`<button type="button" data-hig-ver="${esc(h.id)}">Ver</button>`:''}</td></tr>`).join('')
   ||'<tr><td colspan="6" class="empty">Nenhuma consulta ainda.</td></tr>';
 }

 // ---------- Resultado ----------
 async function abrir(id){
  drawer.innerHTML='<p class="muted" style="padding:24px">Carregando…</p>';if(!drawer.open)drawer.showModal();
  try{desenharResultado(await rpc('higienizacao_detalhe',{p_id:id}));}
  catch(error){drawer.innerHTML=`<div class="heading"><h2 id="higDrawerTitulo">Consulta</h2><button type="button" data-hig-fechar>Fechar</button></div><p class="muted">${esc(error.message)}</p>`;}
 }
 function desenharResultado(h){
  const r=h.resultado||{},tels=r.telefones||[],m=tels[0];
  const d=r.descartados||{},desc=[['pessoas_nos_telefones','pessoa(s) que já usaram os telefones'],['vizinhos','vizinho(s)'],['familiares','familiar(es)'],['veiculos','veículo(s)']]
   .filter(([k])=>d[k]).map(([k,t])=>`${num(d[k])} ${t}`).join(', ');
  drawer.innerHTML=`<div class="heading"><div><span class="section-kicker">HIGIENIZAÇÃO · ${esc(cpfTxt(h.cpf))}</span><h2 id="higDrawerTitulo">${esc(r.nome||h.nome||'Cliente')}</h2>
  <p class="muted">Consultado em ${when(h.concluido_em)}${h.reaproveitada?' · resultado reaproveitado':''} · guardado até ${dataBR(h.expira_em)}</p></div><button type="button" data-hig-fechar>Fechar</button></div>
  ${r.obito?'<p class="notice">A fonte indica óbito do titular.</p>':''}
  ${m?`<div class="hig-best"><div><span class="section-kicker">MELHOR TELEFONE</span><div class="hig-best-num">${fone(m.numero)}</div>
   <div class="hig-motivos">${(m.motivos||[]).map(x=>`<span>${esc(x)}</span>`).join('')}</div></div>
   <div class="hig-best-lado">${selo(m.selo)}<strong>${esc(m.score)}<small>/100</small></strong>${h.no_crm?'<small class="muted">Já está na ficha do CRM</small>':['otimo','bom'].includes(m.selo)?'<small class="muted">Vai para a ficha se o cliente estiver no CRM</small>':''}</div></div>`
   :'<p class="muted">Nenhum telefone encontrado.</p>'}
  ${tels.length?`<h3>Telefones (${tels.length})</h3><div class="table-wrap"><table class="hig-tabela"><thead><tr><th>Telefone</th><th>Nota</th><th>Selo</th><th>Último uso</th><th>Por quê</th></tr></thead><tbody>
   ${tels.map(t=>`<tr><td><strong class="hig-fone">${fone(t.numero)}</strong><span class="cell-sub muted">${t.tipo==='celular'?'Celular':'Fixo'}</span></td><td>${nota(t)}</td><td>${selo(t.selo)}</td>
   <td>${mesBR(t.ultimo_uso)}</td><td><div class="hig-motivos">${(t.motivos||[]).map(x=>`<span>${esc(x)}</span>`).join('')}</div></td></tr>`).join('')}</tbody></table></div>`:''}
  <h3>Dados do titular</h3><dl class="hig-kv"><div><dt>Nome</dt><dd>${esc(r.nome||'—')}</dd></div><div><dt>CPF</dt><dd>${cpfTxt(h.cpf)}</dd></div>
   <div><dt>Nascimento</dt><dd>${dataBR(r.nascimento)}</dd></div><div><dt>Mãe</dt><dd>${esc(r.nome_mae||'—')}</dd></div>
   <div><dt>Sexo</dt><dd>${esc({F:'Feminino',M:'Masculino'}[r.sexo]||'—')}</dd></div><div><dt>Situação na Receita</dt><dd>${esc(r.situacao_rf||'—')}</dd></div></dl>
  ${(r.enderecos||[]).length?`<h3>Endereços</h3><ul class="hig-lista">${r.enderecos.map(e=>`<li><strong>${esc([e.logradouro,e.numero].filter(Boolean).join(', '))}</strong>${e.complemento?' · '+esc(e.complemento):''}
   <span class="cell-sub muted">${esc([e.bairro,e.cidade&&e.uf?e.cidade+'/'+e.uf:e.cidade,e.cep?e.cep.replace(/^(\d{5})(\d{3})$/,'$1-$2'):''].filter(Boolean).join(' · '))}${e.atualizado?' · atualizado em '+dataBR(e.atualizado):''}</span></li>`).join('')}</ul>`:''}
  ${(r.emails||[]).length?`<h3>E-mails</h3><ul class="hig-lista">${r.emails.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:''}
  <p class="hig-lgpd muted">LGPD: só os dados do titular foram guardados.${desc?' Descartados: '+esc(desc)+'.':''}</p>`;
 }
 drawer.addEventListener('click',e=>{if(e.target.closest('[data-hig-fechar]'))drawer.close();});
 page.addEventListener('click',e=>{const v=e.target.closest('[data-hig-ver]');if(v)abrir(v.dataset.higVer);});

 // ---------- Em lote ----------
 function trocarAba(a){aba=a;page.querySelectorAll('[data-hig-aba]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.higAba===a)));
  $('#higIndividual').hidden=a!=='individual';$('#higLote').hidden=a!=='lote';atualizar();}
 page.querySelectorAll('[data-hig-aba]').forEach(b=>b.onclick=()=>trocarAba(b.dataset.higAba));
 function trocarOrigem(o){origem=o;page.querySelectorAll('[data-hig-origem]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.higOrigem===o)));
  $('#higOrigemPlanilha').hidden=o!=='planilha';$('#higOrigemCrm').hidden=o!=='crm';
  $('#higCrmInfo').textContent=info?`Todos os ${num(info.clientes_crm)} clientes do seu CRM. Os telefones Ótimos e Bons atualizam a ficha de cada um.`:'';
  if(o==='crm'&&!$('#higLoteNome').value)$('#higLoteNome').value='Clientes do CRM · '+new Date().toLocaleDateString('pt-BR');
  calcularPrevia();}
 page.querySelectorAll('[data-hig-origem]').forEach(b=>b.onclick=()=>trocarOrigem(b.dataset.higOrigem));
 function cpfsDaTabela(linhas){
  if(!linhas.length)return [];
  const cab=(linhas[0]||[]).map(c=>String(c||'').trim().toLowerCase());
  let col=cab.findIndex(c=>/\bcpf\b/.test(c));let inicio=col>=0?1:0;
  if(col<0){const largura=Math.max(...linhas.slice(0,20).map(l=>l.length));
   for(let c=0;c<largura&&col<0;c++)if(linhas.slice(0,20).filter(l=>{const d=String(l[c]??'').replace(/\D/g,'');return d.length>=9&&d.length<=11;}).length>=Math.min(3,linhas.length))col=c;}
  if(col<0)return [];
  return linhas.slice(inicio).map(l=>String(l[col]??'').replace(/\D/g,'')).filter(Boolean);
 }
 async function lerArquivo(file){
  $('#higArquivoNome').textContent=file.name+' · lendo…';
  try{
   let linhas;
   if(/\.(csv|txt)$/i.test(file.name)){const t=await file.text();linhas=t.split(/\r?\n/).map(l=>l.split(/[;,\t]/));}
   else{if(typeof XLSX==='undefined')throw Error('Leitor de Excel indisponível. Use CSV.');
    const wb=XLSX.read(await file.arrayBuffer(),{type:'array'});linhas=XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:false,defval:''});}
   cpfsPlanilha=cpfsDaTabela(linhas);
   $('#higArquivoNome').textContent=`${file.name} · ${num(cpfsPlanilha.length)} CPF(s) encontrados`;
   if(!$('#higLoteNome').value)$('#higLoteNome').value=file.name.replace(/\.[^.]+$/,'').slice(0,120);
  }catch(error){cpfsPlanilha=[];$('#higArquivoNome').textContent=error.message;}
  calcularPrevia();
 }
 $('#higArquivo').onchange=e=>{const f=e.target.files?.[0];if(f)lerArquivo(f);e.target.value='';};
 const drop=page.querySelector('.hig-drop');
 drop.addEventListener('dragover',e=>{e.preventDefault();drop.classList.add('over');});
 drop.addEventListener('dragleave',()=>drop.classList.remove('over'));
 drop.addEventListener('drop',e=>{e.preventDefault();drop.classList.remove('over');const f=e.dataTransfer?.files?.[0];if(f)lerArquivo(f);});
 let colarTimer=0;
 $('#higColar').oninput=()=>{clearTimeout(colarTimer);colarTimer=setTimeout(()=>{cpfsPlanilha=$('#higColar').value.split(/[\s,;]+/).map(v=>v.replace(/\D/g,'')).filter(Boolean);
  $('#higArquivoNome').textContent=cpfsPlanilha.length?`${num(cpfsPlanilha.length)} CPF(s) colados`:'';calcularPrevia();},400);};
 async function calcularPrevia(){
  const box=$('#higPrevia');previa=null;$('#higEnviarLote').disabled=true;
  if(origem==='planilha'&&!cpfsPlanilha.length){box.hidden=true;return;}
  box.hidden=false;box.innerHTML='<p class="muted">Calculando…</p>';
  try{previa=await rpc('higienizacao_previa',origem==='crm'?{p_crm:true}:{p_cpfs:cpfsPlanilha.slice(0,10001)});}
  catch(error){box.innerHTML=`<p class="muted">${esc(error.message)}</p>`;return;}
  const p=previa,falta=p.cobrar&&p.novos>p.saldo;
  box.innerHTML=`<div class="hig-previa-grid"><div><b>${num(p.total)}</b><span>CPFs na lista</span></div><div><b>${num(p.invalidos+p.repetidos)}</b><span>inválidos ou repetidos</span></div>
   <div><b>${num(p.reaproveitados)}</b><span>já higienizados · sem custo</span></div><div><b>${num(p.novos)}</b><span>novas consultas</span></div>
   <div class="hig-custo"><b>${p.cobrar?money(p.custo):'Sem custo'}</b><span>${p.cobrar?`${money(p.preco)} por CPF · saldo ${money(p.saldo_reais??0)}`:'Empresa sem cobrança'}</span></div></div>
   ${p.invalidos?`<p class="muted">CPFs inválidos não são enviados${p.invalidos_exemplos?.length?' (ex.: '+p.invalidos_exemplos.map(cpfTxt).map(esc).join(', ')+')':''}.</p>`:''}
   ${falta?`<p class="notice">Saldo suficiente para ${num(Math.max(0,p.saldo))} consulta(s). <button type="button" class="link" data-hig-recarga>Fazer recarga</button></p>`:''}`;
  $('#higEnviarLote').disabled=falta||(p.novos+p.reaproveitados)===0;
 }
 $('#higEnviarLote').onclick=async()=>{
  const nome=$('#higLoteNome').value.trim();if(!nome)return $('#higLoteStatus').textContent='Dê um nome ao lote.';
  const b=$('#higEnviarLote');b.disabled=true;$('#higLoteStatus').textContent='Enviando…';
  try{const r=await rpc('higienizacao_lote_criar',origem==='crm'?{p_nome:nome,p_crm:true}:{p_nome:nome,p_cpfs:cpfsPlanilha});
   toast(`Lote enviado: ${num(r.novos)} consulta(s) na fila${r.reaproveitados?` e ${num(r.reaproveitados)} reaproveitada(s)`:''}.`);
   cpfsPlanilha=[];$('#higColar').value='';$('#higArquivoNome').textContent='';$('#higLoteNome').value='';$('#higPrevia').hidden=true;$('#higLoteStatus').textContent='';
   carregarInfo(true);await carregarLotes();abrirLote(r.lote_id);}
  catch(error){$('#higLoteStatus').textContent=error.message;b.disabled=false;}
 };
 const progresso=l=>{const feito=l.total-l.pendentes,pct=l.total?Math.round(feito*100/l.total):0;
  return `<div class="hig-bar" title="${pct}%"><i style="width:${pct}%"></i></div><span class="cell-sub muted">${num(feito)} de ${num(l.total)}${l.pausado&&l.pendentes?' · pausado':l.pendentes?'':' · concluído'}</span>`;};
 async function carregarLotes(){
  const e=authEpoch;
  try{const r=await rpc('higienizacao_lotes',{p_limit:50});if(e!==authEpoch)return;lotes=r||[];}
  catch(error){if(e===authEpoch)$('#higLotesRows').innerHTML=`<tr><td colspan="8" class="empty">${esc(error.message)}</td></tr>`;return;}
  $('#higLotesRows').innerHTML=lotes.map(l=>`<tr><td><strong>${esc(l.nome)}</strong><span class="cell-sub muted">${when(l.criado_em)} · ${l.origem==='crm'?'Clientes do CRM':'Planilha'}</span></td>
<td class="hig-prog">${progresso(l)}</td><td>${num(l.otimo)}</td><td>${num(l.bom)}</td><td>${num(l.duvidoso)}</td><td>${num(l.descartar)}</td><td>${num(l.sem_dados+l.erros)}</td>
<td><div class="hig-acoes"><button type="button" data-hig-lote="${esc(l.id)}">Abrir</button><button type="button" data-hig-exportar="${esc(l.id)}" title="Baixar o resultado em planilha">Baixar</button></div></td></tr>`).join('')||'<tr><td colspan="8" class="empty">Nenhum lote ainda.</td></tr>';
  if(loteAberto)carregarLote();
 }
 function abrirLote(id){loteAberto=id;loteDados=null;$('#higLoteDetalhe').hidden=false;$('#higNovoLote').hidden=true;$('#higLotesCard').hidden=true;
  $('#higLoteDetalhe').innerHTML='<p class="muted">Carregando…</p>';carregarLote();}
 function fecharLote(){loteAberto=null;loteDados=null;$('#higLoteDetalhe').hidden=true;$('#higNovoLote').hidden=false;$('#higLotesCard').hidden=false;carregarLotes();}
 async function carregarLote(){
  const id=loteAberto;if(!id)return;
  try{const r=await rpc('higienizacao_lote',{p_id:id});if(id!==loteAberto)return;loteDados=r;}
  catch(error){$('#higLoteDetalhe').innerHTML=`<p class="muted">${esc(error.message)}</p>`;return;}
  const r=loteDados,itens=r.itens||[],l=lotes.find(x=>x.id===id)||{};
  const conta=f=>itens.filter(f).length,pend=conta(i=>['fila','processando'].includes(i.status));
  const resumo={total:itens.length,pendentes:pend,pausado:r.pausado};
  $('#higLoteDetalhe').innerHTML=`<div class="heading"><div><button type="button" class="hig-voltar" data-hig-voltar>← Lotes</button><h2>${esc(r.nome)}</h2>
   <p class="muted">${when(r.criado_em)} · ${r.origem==='crm'?'Clientes do CRM':'Planilha'} · ${num(conta(i=>i.no_crm))} telefone(s) já na ficha do CRM</p></div>
   <div class="actions">${pend?`<button type="button" data-hig-pausar="${r.pausado?'0':'1'}">${r.pausado?'Retomar':'Pausar'}</button>`:''}<button type="button" data-hig-exportar="${esc(r.id)}">Baixar resultado</button></div></div>
   <div class="hig-prog-grande">${progresso(resumo)}</div>
   <div class="hig-stats"><div><b>${num(itens.length)}</b><span>CPFs</span></div><div class="otimo"><b>${num(conta(i=>i.melhor_selo==='otimo'))}</b><span>Ótimo</span></div>
    <div class="bom"><b>${num(conta(i=>i.melhor_selo==='bom'))}</b><span>Bom</span></div><div class="duv"><b>${num(conta(i=>['duvidoso','descartar'].includes(i.melhor_selo)))}</b><span>Duvidoso ou descartar</span></div>
    <div><b>${num(conta(i=>['sem_dados','erro'].includes(i.status)))}</b><span>Sem dados ou erro</span></div></div>
   <div class="table-wrap"><table class="hig-tabela"><thead><tr><th>Cliente</th><th>Melhor telefone</th><th>Selo</th><th>Outros telefones</th><th>Situação</th><th>Ação</th></tr></thead><tbody>
   ${itens.slice(0,500).map(i=>`<tr><td><strong>${esc(i.nome||'—')}</strong><span class="cell-sub muted">${cpfTxt(i.cpf)}</span></td>
    <td>${i.melhor_telefone?`<strong class="hig-fone">${fone(i.melhor_telefone)}</strong>${i.no_crm?'<span class="cell-sub muted">Na ficha do CRM</span>':''}`:'—'}</td><td>${selo(i.melhor_selo)}</td>
    <td>${(i.outros||[]).map(t=>`<span class="hig-outro">${fone(t.numero)} ${selo(t.selo)}</span>`).join('')||'—'}</td>
    <td>${situacao(i)}${i.erro&&i.status!=='concluido'?`<span class="cell-sub muted">${esc(i.erro)}</span>`:''}</td><td>${i.status==='concluido'?`<button type="button" data-hig-ver="${esc(i.id)}">Ver</button>`:''}</td></tr>`).join('')}
   </tbody></table></div>${itens.length>500?`<p class="muted">Mostrando 500 de ${num(itens.length)}. Baixe o resultado para ver todos.</p>`:''}`;
 }
 page.addEventListener('click',async e=>{
  const a=e.target.closest('[data-hig-lote]');if(a)return abrirLote(a.dataset.higLote);
  if(e.target.closest('[data-hig-voltar]'))return fecharLote();
  const p=e.target.closest('[data-hig-pausar]');
  if(p){p.disabled=true;try{await rpc('higienizacao_lote_pausar',{p_id:loteAberto,p_pausado:p.dataset.higPausar==='1'});toast(p.dataset.higPausar==='1'?'Lote pausado.':'Lote retomado.');await carregarLote();}catch(error){toast(error.message);p.disabled=false;}return;}
  const x=e.target.closest('[data-hig-exportar]');if(x)return exportar(x.dataset.higExportar||loteAberto,x);
  if(e.target.closest('[data-hig-refresh]')){carregarInfo(true);atualizar();}
 });
 // Baixa o resultado completo do lote: aba "Resumo" (um CPF por linha) e abas "Celulares" e "Fixos" (um telefone por linha).
 let baixando=false;
 async function exportar(id,botao){
  if(!id||baixando)return;baixando=true;const texto=botao?.textContent;
  try{
   const itens=[];let lote=null;
   do{if(botao){botao.disabled=true;botao.textContent=lote?`Baixando ${num(itens.length)} de ${num(lote.total)}…`:'Baixando…';}
    const r=await rpc('higienizacao_lote_exportar',{p_id:id,p_offset:itens.length,p_limit:1000});lote=lote||r;
    if(!r.itens?.length)break;itens.push(...r.itens);}while(itens.length<lote.total);
   const SN={otimo:'Ótimo',bom:'Bom',duvidoso:'Duvidoso',descartar:'Descartar'};
   const nasc=v=>v?String(v).slice(0,10).split('-').reverse().join('/'):'';
   const end=e=>e?[[e.logradouro,e.numero].filter(Boolean).join(', '),e.complemento,e.bairro,[e.cidade,e.uf].filter(Boolean).join('/'),e.cep?e.cep.replace(/^(\d{5})(\d{3})$/,'$1-$2'):''].filter(Boolean).join(' · '):'';
   // Celulares e fixos separados: colunas próprias no Resumo e uma aba para cada tipo.
   const CEL=3,FIX=2,cab=['CPF','Nome','Nascimento','Situação','Melhor telefone','Tipo','Selo','Nota','Na ficha do CRM'];
   for(let n=1;n<=CEL;n++)cab.push(n===1?'Melhor celular':'Celular '+n,n===1?'Selo do celular':'Selo celular '+n);
   for(let n=1;n<=FIX;n++)cab.push(n===1?'Melhor fixo':'Fixo '+n,n===1?'Selo do fixo':'Selo fixo '+n);
   cab.push('Celulares','Fixos','E-mail','Endereço');
   const cabTel=['CPF','Nome','Posição','Telefone','Nota','Selo','Último uso','Por quê'];
   const resumo=[cab],celulares=[cabTel],fixos=[cabTel];
   const tipo=f=>f?.tipo==='celular'?'Celular':f?.tipo==='fixo'?'Fixo':'';
   for(const i of itens){
    const t=Array.isArray(i.telefones)?i.telefones:[],m=t[0];
    const cel=t.filter(f=>f.tipo==='celular'),fix=t.filter(f=>f.tipo!=='celular');
    const linha=[cpfTxt(i.cpf),i.nome||'',nasc(i.nascimento),(STATUS[i.status]||[i.status])[0]+(i.erro&&i.status!=='concluido'?' · '+i.erro:''),
     i.melhor_telefone||'',i.melhor_telefone?tipo(m):'',SN[i.melhor_selo]||'',m?.score??'',i.no_crm?'Sim':'Não'];
    for(let n=0;n<CEL;n++)linha.push(cel[n]?.numero||'',SN[cel[n]?.selo]||'');
    for(let n=0;n<FIX;n++)linha.push(fix[n]?.numero||'',SN[fix[n]?.selo]||'');
    linha.push(cel.length,fix.length,(i.emails||[])[0]||'',end((i.enderecos||[])[0]));resumo.push(linha);
    const fone=(lista,dest)=>lista.forEach((f,k)=>dest.push([cpfTxt(i.cpf),i.nome||'',k+1,f.numero||'',f.score??'',SN[f.selo]||'',
     f.ultimo_uso?f.ultimo_uso.split('-').reverse().join('/'):'',(f.motivos||[]).join('; ')]));
    fone(cel,celulares);fone(fix,fixos);
   }
   const nome=('higienizacao-'+(lote?.nome||'lote')).replace(/[^\wÀ-ú.-]+/g,'-').slice(0,80);
   if(typeof XLSX!=='undefined'){const wb=XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(resumo),'Resumo');XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(celulares),'Celulares');XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet(fixos),'Fixos');
    XLSX.writeFile(wb,nome+'.xlsx');}
   else{const csv=resumo.map(l=>l.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(';')).join('\n');
    const url=URL.createObjectURL(new Blob(['﻿'+csv],{type:'text/csv'}));const link=document.createElement('a');link.href=url;link.download=nome+'.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
   toast(`Planilha baixada: ${num(itens.length)} CPF(s).`);
  }catch(error){toast(error.message);}
  finally{baixando=false;if(botao){botao.disabled=false;botao.textContent=texto;}}
 }

 // ---------- Atualização ----------
 function atualizar(){
  if(!authenticated||currentPage!=='higienizacao')return;
  if(aba==='individual')carregarConsultas();else carregarLotes();
 }
 setInterval(()=>{
  if(!visivel())return;
  const pendente=aba==='individual'?consultas.some(h=>['fila','processando'].includes(h.status)):(loteAberto?(loteDados?.itens||[]).some(i=>['fila','processando'].includes(i.status)):lotes.some(l=>l.pendentes));
  if(pendente)atualizar();
 },5000);
 const baseNavigate=navigate;
 navigate=function(target,...rest){
  const result=baseNavigate(target,...rest);
  const on=target==='higienizacao';
  page.classList.toggle('hide',!on);navBtn.classList.toggle('active',on);
  if(on){$('#pageBreadcrumb').textContent='Higienização de dados';carregarInfo(true);atualizar();}
  return result;
 };
 const baseAccess=applyAccessUi;
 applyAccessUi=function(...args){
  let result,failure=null;
  try{result=baseAccess.apply(this,args);}catch(error){failure=error;}
  if(authenticated&&infoEpoch!==authEpoch)carregarInfo();
  const tab=$('#settings-tab-higienizacao');if(tab)tab.hidden=!isAdmin();
  if(!isAdmin()&&!$('#settings-higienizacao')?.hidden)switchSettings('account');
  if(failure)console.error('applyAccessUi',failure);
  return result;
 };
 document.addEventListener('apoiarcred:acesso',()=>{if(authenticated&&infoEpoch!==authEpoch)carregarInfo();});
 const baseLogin=showLogin;
 showLogin=function(...args){info=null;infoEpoch=-1;consultas=[];lotes=[];loteAberto=null;loteDados=null;navBtn.hidden=true;if(drawer.open)drawer.close();
  $('#higRows').innerHTML='';$('#higLotesRows').innerHTML='';return baseLogin(...args);};

 // ---------- Administração › Higienização ----------
 const painel=$('#settings-higienizacao');if(!painel)return;
 painel.innerHTML=`<section class="card hig-admin"><div class="heading"><div><span class="section-kicker">EQUIPE APOIARCRED</span><h2>Higienização de dados</h2>
 <p>Com o módulo ligado, as empresas higienizam CPFs. O preço padrão vale para todas; em Parceiros você pode dar um preço próprio a cada promotora.</p></div><span id="higAdmEstado" class="pill">Carregando…</span></div>
 <div class="hig-adm-linha"><label class="hig-switch"><input type="checkbox" id="higAdmAtivo"><span>Módulo ligado</span></label>
  <div><label class="field" for="higAdmTtl">Guardar resultado</label><select id="higAdmTtl"><option value="30">30 dias</option><option value="60">60 dias</option><option value="90">90 dias</option><option value="180">180 dias</option><option value="365">365 dias</option></select></div>
  <form id="higAdmPrecoForm" class="hig-adm-preco"><label class="field" for="higAdmPreco">Preço padrão por CPF (R$)</label>
   <div class="hig-adm-preco-linha"><input id="higAdmPreco" type="number" min="0.01" max="100000" step="0.01" inputmode="decimal" required><button type="submit">Salvar preço</button></div></form>
  <div class="hig-adm-info" id="higAdmInfo"></div></div></section>
 <section class="card hig-admin"><div class="heading"><div><span class="section-kicker">API · FICA SÓ NA VPS</span><h2>Requisição</h2>
 <p>Só o método e o endereço são obrigatórios. O sistema troca <code class="hig-var">{{cpf}}</code> pelo CPF de cada consulta. Autorização, cabeçalhos e corpo, só se a API pedir.</p></div></div>
 <form id="higReq" novalidate>
  <div class="hig-req-linha"><div><label class="field" for="higMetodo">Método</label><select id="higMetodo"><option>GET</option><option>POST</option></select></div>
   <div class="hig-req-url"><label class="field" for="higUrl">Endereço (URL)</label><input id="higUrl" class="hig-mono" maxlength="2000" spellcheck="false" placeholder="https://api.fornecedor.com.br/v1/pessoas/{{cpf}}"></div></div>
  <p class="hig-vars">Inserir: <button type="button" class="hig-var" data-hig-var="{{cpf}}">{{cpf}}</button><button type="button" class="hig-var" data-hig-var="{{cpf_formatado}}">{{cpf_formatado}}</button><small class="muted">somente números · 000.000.000-00</small></p>
  <div id="higBlocos"></div>
  <div class="hig-adds"><button type="button" data-hig-add="auth">+ Autorização</button><button type="button" data-hig-add="cabecalho">+ Cabeçalho</button><button type="button" data-hig-add="corpo">+ Corpo (JSON)</button></div>
  <div class="hig-req-linha"><div><label class="field" for="higTimeout">Tempo limite</label><select id="higTimeout"><option value="10">10 s</option><option value="20">20 s</option><option value="30">30 s</option><option value="60">60 s</option><option value="120">120 s</option></select></div>
   <div><label class="field" for="higIntervalo">Intervalo entre consultas</label><select id="higIntervalo"><option value="0">Sem intervalo</option><option value="0.5">0,5 s</option><option value="1">1 s</option><option value="2">2 s</option><option value="3">3 s</option><option value="5">5 s</option><option value="10">10 s</option><option value="30">30 s</option><option value="60">60 s</option></select></div>
   <div><label class="field" for="higLimiteDia">Máximo de requisições por dia</label><input id="higLimiteDia" type="number" min="1" max="1000000" step="1" inputmode="numeric" placeholder="Sem limite"></div></div>
  <p class="muted hig-dica">Com intervalo, as consultas saem uma por vez, esperando o tempo escolhido entre uma e outra (útil se a API limita requisições). Sem intervalo, até 4 ao mesmo tempo. Com máximo por dia, ao atingir o número o robô pausa e as consultas esperam na fila até a meia-noite (horário de Brasília), quando recomeçam sozinhas. Os testes abaixo também contam.</p>
  <p id="higUso" class="hig-uso" role="status" hidden></p>
  <div class="actions"><button class="primary" type="submit">Salvar requisição</button><button type="button" id="higRemover" class="danger" hidden>Remover configuração</button><span id="higReqStatus" class="muted" role="status"></span></div>
 </form></section>
 <section class="card hig-admin"><div class="heading"><div><span class="section-kicker">TESTE</span><h2>Testar requisição</h2><p>Envia a requisição do formulário (mesmo sem salvar) com um CPF e mostra o que seria guardado. Dados de outras pessoas aparecem como descartados.</p></div></div>
 <form id="higTeste" class="hig-linha" novalidate><div><label class="field" for="higTesteCpf">CPF de teste</label><input id="higTesteCpf" inputmode="numeric" maxlength="14" placeholder="000.000.000-00" autocomplete="off"></div>
  <button class="primary" type="submit">Testar</button></form><div id="higTesteSaida"></div></section>`;

 let cfg=null,blocos={auth:null,cabecalhos:[],corpo:null},admEpoch=-1;
 async function vps(path,body){
  await refreshSession();
  const r=await fetch(path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(150000)});
  const v=await r.json().catch(()=>({}));
  if(!r.ok)throw Error(v.error?.message||'A VPS não respondeu. Atualize a VPS.');
  return v.data;
 }
 const salvo=f=>f?`Salvo (termina em ${f}). Deixe em branco para manter.`:'';
 function desenharBlocos(){
  const metodo=$('#higMetodo').value,a=blocos.auth;
  let html='';
  if(a){const tipo=a.tipo||'bearer';
   html+=`<div class="hig-bloco" data-bloco="auth"><div class="hig-bloco-cab"><b>Autorização</b><button type="button" class="hig-rm" data-hig-rm="auth">Remover</button></div>
    <div class="segmented" role="group" aria-label="Tipo de autorização">${[['bearer','Bearer (token)'],['header','Chave no cabeçalho'],['basic','Usuário e senha']].map(([v,t])=>`<button type="button" data-hig-auth="${v}" aria-pressed="${tipo===v}">${t}</button>`).join('')}</div>
    <div class="hig-req-linha">${tipo==='bearer'?`<div class="hig-req-url"><label class="field">Token<input data-f="token" type="password" autocomplete="new-password" class="hig-mono" value="${esc(a.token||'')}" placeholder="${esc(salvo(a.final)||'Cole o token')}"></label></div>`
     :tipo==='header'?`<div><label class="field">Nome do cabeçalho<input data-f="nome" class="hig-mono" value="${esc(a.nome||'x-api-key')}"></label></div><div class="hig-req-url"><label class="field">Chave<input data-f="valor" type="password" autocomplete="new-password" class="hig-mono" value="${esc(a.valor||'')}" placeholder="${esc(salvo(a.final)||'Cole a chave')}"></label></div>`
     :`<div><label class="field">Usuário<input data-f="usuario" autocomplete="off" value="${esc(a.usuario||'')}"></label></div><div class="hig-req-url"><label class="field">Senha<input data-f="senha" type="password" autocomplete="new-password" value="${esc(a.senha||'')}" placeholder="${esc(salvo(a.final)||'Senha')}"></label></div>`}</div></div>`;}
  blocos.cabecalhos.forEach((c,i)=>{html+=`<div class="hig-bloco" data-bloco="cab" data-i="${i}"><div class="hig-bloco-cab"><b>Cabeçalho</b><button type="button" class="hig-rm" data-hig-rm="cab" data-i="${i}">Remover</button></div>
    <div class="hig-req-linha"><div><label class="field">Nome<input data-f="nome" class="hig-mono" value="${esc(c.nome||'')}" placeholder="X-Exemplo"></label></div>
    <div class="hig-req-url"><label class="field">Valor<input data-f="valor" class="hig-mono" ${c.secreto?`type="password" autocomplete="new-password" value="${esc(c.novo||'')}" placeholder="${esc(salvo(c.final))}"`:`value="${esc(c.valor||'')}"`}></label></div></div></div>`;});
  if(blocos.corpo!=null&&metodo==='POST')html+=`<div class="hig-bloco" data-bloco="corpo"><div class="hig-bloco-cab"><b>Corpo (JSON)</b><button type="button" class="hig-rm" data-hig-rm="corpo">Remover</button></div>
    <textarea data-f="corpo" class="hig-mono" rows="5" spellcheck="false" placeholder='{ "documento": "{{cpf}}" }'>${esc(blocos.corpo)}</textarea></div>`;
  $('#higBlocos').innerHTML=html;
  painel.querySelector('[data-hig-add="auth"]').hidden=!!a;
  painel.querySelector('[data-hig-add="corpo"]').hidden=metodo!=='POST'||blocos.corpo!=null;
 }
 // Lê o que está digitado nos blocos (para não perder ao redesenhar).
 function lerBlocos(){
  const v=(sel,f)=>painel.querySelector(`${sel} [data-f="${f}"]`)?.value;
  if(blocos.auth){const t=blocos.auth.tipo;
   if(t==='bearer')blocos.auth.token=v('[data-bloco="auth"]','token')||'';
   else if(t==='header'){blocos.auth.nome=v('[data-bloco="auth"]','nome')||'';blocos.auth.valor=v('[data-bloco="auth"]','valor')||'';}
   else{blocos.auth.usuario=v('[data-bloco="auth"]','usuario')||'';blocos.auth.senha=v('[data-bloco="auth"]','senha')||'';}}
  blocos.cabecalhos.forEach((c,i)=>{const s=`[data-bloco="cab"][data-i="${i}"]`;c.nome=v(s,'nome')||'';const val=v(s,'valor');if(c.secreto)c.novo=val||'';else c.valor=val||'';});
  if(blocos.corpo!=null){const t=painel.querySelector('[data-bloco="corpo"] textarea');if(t)blocos.corpo=t.value;}
 }
 function limiteDia(){const v=$('#higLimiteDia').value.trim();return v===''?0:Number(v);}
 function desenharUso(c){
  const u=c?.uso,el=$('#higUso');if(!el)return;
  if(!u){el.hidden=true;return;}
  el.hidden=false;el.className='hig-uso'+(u.atingido?' atingido':'');
  el.innerHTML=u.limite?`Hoje: <b>${num(u.usadas)}</b> de <b>${num(u.limite)}</b> requisições${u.atingido?' · <b>limite atingido</b>, o robô volta à meia-noite (Brasília)':` · restam ${num(u.restantes)}`}`
   :`Hoje: <b>${num(u.usadas)}</b> requisições · sem limite por dia`;
 }
 function montarPayload(){
  lerBlocos();
  const a=blocos.auth;let auth=null;
  if(a){auth={tipo:a.tipo};if(a.tipo==='bearer')auth.token=a.token||null;else if(a.tipo==='header'){auth.nome=a.nome;auth.valor=a.valor||null;}else{auth.usuario=a.usuario;auth.senha=a.senha||null;}}
  return {metodo:$('#higMetodo').value,url:$('#higUrl').value.trim(),timeout:Number($('#higTimeout').value),intervalo:Number($('#higIntervalo').value),limite_dia:limiteDia(),auth,
   cabecalhos:blocos.cabecalhos.map(c=>({nome:c.nome.trim(),valor:c.secreto?(c.novo||null):c.valor})),
   corpo:$('#higMetodo').value==='POST'&&blocos.corpo!=null&&blocos.corpo.trim()?blocos.corpo:null};
 }
 function preencher(c){
  cfg=c;$('#higMetodo').value=c.metodo||'GET';$('#higUrl').value=c.url||'';$('#higTimeout').value=String([10,20,30,60,120].includes(c.timeout)?c.timeout:30);
  {const v=String(c.intervalo||0),sel=$('#higIntervalo');if(![...sel.options].some(o=>o.value===v))sel.add(new Option(v.replace('.',',')+' s',v));sel.value=v;}
  $('#higLimiteDia').value=c.limite_dia?String(c.limite_dia):'';desenharUso(c);
  blocos={auth:c.auth?{...c.auth}:null,cabecalhos:(c.cabecalhos||[]).map(x=>({...x})),corpo:c.corpo??null};
  $('#higRemover').hidden=!c.configurada;desenharBlocos();
 }
 painel.addEventListener('click',e=>{
  const add=e.target.closest('[data-hig-add]');
  if(add){lerBlocos();const k=add.dataset.higAdd;
   if(k==='auth')blocos.auth={tipo:'bearer'};else if(k==='cabecalho'){if(blocos.cabecalhos.length>=20)return toast('Até 20 cabeçalhos.');blocos.cabecalhos.push({nome:'',valor:''});}
   else blocos.corpo='{\n  "cpf": "{{cpf}}"\n}';
   desenharBlocos();return;}
  const rm=e.target.closest('[data-hig-rm]');
  if(rm){lerBlocos();const k=rm.dataset.higRm;if(k==='auth')blocos.auth=null;else if(k==='corpo')blocos.corpo=null;else blocos.cabecalhos.splice(Number(rm.dataset.i),1);desenharBlocos();return;}
  const t=e.target.closest('[data-hig-auth]');
  if(t){lerBlocos();if(blocos.auth.tipo!==t.dataset.higAuth)blocos.auth={tipo:t.dataset.higAuth,final:blocos.auth.tipo===t.dataset.higAuth?blocos.auth.final:null};desenharBlocos();return;}
  const v=e.target.closest('[data-hig-var]');
  if(v){const i=$('#higUrl'),s=i.selectionStart??i.value.length;i.value=i.value.slice(0,s)+v.dataset.higVar+i.value.slice(i.selectionEnd??s);i.focus();i.selectionStart=i.selectionEnd=s+v.dataset.higVar.length;}
 });
 $('#higMetodo').onchange=()=>{lerBlocos();desenharBlocos();};
 $('#higReq').onsubmit=async e=>{e.preventDefault();$('#higReqStatus').textContent='Salvando…';
  try{preencher(await vps('/api/admin/higienizacao/config',montarPayload()));$('#higReqStatus').textContent='';toast('Requisição salva na VPS.');carregarAdmin();}
  catch(error){$('#higReqStatus').textContent=error.message;}};
 $('#higRemover').onclick=async()=>{if(!confirm('Remover a requisição da API? As consultas na fila vão dar erro até salvar outra.'))return;
  try{preencher(await vps('/api/admin/higienizacao/remover',{}));toast('Requisição removida.');}catch(error){$('#higReqStatus').textContent=error.message;}};
 $('#higTesteCpf').oninput=$('#higCpf').oninput;
 $('#higTeste').onsubmit=async e=>{e.preventDefault();const cpf=$('#higTesteCpf').value.replace(/\D/g,'');const out=$('#higTesteSaida');
  if(cpf.length!==11)return out.innerHTML='<p class="muted">Informe os 11 números do CPF.</p>';
  out.innerHTML='<p class="muted">Consultando a API…</p>';
  try{const r=await vps('/api/admin/higienizacao/teste',{cpf,config:montarPayload()});
   const q=r.requisicao,res=r.resultado,d=res?.descartados||{};
   const SIT={concluido:['Dados encontrados','ok'],sem_dados:['Sem dados para este CPF',''],erro:['Erro','err'],fila:['Não consultado agora (volta para a fila)','warn']};
   out.innerHTML=`<h3>Requisição enviada</h3><pre class="hig-preview"><b>${esc(q.metodo)}</b> ${esc(q.url)}\n${Object.entries(q.cabecalhos).map(([k,v])=>`${esc(k)}: ${esc(v)}`).join('\n')}${q.corpo?'\n\n'+esc(q.corpo):''}</pre>
    <h3>Resposta · ${(r.tempo_ms/1000).toLocaleString('pt-BR',{maximumFractionDigits:1})} s</h3><p><span class="pill ${SIT[r.situacao]?.[1]||''}">${esc(SIT[r.situacao]?.[0]||r.situacao)}</span>${r.erro?` <span class="muted">${esc(r.erro)}</span>`:''}</p>
    ${res?`<dl class="hig-kv"><div><dt>Nome</dt><dd>${esc(res.nome||'—')}</dd></div><div><dt>Telefones</dt><dd>${num(res.telefones.length)}${res.telefones[0]?' · melhor '+fone(res.telefones[0].numero)+' ('+esc(SELO[res.telefones[0].selo]?.[0])+')':''}</dd></div>
     <div><dt>Endereços · e-mails</dt><dd>${num(res.enderecos.length)} · ${num(res.emails.length)}</dd></div>
     <div><dt>Descartados (LGPD)</dt><dd>${num(d.pessoas_nos_telefones)} pessoa(s) nos telefones · ${num(d.vizinhos)} vizinho(s) · ${num(d.familiares)} familiar(es)</dd></div></dl>`:''}`;}
  catch(error){out.innerHTML=`<p class="muted">${esc(error.message)}</p>`;}
  finally{vps('/api/admin/higienizacao').then(desenharUso).catch(()=>{});}};
 async function salvarDb(dados){try{desenharAdmin(await rpc('admin_higienizacao_config',{p_input:dados}));toast('Configuração salva.');}catch(error){toast(error.message);carregarAdmin();}}
 $('#higAdmAtivo').onchange=e=>salvarDb({ativo:e.target.checked});
 $('#higAdmTtl').onchange=e=>salvarDb({ttl_dias:Number(e.target.value)});
 // Preço padrão da higienização (o mesmo campo de Administração › Cobrança).
 $('#higAdmPrecoForm').onsubmit=async e=>{e.preventDefault();
  const v=Number($('#higAdmPreco').value);
  if(!(v>=0.01&&v<=100000))return toast('Informe um preço por CPF entre R$ 0,01 e R$ 100.000.');
  const b=e.submitter||$('#higAdmPrecoForm button');b.disabled=true;
  try{await rpc('admin_cobranca_config',{p_precos:{higienizacao:v}});toast('Preço da higienização salvo: '+money(v)+' por CPF.');$('#higAdmPreco').blur();carregarAdmin();}
  catch(error){toast(error.message);}finally{b.disabled=false;}};
 function desenharAdmin(c){
  $('#higAdmAtivo').checked=!!c.ativo;$('#higAdmTtl').value=String(c.ttl_dias);
  if(![...$('#higAdmTtl').options].some(o=>o.value===String(c.ttl_dias)))$('#higAdmTtl').add(new Option(c.ttl_dias+' dias',String(c.ttl_dias),true,true));
  const pill=$('#higAdmEstado');pill.textContent=c.ativo?'Ligado':'Desligado';pill.className='pill '+(c.ativo?'ok':'');
  if(document.activeElement!==$('#higAdmPreco'))$('#higAdmPreco').value=c.preco??'';
  $('#higAdmInfo').innerHTML=`<span><b>${num(c.fila)}</b> na fila · <b>${num(c.processando)}</b> consultando</span><span><b>${num(c.hoje)}</b> consultas hoje</span>`;
 }
 async function carregarAdmin(){
  if(!isAdmin()||painel.hidden)return;
  const e=authEpoch;
  rpc('admin_higienizacao_config').then(c=>{if(e===authEpoch)desenharAdmin(c);}).catch(err=>{if(e===authEpoch)toast('Higienização: '+err.message);});
  // A requisição só é preenchida uma vez (não apaga o que está sendo editado); o uso do dia atualiza sempre.
  vps('/api/admin/higienizacao').then(c=>{if(e!==authEpoch)return;if(admEpoch!==e){admEpoch=e;preencher(c);}else desenharUso(c);}).catch(err=>{if(e===authEpoch)$('#higReqStatus').textContent=err.message;});
 }
 const baseSwitch=switchSettings;
 switchSettings=function(id,...rest){const r=baseSwitch(id,...rest);if(id==='higienizacao')carregarAdmin();return r;};
 desenharBlocos();
 window.higienizacaoRefresh=()=>{carregarInfo(true);atualizar();};
})();
