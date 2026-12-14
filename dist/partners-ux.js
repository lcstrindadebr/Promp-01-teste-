// Tela de Parceiros mais amigável: as liberações do Saque e da Margem por convênio entram na etapa 3,
// e o painel ao lado resume, enquanto você marca, tudo o que o parceiro (a empresa) vai ter.
// Carrega depois de partners.js, promotora-modulos.js e promotora-margem.js.
(()=>{
 const form=$('#partnerForm'),list=$('#partnerSummary'),step=$('#partnerStepModules');if(!form||!list||!step)return;
 for(const id of ['partnerModules','partnerMargem','partnerSaque','partnerHigienizacao']){const box=document.getElementById(id);if(box)step.appendChild(box);}
 const checked=id=>!!document.getElementById(id)?.checked;
 const value=id=>document.getElementById(id)?.value;
 const item=(on,title,detail)=>`<li class="${on?'on':'off'}"><strong>${escapeHTML(title)}</strong><span>${escapeHTML(detail)}</span></li>`;
 function services(){
  return (typeof partnerServices!=='undefined'?partnerServices:[]).map(([id,label])=>{
   const on=checked('partnerEnabled-'+id);
   const parts=[checked('partnerIndividual-'+id)?'individual':'',checked('partnerCampaign-'+id)?'em lote':''].filter(Boolean);
   return item(on,label,on?(parts.length?'Consultas '+parts.join(' e '):'Liberado, sem consultas marcadas'):'Não liberado');
  }).join('');
 }
 function higItem(editing){
  if($('#pmHigBody')?.hidden!==false)return item(false,'Higienização de dados',editing?'Carregando…':'Configure depois de criar o parceiro');
  if(!checked('pmHig'))return item(false,'Higienização de dados','Não liberada');
  const info=$('#pmHigCob')?.hidden===false?$('#pmHigCobInfo')?.textContent||'':'';
  return item(true,'Higienização de dados',info.startsWith('Cobrada')?'Liberada · cobrada'+(info.match(/R\$\s?[\d.,]+/)?' a '+info.match(/R\$\s?[\d.,]+/)[0]+' por CPF':''):info.startsWith('Sem cobrança')?'Liberada · sem cobrança':'Liberada');
 }
 function render(){
  const editing=!!value('partnerEditId'),active=checked('partnerActive');
  const trial=value('partnerAccessType')==='trial',until=value('partnerTrialUntil');
  const users=value('partnerUsersMode')==='limited'?'Até '+(value('partnerMaxUsers')||'?')+' usuários ativos':'Sem limite de usuários';
  const quota={limited:(value('partnerSharedLimit')||'?')+' consultas por dia (compartilhadas)',unlimited:'Consultas ilimitadas',legacy:'Cotas anteriores por serviço'}[value('partnerQuotaMode')]||'';
  const saqueLoaded=!$('#pmBody')?.hidden,saque=checked('pmSaque');
  const banks=[...document.querySelectorAll('#pmSims [data-pm-sim]:checked')].map(b=>b.closest('label')?.querySelector('strong')?.textContent).filter(Boolean);
  const margem=$('#pmgCount')?.textContent?.trim(),saqueConv=$('#psqBody')&&!$('#psqBody').hidden?$('#psqCount')?.textContent?.trim():'';
  list.innerHTML=[
   item(active,(value('partnerName')||'Novo parceiro').trim()||'Novo parceiro',(active?'Acesso ativo':'Acesso suspenso')+(trial?' · teste'+(until?' até '+until.split('-').reverse().join('/'):''):' · regular')),
   item(true,'Usuários',users),
   item(true,'Cota',quota),
   services(),
   item(checked('partnerAmigoz'),'Amigoz','Consultas de saque e margem '+(checked('partnerAmigoz')?'liberadas':'não liberadas')),
   saqueLoaded?item(saque,'Saque complementar',saque?(banks.length?'Bancos: '+banks.join(', '):'Marque ao menos um banco'):'Não liberado')
    :item(false,'Saque complementar',editing?'Carregando…':'Configure depois de criar o parceiro'),
   margem?item(true,'Margem por convênio',margem):'',
   saqueConv?item(true,'Saque por convênio',saqueConv):'',
   higItem(editing),
   item(checked('partnerIntegrations'),'API e webhooks',(checked('partnerIntegrations')?'Liberados':'Não liberados')+' · etapa 4'),
  ].join('');
 }
 form.addEventListener('input',render);form.addEventListener('change',render);
 for(const id of ['pmSims','pmBody','pmgCount','psqCount','psqBody','partnerEditId','pmHigBody','pmHigCobInfo']){const el=document.getElementById(id);if(el)new MutationObserver(render).observe(el,{childList:true,subtree:true,attributes:true,characterData:true});}
 const baseClear=clearPartnerForm;clearPartnerForm=function(...args){const r=baseClear(...args);render();return r;};
 const baseList=$('#partnerList').onclick;
 $('#partnerList').onclick=e=>{const r=baseList?.(e);if(e.target.dataset?.editPartner){render();$('.partner-editor')?.scrollIntoView({behavior:'smooth',block:'start'});}return r;};
 const baseNew=$('#newPartner').onclick;
 $('#newPartner').onclick=e=>{const r=baseNew?.(e);render();$('.partner-editor')?.scrollIntoView({behavior:'smooth',block:'start'});$('#partnerName')?.focus();return r;};
 render();
})();
