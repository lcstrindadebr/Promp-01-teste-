// Componentes (Fase 2 da reorganização de UX): ajustes de organização que dependem de elementos criados por
// outros scripts. Só move elementos existentes (mesmos ids e eventos).
(function(){
 // Detalhe da campanha: todas as ações da campanha juntas no cabeçalho.
 const head=document.querySelector('#campaignDetail .campaign-head-actions');
 if(head){
  for(const id of ['#redoCampaign','#campaignWebhook'])if($(id))head.append($(id));
 }
 // Reaproveitar e exportar agem sobre a lista de clientes: ficam no cabeçalho da lista.
 const exportRow=$('#exportCampaign')?.parentElement,list=document.querySelector('#campaignDetail .tablecard .tablehead');
 if(exportRow&&list&&exportRow!==list){exportRow.classList.add('campaign-list-actions');list.append(exportRow);}
})();
