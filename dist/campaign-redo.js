// Refazer consultas da campanha: escolhe quais resultados voltam para a fila (concluídas, já vendeu,
// inadimplência, não clientes, falhas) e o banco as recoloca em partes de 500, no executor atual da empresa.
// Os resultados atuais dessas consultas são apagados; as demais ficam como estão.
(function(){
 const detail=$('#campaignDetail');if(!detail)return;
 const fmt=new Intl.NumberFormat('pt-BR'),PART=500;
 const button=document.createElement('button');button.type='button';button.id='redoCampaign';button.textContent='Refazer consultas';
 (detail.querySelector('.campaign-head-actions')||$('#pauseCampaign').parentElement).append(button);
 const dialog=document.createElement('dialog');dialog.className='confirm-dialog redo-dialog';dialog.setAttribute('aria-labelledby','redoTitle');
 dialog.innerHTML=`<h2 id="redoTitle">Refazer consultas</h2>
<p>Escolha quais resultados consultar de novo. Os valores atuais dessas consultas são apagados; as outras ficam como estão.</p>
<fieldset id="redoOptions" class="redo-options"><legend>Resultados</legend></fieldset>
<p id="redoSummary" role="status"></p>
<div class="confirm-dialog-actions"><button type="button" id="redoCancel">Cancelar</button><button type="button" id="redoConfirm" class="primary" disabled>Refazer</button></div>`;
 document.body.append(dialog);
 let busy=false;

 // Grupos por serviço: rótulo, status no banco e quantos há agora (números da campanha).
 function groups(c,n){
  if(c.servico==='tjba_margem')return [
   ['Consultadas',['concluida'],n.clients],
   ['Não encontradas',['nao_encontrado'],n.nonclients],
   ['Com falha (erro ou revisão)',['erro','revisao'],n.errors+n.review]];
  return [
   ['Concluídas',['concluida'],n.clients],
   ['Cliente · saldo indisponível',['saldo_indisponivel'],n.semSaldo],
   ['Já vendeu',['ja_vendeu'],n.sold],
   ['Inadimplência administrativa',['inadimplencia_administrativa'],n.inadAdm],
   ['Inadimplência jurídica',['inadimplencia_juridica'],n.inadJur],
   ['Não são clientes',['nao_cliente'],n.nonclients],
   ['Com falha (erro, revisão ou interrompida)',['erro','revisao','interrompida'],n.errors+n.review+n.interrupted]];
 }
 const active=()=>campaigns.find(c=>c.id===activeCampaign);
 function chosen(){
  return [...dialog.querySelectorAll('#redoOptions input:checked')].reduce((acc,input)=>{
   acc.status.push(...input.value.split(','));acc.count+=Number(input.dataset.count||0);return acc;},{status:[],count:0});
 }
 function summarize(){
  const {count}=chosen(),c=active();
  $('#redoSummary').textContent=count?`${fmt.format(count)} consulta(s) voltarão para a fila.`+(c?.paused?' A campanha está pausada: retome para começar.':''):'Nenhum resultado escolhido.';
  $('#redoConfirm').disabled=busy||!count;
 }
 function open(){
  const c=active();if(!c)return;
  const n=campaignSummary(c).n;
  $('#redoOptions').replaceChildren(...groups(c,n).map(([label,status,count])=>{
   const line=document.createElement('label'),input=document.createElement('input');
   input.type='checkbox';input.value=status.join(',');input.dataset.count=String(count||0);input.disabled=!count;input.onchange=summarize;
   line.append(input,` ${label} (${fmt.format(count||0)})`);
   return line;
  }));
  summarize();
  if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');
 }
 function close(){if(dialog.close)dialog.close();else dialog.removeAttribute('open');}
 $('#redoCancel').onclick=close;
 button.onclick=open;
 $('#redoConfirm').onclick=async()=>{
  const c=active(),{status,count}=chosen();if(!c||!count||busy)return;
  close();
  if(!await askConfirm(`Os resultados atuais de ${fmt.format(count)} consulta(s) da campanha "${c.nome}" serão apagados e consultados de novo.`,
   {title:'Refazer consultas?',confirmLabel:'Refazer',danger:true}))return;
  busy=true;button.disabled=true;const epoch=authEpoch,started=new Date().toISOString();
  const rpc=c.servico==='tjba_margem'?'redo_tjba_campaign':'redo_consulta_campaign';
  let total=0;
  try{
   for(;;){
    const n=Number(await sbRequest('/rest/v1/rpc/'+rpc,{method:'POST',body:JSON.stringify({p_campaign_id:c.id,p_status:status,p_ate:started,p_limite:PART})}))||0;
    if(epoch!==authEpoch)return;
    total+=n;button.textContent=`Refazendo… ${fmt.format(total)}`;
    if(n<PART)break;
   }
   toast(`${fmt.format(total)} consulta(s) de volta na fila.`+(c.paused?' Retome a campanha para começar.':''));
  }catch(error){
   if(epoch===authEpoch)toast(error?.status===404?'Atualização do banco pendente para refazer consultas.':(total?`${fmt.format(total)} recolocadas; `:'')+'Não foi possível refazer: '+error.message);
  }finally{
   busy=false;button.disabled=false;button.textContent='Refazer consultas';
   if(typeof refreshServerCampaigns==='function')refreshServerCampaigns(true);
   if(typeof loadCloud==='function')loadCloud().catch(()=>{});
  }
 };
 // Sem consultas encerradas não há o que refazer.
 const baseRender=renderCampaigns;
 renderCampaigns=function(...args){
  baseRender(...args);
  const c=active();if(!c)return;
  const n=campaignSummary(c).n;
  button.disabled=busy||!(n.total-n.waiting>0);
 };
 for(const id of ['#campaignStatus','#campaignServiceFilter','#campaignClientStatus'])if($(id))$(id).onchange=()=>renderCampaigns();
})();
