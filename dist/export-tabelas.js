// Exportar lote de saldo com tabelas: antes de baixar a planilha, o cliente escolhe os estados,
// os convênios e as tabelas (dos bancos liberados para a empresa) que entram como colunas.
// Para cada cliente e tabela: valor bruto = parcela ÷ coeficiente (arredondado ao centavo) e
// valor liberado = valor bruto − saldo devedor, a mesma conta do simulador.
// Vale para os lotes Digi+ (Saldo e parcela) e para os lotes do Master.
(function(){
 let pendingTables=null; // tabelas escolhidas para a exportação em andamento
 let catalogNames=null,catalogEpoch=-1;
 const products=()=>typeof simProducts==='object'?simProducts:{};
 const round2=v=>Math.round(v*100)/100;
 const decimal=v=>v==null||v===''?'':String(round2(v)).replace('.',',');

 async function exportCatalog(){
  if(catalogNames&&catalogEpoch===authEpoch)return catalogNames;
  const epoch=authEpoch;
  try{
   const rows=await sbRequest('/rest/v1/crm_catalogo_importacao?select=uf,codigo,nome&order=uf.asc,nome.asc');
   if(epoch===authEpoch){catalogNames=new Map(rows.map(r=>[r.codigo,r]));catalogEpoch=epoch;}
  }catch{catalogNames=new Map();catalogEpoch=epoch;}
  return catalogNames;
 }
 // Todas as tabelas dos bancos ativos, com banco, estado e nome do convênio.
 async function exportTables(){
  const sims=typeof loadSimuladores==='function'?await loadSimuladores():null;
  if(!Array.isArray(sims))return [];
  const names=await exportCatalog(),list=[];
  for(const s of sims){
   if(!s.ativo)continue;
   for(const t of s.tabelas||[]){
    const row=names.get(t.convenio),coef=Number(t.coeficiente);
    if(!(coef>0&&coef<1))continue;
    list.push({id:String(t.id??s.codigo+'|'+t.convenio+'|'+t.nome),banco:s.banco||s.nome,simulador:s.codigo,uf:t.uf||row?.uf||'',
     convenio:t.convenio,convenioNome:row?.nome||t.convenio,produto:t.produto,nome:t.nome,taxa:Number(t.taxa),coeficiente:coef});
   }
  }
  return list;
 }
 const ufLabel=uf=>uf==='BR'?'BR · Federal':uf;
 // O nome do catálogo muitas vezes já termina com o estado ("Governo do Maranhão - MA").
 const convLabel=(nome,uf)=>!uf||new RegExp('\\b'+uf+'$').test(nome)?nome:nome+' · '+uf;
 const tableLabel=t=>`${t.banco} · ${t.convenioNome} · ${t.nome}`;

 // Janela de escolha. Devolve as tabelas escolhidas, [] para exportar sem tabelas ou null se cancelar.
 window.escolherTabelasExport=async function(){
  const epoch=authEpoch;
  let all;
  try{all=await exportTables();}catch{all=[];}
  if(epoch!==authEpoch)return null;
  if(!all.length)return [];
  return new Promise(resolve=>{
   const dialog=document.createElement('dialog');
   dialog.className='crm-dialog export-tables-dialog';dialog.setAttribute('aria-labelledby','exportTablesTitle');
   const ufs=[...new Set(all.map(t=>t.uf))].sort((a,b)=>a==='BR'?-1:b==='BR'?1:a.localeCompare(b));
   const usedProducts=Object.keys(products()).filter(p=>all.some(t=>t.produto===p));
   dialog.innerHTML=`<header class="heading"><div><h2 id="exportTablesTitle">Exportar com tabelas</h2>
   <p class="muted">Escolha os estados, os convênios e as tabelas que entram na planilha. Cada tabela vira uma coluna com o valor liberado de cada cliente (parcela ÷ coeficiente − saldo devedor).</p></div></header>
   <div class="export-tables-step"><h3>1. Estados</h3><div class="export-tables-options" data-ufs>${ufs.map(uf=>{const n=all.filter(t=>t.uf===uf).length;
    return `<label><input type="checkbox" value="${escapeHTML(uf)}"> ${escapeHTML(ufLabel(uf))} <small>${n}</small></label>`;}).join('')}</div></div>
   <div class="export-tables-step"><h3>2. Convênios</h3><div class="export-tables-options" data-convenios><p class="muted">Escolha ao menos um estado.</p></div></div>
   <div class="export-tables-step"><div class="export-tables-step-head"><h3>3. Tabelas</h3>
    ${usedProducts.length>1?`<label>Produto <select data-produto><option value="">Todos</option>${usedProducts.map(p=>`<option value="${p}">${escapeHTML(products()[p])}</option>`).join('')}</select></label>`:''}
    <span><button type="button" data-all>Marcar todas</button><button type="button" data-none>Desmarcar todas</button></span></div>
    <div class="export-tables-list" data-tabelas><p class="muted">Escolha ao menos um convênio.</p></div></div>
   <p data-count class="export-tables-count" role="status"></p>
   <footer><button type="button" data-cancel>Cancelar</button><button type="button" data-plain>Exportar sem tabelas</button><button type="button" class="primary" data-ok disabled>Exportar</button></footer>`;
   document.body.append(dialog);
   const q=s=>dialog.querySelector(s);
   const chosen=new Set();      // ids de tabelas marcadas
   let finished=false;
   const finish=value=>{if(finished)return;finished=true;resolve(value);if(dialog.open)dialog.close();dialog.remove();};
   dialog.addEventListener('close',()=>finish(null));
   dialog.addEventListener('cancel',e=>{e.preventDefault();finish(null);});
   const checked=box=>[...box.querySelectorAll('input:checked')].map(i=>i.value);
   const product=()=>q('[data-produto]')?.value||'';
   function visible(){
    const convs=new Set(checked(q('[data-convenios]')));
    return all.filter(t=>convs.has(t.convenio)&&(!product()||t.produto===product()));
   }
   function renderConvenios(){
    const ufsOn=new Set(checked(q('[data-ufs]'))),before=new Set(checked(q('[data-convenios]')));
    const convs=new Map();
    for(const t of all)if(ufsOn.has(t.uf)){const c=convs.get(t.convenio)||{nome:t.convenioNome,uf:t.uf,n:0};c.n++;convs.set(t.convenio,c);}
    const list=[...convs].sort((a,b)=>a[1].uf.localeCompare(b[1].uf)||a[1].nome.localeCompare(b[1].nome,'pt-BR'));
    q('[data-convenios]').innerHTML=list.length?list.map(([code,c])=>`<label><input type="checkbox" value="${escapeHTML(code)}"${before.has(code)?' checked':''}> ${escapeHTML(convLabel(c.nome,c.uf))} <small>${c.n}</small></label>`).join('')
     :'<p class="muted">Escolha ao menos um estado.</p>';
    for(const t of all)if(chosen.has(t.id)&&!convs.has(t.convenio))chosen.delete(t.id);
    renderTables();
   }
   function renderTables(){
    const rows=visible(),box=q('[data-tabelas]');
    const visibleIds=new Set(rows.map(t=>t.id));
    if(!rows.length){box.innerHTML=`<p class="muted">${checked(q('[data-convenios]')).length?'Nenhuma tabela deste produto nos convênios escolhidos.':'Escolha ao menos um convênio.'}</p>`;}
    else{
     const groups=new Map();
     for(const t of rows){const key=convLabel(t.convenioNome,t.uf)+' — '+t.banco;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(t);}
     box.innerHTML=[...groups].map(([title,items])=>`<fieldset><legend>${escapeHTML(title)}</legend>${items.map(t=>`<label><input type="checkbox" value="${escapeHTML(t.id)}"${chosen.has(t.id)?' checked':''}> ${escapeHTML(t.nome)} <small>${escapeHTML(products()[t.produto]||t.produto)} · ${String(t.taxa).replace('.',',')}% · coef. ${String(t.coeficiente).replace('.',',')}</small></label>`).join('')}</fieldset>`).join('');
    }
    const n=[...chosen].filter(id=>visibleIds.has(id)).length;
    q('[data-count]').textContent=n?`${n} ${n===1?'tabela escolhida':'tabelas escolhidas'}.`:'';
    q('[data-ok]').disabled=!n;q('[data-ok]').textContent=n?`Exportar com ${n} ${n===1?'tabela':'tabelas'}`:'Exportar';
   }
   q('[data-ufs]').addEventListener('change',renderConvenios);
   q('[data-convenios]').addEventListener('change',e=>{
    // Marcar um convênio já marca as tabelas dele; desmarcar tira.
    const code=e.target.value,on=e.target.checked;
    for(const t of all)if(t.convenio===code){if(on)chosen.add(t.id);else chosen.delete(t.id);}
    renderTables();
   });
   q('[data-tabelas]').addEventListener('change',e=>{if(e.target.checked)chosen.add(e.target.value);else chosen.delete(e.target.value);renderTables();});
   q('[data-produto]')?.addEventListener('change',renderTables);
   q('[data-all]').onclick=()=>{for(const t of visible())chosen.add(t.id);renderTables();};
   q('[data-none]').onclick=()=>{for(const t of visible())chosen.delete(t.id);renderTables();};
   q('[data-cancel]').onclick=()=>finish(null);
   q('[data-plain]').onclick=()=>finish([]);
   q('[data-ok]').onclick=()=>{const ids=new Set(visible().map(t=>t.id));finish(all.filter(t=>chosen.has(t.id)&&ids.has(t.id)));};
   dialog.showModal?dialog.showModal():dialog.setAttribute('open','');
  });
 };

 // Colunas das tabelas para cada cliente ({parcela, saldo}). Sem parcela ou sem saldo, a célula fica vazia.
 window.tabelasExportColunas=function(tables,clients){
  const head=[...tables.map(t=>tableLabel(t)+' · valor liberado'),'Melhor tabela','Maior valor liberado'];
  const rows=clients.map(c=>{
   const parcela=Number(c.parcela),saldo=c.saldo==null||c.saldo===''?null:Number(c.saldo);
   let best=null;
   const cells=tables.map(t=>{
    if(!(parcela>0)||saldo==null||!Number.isFinite(saldo))return '';
    const liberado=round2(round2(parcela/t.coeficiente)-saldo);
    if(liberado<0)return 'Saldo maior que o valor';
    if(!best||liberado>best.v)best={v:liberado,t};
    return decimal(liberado);
   });
   return [...cells,best?tableLabel(best.t):'',best?decimal(best.v):''];
  });
  return {head,rows};
 };
 // Lote Digi+: junta as colunas às linhas que exportResults já montou.
 window.tabelasExportAppend=function(rows,items){
  const tables=pendingTables;
  if(!tables?.length)return rows;
  const extra=tabelasExportColunas(tables,items.map(r=>({parcela:r.valorParcela,saldo:r.saldo})));
  return [rows[0].concat(extra.head),...rows.slice(1).map((row,i)=>row.concat(extra.rows[i]||[]))];
 };

 // Botão "Exportar resultados do lote": pergunta as tabelas antes (só lotes de saldo).
 const button=document.querySelector('#exportCampaign');
 if(button){
  const baseExport=button.onclick;
  let choosing=false;
  button.onclick=async(...args)=>{
   const c=typeof campaigns!=='undefined'?campaigns.find(x=>x.id===activeCampaign):null;
   if((c?.servico||'digimais_saldo_parcela')!=='digimais_saldo_parcela')return baseExport?.(...args);
   if(choosing)return;
   choosing=true;
   let tables;
   try{tables=await escolherTabelasExport();}finally{choosing=false;}
   if(tables===null)return;
   pendingTables=tables;
   try{return await baseExport?.(...args);}finally{pendingTables=null;}
  };
 }
})();
