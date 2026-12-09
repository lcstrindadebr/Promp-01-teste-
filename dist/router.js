// Endereço por página (docs/plano-diretor.md, seção 16.1 d).
// Cada página tem o seu endereço na barra do navegador (ex.: #/modulos/saldo/lotes, #/clientes,
// #/configuracoes/integracoes). Recarregar volta à mesma página depois de restaurar a sessão;
// Voltar e Avançar do navegador andam entre as páginas; um link copiado abre a mesma página.
// O endereço vem do estado do painel (navigate, openModule e switchSettings), por isso carrega por último.
(function(){
 if(typeof history?.pushState!=='function')return;
 const pages={dashboard:'inicio',clients:'clientes',opportunities:'oportunidades',atendimento:'atendimento',boletos:'boleto'};
 const tabs={operation:'operacao',tables:'tabelas',integrations:'integracoes',api:'api-webhook',account:'conta',users:'usuarios',robots:'robos',
  'digimais-api':'api-digimais',partners:'parceiros','amigoz-api':'api-amigoz',simuladores:'simuladores',minio:'armazenamento'};
 const tabBySlug=Object.fromEntries(Object.entries(tabs).map(([k,v])=>[v,k]));
 const titles={inicio:'Início',clientes:'Clientes',oportunidades:'Oportunidades',atendimento:'Atendimento',boleto:'Boleto de quitação',consultas:'Consulta individual',lotes:'Consulta em lote'};
 const moduleName=id=>(typeof moduleById==='function'&&moduleById(id)?.nome)||id;
 const chosen=()=>typeof chosenModule==='function'?chosenModule():null;
 let applying=false,ready=false,timer=0;

 // Estado atual → endereço.
 function currentPath(){
  if(pages[currentPage])return '/'+pages[currentPage];
  if(currentPage==='home'||currentPage==='campaigns'){
   const m=chosen(),lote=currentPage==='campaigns';
   return m?'/modulos/'+m+(lote?'/lotes':''):lote?'/lotes':'/consultas';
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
  const name=a==='modulos'?moduleName(b)+(c==='lotes'?' · Consulta em lote':'')
   :a==='configuracoes'||a==='administracao'?(a==='configuracoes'?'Configurações':'Administração')+(b?' · '+(document.querySelector(`#settings-tab-${tabBySlug[b]}`)?.textContent||b):'')
   :titles[a]||'Central de consultas';
  return name+' · ApoiarCred';
 }
 // Grava o endereço depois que a troca de página termina (uma entrada no histórico por troca).
 function record(){
  clearTimeout(timer);
  timer=setTimeout(()=>{
   if(applying||!ready||!authenticated)return;
   const path=currentPath(),hash='#'+path;
   document.title=titleFor(path);
   if(location.hash!==hash)history.pushState({painel:path},'',hash);
  },0);
 }
 // Endereço → página.
 async function apply(path,{replace=false}={}){
  applying=true;
  try{
   const [a,b,c]=String(path||'').replace(/^#?\/?/,'').split('/');
   const hasModule=id=>typeof moduleById==='function'&&!!moduleById(id);
   const tabOk=id=>{const t=id&&document.querySelector('#settings-tab-'+id);return t&&!t.hidden;};
   const target=Object.entries(pages).find(([,slug])=>slug===a)?.[0];
   if(target&&(target!=='atendimento'||document.querySelector('aside nav button[data-page="atendimento"]:not([hidden])')))navigate(target);
   else if(a==='modulos'&&hasModule(b)){
    await openModule(b);
    if(c==='lotes')navigate('campaigns');
   }else if(a==='consultas')navigate('home');
   else if(a==='lotes')navigate('campaigns');
   else if(a==='configuracoes'||a==='administracao'){
    navigate(a==='administracao'?'admin':'settings');
    const tab=tabBySlug[b];if(tabOk(tab))switchSettings(tab);
   }else navigate('dashboard');
  }finally{applying=false;}
  const now='#'+currentPath();
  document.title=titleFor(currentPath());
  // Endereço desconhecido ou sem permissão: corrige para a página que abriu, sem criar entrada nova.
  if(replace||location.hash!==now)history.replaceState({painel:currentPath()},'',now);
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
 window.addEventListener('popstate',onHistory);
 window.addEventListener('hashchange',onHistory);
 window.painelRoute={current:currentPath,apply};
})();
