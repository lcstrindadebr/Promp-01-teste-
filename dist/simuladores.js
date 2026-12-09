// Simuladores por convênio.
// Cada simulador (Amigoz, AKI Capital · SIAPE e os que vierem) aparece só onde está liberado:
// nas consultas Digi+ (que não informam convênio) se marcado para elas, ou nos convênios do catálogo.
// A lista vem de public.simuladores_config; sem essa função no banco, o painel segue como antes.
// Simuladores por coeficiente abrem a janela "Simulador de valor liberado", no mesmo padrão do Amigoz,
// e calculam no banco (public.simular_coeficientes).
let simConfig=null,simConfigEpoch=-1,simConfigLoading=null,simLegacy=false;
// Produtos das tabelas (Configurações › Tabelas): cada tabela é de um produto.
const simProducts={emprestimo_novo:'Empréstimo novo',compra_divida:'Compra de dívida',refinanciamento:'Refinanciamento',portabilidade:'Portabilidade',
 cartao_consignado_saque:'Cartão consignado com saque',cartao_beneficio_saque:'Cartão benefício com saque'};
const simMoney=v=>Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});

function loadSimuladores(force=false){
 if(!authenticated)return Promise.resolve(null);
 if(!force&&simConfigEpoch===authEpoch&&(simConfig||simLegacy))return Promise.resolve(simConfig);
 if(simConfigLoading)return simConfigLoading;
 const epoch=authEpoch;
 simConfigLoading=sbRequest('/rest/v1/rpc/simuladores_config',{method:'POST',body:'{}'})
  .then(data=>{if(epoch!==authEpoch)return null;simConfig=data;simLegacy=false;simConfigEpoch=epoch;render();if(currentPage==='settings')renderSimuladoresSettings();return data;})
  .catch(error=>{if(epoch===authEpoch&&error?.code==='PGRST202'){simLegacy=true;simConfig=null;simConfigEpoch=epoch;}return null;})
  .finally(()=>{simConfigLoading=null;});
 return simConfigLoading;
}
function simReady(){return simConfigEpoch===authEpoch&&!!simConfig;}
// Simulador pronto na promotora: liberado (o banco só devolve os liberados) e sem pendência
// (API Amigoz configurada, tabelas cadastradas). Banco antigo, sem o campo "pronto": vale o "ativo".
const simPronto=s=>s.ativo&&s.pronto!==false;
// Bancos para os convênios dados: ativos e com tabela em algum deles (qualquer banco simula pelas tabelas;
// o módulo Saque e a API Amigoz servem só para a consulta).
function simuladoresPara({convenios=[]}){
 const wanted=convenios.filter(Boolean);
 return (simConfig||[]).filter(s=>s.ativo&&(s.tabelas||[]).some(t=>wanted.includes(t.convenio)));
}
// Convênios já conhecidos de cada CPF (CRM). Sem convênio, a linha não oferece simulação.
const clientConvenios=new Map();let clientConveniosQueue=new Set(),clientConveniosTimer=null,clientConveniosEpoch=-1;
const simCpf=v=>String(v||'').replace(/\D/g,'');
function requestClientConvenios(cpf){
 if(clientConveniosEpoch!==authEpoch){clientConvenios.clear();clientConveniosQueue=new Set();clientConveniosEpoch=authEpoch;}
 if(clientConvenios.has(cpf)||cpf.length!==11)return;
 clientConvenios.set(cpf,null);clientConveniosQueue.add(cpf);
 if(clientConveniosTimer)return;
 clientConveniosTimer=setTimeout(async()=>{
  clientConveniosTimer=null;const cpfs=[...clientConveniosQueue].slice(0,500);clientConveniosQueue=new Set([...clientConveniosQueue].slice(500));
  const epoch=authEpoch;
  try{
   const found=await sbRequest('/rest/v1/rpc/convenios_clientes',{method:'POST',body:JSON.stringify({p_cpfs:cpfs})})||{};
   if(epoch!==authEpoch)return;
   for(const cpf of cpfs)clientConvenios.set(cpf,Array.isArray(found[cpf])?found[cpf]:[]);
   if(cpfs.some(c=>clientConvenios.get(c).length))render();
  }catch{if(epoch===authEpoch)for(const cpf of cpfs)clientConvenios.set(cpf,[]);}
 },0);
}
function conveniosDaConsulta(row){
 if(row.servico==='tjba_margem')return [row.convenio||'tjba'];
 if(row.convenio)return [row.convenio];
 const cpf=simCpf(row.cpf);requestClientConvenios(cpf);
 return clientConvenios.get(cpf)||[];
}
function simuladoresDaConsulta(row){return simuladoresPara({convenios:conveniosDaConsulta(row)});}
// Convênio do cliente usado num banco (o primeiro em que o banco tem tabela).
function simConvenioDe(convenios,codigo){
 const sim=(simConfig||[]).find(s=>s.codigo===codigo);
 return convenios.find(c=>(sim?.tabelas||[]).some(t=>t.convenio===c))||'';
}
function simConvenioFor(row,codigo){return simConvenioDe(conveniosDaConsulta(row),codigo);}

// Um só botão "Simular" nas linhas: aparece quando algum banco tem tabela no convênio do cliente;
// na janela, o usuário escolhe o banco.
amigozAction=function(row){
 if(['Aguardando','Processando'].includes(row.status))return '';
 if(!simReady()){loadSimuladores();return '';}
 return simuladoresDaConsulta(row).length?`<button data-simulate-coef="" data-job="${escapeHTML(row.id)}">Simular</button>`:'';
};
for(const selector of ['#rows','#campaignRows']){
 const previous=$(selector).onclick;
 $(selector).onclick=e=>{
  const button=e.target.closest?.('[data-simulate-coef]');
  if(!button)return previous?.(e);
  const row=findRecord(button.dataset.job);if(!row)return;
  const margin=row.servico==='tjba_margem';
  openCoefSimulator({simulador:button.dataset.simulateCoef||'',jobId:margin?null:row.id,
   convenios:conveniosDaConsulta(row),cpf:row.cpf,nome:row.nome,parcela:row.valorParcela,saldo:row.saldo});
 };
}
// Ficha do cliente no CRM: um botão por simulador liberado para os convênios do cliente.
// Sem a lista do banco, nenhum botão: o simulador só aparece quando a promotora pode usá-lo.
function crmSimuladorButtons(client,convenios){
 if(!simReady()||!simuladoresPara({convenios}).length)return [];
 const b=document.createElement('button');b.type='button';b.className='primary';b.textContent='Simular';
 b.onclick=()=>openCoefSimulator({convenios,cpf:client.cpf,nome:client.nome});
 return [b];
}

// Janela "Simulador de valor liberado" (simuladores por coeficiente).
const coefPanel=document.createElement('section');
coefPanel.id='coefPanel';coefPanel.className='amigoz-overlay';coefPanel.hidden=true;
coefPanel.setAttribute('role','dialog');coefPanel.setAttribute('aria-modal','true');coefPanel.setAttribute('aria-labelledby','coefTitle');
coefPanel.innerHTML=`<div class="amigoz-dialog"><header class="amigoz-header"><div><span class="section-kicker" id="coefBank"></span><h2 id="coefTitle">Simulador de valor liberado</h2><p id="coefClient"></p></div><button type="button" id="coefClose" aria-label="Fechar simulação">Fechar <span aria-hidden="true">×</span></button></header>
<div class="amigoz-body">
<form id="coefForm" class="amigoz-controls coef-controls" novalidate>
 <div><label class="field" for="coefBanco">Banco</label><select id="coefBanco"></select><small id="coefBancoHint"></small></div>
 <div><label class="field" for="coefProduto">Produto</label><select id="coefProduto"></select><small id="coefProdutoHint"></small></div>
 <div><label class="field" for="coefModo">Base da simulação</label><select id="coefModo">
  <option value="original">Parcela atual</option><option value="aggregate">Parcela + margem</option>
  <option value="margin">Só a margem (sem compra)</option><option value="manual">Informar parcela total</option></select><small id="coefModoHint"></small></div>
 <div data-coef-field="parcela"><label class="field" for="coefParcela">Parcela atual (R$)</label><input id="coefParcela" inputmode="decimal" autocomplete="off" placeholder="0,00"><small>Parcela do contrato a comprar.</small></div>
 <div data-coef-field="margem" hidden><label class="field" for="coefMargemSelect">Margem do cliente</label><select id="coefMargemSelect"></select><input id="coefMargem" inputmode="decimal" autocomplete="off" placeholder="0,00" aria-label="Margem informada (R$)" hidden><small id="coefMargemHint"></small></div>
 <div data-coef-field="total" hidden><label class="field" for="coefTotal">Parcela total desejada (R$)</label><input id="coefTotal" inputmode="decimal" autocomplete="off" placeholder="0,00"><small>Parcela final do novo contrato.</small></div>
 <div data-coef-field="saldo"><label class="field" for="coefSaldo">Saldo devedor (R$)</label><input id="coefSaldo" inputmode="decimal" autocomplete="off" placeholder="0,00"><small>Valor de quitação descontado de cada tabela.</small></div>
 <div class="amigoz-update"><button class="primary" type="submit" id="coefCalcular">Calcular</button><small id="coefBase"></small></div>
</form>
<p id="coefStale" class="notice" hidden>Os dados mudaram desde o último cálculo. Clique em Calcular para atualizar as tabelas.</p>
<div class="amigoz-results-heading"><div><h3 id="coefResultsTitle">Tabelas</h3><p>Compare o valor liberado em cada tabela.</p></div><span class="amigoz-estimate">Valores estimados</span></div>
<p id="coefStatus" role="status" class="amigoz-status"></p>
<div id="coefCards" class="amigoz-grid"></div>
<footer class="amigoz-disclaimer">Valor bruto = base ÷ coeficiente da tabela, arredondado ao centavo. A base é a parcela atual, a parcela atual + margem (agregação), só a margem ou a parcela total informada. Valor liberado = valor bruto − saldo devedor (sem saldo quando a simulação usa só a margem). Valores sujeitos à confirmação do banco.</footer>
</div></div>`;
document.body.append(coefPanel);
let coefOpenArgs=null,coefSource=null,coefLast=null,coefBusy=false,coefQueued=false,coefGeneration=0,coefReturnFocus=null,coefMargins=[],coefMarginAuto=true;
const coefMarginProducts={beneficio:'Cartão benefício',consignado:'Cartão consignado',cartao:'Cartão',emprestimo:'Empréstimo'};
// Margem que combina com o produto escolhido: benefício, consignado/cartão ou empréstimo.
const coefMarginMatch={cartao_beneficio_saque:['beneficio'],cartao_consignado_saque:['consignado','cartao'],
 emprestimo_novo:['emprestimo'],compra_divida:['emprestimo'],refinanciamento:['emprestimo'],portabilidade:['emprestimo']};
// Aceita "1.234,56", "1234,56", "1234.56" e "R$ 1.234,56".
function simParseMoney(text){
 let s=String(text??'').replace(/[^\d.,]/g,'');if(!/\d/.test(s))return null;
 if(s.includes(','))s=s.replace(/\./g,'').replace(',','.');
 else if((s.match(/\./g)||[]).length>1||/\.\d{3}$/.test(s))s=s.replace(/\./g,'');
 const value=Number(s);return Number.isFinite(value)?Math.round(value*100)/100:null;
}
const simFormatMoney=v=>v==null||v===''?'':Number(v).toLocaleString('pt-BR',{minimumFractionDigits:2,maximumFractionDigits:2});
function coefMarginValue(){
 const key=$('#coefMargemSelect').value;
 if(key==='manual')return simParseMoney($('#coefMargem').value);
 const margin=coefMargins[Number(key)];return margin?Number(margin.valor):null;
}
function coefInputs(){
 const modo=$('#coefModo').value;
 return {produto:$('#coefProduto').value,modo,parcela:['original','aggregate'].includes(modo)?simParseMoney($('#coefParcela').value):null,
  margem:['aggregate','margin'].includes(modo)?coefMarginValue():null,total:modo==='manual'?simParseMoney($('#coefTotal').value):null,
  saldo:modo==='margin'?0:(simParseMoney($('#coefSaldo').value)||0),margemEscolhida:$('#coefMargemSelect').value};
}
// Mostra só os campos da base escolhida.
function coefFields(){
 const modo=$('#coefModo').value;
 coefPanel.querySelector('[data-coef-field="parcela"]').hidden=!['original','aggregate'].includes(modo);
 coefPanel.querySelector('[data-coef-field="margem"]').hidden=!['aggregate','margin'].includes(modo);
 coefPanel.querySelector('[data-coef-field="total"]').hidden=modo!=='manual';
 coefPanel.querySelector('[data-coef-field="saldo"]').hidden=modo==='margin';
 $('#coefMargem').hidden=$('#coefMargemSelect').value!=='manual';
 $('#coefModoHint').textContent={original:'Compra da dívida com a mesma parcela.',aggregate:'Agregação: compra da dívida somando a margem disponível à parcela.',
  margin:'Cartão novo só com a margem, sem compra de dívida.',manual:'Use quando já souber a parcela final.'}[modo];
}
function coefPickMargin(){
 if(!coefMarginAuto)return;
 const wanted=coefMarginMatch[$('#coefProduto').value]||[];
 const index=coefMargins.findIndex(m=>wanted.includes(m.produto));
 $('#coefMargemSelect').value=index>=0?String(index):coefMargins.length?'0':'manual';
}
// Margens registradas do cliente (consultas e importações), das mais recentes.
async function loadCoefMargins(cpf,generation){
 coefMargins=[];coefMarginAuto=true;
 $('#coefMargemSelect').replaceChildren(new Option('Informar margem manualmente','manual'));
 $('#coefMargemHint').textContent='Carregando margens do cliente…';
 const digitsCpf=String(cpf||'').replace(/\D/g,'');
 if(digitsCpf.length===11){
  try{
   const rows=await sbRequest('/rest/v1/crm_margens_vinculo?select=convenio,matricula,instituicao,produto,valor,observado_em&cpf=eq.'+digitsCpf+'&valor=gt.0&order=observado_em.desc&limit=40');
   if(generation!==coefGeneration)return;
   coefMargins=rows;
  }catch{if(generation!==coefGeneration)return;}
 }
 $('#coefMargemSelect').replaceChildren(...coefMargins.map((m,i)=>new Option([coefMarginProducts[m.produto]||m.produto,simMoney(m.valor),
  m.observado_em&&new Date(m.observado_em).toLocaleDateString('pt-BR',{day:'2-digit',month:'2-digit'})].filter(Boolean).join(' · '),String(i))),
  new Option('Informar margem manualmente','manual'));
 $('#coefMargemHint').textContent=coefMargins.length?'Margens registradas do cliente. A do produto escolhido vem selecionada.':'Nenhuma margem registrada para este cliente. Informe o valor.';
 coefPickMargin();coefFields();
}
function coefSyncStale(){
 const stale=!!coefLast&&JSON.stringify(coefInputs())!==JSON.stringify(coefLast.inputs);
 $('#coefStale').hidden=!stale;$('#coefCards').classList.toggle('is-stale',stale);
}
async function openCoefSimulator({simulador='',jobId=null,convenio='',convenios=null,cpf='',nome='',parcela=null,saldo=null}){
 await loadSimuladores();
 convenios=(convenios||[convenio]).filter(Boolean);
 // Bancos com tabela no convênio do cliente; abre no escolhido ou no primeiro.
 const banks=simuladoresPara({convenios});
 const sim=banks.find(s=>s.codigo===simulador)||banks[0]||(simConfig||[]).find(s=>s.codigo===simulador);
 if(!sim)return toast('Nenhum banco com tabela no convênio deste cliente.');
 convenio=simConvenioDe(convenios,sim.codigo)||convenio;
 $('#coefBanco').replaceChildren(...(banks.length?banks:[sim]).map(s=>new Option(s.nome,s.codigo)));$('#coefBanco').value=sim.codigo;
 $('#coefBancoHint').textContent=banks.length>1?`${banks.length} bancos com tabela no convênio do cliente.`:'Banco com tabela no convênio do cliente.';
 coefOpenArgs={jobId,convenios,cpf,nome};
 // Só as tabelas do convênio do cliente.
 const tabelas=convenio?sim.tabelas.filter(t=>t.convenio===convenio):[];
 const products=Object.keys(simProducts).filter(p=>tabelas.some(t=>t.produto===p));
 coefSource={sim,jobId,convenio};coefLast=null;coefQueued=false;coefGeneration++;
 $('#coefBank').textContent='SIMULADOR DE VALOR LIBERADO';$('#coefTitle').textContent=sim.nome;
 $('#coefClient').textContent=[nome,cpf&&formatCpf(String(cpf).replace(/\D/g,''))].filter(Boolean).join(' · ');
 $('#coefProduto').replaceChildren(...products.map(p=>new Option(`${simProducts[p]} (${tabelas.filter(t=>t.produto===p).length})`,p)));
 $('#coefProdutoHint').textContent=products.length?'Cada produto tem as próprias tabelas.':convenio?'Nenhuma tabela deste banco no convênio do cliente.':'Cliente sem convênio: não há tabela para simular.';
 $('#coefParcela').value=simFormatMoney(parcela);$('#coefSaldo').value=simFormatMoney(saldo);
 $('#coefModo').value=parcela>0?'original':'margin';$('#coefMargem').value='';$('#coefTotal').value='';coefFields();
 loadCoefMargins(cpf,coefGeneration);
 $('#coefCards').innerHTML='';$('#coefStale').hidden=true;$('#coefBase').textContent='';
 $('#coefStatus').textContent=parcela>0?'':'Digite a parcela e clique em Calcular para ver o valor em todas as tabelas.';
 if(coefPanel.hidden){coefReturnFocus=document.activeElement;coefPanel.hidden=false;coefPanel.scrollTop=0;$('#appShell').inert=true;$('#coefClose').focus?.();}
 if(parcela>0&&products.length)calculateCoef();
}
async function calculateCoef(){
 if(!coefSource)return;
 // Uma mudança durante um cálculo (ex.: trocar o produto) recalcula assim que ele termina.
 if(coefBusy){coefQueued=true;return;}
 const inputs=coefInputs();
 if(!inputs.produto)return void($('#coefStatus').textContent=coefSource.convenio?'Nenhuma tabela deste banco no convênio do cliente.':'Cliente sem convênio: não há tabela para simular.');
 if(['original','aggregate'].includes(inputs.modo)&&!(inputs.parcela>0)){$('#coefStatus').textContent='Digite o valor da parcela atual.';$('#coefParcela').focus();return;}
 if(['aggregate','margin'].includes(inputs.modo)&&!(inputs.margem>0)){$('#coefStatus').textContent='Escolha uma margem do cliente ou informe o valor da margem.';($('#coefMargemSelect').value==='manual'?$('#coefMargem'):$('#coefMargemSelect')).focus();return;}
 if(inputs.modo==='manual'&&!(inputs.total>0)){$('#coefStatus').textContent='Informe a parcela total desejada.';$('#coefTotal').focus();return;}
 coefBusy=true;const generation=coefGeneration,epoch=authEpoch;
 $('#coefCalcular').disabled=true;$('#coefCalcular').textContent='Calculando…';$('#coefStatus').textContent='Calculando…';
 try{
  const result=await sbRequest('/rest/v1/rpc/simular_coeficientes',{method:'POST',body:JSON.stringify({
   p_simulador:coefSource.sim.codigo,p_produto:inputs.produto,p_parcela:{original:inputs.parcela,aggregate:inputs.parcela,margin:inputs.margem,manual:inputs.total}[inputs.modo],
   p_margem:inputs.modo==='aggregate'?inputs.margem:0,
   p_saldo:inputs.saldo,p_job_id:coefSource.jobId,p_convenio:coefSource.convenio||''})});
  if(generation!==coefGeneration||epoch!==authEpoch)return;
  coefLast={inputs,result};renderCoefResult(result,inputs);
 }catch(error){if(generation===coefGeneration&&epoch===authEpoch)$('#coefStatus').textContent=error.message;}
 finally{coefBusy=false;$('#coefCalcular').disabled=false;$('#coefCalcular').textContent='Calcular';coefSyncStale();
  if(coefQueued&&generation===coefGeneration){coefQueued=false;calculateCoef();}}
}
function renderCoefResult(result,inputs){
 const tables=result.tabelas||[],best=tables.length?Math.max(...tables.map(t=>Number(t.liberado))):null;
 $('#coefResultsTitle').textContent=`${simProducts[result.produto]}: ${tables.length} ${tables.length===1?'tabela':'tabelas'}`;
 $('#coefBase').textContent='Base de cálculo: '+simMoney(result.base)+({original:' (parcela atual)',aggregate:` (parcela ${simMoney(result.parcela)} + margem ${simMoney(result.margem)})`,
  margin:' (só a margem, sem compra de dívida)',manual:' (parcela total informada)'}[inputs.modo]||'');
 $('#coefCards').innerHTML=tables.map(t=>{
  const top=best!==null&&Number(t.liberado)===best&&best>0;
  return `<article class="card amigoz-option${top?' amigoz-best':''}"><div class="amigoz-option-top"><h4>${escapeHTML(t.nome)}</h4>${top?'<span class="amigoz-best-label">Maior valor liberado</span>':''}</div>
<p class="amigoz-option-term">${escapeHTML(Number(t.taxa).toLocaleString('pt-BR',{maximumFractionDigits:4}))}% a.m. · coeficiente ${escapeHTML(String(t.coeficiente).replace('.',','))}</p><dl>
<div class="amigoz-troco"><dt>Valor liberado</dt><dd class="amigoz-cash${t.saldo_maior?' amigoz-unavailable':''}">${simMoney(t.liberado)}</dd>${t.saldo_maior?'<p>Saldo devedor maior que o valor bruto.</p>':''}</div>
<div class="amigoz-amount-row"><dt>Valor bruto</dt><dd>${simMoney(t.bruto)}</dd></div>
<div class="amigoz-amount-row"><dt>Saldo devedor</dt><dd>${simMoney(result.saldo)}</dd></div></dl></article>`;
 }).join('')||'<p class="muted">Nenhuma tabela para este produto no convênio.</p>';
 $('#coefStatus').textContent='Simulação atualizada. Compare as tabelas abaixo.';
}
function closeCoef(){coefPanel.hidden=true;$('#appShell').inert=false;coefGeneration++;coefReturnFocus?.focus?.();}
$('#coefClose').onclick=closeCoef;
$('#coefForm').onsubmit=e=>{e.preventDefault();calculateCoef();};
$('#coefModo').onchange=()=>{coefFields();coefSyncStale();};
$('#coefMargemSelect').onchange=()=>{coefMarginAuto=false;coefFields();coefSyncStale();if($('#coefMargemSelect').value==='manual')$('#coefMargem').focus();};
for(const id of ['#coefParcela','#coefMargem','#coefTotal','#coefSaldo']){
 $(id).addEventListener('input',coefSyncStale);
 $(id).addEventListener('blur',()=>{const v=simParseMoney($(id).value);$(id).value=v==null?'':simFormatMoney(v);});
}
// Trocar o banco mantém a parcela e o saldo digitados.
$('#coefBanco').onchange=()=>{
 if(!coefOpenArgs)return;
 openCoefSimulator({...coefOpenArgs,simulador:$('#coefBanco').value,parcela:simParseMoney($('#coefParcela').value),saldo:simParseMoney($('#coefSaldo').value)});
};
$('#coefProduto').onchange=()=>{coefPickMargin();coefFields();if(coefLast||coefBusy)calculateCoef();};
coefPanel.onkeydown=e=>{
 if(e.key==='Escape'){e.preventDefault();closeCoef();return;}
 if(e.key!=='Tab')return;
 const controls=[...coefPanel.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')],first=controls[0],last=controls.at(-1);
 if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
 else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
};

// Configurações › Simuladores (equipe ApoiarCred).
let simCatalog=null,simCatalogEpoch=-1,simSaving=false;
const simSettings=$('#settings-simuladores');
simSettings.innerHTML=`<section class="card"><div class="heading"><div><span class="section-kicker">EQUIPE APOIARCRED</span><h2>Simuladores</h2><p>Escolha em quais convênios cada banco aparece. As tabelas ficam em Configurações › Tabelas.</p></div><button type="button" id="simReload">Atualizar</button></div><p id="simSettingsStatus" class="muted" role="status"></p><div id="simSettingsList"></div></section>`;
async function loadSimCatalog(){
 if(simCatalogEpoch===authEpoch&&simCatalog)return simCatalog;
 const epoch=authEpoch,rows=await sbRequest('/rest/v1/crm_catalogo_importacao?select=uf,codigo,nome&order=uf.asc,nome.asc');
 if(epoch===authEpoch){simCatalog=rows;simCatalogEpoch=epoch;}
 return rows;
}
async function renderSimuladoresSettings(){
 if(!(currentAccess?.role==='admin'&&currentAccess.active)||$('#settings-simuladores').hidden)return;
 const status=$('#simSettingsStatus');
 try{
  status.textContent='Carregando simuladores…';
  const [config,catalog]=await Promise.all([loadSimuladores(),loadSimCatalog()]);
  if(!config){status.textContent=simLegacy?'O banco ainda não tem os simuladores por convênio.':'Não foi possível carregar os simuladores.';return;}
  status.textContent='';
  const byUf=new Map();for(const c of catalog){if(!byUf.has(c.uf))byUf.set(c.uf,[]);byUf.get(c.uf).push(c);}
  $('#simSettingsList').innerHTML=config.map(s=>`<article class="sim-config" data-sim="${escapeHTML(s.codigo)}">
<header class="sim-config-head"><div><h3>${escapeHTML(s.nome)}</h3><p class="muted"><span data-sim-count>${s.convenios.length}</span> convênio(s) liberado(s)</p></div>
<div class="sim-config-toggles"><label class="portal-enable"><input type="checkbox" data-sim-ativo ${s.ativo?'checked':''}> Ativo</label></div></header>
<details class="sim-agreements"><summary>Convênios liberados</summary><input type="search" data-sim-search placeholder="Buscar convênio ou UF" aria-label="Buscar convênio">
<div class="sim-uf-list">${[...byUf].map(([uf,items])=>`<fieldset class="sim-uf" data-uf="${escapeHTML(uf)}"><legend><label><input type="checkbox" data-sim-uf> ${escapeHTML(uf)}</label></legend>${items.map(c=>`<label class="sim-agreement" data-text="${escapeHTML((uf+' '+c.nome).toLowerCase())}"><input type="checkbox" data-sim-convenio value="${escapeHTML(c.codigo)}" ${s.convenios.includes(c.codigo)?'checked':''}> ${escapeHTML(c.nome)}</label>`).join('')}</fieldset>`).join('')}</div></details>
<div class="actions"><button type="button" class="primary" data-sim-save>Salvar ${escapeHTML(s.nome)}</button><span class="muted" data-sim-status role="status"></span></div></article>`).join('');
  for(const card of $('#simSettingsList').querySelectorAll('.sim-config'))simSyncUfBoxes(card);
 }catch(error){status.textContent='Não foi possível carregar os simuladores: '+error.message;}
}
function simSyncUfBoxes(card){
 for(const set of card.querySelectorAll('.sim-uf')){
  const boxes=[...set.querySelectorAll('[data-sim-convenio]')],on=boxes.filter(b=>b.checked).length,head=set.querySelector('[data-sim-uf]');
  head.checked=on===boxes.length;head.indeterminate=on>0&&on<boxes.length;
 }
 card.querySelector('[data-sim-count]').textContent=card.querySelectorAll('[data-sim-convenio]:checked').length;
}
simSettings.addEventListener('change',e=>{
 const card=e.target.closest('.sim-config');if(!card)return;
 if(e.target.matches('[data-sim-uf]'))for(const b of e.target.closest('.sim-uf').querySelectorAll('[data-sim-convenio]'))b.checked=e.target.checked;
 if(e.target.matches('[data-sim-uf],[data-sim-convenio]'))simSyncUfBoxes(card);
});
simSettings.addEventListener('input',e=>{
 if(!e.target.matches('[data-sim-search]'))return;
 const q=e.target.value.trim().toLowerCase(),card=e.target.closest('.sim-config');
 for(const label of card.querySelectorAll('.sim-agreement'))label.hidden=!!q&&!label.dataset.text.includes(q);
 for(const set of card.querySelectorAll('.sim-uf'))set.hidden=![...set.querySelectorAll('.sim-agreement')].some(l=>!l.hidden);
});
simSettings.addEventListener('click',async e=>{
 if(e.target.id==='simReload'){simCatalogEpoch=-1;await loadSimuladores(true);return renderSimuladoresSettings();}
 const card=e.target.closest('.sim-config');if(!card)return;
 if(e.target.matches('[data-sim-save]'))return saveSimulador(card);
});
async function saveSimulador(card){
 if(simSaving)return;
 const codigo=card.dataset.sim,status=card.querySelector('[data-sim-status]'),epoch=authEpoch;
 const sim=(simConfig||[]).find(s=>s.codigo===codigo);
 simSaving=true;status.textContent='Salvando…';
 try{
  await sbRequest('/rest/v1/rpc/admin_simulador_salvar',{method:'POST',body:JSON.stringify({p_codigo:codigo,
   p_ativo:card.querySelector('[data-sim-ativo]').checked,p_consultas_digimais:!!sim?.consultas_digimais,
   p_convenios:[...card.querySelectorAll('[data-sim-convenio]:checked')].map(b=>b.value)})});
  if(epoch!==authEpoch)return;
  await loadSimuladores(true);await renderSimuladoresSettings();
  $('#simSettingsList').querySelector(`[data-sim="${codigo}"] [data-sim-status]`).textContent='Salvo.';
 }catch(error){if(epoch===authEpoch)status.textContent='Não foi possível salvar: '+error.message;}
 finally{simSaving=false;}
}

// Aba só para a equipe; o painel carrega a lista ao entrar e a limpa ao trocar de conta.
const simBaseSwitch=switchSettings;
switchSettings=function(id){simBaseSwitch(id);if(id==='simuladores')renderSimuladoresSettings();};
const simBaseAccess=applyAccessUi;
applyAccessUi=function(...args){
 simBaseAccess(...args);
 const admin=!!(currentAccess?.active&&currentAccess.role==='admin');
 $('#settings-tab-simuladores').hidden=!admin;
 if(!admin&&!$('#settings-simuladores').hidden)switchSettings('account');
 if(authenticated)loadSimuladores();
};
const simBaseShowLogin=showLogin;
showLogin=function(...args){
 simConfig=null;simLegacy=false;simConfigEpoch=-1;simCatalog=null;simCatalogEpoch=-1;
 if(!coefPanel.hidden)closeCoef();$('#simSettingsList').innerHTML='';$('#settings-tab-simuladores').hidden=true;
 return simBaseShowLogin(...args);
};
$('#settings-tab-simuladores').hidden=true;
