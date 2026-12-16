// Configurações › Tabelas: o mesmo formato para qualquer banco e convênio.
// Cada tabela tem banco, estado e convênio, produto, nome, taxa de juros mensal e coeficiente
// (valor bruto = parcela ÷ coeficiente). Salva com admin_banco_tabelas_salvar, que substitui as tabelas
// do banco no convênio. Planilha: baixar o modelo e importar; linhas de outros convênios também entram.
// Bancos da ApoiarCred: só a equipe altera. Cada empresa cadastra os próprios bancos e tabelas
// (permissão tabelas.gerenciar; tenant_banco_salvar/tenant_banco_excluir), que só ela vê e usa.
const bankTablesPanel = $('#settings-tables');
bankTablesPanel.innerHTML = `
 <section class="card">
  <h2>Tabelas</h2><p>Tabelas de cada banco por estado e convênio: produto, nome, taxa mensal e coeficiente.</p>
  <fieldset id="bankTableControls" disabled>
   <div class="bank-table-toolbar">
    <label>Banco<select id="bankTableBank"></select></label>
    <span class="bank-own-actions" data-manage-only hidden>
     <button id="bankOwnNew" type="button">Novo banco</button>
     <button id="bankOwnRename" type="button" data-own-only hidden>Renomear</button>
     <button id="bankOwnDelete" type="button" class="danger" data-own-only hidden>Excluir banco</button>
    </span>
   </div>
   <form id="bankOwnForm" class="bank-table-toolbar bank-own-form" hidden>
    <label>Nome do banco<input id="bankOwnName" maxlength="60" autocomplete="off" placeholder="Ex.: Banco Pan"></label>
    <button type="submit" class="primary" id="bankOwnSave">Salvar banco</button>
    <button type="button" id="bankOwnCancel">Cancelar</button>
   </form>
   <div class="bank-table-toolbar" data-has-bank>
    <label>Estado<select id="bankTableUf"></select></label>
    <label>Convênio<select id="bankTableAgreement"></select></label>
   </div>
   <div id="bankTableOverview" class="bank-table-overview" data-has-bank></div>
   <p id="bankTableScope" class="bank-table-note"></p>
   <div class="bank-table-toolbar" data-admin-only hidden>
    <button id="bankTableAdd" type="button">Adicionar tabela</button>
    <button id="bankTableImport" type="button">Importar planilha</button>
    <input id="bankTableFile" type="file" accept=".xlsx,.xls,.csv" hidden>
    <button id="bankTableTemplate" type="button">Baixar modelo</button>
   </div>
   <div class="scroll"><table class="bank-table-edit"><thead id="bankTableHead"></thead><tbody id="bankTableRows"></tbody></table></div>
   <div class="bank-table-toolbar" data-admin-only hidden>
    <label>Copiar estas tabelas para<select id="bankTableDestination"></select></label>
    <button id="bankTableCopyAll" type="button">Copiar</button>
   </div>
   <div class="bank-table-actions" data-admin-only hidden>
    <button id="bankTableSave" type="button" class="primary">Salvar tabelas</button>
    <button id="bankTableReload" type="button">Descartar alterações</button>
   </div>
  </fieldset>
  <p id="bankTableStatus" role="status"></p>
 </section>`;

// Colunas: campo, título, tipo e limites (os mesmos que o banco valida).
const bankTableColumns = [['produto','Produto','produto'],['nome','Nome da tabela','text'],['taxa','Taxa mensal (%)','num',0,100],['coeficiente','Coeficiente','num',0,1]];
// Cabeçalhos aceitos na planilha (sem acento, minúsculos).
const bankTableAliases = {banco:['banco'],uf:['estado','uf'],convenio:['convenio','codigo_convenio'],produto:['produto'],
 nome:['nome','tabela','nome_da_tabela'],taxa:['taxa','taxa_mensal','taxa_de_juros_mensal','taxa_de_juros','juros','taxa_mensal_%','taxa_%'],
 coeficiente:['coeficiente','coef','fator','multiplicador']};
let bankTableState = null, bankTableBusy = false;
// Pode alterar o banco aberto (o servidor diz em "editavel"); pode cadastrar bancos da empresa.
const bankTableAdmin = () => Boolean(authenticated && currentAccess?.active && bankTableState?.banks.find(b=>b.codigo===bankTableState.bank)?.editavel);
const bankTableManage = () => Boolean(authenticated && currentAccess?.active && (currentAccess.role==='admin'||currentAccess.tenant?.permissions?.includes('tabelas.gerenciar')));
const bankTableOwn = () => Boolean(bankTableState?.banks.find(b=>b.codigo===bankTableState.bank)?.proprio);
function bankTableStatus(text) { $('#bankTableStatus').textContent=text; }
const bankTableNumber = value => {
 if(typeof value==='number')return value;
 let s=String(value??'').trim().replace(/[R$%\s]/g,'');if(!s)return null;
 if(s.includes(','))s=s.replace(/\.(?=\d{3}(\D|$))/g,'').replace(',','.');
 const n=Number(s);return Number.isFinite(n)?n:NaN;
};
const bankTableNormalize = h => String(h??'').normalize('NFD').replace(/[̀-ͯ]/g,'').trim().toLowerCase().replace(/[\s.-]+/g,'_');
const bankTableCatalogRow = code => bankTableState?.catalog.find(r=>r.codigo===code);
const bankTableAgreementName = code => {const row=bankTableCatalogRow(code);return row?row.nome+' · '+row.uf:code;};
const bankTableBankName = code => bankTableState?.banks.find(b=>b.codigo===code)?.label || code;
// Produto escrito na planilha: o código, o nome da tela ou uma palavra-chave.
function bankTableProduct(value) {
 const v=bankTableNormalize(value);if(!v)return '';
 if(simProducts[v])return v;
 const byLabel=Object.entries(simProducts).find(([,label])=>bankTableNormalize(label)===v);if(byLabel)return byLabel[0];
 if(/benef/.test(v))return 'cartao_beneficio_saque';
 if(/cartao|consignado_com_saque|saque/.test(v))return 'cartao_consignado_saque';
 if(/compra/.test(v))return 'compra_divida';
 if(/refin/.test(v))return 'refinanciamento';
 if(/portab/.test(v))return 'portabilidade';
 if(/emprest|novo/.test(v))return 'emprestimo_novo';
 return '';
}

// Tabelas salvas do banco e convênio escolhidos.
function bankTableSaved(bank,agreement) {
 return structuredClone((bankTableState.tables[bank]||[]).filter(t=>t.convenio===agreement))
  .map(({produto,nome,taxa,coeficiente})=>({produto,nome,taxa:Number(taxa),coeficiente:Number(coeficiente)}));
}
// Quantas tabelas o banco tem em cada convênio (para achar as tabelas sem procurar estado por estado).
function bankTableCounts(bank) {
 const counts=new Map();
 for(const t of bankTableState?.tables[bank]||[])counts.set(t.convenio,(counts.get(t.convenio)||0)+1);
 return counts;
}
const bankTablePlural = n => n+(n===1?' tabela':' tabelas');
// Convênio por onde abrir o banco: o pedido, se tiver tabelas nele; senão o primeiro com tabelas.
function bankTableStartAgreement(bank,preferred) {
 const counts=bankTableCounts(bank);
 if(!counts.size||counts.has(preferred))return preferred||'';
 return bankTableState.tables[bank][0]?.convenio||preferred||'';
}
function bankTableFillBanks() {
 const s=bankTableState;
 for(const option of $('#bankTableBank').options){
  const bank=s.banks.find(b=>b.codigo===option.value),n=(s.tables[option.value]||[]).length;
  if(bank)option.textContent=bank.label+(n?' — '+bankTablePlural(n):'');
 }
}
function bankTableFillUfs(preferred) {
 const ufs=[...new Set(bankTableState.catalog.map(r=>r.uf))].sort((a,b)=>a==='BR'?-1:b==='BR'?1:a.localeCompare(b));
 const byUf=new Map();
 for(const [code,n] of bankTableCounts($('#bankTableBank').value)){const uf=bankTableCatalogRow(code)?.uf;if(uf)byUf.set(uf,(byUf.get(uf)||0)+n);}
 const option=uf=>new Option((uf==='BR'?'BR · Federal':uf)+(byUf.has(uf)?' ('+byUf.get(uf)+')':''),uf);
 const group=(label,items)=>{const g=document.createElement('optgroup');g.label=label;g.append(...items.map(option));return g;};
 const own=ufs.filter(uf=>byUf.has(uf)),others=ufs.filter(uf=>!byUf.has(uf));
 const select=$('#bankTableUf');
 select.replaceChildren(...(own.length?[group('Com tabelas',own),others.length&&group('Sem tabelas',others)].filter(Boolean):ufs.map(option)));
 select.value=ufs.includes(preferred)?preferred:(own[0]||ufs[0]||'');
}
function bankTableFillAgreements(preferred) {
 const s=bankTableState,bank=$('#bankTableBank').value,uf=$('#bankTableUf').value,select=$('#bankTableAgreement');
 const withTables=new Set((s.tables[bank]||[]).map(t=>t.convenio));
 const rows=s.catalog.filter(r=>r.uf===uf);
 const group=(label,items)=>{const g=document.createElement('optgroup');g.label=label;g.append(...items.map(r=>new Option(r.nome+(withTables.has(r.codigo)?' ('+(s.tables[bank]||[]).filter(t=>t.convenio===r.codigo).length+')':''),r.codigo)));return g;};
 const own=rows.filter(r=>withTables.has(r.codigo)),others=rows.filter(r=>!withTables.has(r.codigo));
 select.replaceChildren(...[own.length&&group('Com tabelas',own),others.length&&group('Sem tabelas',others)].filter(Boolean));
 select.value=rows.some(r=>r.codigo===preferred)?preferred:(own[0]||others[0])?.codigo||'';
 const destination=$('#bankTableDestination');
 destination.replaceChildren(...s.catalog.filter(r=>r.codigo!==select.value).map(r=>new Option(r.nome+' · '+r.uf,r.codigo)));
}
function bankTableOpen(bank,agreement) {
 const s=bankTableState;
 $('#bankTableBank').value=bank;
 bankTableFillBanks();
 bankTableFillUfs(bankTableCatalogRow(agreement)?.uf||$('#bankTableUf').value);
 bankTableFillAgreements(agreement);
 s.bank=bank;s.agreement=$('#bankTableAgreement').value;s.rows=s.agreement?bankTableSaved(bank,s.agreement):[];s.dirty=false;
 bankTableRender();
}
function bankTableRender() {
 const s=bankTableState,admin=bankTableAdmin(),hasBank=Boolean(s.bank);
 for(const el of bankTablesPanel.querySelectorAll('[data-admin-only]'))el.hidden=!admin;
 for(const el of bankTablesPanel.querySelectorAll('[data-manage-only]'))el.hidden=!bankTableManage();
 for(const el of bankTablesPanel.querySelectorAll('[data-own-only]'))el.hidden=!(admin&&bankTableOwn());
 for(const el of bankTablesPanel.querySelectorAll('[data-has-bank]'))el.hidden=!hasBank;
 $('#bankTableBank').disabled=!hasBank;
 bankTableRenderOverview();
 $('#bankTableHead').innerHTML='<tr>'+bankTableColumns.map(c=>`<th>${escapeHTML(c[1])}</th>`).join('')+(admin?'<th><span class="sr-only">Excluir</span></th>':'')+'</tr>';
 const body=$('#bankTableRows');body.replaceChildren();
 s.rows.forEach((row,index)=>{
  const tr=document.createElement('tr');tr.dataset.index=index;
  for(const [field,title,type,min,max] of bankTableColumns){
   const td=document.createElement('td');let input;
   if(type==='produto'){
    input=document.createElement('select');
    input.append(new Option('Escolha o produto',''),...Object.entries(simProducts).map(([v,l])=>new Option(l,v)));input.value=row.produto||'';
   }else{
    input=document.createElement('input');input.value=row[field]==null||Number.isNaN(row[field])?'':type==='num'?String(row[field]).replace('.',','):row[field];
    if(type==='num'){input.inputMode='decimal';input.dataset.min=min;input.dataset.max=max;input.placeholder=field==='taxa'?'1,85':'0,043297';}else input.maxLength=120;
   }
   input.dataset.f=field;input.disabled=!admin;input.setAttribute('aria-label',title+' da tabela '+(index+1));
   td.append(input);tr.append(td);
  }
  if(admin){const td=document.createElement('td'),b=document.createElement('button');b.type='button';b.className='danger';b.textContent='Excluir';b.dataset.remove=index;td.append(b);tr.append(td);}
  body.append(tr);
 });
 if(!s.rows.length)body.innerHTML=`<tr><td class="bank-table-empty" colspan="${bankTableColumns.length+1}">${!hasBank?(bankTableManage()?'Nenhum banco ainda. Clique em Novo banco para cadastrar o primeiro banco da sua empresa.':'Nenhum banco liberado para você.'):s.agreement?'Nenhuma tabela neste convênio.'+(admin?' Adicione uma tabela ou importe uma planilha.':''):'Escolha o estado e o convênio.'}</td></tr>`;
 $('#bankTableScope').textContent=s.agreement?`${bankTableBankName(s.bank)} · ${bankTableAgreementName(s.agreement)}. Valor bruto = parcela ÷ coeficiente.`
  +(admin?'':bankTableOwn()?' Só o administrador da empresa altera.':' Banco da ApoiarCred: só a equipe ApoiarCred altera.'):'';
}
// Resumo do banco aberto: todos os convênios em que ele tem tabelas, com atalho para cada um.
function bankTableRenderOverview() {
 const s=bankTableState,box=$('#bankTableOverview');
 if(!s?.bank){box.replaceChildren();return;}
 const list=[...bankTableCounts(s.bank)].map(([code,n])=>({code,n,row:bankTableCatalogRow(code)}))
  .sort((a,b)=>(a.row?.uf||'').localeCompare(b.row?.uf||'')||(a.row?.nome||a.code).localeCompare(b.row?.nome||b.code,'pt-BR'));
 const name=escapeHTML(bankTableBankName(s.bank).replace(/ \(da empresa\)$/,''));
 if(!list.length){box.innerHTML=`<p class="bank-table-note">${name} ainda não tem tabelas. Escolha o estado e o convênio para cadastrar.</p>`;return;}
 const total=list.reduce((sum,x)=>sum+x.n,0);
 box.innerHTML=`<p class="bank-table-note"><strong>${name}</strong>: ${bankTablePlural(total)} em ${list.length} ${list.length===1?'convênio':'convênios'}. Clique em um convênio para ver e corrigir as tabelas.</p>
 <div class="bank-table-chips">${list.map(x=>`<button type="button" data-open-agreement="${escapeHTML(x.code)}" aria-pressed="${x.code===s.agreement}">${escapeHTML(x.row?(new RegExp('\\b'+x.row.uf+'$').test(x.row.nome)?x.row.nome:x.row.nome+' · '+x.row.uf):x.code)} <span>${x.n}</span></button>`).join('')}</div>`;
}
// Lê os campos da tela para a lista em memória.
function bankTableCollect() {
 const s=bankTableState;if(!s)return;
 for(const tr of $('#bankTableRows').querySelectorAll('tr[data-index]')){
  const row=s.rows[Number(tr.dataset.index)];
  for(const input of tr.querySelectorAll('[data-f]'))row[input.dataset.f]=input.dataset.min!=null?bankTableNumber(input.value):input.value.trim();
 }
}
function bankTableValidate(rows) {
 for(const [i,row] of rows.entries()){
  if(!simProducts[row.produto])return `Tabela ${i+1}: escolha o produto.`;
  if(!String(row.nome||'').trim())return `Tabela ${i+1}: informe o nome da tabela.`;
  if(!(typeof row.taxa==='number'&&row.taxa>0&&row.taxa<=100))return `Tabela ${i+1}: taxa de juros mensal inválida (ex.: 1,85).`;
  if(!(typeof row.coeficiente==='number'&&row.coeficiente>0&&row.coeficiente<1))return `Tabela ${i+1}: coeficiente inválido (use um valor entre 0 e 1, ex.: 0,043297241).`;
 }
 if(new Set(rows.map(r=>r.produto+'|'+String(r.nome).trim().toLowerCase())).size!==rows.length)return 'Há tabelas com o mesmo nome no mesmo produto.';
 if(rows.length>300)return 'O convênio pode ter até 300 tabelas por banco.';
 return '';
}

async function loadAmigozTables(preferred,force=false) {
 if(!authenticated||bankTableBusy||(!force&&bankTableState?.epoch===authEpoch))return;
 const epoch=authEpoch;
 bankTableBusy=true;$('#bankTableControls').disabled=true;bankTableStatus('Carregando tabelas…');
 try{
  const [catalog,simuladores]=await Promise.all([
   // Catálogo completo: tabela de qualquer convênio, mesmo sem consulta liberada.
   sbRequest('/rest/v1/crm_catalogo_importacao?select=uf,codigo,nome&order=uf.asc,nome.asc'),
   typeof loadSimuladores==='function'?loadSimuladores(true):null
  ]);
  if(epoch!==authEpoch||!authenticated)return;
  const banks=(simuladores||[]).map(x=>({codigo:x.codigo,editavel:Boolean(x.editavel??(currentAccess?.role==='admin'&&!x.proprio)),proprio:Boolean(x.proprio),
   label:x.banco+(x.nome!==x.banco?' · '+x.nome.replace(x.banco+' · ',''):'')+(x.proprio?' (da empresa)':'')}));
  const lists=await Promise.all(banks.map(b=>sbRequest('/rest/v1/rpc/banco_tabelas_listar',{method:'POST',body:JSON.stringify({p_banco:b.codigo})})));
  if(epoch!==authEpoch||!authenticated)return;
  bankTableState={epoch,catalog:[...catalog].sort((a,b)=>a.uf.localeCompare(b.uf)||a.nome.localeCompare(b.nome,'pt-BR')),banks,
   tables:Object.fromEntries(banks.map((b,i)=>[b.codigo,lists[i]||[]])),rows:[],dirty:false};
  $('#bankTableBank').replaceChildren(...banks.map(b=>new Option(b.label,b.codigo)));
  const [bank,agreement]=(preferred||'').split('|');
  if(!banks.length){
   bankTableState.bank='';bankTableState.agreement='';bankTableFillUfs('');$('#bankTableAgreement').replaceChildren();bankTableRender();
  }else{
   // Sem banco pedido, abre o primeiro banco que já tem tabelas.
   const startBank=banks.some(b=>b.codigo===bank)?bank:(banks.find(b=>bankTableState.tables[b.codigo].length)||banks[0]).codigo;
   bankTableOpen(startBank,agreement||bankTableState.tables[startBank][0]?.convenio||'');
  }
  bankTableStatus('');
 }catch(error){if(epoch===authEpoch)bankTableStatus(error.message);}
 finally{bankTableBusy=false;if(epoch===authEpoch)$('#bankTableControls').disabled=!bankTableState;}
}
async function bankTableLeave() {
 bankTableCollect();
 if(!bankTableState.dirty)return true;
 return askConfirm('As alterações ainda não salvas serão perdidas.',{title:'Descartar alterações?',confirmLabel:'Descartar',danger:true});
}
$('#bankTableBank').onchange=async()=>{
 const s=bankTableState;
 if(!(await bankTableLeave())){$('#bankTableBank').value=s.bank;return;}
 const next=$('#bankTableBank').value;
 bankTableOpen(next,bankTableStartAgreement(next,s.agreement));
};
$('#bankTableOverview').onclick=async event=>{
 const button=event.target.closest('[data-open-agreement]'),s=bankTableState;
 if(!button||!s||button.dataset.openAgreement===s.agreement)return;
 if(!(await bankTableLeave()))return;
 bankTableOpen(s.bank,button.dataset.openAgreement);
};
$('#bankTableUf').onchange=async()=>{
 const s=bankTableState;
 if(!(await bankTableLeave())){$('#bankTableUf').value=bankTableCatalogRow(s.agreement)?.uf||$('#bankTableUf').value;return;}
 bankTableFillAgreements('');s.agreement=$('#bankTableAgreement').value;s.rows=s.agreement?bankTableSaved(s.bank,s.agreement):[];s.dirty=false;bankTableRender();
};
$('#bankTableAgreement').onchange=async()=>{
 const s=bankTableState,next=$('#bankTableAgreement').value;
 if(!(await bankTableLeave())){$('#bankTableAgreement').value=s.agreement;return;}
 bankTableOpen(s.bank,next);
};
$('#bankTableRows').addEventListener('input',()=>{if(bankTableState)bankTableState.dirty=true;});
$('#bankTableRows').addEventListener('change',()=>{if(bankTableState)bankTableState.dirty=true;});
$('#bankTableRows').addEventListener('click',e=>{
 const b=e.target.closest('[data-remove]');if(!b||!bankTableAdmin())return;
 bankTableCollect();bankTableState.rows.splice(Number(b.dataset.remove),1);bankTableState.dirty=true;bankTableRender();
 bankTableStatus('Tabela removida. Clique em Salvar tabelas para confirmar.');
});
$('#bankTableAdd').onclick=()=>{
 const s=bankTableState;if(!s)return;
 if(!s.agreement)return bankTableStatus('Escolha o estado e o convênio.');
 bankTableCollect();
 s.rows.push({produto:s.rows.at(-1)?.produto||'',nome:'',taxa:null,coeficiente:null});
 s.dirty=true;bankTableRender();
 $('#bankTableRows').querySelector('tr:last-child [data-f]')?.focus();
};

// Planilha: primeira aba, cabeçalho na primeira linha. Banco, estado e convênio vazios = os escolhidos na tela.
function bankTableFromSheet(rows) {
 const s=bankTableState;
 if(!rows.length)throw Error('A planilha está vazia.');
 const headers=Object.keys(rows[0]).map(h=>[h,bankTableNormalize(h)]);
 const has=field=>headers.some(([,n])=>bankTableAliases[field].includes(n));
 const pick=(row,field)=>{const h=headers.find(([,n])=>bankTableAliases[field].includes(n));return h?row[h[0]]:undefined;};
 const missing=['produto','nome','taxa','coeficiente'].filter(f=>!has(f));
 if(missing.length)throw Error('Colunas não encontradas na planilha: '+missing.join(', ')+'. Baixe o modelo para ver o formato.');
 const out=[];
 for(const [i,row] of rows.entries()){
  if(!Object.values(row).some(v=>String(v).trim()))continue;
  const line=i+2,bankText=bankTableNormalize(pick(row,'banco')),ufText=String(pick(row,'uf')??'').trim().toUpperCase(),agreementText=bankTableNormalize(pick(row,'convenio'));
  const bank=!bankText?s.bank:s.banks.find(b=>[b.codigo,b.label].some(v=>bankTableNormalize(v)===bankText)||bankTableNormalize(b.label).startsWith(bankText))?.codigo;
  if(!bank)throw Error(`Linha ${line}: banco "${pick(row,'banco')}" não encontrado.`);
  let agreement=s.agreement;
  if(agreementText){
   const uf=ufText||(bankTableCatalogRow(s.agreement)?.uf??'');
   const found=s.catalog.filter(r=>bankTableNormalize(r.codigo)===agreementText||(bankTableNormalize(r.nome)===agreementText&&(!uf||r.uf===uf)));
   if(found.length!==1)throw Error(`Linha ${line}: convênio "${pick(row,'convenio')}"${uf?' ('+uf+')':''} ${found.length?'aparece em mais de um estado; informe o estado':'não encontrado no catálogo'}.`);
   agreement=found[0].codigo;
  }
  if(!agreement)throw Error(`Linha ${line}: informe o convênio.`);
  const produto=bankTableProduct(pick(row,'produto'));
  if(!produto)throw Error(`Linha ${line}: produto "${pick(row,'produto')}" não reconhecido. Use um destes: ${Object.values(simProducts).join(', ')}.`);
  out.push({bank,agreement,produto,nome:String(pick(row,'nome')??'').trim(),taxa:bankTableNumber(pick(row,'taxa')),coeficiente:bankTableNumber(pick(row,'coeficiente'))});
 }
 if(!out.length)throw Error('A planilha não tem tabelas.');
 return out;
}
$('#bankTableImport').onclick=()=>$('#bankTableFile').click();
$('#bankTableFile').onchange=async()=>{
 const file=$('#bankTableFile').files[0];$('#bankTableFile').value='';const s=bankTableState;if(!file||!s)return;
 try{
  if(typeof XLSX==='undefined')throw Error('Leitor de planilhas indisponível. Recarregue o painel.');
  const book=XLSX.read(await file.arrayBuffer(),{type:'array'});
  const sheet=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{defval:'',raw:false});
  const imported=bankTableFromSheet(sheet);
  const groups=new Map();
  for(const t of imported){const key=t.bank+'|'+t.agreement;if(!groups.has(key))groups.set(key,[]);groups.get(key).push({produto:t.produto,nome:t.nome,taxa:t.taxa,coeficiente:t.coeficiente});}
  bankTableCollect();
  const current=s.bank+'|'+s.agreement;
  if(groups.size===1&&groups.has(current)){
   const tables=groups.get(current);
   if(s.rows.length&&!(await askConfirm(`As ${s.rows.length} tabelas deste convênio serão substituídas pelas ${tables.length} da planilha.`,{title:'Substituir tabelas?',confirmLabel:'Substituir'})))return;
   s.rows=tables;s.dirty=true;bankTableRender();
   const problem=bankTableValidate(tables);
   return bankTableStatus(`${tables.length} tabela(s) lidas da planilha. `+(problem?'Corrija antes de salvar: '+problem:'Confira e clique em Salvar tabelas.'));
  }
  // Planilha com outros convênios (ou bancos): confere tudo e salva cada convênio de uma vez.
  for(const [key,tables] of groups){const [b,a]=key.split('|');
   if(!s.banks.find(x=>x.codigo===b)?.editavel)throw Error(`${bankTableBankName(b)}: você não pode alterar as tabelas deste banco.`);
   const problem=bankTableValidate(tables);if(problem)throw Error(`${bankTableBankName(b)} · ${bankTableAgreementName(a)}: ${problem}`);}
  const names=[...groups.keys()].map(k=>{const [b,a]=k.split('|');return `${bankTableBankName(b)} · ${bankTableAgreementName(a)} (${groups.get(k).length})`;});
  if(!(await askConfirm(`${imported.length} tabela(s) em ${groups.size} convênio(s): ${names.join('; ')}. As tabelas atuais desses convênios serão substituídas.`,{title:'Importar tabelas?',confirmLabel:'Importar'})))return;
  if(s.dirty&&!(await bankTableLeave()))return;
  const epoch=authEpoch;bankTableBusy=true;$('#bankTableControls').disabled=true;
  let done=0;
  try{
   for(const [key,tables] of groups){
    const [bank,agreement]=key.split('|');
    bankTableStatus(`Salvando ${++done} de ${groups.size}…`);
    await sbRequest('/rest/v1/rpc/admin_banco_tabelas_salvar',{method:'POST',body:JSON.stringify({p_banco:bank,p_convenio:agreement,p_tabelas:tables})});
    if(epoch!==authEpoch)return;
   }
  }finally{bankTableBusy=false;if(epoch===authEpoch)$('#bankTableControls').disabled=false;}
  const [first]=groups.keys();
  await loadAmigozTables(first,true);
  if(epoch===authEpoch)bankTableStatus(`${imported.length} tabela(s) importadas em ${groups.size} convênio(s).`);
 }catch(error){bankTableStatus(error.message);}
};
$('#bankTableTemplate').onclick=()=>{
 const s=bankTableState;
 if(typeof XLSX==='undefined')return bankTableStatus('Leitor de planilhas indisponível. Recarregue o painel.');
 const row=bankTableCatalogRow(s?.agreement);
 const bank=bankTableBankName(s?.bank||''),uf=row?.uf||'',agreement=row?.nome||'';
 const sheet=XLSX.utils.aoa_to_sheet([['banco','estado','convenio','produto','nome_da_tabela','taxa_mensal','coeficiente'],
  [bank,uf,agreement,simProducts.cartao_consignado_saque,'Tabela 1,85%','1,85','0,043297241'],
  [bank,uf,agreement,simProducts.compra_divida,'Tabela 1,99%','1,99','0,025']]);
 const help=XLSX.utils.aoa_to_sheet([['Como preencher'],
  ['Banco, estado e convênio vazios usam os escolhidos na tela. Linhas de outros convênios também são importadas.'],
  ['Produto: '+Object.values(simProducts).join(', ')+'.'],
  ['Taxa mensal em %, com vírgula (ex.: 1,85). Coeficiente entre 0 e 1 (ex.: 0,043297241): valor bruto = parcela ÷ coeficiente.'],
  ['Ao importar, as tabelas atuais do banco em cada convênio da planilha são substituídas.']]);
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'Tabelas');XLSX.utils.book_append_sheet(book,help,'Instruções');
 XLSX.writeFile(book,'modelo-tabelas.xlsx');
};
$('#bankTableCopyAll').onclick=async()=>{
 const s=bankTableState,destination=$('#bankTableDestination').value;if(!s||!destination)return;
 bankTableCollect();
 if(!s.rows.length)return bankTableStatus('Não há tabelas para copiar.');
 const existing=bankTableSaved(s.bank,destination).length;
 if(existing&&!(await askConfirm(`${bankTableAgreementName(destination)} já tem ${existing} tabela(s). Elas serão substituídas quando você salvar.`,{title:'Substituir tabelas do destino?',confirmLabel:'Copiar'})))return;
 const copied=structuredClone(s.rows);
 bankTableOpen(s.bank,destination);
 s.rows=copied;s.dirty=true;bankTableRender();
 bankTableStatus(`Tabelas copiadas para ${bankTableAgreementName(destination)}. Clique em Salvar tabelas para confirmar.`);
};
$('#bankTableReload').onclick=async()=>{
 const s=bankTableState;if(!s)return;
 bankTableCollect();
 if(s.dirty&&!(await askConfirm('As alterações ainda não salvas serão perdidas.',{title:'Descartar alterações?',confirmLabel:'Descartar',danger:true})))return;
 loadAmigozTables(s.bank+'|'+s.agreement,true);
};
$('#bankTableSave').onclick=async()=>{
 const s=bankTableState;
 if(!s||bankTableBusy||!authenticated||!bankTableAdmin())return;
 bankTableCollect();
 if(!s.agreement)return bankTableStatus('Escolha o estado e o convênio.');
 if(!s.dirty)return bankTableStatus('Nenhuma alteração para salvar.');
 const problem=bankTableValidate(s.rows);
 if(problem)return bankTableStatus(problem);
 if(!s.rows.length&&bankTableSaved(s.bank,s.agreement).length&&!(await askConfirm('Sem tabelas, o banco deixa de simular neste convênio.',{title:'Excluir todas as tabelas?',confirmLabel:'Excluir',danger:true})))return;
 const epoch=authEpoch,bank=s.bank,agreement=s.agreement;
 bankTableBusy=true;$('#bankTableControls').disabled=true;bankTableStatus('Salvando…');
 let saved=false;
 try{
  await sbRequest('/rest/v1/rpc/admin_banco_tabelas_salvar',{method:'POST',body:JSON.stringify({p_banco:bank,p_convenio:agreement,
   p_tabelas:s.rows.map(t=>({produto:t.produto,nome:String(t.nome).trim(),taxa:t.taxa,coeficiente:t.coeficiente}))})});
  s.dirty=false;saved=epoch===authEpoch;
 }catch(error){if(epoch===authEpoch)bankTableStatus(error.message);}
 finally{bankTableBusy=false;if(epoch===authEpoch)$('#bankTableControls').disabled=false;}
 if(saved){
  await loadAmigozTables(bank+'|'+agreement,true);
  if(epoch===authEpoch)bankTableStatus('Tabelas salvas.');
 }
};
// Bancos da empresa: criar, renomear e excluir.
let bankOwnEditing=null;
function bankOwnOpen(code){
 bankOwnEditing=code;$('#bankOwnForm').hidden=false;
 $('#bankOwnName').value=code?(bankTableState.banks.find(b=>b.codigo===code)?.label||'').replace(/ \(da empresa\)$/,''):'';
 $('#bankOwnSave').textContent=code?'Salvar nome':'Criar banco';$('#bankOwnName').focus();
}
$('#bankOwnNew').onclick=async()=>{if(bankTableState&&!(await bankTableLeave()))return;bankOwnOpen(null);};
$('#bankOwnRename').onclick=()=>bankOwnOpen(bankTableState?.bank);
$('#bankOwnCancel').onclick=()=>{$('#bankOwnForm').hidden=true;bankOwnEditing=null;};
$('#bankOwnForm').onsubmit=async e=>{
 e.preventDefault();if(bankTableBusy)return;
 const nome=$('#bankOwnName').value.trim();
 if(nome.length<2)return bankTableStatus('Informe o nome do banco.');
 const epoch=authEpoch;bankTableBusy=true;bankTableStatus('Salvando banco…');
 let code=null;
 try{code=await sbRequest('/rest/v1/rpc/tenant_banco_salvar',{method:'POST',body:JSON.stringify({p_codigo:bankOwnEditing,p_nome:nome})});}
 catch(error){if(epoch===authEpoch)bankTableStatus(error.message);}
 finally{bankTableBusy=false;}
 if(!code||epoch!==authEpoch)return;
 const created=!bankOwnEditing;$('#bankOwnForm').hidden=true;bankOwnEditing=null;
 await loadAmigozTables(code+'|',true);
 if(epoch===authEpoch)bankTableStatus(created?`Banco ${nome} criado. Escolha o estado e o convênio e adicione as tabelas.`:'Nome salvo.');
};
$('#bankOwnDelete').onclick=async()=>{
 const s=bankTableState;if(!s?.bank||!bankTableOwn()||bankTableBusy)return;
 const name=bankTableBankName(s.bank).replace(/ \(da empresa\)$/,'');
 if(!(await askConfirm(`O banco ${name} e todas as tabelas dele serão excluídos. O banco deixa de aparecer no Saque complementar.`,{title:'Excluir banco?',confirmLabel:'Excluir',danger:true})))return;
 const epoch=authEpoch;bankTableBusy=true;bankTableStatus('Excluindo…');let ok=false;
 try{await sbRequest('/rest/v1/rpc/tenant_banco_excluir',{method:'POST',body:JSON.stringify({p_codigo:s.bank})});ok=true;}
 catch(error){if(epoch===authEpoch)bankTableStatus(error.message);}
 finally{bankTableBusy=false;}
 if(ok&&epoch===authEpoch){await loadAmigozTables('',true);bankTableStatus(`Banco ${name} excluído.`);}
};
const bankTablesReset=resetApiSettings;
resetApiSettings=function(){
 bankTablesReset();
 bankTableState=null;$('#bankOwnForm').hidden=true;bankOwnEditing=null;
 $('#bankTableRows').replaceChildren();$('#bankTableHead').replaceChildren();
 $('#bankTableControls').disabled=true;
 bankTableStatus('');
};
