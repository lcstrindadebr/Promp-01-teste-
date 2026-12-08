// Início · 04 Desempenho: gráficos montados com os dados de public.painel_inicio.
// - Consultas por dia (últimos 14 dias), em colunas empilhadas pelos estados comuns: positivo, neutro, atenção, bloqueio.
//   As cores são as dos estados (as mesmas etiquetas de status do sistema), com legenda, dica ao passar o mouse e tabela.
// - Funil de oportunidades: oportunidades abertas por etapa, uma série só (sem legenda), valor na ponta da barra.
const inicioEstados=[['positivo','Positivo'],['neutro','Neutro'],['atencao','Atenção'],['bloqueio','Bloqueio']];
const inicioNumber=new Intl.NumberFormat('pt-BR');
function inicioNice(max){
 if(max<=4)return 4;
 const p=10**Math.floor(Math.log10(max)),f=max/p;
 return (f<=1?1:f<=2?2:f<=5?5:10)*p;
}
function inicioDay(iso,opts){const [y,m,d]=String(iso).split('-').map(Number);return new Date(Date.UTC(y,m-1,d,12)).toLocaleDateString('pt-BR',{timeZone:'UTC',...opts});}

function renderInicioConsultas(serie){
 const box=$('#dashChartConsultas');if(!box)return;
 if(!Array.isArray(serie)){box.innerHTML='<div class="sw-empty"><b>Gráfico ainda indisponível</b>Atualize o banco de dados para ver as consultas por dia.</div>';return;}
 const rows=serie.map(d=>({...d,total:inicioEstados.reduce((s,[k])=>s+Number(d[k]||0),0)}));
 const totals=Object.fromEntries(inicioEstados.map(([k])=>[k,rows.reduce((s,d)=>s+Number(d[k]||0),0)]));
 const all=rows.reduce((s,d)=>s+d.total,0);
 if(!all){box.innerHTML=`<div class="sw-empty"><b>Nenhuma consulta terminada nos últimos ${rows.length} dias</b>As consultas concluídas aparecem aqui, dia a dia.</div>`;return;}
 const top=inicioNice(Math.max(...rows.map(d=>d.total)));
 const legend=`<ul class="ch-legend">${inicioEstados.map(([k,l])=>`<li><i class="ch-key ch-${k}" aria-hidden="true"></i>${l}<b>${inicioNumber.format(totals[k])}</b></li>`).join('')}</ul>`;
 const ticks=[top,top/2,0].map(v=>`<span style="bottom:${v/top*100}%">${inicioNumber.format(v)}</span>`).join('');
 const cols=rows.map((d,i)=>{
  const label=inicioDay(d.dia,{day:'2-digit',month:'2-digit'}),full=inicioDay(d.dia,{weekday:'long',day:'numeric',month:'long'});
  const segs=inicioEstados.filter(([k])=>Number(d[k])>0).map(([k])=>`<i class="ch-seg ch-${k}" style="height:${Number(d[k])/top*100}%"></i>`).join('');
  const aria=`${full}: ${inicioNumber.format(d.total)} consultas — `+inicioEstados.map(([k,l])=>`${l} ${inicioNumber.format(d[k]||0)}`).join(', ');
  return `<div class="ch-col" tabindex="0" role="img" aria-label="${escapeHTML(aria)}" data-i="${i}"><div class="ch-stack">${segs}</div><span class="ch-x${i%2===rows.length%2?'':' ch-x-minor'}">${label}</span></div>`;
 }).join('');
 const table=`<details class="ch-table"><summary>Ver dados em tabela</summary><table><thead><tr><th>Dia</th>${inicioEstados.map(([,l])=>`<th>${l}</th>`).join('')}<th>Total</th></tr></thead><tbody>${rows.map(d=>`<tr><td>${inicioDay(d.dia,{day:'2-digit',month:'2-digit'})}</td>${inicioEstados.map(([k])=>`<td>${inicioNumber.format(d[k]||0)}</td>`).join('')}<td>${inicioNumber.format(d.total)}</td></tr>`).join('')}</tbody></table></details>`;
 box.innerHTML=`${legend}<div class="ch-plot"><div class="ch-y" aria-hidden="true">${ticks}</div><div class="ch-cols">${cols}</div><div class="ch-tip" role="status" hidden></div></div>${table}`;
 const tip=box.querySelector('.ch-tip'),plot=box.querySelector('.ch-plot');
 const show=col=>{
  const d=rows[Number(col.dataset.i)];
  tip.innerHTML=`<b>${escapeHTML(inicioDay(d.dia,{weekday:'short',day:'2-digit',month:'2-digit'}))}</b>`+inicioEstados.map(([k,l])=>`<span><i class="ch-key ch-${k}" aria-hidden="true"></i>${l}<b>${inicioNumber.format(d[k]||0)}</b></span>`).join('')+`<span class="ch-tip-total">Total<b>${inicioNumber.format(d.total)}</b></span>`;
  tip.hidden=false;
  const p=plot.getBoundingClientRect(),c=col.getBoundingClientRect();
  const left=Math.min(Math.max(c.left-p.left+c.width/2,90),Math.max(90,p.width-90));
  tip.style.left=left+'px';
  for(const other of box.querySelectorAll('.ch-col'))other.classList.toggle('is-on',other===col);
 };
 const hide=()=>{tip.hidden=true;for(const c of box.querySelectorAll('.ch-col'))c.classList.remove('is-on');};
 for(const col of box.querySelectorAll('.ch-col')){
  col.addEventListener('mouseenter',()=>show(col));col.addEventListener('focus',()=>show(col));
  col.addEventListener('mouseleave',hide);col.addEventListener('blur',hide);
 }
}
function renderInicioFunil(funil){
 const box=$('#dashChartFunil');if(!box)return;
 if(!Array.isArray(funil)){box.innerHTML='<div class="sw-empty"><b>Gráfico ainda indisponível</b>Atualize o banco de dados para ver o funil.</div>';return;}
 const total=funil.reduce((s,f)=>s+Number(f.n||0),0);
 if(!total){box.innerHTML='<div class="sw-empty"><b>Nenhuma oportunidade aberta</b>Oportunidades criadas pelas consultas aparecem aqui por etapa.</div>';return;}
 const max=Math.max(...funil.map(f=>Number(f.n||0)));
 box.innerHTML=`<ol class="ch-funnel">${funil.map(f=>{
  const n=Number(f.n||0),pct=total?Math.round(n/total*100):0;
  return `<li title="${escapeHTML(f.etapa)}: ${inicioNumber.format(n)} (${pct}% das abertas)"><span class="ch-f-label">${escapeHTML(f.etapa)}</span><span class="ch-f-track"><i style="width:${max?Math.max(n?2:0,n/max*100):0}%"></i><b>${inicioNumber.format(n)}</b></span></li>`;
 }).join('')}</ol>`;
}
function renderInicioGraficos(data){
 renderInicioConsultas(data?data.consultas_por_dia:null);
 renderInicioFunil(data?data.funil:null);
}
