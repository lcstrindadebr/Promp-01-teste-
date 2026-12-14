// Endereço por página (docs/plano-diretor.md, seção 16.1 d).
// Cada página tem o seu endereço na barra do navegador (ex.: #/modulos/saldo/lotes, #/clientes,
// #/configuracoes/integracoes). Recarregar volta à mesma página depois de restaurar a sessão;
// Voltar e Avançar do navegador andam entre as páginas; um link copiado abre a mesma página.
// O endereço vem do estado do painel (navigate, openModule e switchSettings), por isso carrega por último.
// Segunda etapa: a ficha do cliente (#/clientes/<id>) e o lote aberto (#/modulos/<módulo>/lotes/<id>) também
// têm endereço; a ficha, o simulador e as outras janelas fecham com o Voltar do navegador (e com Esc).
(function(){
 if(typeof history?.pushState!=='function')return;
 const pages={dashboard:'inicio',clients:'clientes',opportunities:'oportunidades',atendimento:'atendimento',boletos:'boleto',higienizacao:'higienizacao'};
 const tabs={operation:'operacao',tables:'tabelas',integrations:'integracoes',api:'api-webhook',account:'conta',users:'usuarios',robots:'robos',
  'digimais-api':'api-digimais',partners:'parceiros','amigoz-api':'api-amigoz',simuladores:'simuladores','ia-boleto':'ia-boleto',higienizacao:'higienizacao',cobranca:'cobranca',creditos:'creditos',minio:'armazenamento'};
 const tabBySlug=Object.fromEntries(Object.entries(tabs).map(([k,v])=>[v,k]));
 const titles={inicio:'Início',clientes:'Clientes',oportunidades:'Oportunidades',atendimento:'Atendimento',boleto:'Solicitação de boleto',higienizacao:'Higienização de dados',consultas:'Consulta individual',lotes:'Consulta em lote'};
 const moduleName=id=>(typeof moduleById==='function'&&moduleById(id)?.nome)||id;
 const chosen=()=>typeof chosenModule==='function'?chosenModule():null;
 let applying=false,ready=false,timer=0,pendingLote=null,pendingSince=0;
 const uuid=v=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(v||''));
 // Lote aberto na Consulta em lote (Digi+ e ConsigX em activeCampaign; Amigoz em amigozActive).
 const openLote=()=>(typeof activeCampaign!=='undefined'&&activeCampaign)||(typeof amigozActive!=='undefined'&&amigozActive)||null;

 // Estado atual → endereço.
 function currentPath(){
  if(pages[currentPage])return '/'+pages[currentPage];
  if(currentPage==='home'||currentPage==='campaigns'){
   const m=chosen(),lote=currentPage==='campaigns';
   const id=lote?openLote():null;
   return (m?'/modulos/'+m+(lote?'/lotes':''):lote?'/lotes':'/consultas')+(id?'/'+id:'');
  }
  if(currentPage==='settings'){
   const tab=document.querySelector('.settings-tabs [aria-selected="true"]')?.dataset.settingsSection;
   const admin=document.querySelector('aside nav button[data-page="admin"]')?.classList.contains('active');
   return '/'+(admin?'administracao':'configuracoes')+(tab&&tabs[tab]?'/'+tabs[tab]:'');
  }
  return '/inicio';
 }
 function titleFor(path){
  const [a,b,c]=path.slice(1).split('/');
  const name=a==='clientes'&&b?'Ficha do cliente':a==='modulos'?moduleName(b)+(c==='lotes'?' · Consulta em lote':'')
   :a==='configuracoes'||a==='administracao'?(a==='configuracoes'?'Configurações':'Administração')+(b?' · '+(document.querySelector(`#settings-tab-${tabBySlug[b]}`)?.textContent||b):'')
   :titles[a]||'Central de consultas';
  return name+' · ApoiarCred';
 }
 // Grava o endereço depois que a troca de página termina (uma entrada no histórico por troca).
 function record(){
  clearTimeout(timer);
  timer=setTimeout(()=>{
   // Com uma janela aberta, o endereço é o dela (ex.: a ficha); a página grava de novo quando ela fechar.
   if(applying||!ready||!authenticated||stack.length)return;
   const path=currentPath(),hash='#'+path;
   document.title=titleFor(path);
   if(location.hash!==hash)history.pushState({painel:path},'',hash);
  },0);
 }
 // Endereço → página.
 async function apply(path,{replace=false}={}){
  applying=true;
  try{
   const [a,b,c,d]=String(path||'').replace(/^#?\/?/,'').split('/');
   after=null;
   const hasModule=id=>typeof moduleById==='function'&&!!moduleById(id);
   const tabOk=id=>{const t=id&&document.querySelector('#settings-tab-'+id);return t&&!t.hidden;};
   const target=Object.entries(pages).find(([,slug])=>slug===a)?.[0];
   if(target&&(target!=='atendimento'||document.querySelector('aside nav button[data-page="atendimento"]:not([hidden])'))){
    navigate(target);
    // Ficha do cliente: abre depois de gravar o endereço da lista, para o Voltar fechar a ficha.
    if(target==='clients'&&uuid(b)&&typeof crmOpenClientProfile==='function')after=()=>crmOpenClientProfile({cliente_id:b,nome:'',cpf:''});
   }else if(a==='modulos'&&hasModule(b)){
    await openModule(b);
    if(c==='lotes'){navigate('campaigns');if(uuid(d))wantLote(d);}
   }else if(a==='consultas')navigate('home');
   else if(a==='lotes'){navigate('campaigns');if(uuid(b))wantLote(b);}
   else if(a==='configuracoes'||a==='administracao'){
    navigate(a==='administracao'?'admin':'settings');
    const tab=tabBySlug[b];if(tabOk(tab))switchSettings(tab);
   }else navigate('dashboard');
  }finally{applying=false;}
  const now='#'+currentPath();
  document.title=titleFor(currentPath());
  // Endereço desconhecido ou sem permissão: corrige para a página que abriu, sem criar entrada nova.
  if(replace||location.hash!==now)history.replaceState({painel:currentPath()},'',now);
  const next=after;after=null;next?.();
 }
 let after=null;
 // Lote pedido pelo endereço: abre assim que a lista de lotes chegar (até 30 segundos).
 function wantLote(id){pendingLote=id;pendingSince=Date.now();openPendingLote();}
 function openPendingLote(){
  if(!pendingLote)return;
  if(Date.now()-pendingSince>30000){pendingLote=null;return;}
  const id=pendingLote;
  if(typeof campaigns!=='undefined'&&campaigns.some(c=>c.id===id)){pendingLote=null;activeCampaign=id;renderCampaigns();return;}
  if(document.querySelector(`[data-amigoz-campaign="${id}"]`)&&typeof openAmigozCampaign==='function'){pendingLote=null;openAmigozCampaign(id);}
 }

 const baseNavigate=navigate;
 navigate=function(...args){const result=baseNavigate(...args);record();return result;};
 if(typeof switchSettings==='function'){
  const baseSwitch=switchSettings;
  switchSettings=function(...args){const result=baseSwitch(...args);record();return result;};
 }
 if(typeof openModule==='function'){
  const baseOpen=openModule;
  window.openModule=async function(...args){const p=baseOpen(...args);record();const r=await p;record();return r;};
 }
 // Trocar de lote (ou fechar) muda o endereço; a lista que chega depois abre o lote pedido pelo endereço.
 for(const name of ['renderCampaigns','openAmigozCampaign','closeAmigozCampaign']){
  if(typeof window[name]!=='function')continue;
  const base=window[name];
  window[name]=function(...args){const result=base.apply(this,args);if(!applying&&currentPage==='campaigns')record();return result;};
 }
 if(typeof render==='function'){const baseRender=render;render=function(...args){const result=baseRender.apply(this,args);if(pendingLote)openPendingLote();return result;};}
 // Ficha do cliente: endereço próprio enquanto aberta.
 if(typeof crmOpenClientProfile==='function'){
  const baseProfile=crmOpenClientProfile;
  crmOpenClientProfile=function(row,...args){
   const result=baseProfile.call(this,row,...args);
   const dialog=[...document.querySelectorAll('dialog.crm-client-drawer[open]')].at(-1);
   if(dialog&&uuid(row?.cliente_id))dialog.dataset.route='/clientes/'+row.cliente_id;
   return result;
  };
 }

 // Janelas (dialog e painéis role="dialog"): abrir cria uma entrada no histórico; o Voltar fecha a janela
 // em vez de sair da página. Fechar pelo botão ou pelo Esc tira a entrada.
 const stack=[],waiting=[];let skipPops=0,popped=false;
 const isModal=el=>el.nodeType===1&&(el.tagName==='DIALOG'||(el.getAttribute('role')==='dialog'&&el.getAttribute('aria-modal')==='true'));
 const isOpen=el=>el.isConnected&&(el.tagName==='DIALOG'?el.open:!el.hidden);
 function closeModal(el){
  if(el.tagName==='DIALOG'){el.close?.();return;}
  const button=el.querySelector('[id$="Close"],[data-close],button[aria-label^="Fechar"]');
  if(button)button.click();else el.hidden=true;
 }
 function opened(el){
  if(!ready||!authenticated||stack.includes(el))return;
  stack.push(el);
  // Uma janela fechou agora e o Voltar dela ainda não terminou: grava depois, para não ser desfeita por ele.
  if(skipPops>0){waiting.push(el);return;}
  push(el);
 }
 function push(el){
  const route=el.dataset.route,hash=route?'#'+route:location.hash;
  history.pushState({painel:currentPath(),janela:true},'',hash);
  if(route)document.title=titleFor(route);
 }
 function closed(el){
  const i=stack.indexOf(el);if(i<0)return;
  stack.splice(i,1);
  const w=waiting.indexOf(el);if(w>=0){waiting.splice(w,1);return;}
  if(history.state?.janela){skipPops++;history.back();}
  document.title=titleFor(currentPath());
 }
 new MutationObserver(list=>{
  for(const m of list){
   const nodes=m.type==='attributes'?[m.target]:[...m.removedNodes];
   for(const el of nodes){if(!isModal(el))continue;if(m.type==='attributes'&&isOpen(el))opened(el);else if(!isOpen(el))closed(el);}
  }
 }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open','hidden']});

 // Depois de entrar (ou de recarregar com a sessão salva): abre a página do endereço.
 const baseOpenPanel=openPanel;
 openPanel=async function(...args){
  const wanted=location.hash.startsWith('#/')?location.hash:'';
  const result=await baseOpenPanel(...args);
  if(authenticated&&!$('#appShell').hidden){ready=true;await apply(wanted||'#/inicio',{replace:true});}
  return result;
 };
 // Sair: o endereço fica (ao entrar de novo, volta à mesma página), mas nada é gravado enquanto deslogado.
 const baseShowLogin=showLogin;
 showLogin=function(...args){ready=false;clearTimeout(timer);const r=baseShowLogin(...args);document.title='ApoiarCred · Central de consultas';return r;};
 const onHistory=()=>{if(!ready||!authenticated||!location.hash.startsWith('#/'))return;if(location.hash==='#'+currentPath())return;apply(location.hash);};
 window.addEventListener('popstate',()=>{
  popped=true;setTimeout(()=>{popped=false;},0);
  if(skipPops>0){skipPops--;if(!skipPops)for(const el of waiting.splice(0))if(isOpen(el))push(el);return;}
  // Voltar com uma janela aberta: fecha a janela e fica na página.
  const top=stack.pop();
  if(top){if(isOpen(top))closeModal(top);document.title=titleFor(currentPath());return;}
  onHistory();
 });
 window.addEventListener('hashchange',()=>{if(!popped)onHistory();});
 window.painelRoute={current:currentPath,apply};
})();
