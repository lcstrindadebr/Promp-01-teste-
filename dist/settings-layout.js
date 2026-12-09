// Configurações organizadas por assunto (docs/plano-diretor.md, Configurações).
// - Menu lateral da página em grupos: Módulos (Consulta de margem, Tabelas dos simuladores), Empresa
//   (Integrações dos bancos; API e webhook) e Conta (Minha conta); Administração tem o seu grupo.
// - Cada seção abre com o mesmo cabeçalho: categoria, título e uma frase sobre o que se faz ali.
// - Um grupo sem nenhuma aba liberada some; com uma única aba, o menu some.
// Carrega depois de shell.js (que separa Configurações e Administração) e antes de router.js.
(function(){
 const settings=$('#settings'),nav=settings?.querySelector('.settings-tabs');if(!nav)return;
 const isAdmin=()=>currentAccess?.role==='admin';
 // Cabeçalho padrão de um cartão: categoria + título + descrição.
 function head(card,kicker,title,text){
  if(!card)return;
  let h=card.querySelector(':scope > .settings-card-head');
  if(!h){
   h=document.createElement('header');h.className='settings-card-head';
   const old=card.querySelector(':scope > h2'),p=old?.nextElementSibling?.tagName==='P'?old.nextElementSibling:null;
   h.innerHTML='<span class="section-kicker"></span><h2></h2><p></p>';
   if(p&&p.id)h.querySelector('p').replaceWith(p);else p?.remove();
   old?.remove();card.prepend(h);
  }
  h.querySelector('.section-kicker').textContent=kicker;h.querySelector('h2').textContent=title;
  if(text!==undefined)h.querySelector('p').textContent=text;
 }
 // Consulta de margem: o cartão do ConsigX (logins da promotora; para a equipe, o acesso por robô).
 const portal=settings.querySelector('.portal-card');
 if(portal){
  // A frase do cartão (trocada por consigx-logins.js) vira a descrição do cabeçalho.
  const intro=portal.querySelector(':scope > h2 + p');if(intro&&!intro.id)intro.id='consigxIntro';
  head(portal,'Módulo · Consulta de margem','Meus robôs');
 }
 // Tabelas dos simuladores: quem não é da equipe só consulta.
 const tables=$('#settings-tables')?.querySelector('.card');
 const tablesText=()=>isAdmin()?'Tabelas de cada banco por estado e convênio: produto, nome, taxa mensal e coeficiente. Adicione, edite, exclua ou importe uma planilha.'
  :currentAccess?.tenant?.permissions?.includes('tabelas.gerenciar')?'Cadastre os bancos da sua empresa e as tabelas de cada um por estado e convênio: produto, nome, taxa mensal e coeficiente. Os bancos da ApoiarCred só a equipe ApoiarCred altera.'
  :'Tabelas de cada banco por estado e convênio: produto, nome, taxa mensal e coeficiente. Só o administrador da empresa altera.';
 head(tables,'Módulos · Simuladores','Tabelas dos simuladores',tablesText());
 // Minha conta: quem está conectado, histórico de consultas e sair.
 const account=$('#authState')?.closest('.card');
 if(account){
  head(account,'Conta','Minha conta');$('#authState').classList.add('settings-account-who');
  const log=$('#consultationLogPanel');if(log){log.style.margin='';log.classList.add('settings-account-log');}
  account.querySelector('#logout')?.closest('.actions')?.classList.add('settings-account-actions');
 }
 // Integrações: mesma categoria em cima do título.
 const api=$('#settings-api')?.querySelector('.api-card .section-kicker');if(api)api.textContent='Empresa · API e webhook';

 // Grupos do menu: some o rótulo sem aba liberada, e o menu inteiro com uma aba só.
 const setHidden=(el,v)=>{if(el.hidden!==v)el.hidden=v;};
 function sync(){
  const mode=settings.dataset.mode||'personal';
  let label=null,count=0,total=0;
  const flush=()=>{if(label)setHidden(label,count===0);};
  for(const el of nav.children){
   if(el.matches('[data-nav-group]')){flush();label=el.dataset.navGroup===mode?el:null;count=0;if(el.dataset.navGroup!==mode)setHidden(el,true);continue;}
   const visible=!el.hidden&&(el.dataset.group||'personal')===mode;
   if(visible){count++;total++;}
  }
  flush();
  settings.classList.toggle('settings-single',total<2);
  if(tables)head(tables,'Módulos · Simuladores','Tabelas dos simuladores',tablesText());
 }
 new MutationObserver(sync).observe(nav,{subtree:true,attributes:true,attributeFilter:['hidden']});
 new MutationObserver(sync).observe(settings,{attributes:true,attributeFilter:['data-mode']});
 sync();
 window.syncSettingsNav=sync;
})();
