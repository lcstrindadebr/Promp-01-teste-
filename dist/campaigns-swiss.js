// Campanhas no Swiss design (igual à prévia): cabeçalho com a ação principal à direita e seções numeradas
// com régua preta. Só reorganiza os elementos que os outros scripts já montaram (mesmos ids e eventos);
// por isso carrega por último.
(function(){
 const page=$('#campaigns');if(!page||page.dataset.swiss)return;page.dataset.swiss='1';

 function section(idx,title,sub,id){
  const sec=document.createElement('section');sec.className='sw-sec';if(id)sec.id=id;
  const titleId=(id||'swCampaigns'+idx)+'Title';sec.setAttribute('aria-labelledby',titleId);
  sec.innerHTML=`<div class="sw-sec-head"><span class="sw-idx">${idx}</span><h2 id="${titleId}">${title}</h2><p>${sub}</p></div><div class="sw-sec-body"></div>`;
  return sec;
 }
 function wrap(sec,nodes){
  nodes=nodes.filter(Boolean);if(!nodes.length)return null;
  nodes[0].before(sec);sec.querySelector('.sw-sec-body').append(...nodes);return sec;
 }

 // Onde estou: título e descrição à esquerda; Atualizar e Nova campanha (a única ação verde) à direita.
 const h1=page.querySelector(':scope > h1'),intro=h1?.nextElementSibling?.tagName==='P'?h1.nextElementSibling:null;
 if(h1){
  const head=document.createElement('header');head.className='page-head campaigns-head';
  const left=document.createElement('div'),actions=document.createElement('div');actions.className='page-actions';
  h1.before(head);left.append(h1);if(intro)left.append(intro);head.append(left,actions);
  const refresh=$('#refreshCampaigns'),create=[...page.querySelectorAll('button.primary')].find(b=>b.textContent.trim()==='Nova campanha');
  const choices=create?.nextElementSibling?.classList.contains('actions')?create.nextElementSibling:null;
  if(refresh)actions.append(refresh);
  if(create)actions.append(create);
  if(choices){choices.classList.add('campaign-choices');head.after(choices);}
  if(typeof placeCrumb==='function')placeCrumb();
 }

 // 01 · Todas as campanhas (com o formulário de nova campanha quando aberto).
 const grid=page.querySelector(':scope > .campaign-grid');
 wrap(section('01','Todas as campanhas','Na ordem da fila. Abra uma para ver os detalhes.','swCampaignList'),[grid]);
 grid?.querySelector('#campaignList')?.closest('.card')?.classList.add('campaign-list-card');

 // Campanha aberta: 02 andamento, 03 resultados, 04 clientes.
 const detail=$('#campaignDetail');
 if(detail){
  const kids=[...detail.children];
  const pick=test=>kids.filter(test);
  wrap(section('02','Campanha aberta','Andamento, pausa e previsão de término.','swCampaignOpen'),
   pick(el=>el.classList.contains('heading')||el.classList.contains('campaign-progress-block')));
  wrap(section('03','Resultados','Clique em um número para filtrar os clientes abaixo.','swCampaignResults'),
   pick(el=>el.id==='campaignGroups'||el.id==='campaignReport'||(el.tagName==='P'&&el.classList.contains('muted'))));
  wrap(section('04','Clientes da campanha','Na ordem da lista, com o resultado de cada um.','swCampaignClients'),
   pick(el=>(el.classList.contains('actions')&&!el.closest('.heading'))||el.classList.contains('tablecard')));
 }
})();
