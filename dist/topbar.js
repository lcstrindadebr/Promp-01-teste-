// Topo fixo (Swiss design, etapa 2 · ancoragem A2 e A6): em qualquer tela, a busca de cliente por CPF ou nome
// (atalho "/") e o indicador da fila ao vivo ficam sempre no mesmo lugar.
(function(){
 const top=document.querySelector('main > .top'),account=top?.querySelector('.account-actions');if(!top||!account)return;
 const fmt=new Intl.NumberFormat('pt-BR');

 const form=document.createElement('form');form.className='top-search';form.setAttribute('role','search');
 form.innerHTML='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M21 21l-6-6M17 10a7 7 0 1 0-14 0 7 7 0 0 0 14 0"/></svg>'
  +'<input id="topSearch" type="search" maxlength="160" autocomplete="off" placeholder="Buscar cliente por CPF ou nome" aria-label="Buscar cliente por CPF ou nome" aria-keyshortcuts="/"><kbd aria-hidden="true">/</kbd>';
 const live=document.createElement('button');live.type='button';live.className='top-live';live.id='topLive';live.hidden=true;
 live.innerHTML='<i class="live-dot" aria-hidden="true"></i><span class="live-label">Fila</span> <b id="topLiveCount">0</b> <span id="topLiveSub" class="live-label"></span>';
 top.insertBefore(form,account);top.insertBefore(live,account);

 // Onde estou: o caminho sai do topo e fica logo acima do título de cada página (grupo do menu / página).
 const crumb=top.querySelector(':scope > span');
 const groupOf={dashboard:'Visão geral',clients:'Comercial',opportunities:'Comercial',home:'Módulos',campaigns:'Módulos',settings:'Sistema',atendimento:'Sistema',boletos:'Módulos',higienizacao:'Módulos'};
 const headingOf={dashboard:'#dashboardTitle',clients:'#clientsTitle',opportunities:'#crmOpportunitiesTitle',home:'#consultationTitle',campaigns:'#campaigns h1',settings:'#settings > h1',atendimento:'#atendimentoTitle',boletos:'#boletosTitle',higienizacao:'#higTitle'};
 let groupLabel=null;
 if(crumb){
  crumb.classList.add('page-crumb');
  const first=crumb.firstChild;
  groupLabel=document.createElement('span');groupLabel.className='crumb-group';groupLabel.textContent='Central de consultas';
  if(first&&first.nodeType===3){first.textContent=first.textContent.replace('Central de consultas','').replace(/^\s+/,'');crumb.insertBefore(groupLabel,first);crumb.insertBefore(document.createTextNode(' '),first);}
  else crumb.prepend(groupLabel,' ');
 }
 function placeCrumb(){
  if(!crumb)return;
  const heading=headingOf[currentPage]?document.querySelector(headingOf[currentPage]):null;
  if(!heading){if(crumb.parentElement!==top)top.prepend(crumb);return;}
  const admin=currentPage==='settings'&&$('#settings')?.dataset.mode==='admin';
  groupLabel.textContent=admin?'Sistema':groupOf[currentPage]||'Central de consultas';
  if(heading.previousElementSibling!==crumb)heading.before(crumb);
 }
 const input=form.querySelector('input');
 const clientsAllowed=()=>{const b=document.querySelector('aside nav button[data-page="clients"]');return !!b&&!b.hidden;};
 form.onsubmit=event=>{
  event.preventDefault();
  const query=input.value.trim();if(!query||!clientsAllowed())return;
  navigate('clients');
  const field=$('#crmQuery'),search=$('#crmSearch');if(!field||!search)return;
  field.value=query;
  if(typeof search.requestSubmit==='function')search.requestSubmit();else search.dispatchEvent(new Event('submit',{cancelable:true}));
  input.value='';input.blur();
 };
 document.addEventListener('keydown',event=>{
  if(event.key!=='/'||event.ctrlKey||event.metaKey||event.altKey||form.hidden)return;
  const el=document.activeElement;
  if(el&&(el.isContentEditable||/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)))return;
  if(document.querySelector('dialog[open]'))return;
  event.preventDefault();input.focus();
 });

 // Fila ao vivo: os mesmos números do Início (public.painel_resumo, ou as consultas carregadas enquanto isso).
 live.onclick=()=>navigate('dashboard');
 function update(){
  form.hidden=!authenticated||!clientsAllowed();
  if(!authenticated||typeof dashboardSummary!=='function'){live.hidden=true;return;}
  let s;try{s=dashboardSummary();}catch{live.hidden=true;return;}
  live.hidden=false;
  $('#topLiveCount').textContent=fmt.format(s.queue);
  $('#topLiveSub').textContent=s.queue?(s.running?`· ${fmt.format(s.running)} consultando`:'· ninguém consultando agora'):'· vazia';
  live.dataset.state=s.running?'running':s.queue?'waiting':'empty';
  live.setAttribute('aria-label',s.queue?`Fila: ${fmt.format(s.queue)} na fila, ${fmt.format(s.running)} consultando agora. Abrir o Início.`:'Fila vazia. Abrir o Início.');
 }
 const baseRender=render;render=function(...args){const result=baseRender(...args);update();return result;};
 const baseNavigate=navigate;navigate=function(...args){const result=baseNavigate(...args);update();placeCrumb();return result;};
 // Fora do Início e da consulta individual, o resumo da fila não se atualiza sozinho: busca a cada 15 segundos.
 setInterval(()=>{
  if(!authenticated||document.visibilityState==='hidden')return;
  if(typeof refreshPainelResumo==='function'&&currentPage!=='dashboard'&&currentPage!=='home')refreshPainelResumo().then(update,()=>{});
  else update();
 },15000);
 update();placeCrumb();
 window.updateTopbar=update;window.placeCrumb=placeCrumb;
})();
