// Lote de Saque complementar Amigoz: só CPFs. A consulta vai à Amigoz só com o CPF; o convênio e a matrícula
// de cada oferta vêm na resposta. Sem estado nem convênio. Envio em partes de 500 (reenviar uma parte não duplica).
let AMIGOZ_SAQUE_PARTE=500;
async function amigozSaqueReadFile(file){
 if(!/\.(csv|tsv|txt|xlsx|xls)$/i.test(file.name))throw Error('Envie um arquivo CSV, TSV, XLSX ou XLS.');
 if(file.size>8_000_000)throw Error('O arquivo deve ter até 8 MB.');
 let rows;
 if(/\.xlsx?$/i.test(file.name)){
  const book=XLSX.read(await file.arrayBuffer(),{type:'array',sheetRows:20002,cellFormula:false,cellHTML:false});
  const sheet=book.Sheets[book.SheetNames[0]];if(!sheet)throw Error('A planilha está vazia.');
  rows=XLSX.utils.sheet_to_json(sheet,{header:1,raw:true,defval:'',blankrows:false});
 }else{
  const data=(await file.text()).replace(/^﻿/,'').replace(/^sep=[;,]\r?\n/i,'');
  if(data.includes('�'))throw Error('Salve o CSV com codificação UTF-8.');
  rows=csvParse(data);
 }
 if(rows.length<2||rows.length>20001)throw Error('O arquivo deve ter um cabeçalho e entre 1 e 20.000 CPFs.');
 const headers=rows.shift().map(v=>importHeader(String(v)));
 const col=headers.indexOf('cpf');if(col<0)throw Error('Inclua uma coluna CPF.');
 const nome=headers.indexOf('nome'),tel=headers.indexOf('telefone');
 const seen=new Set(),out=[],errors=[];
 rows.forEach((row,i)=>{
  const raw=String(row[col]??'').trim();
  const cpf=typeof row[col]==='number'&&/^\d{1,11}$/.test(raw)?raw.padStart(11,'0'):raw.replace(/\D/g,'');
  if(!/^\d{11}$/.test(cpf)||cpf==='00000000000'){errors.push({linha:i+2,mensagem:'CPF inválido.'});return;}
  if(seen.has(cpf))return;seen.add(cpf);
  const item={cpf};
  const n=nome>=0?String(row[nome]??'').trim():'';if(n)item.nome=n.slice(0,160);
  const t=tel>=0?String(row[tel]??'').replace(/\D/g,''):'';if(/^\d{10,13}$/.test(t))item.telefone=t;
  out.push(item);
 });
 return {rows:out,errors};
}
function openAmigozSaqueLote(){
 const {dialog,form}=crmDialog('Nova consulta em lote · Saque complementar (Amigoz)');
 dialog.classList.add('crm-import-dialog');
 form.innerHTML=`<label>Nome do lote<input name="nome" required maxlength="160"></label>
  <p class="crm-import-intro">Envie uma planilha com a coluna <strong>CPF</strong> (nome e telefone são opcionais). A consulta vai à Amigoz só com o CPF; o convênio e a matrícula de cada oferta vêm na resposta.</p>
  <label>Planilha de CPFs<input name="arquivo" type="file" accept=".csv,.tsv,.txt,.xlsx,.xls" required></label>
  <p data-resumo class="muted"></p>
  <progress max="100" value="0" hidden style="width:100%" aria-label="Envio do lote"></progress>
  <p role="status" class="crm-import-status"></p>
  <footer><button type="button" data-cancel>Cancelar</button><button type="submit" class="primary" disabled>Iniciar consultas</button></footer>`;
 const file=form.elements.arquivo,submit=form.querySelector('[type=submit]'),status=form.querySelector('[role=status]');
 const resumo=form.querySelector('[data-resumo]'),bar=form.querySelector('progress');
 const lote=crypto.randomUUID();let parsed=null,sending=false;
 form.querySelector('[data-cancel]').onclick=()=>{if(!sending)dialog.close();};
 file.onchange=async()=>{
  parsed=null;submit.disabled=true;status.textContent='';resumo.textContent='';
  if(!file.files[0])return;
  try{
   parsed=await amigozSaqueReadFile(file.files[0]);
   const fmt=n=>n.toLocaleString('pt-BR');
   resumo.textContent=fmt(parsed.rows.length)+' CPFs para consultar'+(parsed.errors.length?` · ${fmt(parsed.errors.length)} linhas ignoradas (CPF inválido, ex.: linha ${parsed.errors[0].linha})`:'')+'.';
   submit.disabled=!parsed.rows.length;
  }catch(error){status.textContent=error.message;}
 };
 form.onsubmit=async e=>{
  e.preventDefault();if(sending||!parsed?.rows.length)return;
  const nome=form.elements.nome.value.trim();if(!nome){form.elements.nome.focus();return;}
  sending=true;submit.disabled=true;bar.hidden=false;
  const epoch=authEpoch;let total=0;
  try{
   for(let i=0;i<parsed.rows.length;i+=AMIGOZ_SAQUE_PARTE){
    const r=await sbRequest('/rest/v1/rpc/amigoz_saque_lote',{method:'POST',body:JSON.stringify({p_lote:lote,p_nome:nome,
     p_rows:parsed.rows.slice(i,i+AMIGOZ_SAQUE_PARTE),p_arquivo:file.files[0]?.name||null})});
    if(epoch!==authEpoch)return;
    total=Number(r?.total)||total;
    bar.value=Math.round(100*Math.min(parsed.rows.length,i+AMIGOZ_SAQUE_PARTE)/parsed.rows.length);
    status.textContent='Enviando… '+Math.min(parsed.rows.length,i+AMIGOZ_SAQUE_PARTE).toLocaleString('pt-BR')+' de '+parsed.rows.length.toLocaleString('pt-BR');
   }
   dialog.close();
   toast(total.toLocaleString('pt-BR')+' CPFs na fila de saque complementar.');
   if(typeof refreshAmigozCampaignList==='function')await refreshAmigozCampaignList();
   if(typeof openAmigozCampaign==='function')openAmigozCampaign(lote);
  }catch(error){
   // As partes já enviadas ficam no lote; clicar de novo retoma sem duplicar.
   status.textContent='Envio interrompido: '+error.message+' Clique em Iniciar consultas para retomar.';
   submit.disabled=false;
  }finally{sending=false;}
 };
}
