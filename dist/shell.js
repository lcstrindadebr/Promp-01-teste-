// Estrutura do painel (Fase 1 da reorganização de UX).
// - Menu lateral na ordem do trabalho: Início, Clientes, Oportunidades, Consultas; depois Configurações e,
//   só para quem administra, Administração (as abas de administração saem de Configurações).
// - Cabeçalho com menu de conta (avatar) no lugar do e-mail solto e do botão Sair.
// - Menu lateral sem o rodapé repetido; o botão de recolher fica embaixo.
// Os elementos existentes são reaproveitados (mesmos ids e eventos); aqui só se reorganiza.
(function(){
 const nav=document.querySelector('aside nav');if(!nav)return;
 const aside=nav.closest('aside');
 const ADMIN=['users','robots','digimais-api','partners','amigoz-api','simuladores','ia-boleto','higienizacao','cobranca','minio'];
 const button=page=>nav.querySelector(`button[data-page="${page}"]`);

 // Administração: mesmo destino (página de configurações), outro grupo de abas.
 const settingsButton=button('settings');
 const adminButton=settingsButton.cloneNode(true);
 adminButton.dataset.page='admin';adminButton.title=adminButton.ariaLabel='Administração';adminButton.setAttribute('aria-label','Administração');
 adminButton.querySelector('span').textContent='Administração';
 adminButton.querySelector('svg').innerHTML='<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6l8-3z M9 12l2 2 4-4"/>';
 adminButton.hidden=true;
 // Ordem: Início | Comercial: Clientes, Oportunidades | Operação: Consultas | Sistema: Configurações, Administração.
 // Os grupos são âncoras visuais (Swiss design, etapa 2): sempre os mesmos, na mesma ordem.
 const group=label=>{const g=document.createElement('div');g.className='nav-group';g.setAttribute('role','presentation');g.textContent=label;return g;};
 if(button('dashboard'))nav.append(button('dashboard'));
 nav.append(group('Comercial'));
 for(const page of ['clients','opportunities'])if(button(page))nav.append(button(page));
 nav.append(group('Operação'));
 if(button('home'))nav.append(button('home'));
 nav.append(group('Sistema'),settingsButton,adminButton);

 // Abas de configurações por grupo.
 const settings=$('#settings');
 for(const tab of settings.querySelectorAll('[data-settings-section]'))tab.dataset.group=ADMIN.includes(tab.dataset.settingsSection)?'admin':'personal';
 const heading=settings.querySelector(':scope > h1'),intro=settings.querySelector(':scope > p');
 let mode='personal';
 const visibleTabs=group=>[...settings.querySelectorAll(`[data-settings-section][data-group="${group}"]`)].filter(tab=>!tab.hidden);
 function applyMode(next,select){
  mode=next;settings.dataset.mode=mode;
  if(heading)heading.textContent=mode==='admin'?'Administração':'Configurações';
  if(intro)intro.textContent=mode==='admin'?'Usuários, parceiros, robôs, integrações da plataforma e armazenamento.':'Sua operação, tabelas, integrações e conta.';
  const current=settings.querySelector('[data-settings-section][aria-selected="true"]');
  if(select||!current||current.dataset.group!==mode){const first=visibleTabs(mode)[0];if(first)switchSettings(first.dataset.settingsSection);}
  $('#pageBreadcrumb').textContent=mode==='admin'?'Administração':'Configurações';
  for(const b of nav.querySelectorAll('button'))b.classList.toggle('active',b.dataset.page===(mode==='admin'?'admin':'settings')&&currentPage==='settings');
 }
 // Uma aba aberta por outro caminho (ex.: "Minha conta") ajusta o grupo.
 const baseSwitch=switchSettings;
 switchSettings=function(id,...rest){
  const result=baseSwitch(id,...rest);
  const group=ADMIN.includes(id)?'admin':'personal';
  if(group!==mode&&currentPage==='settings')applyMode(group,false);
  return result;
 };
 const baseNavigate=navigate;
 navigate=function(page,...rest){
  if(page==='admin'){baseNavigate('settings',...rest);applyMode('admin',true);return;}
  baseNavigate(page,...rest);
  if(page==='settings')applyMode('personal',false);
 };
 for(const b of nav.querySelectorAll('button[data-page]'))b.onclick=()=>navigate(b.dataset.page);
 // Administração aparece quando a conta tem alguma aba de administração liberada.
 function syncAdmin(){
  const any=visibleTabs('admin').length>0;adminButton.hidden=!any;
  if(!any&&mode==='admin'&&currentPage==='settings')applyMode('personal',true);
 }
 new MutationObserver(syncAdmin).observe(settings.querySelector('.settings-tabs')||settings,{subtree:true,attributes:true,attributeFilter:['hidden']});
 syncAdmin();

 // Menu de conta no cabeçalho.
 const actions=document.querySelector('.account-actions');
 if(actions){
  const email=$('#accountEmail'),logout=$('#topLogout');
  const trigger=document.createElement('button');trigger.type='button';trigger.id='accountMenuButton';trigger.className='account-trigger';
  trigger.setAttribute('aria-haspopup','menu');trigger.setAttribute('aria-expanded','false');trigger.setAttribute('aria-controls','accountMenu');
  trigger.innerHTML='<span class="account-avatar" aria-hidden="true"></span><span class="account-name"></span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
  const menu=document.createElement('div');menu.id='accountMenu';menu.className='account-menu';menu.setAttribute('role','menu');menu.hidden=true;
  const head=document.createElement('div');head.className='account-menu-head';head.append(email);
  const mine=document.createElement('button');mine.type='button';mine.setAttribute('role','menuitem');mine.textContent='Minha conta';
  mine.onclick=()=>{close();navigate('settings');switchSettings('account');};
  logout.setAttribute('role','menuitem');logout.textContent='Sair';logout.classList.add('account-menu-logout');
  menu.append(head,mine,logout);actions.replaceChildren(trigger,menu);
  const sync=()=>{const text=(email.textContent||'').trim();const name=text.includes('@')?text.split('@')[0]:text||'Minha conta';
   trigger.querySelector('.account-name').textContent=name;trigger.querySelector('.account-avatar').textContent=(name[0]||'?').toUpperCase();
   trigger.setAttribute('aria-label','Conta: '+(text||'Minha conta'));};
  new MutationObserver(sync).observe(email,{childList:true,characterData:true,subtree:true});sync();
  function open(){menu.hidden=false;trigger.setAttribute('aria-expanded','true');menu.querySelector('[role="menuitem"]').focus();}
  function close(){if(menu.hidden)return;menu.hidden=true;trigger.setAttribute('aria-expanded','false');}
  trigger.onclick=()=>menu.hidden?open():close();
  document.addEventListener('click',e=>{if(!actions.contains(e.target))close();});
  menu.addEventListener('keydown',e=>{
   const items=[...menu.querySelectorAll('[role="menuitem"]')],i=items.indexOf(document.activeElement);
   if(e.key==='Escape'){e.preventDefault();close();trigger.focus();}
   else if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();items[(i+(e.key==='ArrowDown'?1:-1)+items.length)%items.length].focus();}
  });
  logout.addEventListener('click',close);
 }

 // Menu lateral: recolher fica embaixo.
 const toggle=$('#sidebarToggle');
 if(toggle&&aside){toggle.classList.add('sidebar-toggle-bottom');toggle.textContent='';
  toggle.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M4 5v14 M20 12H9 M13 8l-4 4 4 4"/></svg><span>Recolher menu</span>';
  aside.append(toggle);}
})();
