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
 // Bancos do módulo aberto: os outros somem da escolha da consulta individual.
 function filterProviders(){
  const picker=document.querySelector('#individualChoice .consultation-picker');
  const m=currentModule&&moduleById(currentModule);
  if(!picker||!m||currentPage!=='home')return;
  const allowed=m.provedores.filter(p=>p.individual).map(p=>p.servico);
  const legend=picker.querySelector('legend');if(legend)legend.textContent=m.provedores.length>1?'Banco':'Banco do módulo';
  let checked=null,first=null;
  for(const radio of picker.querySelectorAll('input[name="consultationProvider"]')){
   if(!allowed.includes(radio.value)){radio.disabled=true;radio.closest('label').hidden=true;}
   if(!radio.disabled&&!first)first=radio;
   if(radio.checked&&!radio.disabled)checked=radio;
  }
  if(!checked&&first){first.checked=true;first.dispatchEvent(new Event('change',{bubbles:true}));}
 }
 function updateCrumb(){
  const m=currentModule&&moduleById(currentModule),crumb=$('#pageBreadcrumb');
  if(!m||!onModulePage()||!crumb)return;
  // Campanhas: breadcrumb.js já escreveu "Campanhas › nome da campanha"; o módulo vem antes.
  const rest=currentPage==='campaigns'?(crumb.textContent.match(/Campanhas.*$/)?.[0]||'Campanhas'):'Consulta individual';
  crumb.textContent=m.nome+' › '+rest;
 }
 // Sem módulo escolhido (ex.: aberto pelo Início), o módulo vem do serviço selecionado.
 function inferModule(){
  if(!onModulePage())return;
  const mods=activeModules();if(!mods.length){currentModule=null;return;}
  const amigoz=document.querySelector('#individualChoice input[name="consultationProvider"][value="amigoz"]')?.checked;
  const service=amigoz&&currentPage==='home'?'amigoz':$('#serviceSelect')?.value;
  const has=id=>mods.some(m=>m.id===id&&m.provedores.some(p=>p.servico===service));
  if(currentModule&&has(currentModule))return;
  const guess=moduleForService(service);
  currentModule=has(guess)?guess:(mods.find(m=>m.provedores.some(p=>p.servico===service))||mods[0]).id;
 }
 function sync(){inferModule();renderMenu();filterProviders();updateCrumb();}

 window.openModule=function(id){
  const m=moduleById(id);if(!m)return;
  currentModule=id;
  const individual=m.provedores.find(p=>p.individual);
  if(!individual){
   const lote=m.provedores.find(p=>p.lote);
   if(lote&&lote.servico!=='amigoz'&&typeof chooseService==='function')chooseService(lote.servico);
   navigate('campaigns');return;
  }
  navigate('home');
  const radio=document.querySelector(`#individualChoice input[name="consultationProvider"][value="${individual.servico}"]`);
  if(radio&&!radio.checked){radio.checked=true;radio.dispatchEvent(new Event('change',{bubbles:true}));}
  else if(individual.servico!=='amigoz'&&typeof chooseService==='function')chooseService(individual.servico);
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
