// Plataforma modular · fase 1 (docs/plano-diretor.md, seções 4, 6 e 11.2).
// Registro dos módulos liberados para o usuário (my_access.modulos), os seis estados comuns e o grupo
// "Módulos" do menu. Nesta fase cada módulo abre a tela de consultas que já existe, só com os bancos dele.
// Carrega depois de shell.js e topbar.js.
const commonStates={
 fila:{nome:'Na fila',tom:'neu',icone:'clock'},
 andamento:{nome:'Em andamento',tom:'run',icone:'spin'},
 positivo:{nome:'Positivo',tom:'ok',icone:'ok'},
 neutro:{nome:'Neutro',tom:'neu',icone:'minus'},
 atencao:{nome:'Atenção',tom:'warn',icone:'alert'},
 bloqueio:{nome:'Bloqueio',tom:'err',icone:'alert'}
};
const moduleIcons={
 wallet:'<path d="M3 7a2 2 0 0 1 2-2h13v4M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2zM16 14h.01"/>',
 barcode:'<path d="M4 5v14M8 5v14M11 5v14M15 5v14M18 5v14M21 5v14"/>',
 gauge:'<path d="M4 18a8 8 0 1 1 16 0M12 18l4-6"/>',
 coin:'<circle cx="12" cy="12" r="9"/><path d="M12 7v10M9.5 9.5c0-1 1-1.5 2.5-1.5s2.5.6 2.5 1.7c0 2.6-5 1.4-5 4 0 1.1 1 1.8 2.5 1.8s2.5-.5 2.5-1.5"/>'
};
// Enquanto o banco não devolve "modulos" (migração upgrade_modulos.sql ainda não aplicada),
// o registro é montado a partir dos serviços liberados, com os mesmos ids e a mesma ordem.
const moduleFallbackCatalog=[
 {id:'saldo',nome:'Consulta de saldo',descricao:'Saldo devedor e parcela dos contratos do cliente.',icone:'wallet',ordem:1,
  provedores:[{id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela'}]},
 {id:'margem',nome:'Consulta de margem',descricao:'Margem consignável por convênio.',icone:'gauge',ordem:3,
  provedores:[{id:'consigx',nome:'ConsigX',tipo:'robo',servico:'tjba_margem'},{id:'amigoz',nome:'Amigoz',tipo:'api',servico:'amigoz'}]},
 {id:'saque',nome:'Saque complementar',descricao:'Saque no cartão consignado, com simulação por taxa.',icone:'coin',ordem:4,
  provedores:[{id:'amigoz',nome:'Amigoz',tipo:'api',servico:'amigoz'}]}
];
function activeModules(){
 const a=typeof currentAccess==='object'?currentAccess:null;
 if(!a||!authenticated)return [];
 if(Array.isArray(a.modulos))return a.modulos;
 const admin=a.role==='admin'&&a.active;
 const rule=servico=>{
  if(admin)return {individual:true,lote:true};
  if(servico==='amigoz')return {individual:!!a.allow_amigoz,lote:!!a.allow_amigoz};
  const r=(a.services||[]).find(s=>s.id===servico);
  return {individual:!!(r?.enabled&&r.allow_individual),lote:!!(r?.enabled&&r.allow_campaign)};
 };
 return moduleFallbackCatalog.map(m=>({...m,provedores:m.provedores.map(p=>({...p,...rule(p.servico)})).filter(p=>p.individual||p.lote)}))
  .filter(m=>m.provedores.length);
}
function moduleById(id){return activeModules().find(m=>m.id===id)||null;}
// Módulo de uma consulta já gravada. O serviço "amigoz" é do Saque complementar, a não ser que
// a consulta tenha sido de margem.
function moduleForService(servico,modo){
 if(servico==='tjba_margem'||servico==='amigoz'&&modo==='margem')return 'margem';
 if(servico==='amigoz')return 'saque';
 return 'saldo';
}
function moduleResult(moduleId,codigo){
 const r=moduleById(moduleId)?.resultados?.find(x=>x.codigo===codigo);
 if(!r)return null;
 return {...r,tom:commonStates[r.estado]?.tom||'neu'};
}
function commonStateOf(moduleId,codigo){return moduleResult(moduleId,codigo)?.estado||null;}

(function(){
 const nav=document.querySelector('aside nav');if(!nav)return;
 const homeButton=nav.querySelector('button[data-page="home"]');
 const operationGroup=[...nav.querySelectorAll('.nav-group')].find(g=>g.textContent==='Operação');
 if(operationGroup)operationGroup.textContent='Módulos';
 const list=document.createElement('div');list.className='nav-modules';list.setAttribute('role','presentation');
 (homeButton||operationGroup)?.after(list);
 window.currentModule=null;

 const svg=icon=>`<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${moduleIcons[icon]||moduleIcons.wallet}</svg>`;
 let renderedKey='';
 function renderMenu(){
  const mods=activeModules(),key=mods.map(m=>m.id+':'+m.provedores.map(p=>p.id).join('+')).join(',');
  if(homeButton)homeButton.hidden=mods.length>0;
  if(key===renderedKey)return markActive();
  renderedKey=key;
  list.replaceChildren(...mods.map(m=>{
   const b=document.createElement('button');b.type='button';b.dataset.module=m.id;b.title=m.nome;b.setAttribute('aria-label',m.nome);
   b.innerHTML=svg(m.icone)+'<span></span>';b.querySelector('span').textContent=m.nome;
   b.onclick=()=>openModule(m.id);
   return b;
  }));
  markActive();
 }
 function onModulePage(){return currentPage==='home'||currentPage==='campaigns';}
 function markActive(){
  for(const b of list.querySelectorAll('button')){
   const on=onModulePage()&&b.dataset.module===currentModule;
   b.classList.toggle('active',on);
   if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');
  }
 }
 // Escolha do banco dentro do módulo (substitui a antiga escolha Digi+ / ConsigX / Amigoz):
 // - Consulta de saldo: Digi+ ou Master;
 // - Consulta de margem: só Estado e Convênio; o banco é o que atende aquele convênio;
 // - Saque complementar: direto no formulário Amigoz, sem escolha.
 const home=$('#home');
 const bankChoice={saldo:'digimais',margem:''};
 let margemUf='',amigozMargem=[],opening=false;
 const box=document.createElement('section');box.className='module-banks';box.hidden=true;
 $('#individualChoice')?.prepend(box);
 const masterPanel=document.createElement('section');masterPanel.className='card master-panel';masterPanel.hidden=true;
 // Pedido ao Master: atendido por uma pessoa (pedidos.js envia o pedido e mostra a resposta).
 masterPanel.innerHTML=`<div class="form-title"><div><h2>Pedido ao Master</h2><p>A consulta no Master é feita por um atendente. Envie os dados do servidor; o saldo devedor volta aqui, em <b>Pedidos ao atendimento</b>.</p></div></div>
 <form id="masterRequest"><label class="field" for="masterNome">Nome completo</label><input id="masterNome" name="nome" maxlength="160" required autocomplete="off">
 <div class="two"><div><label class="field" for="masterCpf">CPF</label><input id="masterCpf" name="cpf" inputmode="numeric" placeholder="000.000.000-00" required autocomplete="off"></div>
 <div><label class="field" for="masterTelefone">Telefone com DDD <small>(opcional)</small></label><input id="masterTelefone" name="telefone" type="tel" inputmode="tel" placeholder="(11) 99999-9999" autocomplete="off"></div></div>
 <div class="two"><div><label class="field" for="masterConvenio">Convênio do servidor</label><input id="masterConvenio" name="convenio" list="masterConvenios" maxlength="120" required placeholder="Ex.: Governo da Bahia" autocomplete="off"><datalist id="masterConvenios"></datalist></div>
 <div><label class="field" for="masterParcela">Valor da parcela (R$)</label><input id="masterParcela" name="valor_parcela" inputmode="decimal" placeholder="0,00" required autocomplete="off"></div></div>
 <label class="field" for="masterObservacao">Observação para o atendente <small>(opcional)</small></label><textarea id="masterObservacao" name="observacao" maxlength="500" rows="2"></textarea>
 <div class="actions"><button type="submit" class="primary">Enviar pedido ao Master</button><p id="masterStatus" class="muted" role="status"></p></div></form>`;
 const standardCard=$('#single')?.closest('.card');standardCard?.classList.add('standard-consult-card');
 standardCard?.before(masterPanel);
 masterPanel.querySelector('form').onsubmit=e=>e.preventDefault();

 const esc=v=>typeof escapeHTML==='function'?escapeHTML(v):String(v);
 const stateName=uf=>uf==='BA'?'Bahia':typeof amigozStateLabel==='function'?amigozStateLabel(uf):uf;
 const hasProvider=(m,id)=>m.provedores.some(p=>p.id===id&&p.individual);
 // Convênios da margem: os do ConsigX (Bahia) e os do Amigoz que informam a averbadora.
 function margemOptions(){
  const m=moduleById('margem');if(!m)return [];
  const rows=[];
  if(hasProvider(m,'consigx'))for(const o of $('#convenioSelect')?.options||[])rows.push({value:'consigx:'+o.value,uf:'BA',nome:o.textContent});
  if(hasProvider(m,'amigoz'))for(const r of amigozMargem)rows.push({value:'amigoz:'+r.id,uf:r.uf,nome:r.nome});
  return rows;
 }
 async function loadAmigozMargem(){
  const m=moduleById('margem');
  if(!m||!hasProvider(m,'amigoz')||amigozMargem.length||typeof amigozCatalogRows!=='function')return;
  try{amigozMargem=(await amigozCatalogRows()).filter(r=>r.averbadora!=null);}catch{amigozMargem=[];}
 }
 function renderBanks(){
  const m=currentModule&&moduleById(currentModule),open=!!m&&currentPage==='home';
  home.classList.toggle('module-open',open);
  for(const id of ['saldo','margem','saque'])home.classList.toggle('module-'+id,open&&m.id===id);
  const master=open&&m.id==='saldo'&&bankChoice.saldo==='master';
  home.classList.toggle('module-master',master);masterPanel.hidden=!master;
  if(master&&$('#results'))$('#results').hidden=true;
  // No Amigoz, o modo vem do módulo; na margem, estado e convênio já foram escolhidos acima.
  const modeField=$('#amigozMode')?.closest('div');if(modeField)modeField.hidden=open;
  const agreement=$('#amigozConsultForm .amigoz-form-group');if(agreement)agreement.hidden=open&&m.id==='margem';
  relabel(open?m:null);
  box.hidden=!open||m.id==='saque';
  if(box.hidden){box.dataset.key='';return;}
  if(m.id==='saldo'){
   const banks=['digimais','master'].filter(id=>hasProvider(m,id));
   if(!banks.includes(bankChoice.saldo)&&banks.length)bankChoice.saldo=banks[0];
   const key='saldo:'+bankChoice.saldo+':'+banks.join('+');if(box.dataset.key===key)return;box.dataset.key=key;
   const card=(value,title,sub)=>`<label><input type="radio" name="moduleBank" value="${value}"${bankChoice.saldo===value?' checked':''}><span><strong>${title}</strong><small>${sub}</small></span></label>`;
   box.innerHTML=`<fieldset class="consultation-options"><legend>Banco</legend><div class="consultation-options-grid">`
    +(hasProvider(m,'digimais')?card('digimais','Digi+','Saldo devedor e parcela · resposta automática'):'')
    +(hasProvider(m,'master')?card('master','Master','Saldo devedor · atendimento manual'):'')+`</div></fieldset>`;
   return;
  }
  const rows=margemOptions(),states=[...new Set(rows.map(r=>r.uf))].sort((a,b)=>a==='BA'?-1:b==='BA'?1:stateName(a).localeCompare(stateName(b),'pt-BR'));
  if(!states.includes(margemUf))margemUf=states[0]||'';
  const inState=rows.filter(r=>r.uf===margemUf);
  if(!inState.some(r=>r.value===bankChoice.margem))bankChoice.margem=inState[0]?.value||'';
  const key='margem:'+rows.length+':'+margemUf+':'+bankChoice.margem;if(box.dataset.key===key)return;box.dataset.key=key;
  box.innerHTML=`<fieldset class="consultation-options module-agreement"><legend>Convênio</legend><div class="module-agreement-fields">
   <div><label class="field" for="moduleUf">Estado</label><select id="moduleUf">${states.map(uf=>`<option value="${esc(uf)}"${uf===margemUf?' selected':''}>${esc(stateName(uf))} (${esc(uf)})</option>`).join('')}</select></div>
   <div><label class="field" for="moduleConvenio">Convênio</label><select id="moduleConvenio"${inState.length?'':' disabled'}>${inState.length?inState.map(r=>`<option value="${esc(r.value)}"${r.value===bankChoice.margem?' selected':''}>${esc(r.nome)}</option>`).join(''):'<option value="">Nenhum convênio disponível</option>'}</select></div>
  </div></fieldset>`;
 }
 // Dentro de um módulo, os textos falam da função, não do banco (o banco é escolhido pelo convênio).
 const amigozTexts=(()=>{const h=$('.amigoz-consult-heading h2'),p=$('.amigoz-consult-heading p'),
  legend=$('#amigozConsultForm .amigoz-form-group legend'),button=$('#amigozConsultForm button[type="submit"]');
  return {h,p,legend,button,orig:[h?.textContent,p?.textContent,legend?.textContent,button?.textContent]};})();
 function relabel(m){
  const t=amigozTexts,[h0,p0,l0,b0]=t.orig,set=(el,v)=>{if(el&&el.textContent!==v)el.textContent=v;};
  if(!m){set(t.h,h0);set(t.p,p0);set(t.legend,l0);set(t.button,b0);return;}
  if(m.id==='saque'){set(t.h,'Saque complementar');set(t.p,'Escolha o estado e o convênio e informe o CPF do cliente.');set(t.legend,'Convênio');set(t.button,'Consultar saque');}
  if(m.id==='margem'){set(t.h,'Consulta de margem');set(t.p,'Informe o CPF do cliente.');set(t.button,'Consultar margem');}
  if(m.id==='margem'){
   const conv=$('#moduleConvenio')?.selectedOptions?.[0]?.textContent;
   set($('#consultationSummaryTitle'),'Resumo da margem');
   if(conv)set($('#singleServiceLabel'),'Margem · '+conv);
  }else if(m.id==='saldo')set($('#consultationSummaryTitle'),'Resumo do saldo');
 }
 function useStandard(servico){
  if(typeof amigozClose==='function')amigozClose();
  if(typeof chooseService==='function')chooseService(servico);
 }
 // Liga o banco escolhido ao formulário que já existe (Digi+/ConsigX no formulário padrão, Amigoz no dele).
 async function applyBank(){
  const m=currentModule&&moduleById(currentModule);if(!m||currentPage!=='home')return;
  if(m.id==='saldo'){
   // Também no Master: o serviço do formulário padrão fica no saldo, para o módulo não ser trocado ao voltar.
   useStandard('digimais_saldo_parcela');
  }else if(m.id==='saque'){
   if(typeof amigozOpen==='function')await amigozOpen({modo:'saque'});
  }else if(m.id==='margem'){
   const [bank,code]=bankChoice.margem.split(':');
   if(bank==='amigoz'&&typeof amigozOpen==='function')await amigozOpen({modo:'margem',uf:margemUf,convenio:code});
   else if(bank==='consigx'){
    useStandard('tjba_margem');
    const select=$('#convenioSelect');if(select&&select.value!==code){select.value=code;select.onchange?.();}
   }
  }
  renderBanks();relabel(m);
 }
 box.addEventListener('change',e=>{
  const t=e.target;
  if(t.name==='moduleBank')bankChoice.saldo=t.value;
  else if(t.id==='moduleUf'){margemUf=t.value;bankChoice.margem='';}
  else if(t.id==='moduleConvenio')bankChoice.margem=t.value;
  else return;
  renderBanks();applyBank();
 });
 function updateCrumb(){
  const m=currentModule&&moduleById(currentModule),crumb=$('#pageBreadcrumb');
  if(!m||!onModulePage()||!crumb)return;
  // Campanhas: breadcrumb.js já escreveu "Campanhas › nome da campanha"; o módulo vem antes.
  const rest=currentPage==='campaigns'?(crumb.textContent.match(/Campanhas.*$/)?.[0]||'Campanhas'):'Consulta individual';
  crumb.textContent=m.nome+' › '+rest;
 }
 // Sem módulo escolhido (ex.: aberto pelo Início), o módulo vem do serviço selecionado.
 function inferModule(){
  if(!onModulePage()||opening)return;
  const mods=activeModules();if(!mods.length){currentModule=null;return;}
  const amigoz=document.querySelector('#individualChoice input[name="consultationProvider"][value="amigoz"]')?.checked;
  const service=amigoz&&currentPage==='home'?'amigoz':$('#serviceSelect')?.value;
  const has=id=>mods.some(m=>m.id===id&&m.provedores.some(p=>p.servico===service));
  if(currentModule&&has(currentModule))return;
  const guess=moduleForService(service);
  currentModule=has(guess)?guess:(mods.find(m=>m.provedores.some(p=>p.servico===service))||mods[0]).id;
 }
 function sync(){inferModule();renderMenu();renderBanks();updateCrumb();}

 window.openModule=async function(id){
  const m=moduleById(id);if(!m)return;
  currentModule=id;
  if(!m.provedores.some(p=>p.individual)){
   const lote=m.provedores.find(p=>p.lote);
   if(lote&&lote.servico!=='amigoz'&&typeof chooseService==='function')chooseService(lote.servico);
   navigate('campaigns');return;
  }
  // Enquanto o banco do módulo é ligado (o catálogo Amigoz pode demorar), o módulo não é adivinhado.
  opening=true;
  try{
   navigate('home');
   if(id==='margem'){renderBanks();await loadAmigozMargem();}
   renderBanks();
   await applyBank();
  }finally{opening=false;}
  sync();
 };

 const baseNavigate=navigate;
 navigate=function(page,...rest){
  const result=baseNavigate(page,...rest);
  sync();
  return result;
 };
 const baseAccess=applyAccessUi;
 applyAccessUi=function(...args){const result=baseAccess(...args);sync();return result;};
 const baseRender=render;
 render=function(...args){const result=baseRender(...args);renderMenu();return result;};
 const baseCampaigns=renderCampaigns;
 renderCampaigns=function(...args){const result=baseCampaigns(...args);updateCrumb();return result;};
 document.addEventListener('change',e=>{if(e.target?.name==='consultationProvider'){inferModule();markActive();updateCrumb();}});
 sync();
 window.renderModuleMenu=renderMenu;
})();
