// Configurações › Tabelas: tabelas de cada banco por convênio.
// - Amigoz: tabelas por convênio dentro da configuração versionada (amigoz_save_tables);
// - Bancos por coeficiente (AKI Capital e os próximos): admin_simulador_tabelas_salvar, com convênio
//   "Todos os convênios" para as tabelas gerais.
// Adicionar, editar, excluir, copiar para outro convênio e importar planilha (XLSX ou CSV). Sem comissão.
// Só a equipe ApoiarCred altera; as demais contas veem as tabelas sem editar.
const bankTablesPanel = $('#settings-tables');
bankTablesPanel.innerHTML = `
 <section class="card">
  <h2>Tabelas</h2><p>Tabelas de cada banco por convênio. Adicione, edite, exclua ou importe uma planilha.</p>
  <fieldset id="bankTableControls" disabled>
   <div class="bank-table-toolbar">
    <label>Banco<select id="bankTableBank"></select></label>
    <label>Convênio<select id="bankTableAgreement"></select></label>
   </div>
   <p id="bankTableScope" class="bank-table-note"></p>
   <div class="bank-table-toolbar" data-admin-only hidden>
    <button id="bankTableAdd" type="button">Adicionar tabela</button>
    <button id="bankTableImport" type="button">Importar planilha</button>
    <input id="bankTableFile" type="file" accept=".xlsx,.xls,.csv" hidden>
    <button id="bankTableTemplate" type="button">Baixar modelo</button>
   </div>
   <div class="scroll"><table class="bank-table-edit"><thead id="bankTableHead"></thead><tbody id="bankTableRows"></tbody></table></div>
   <details id="bankTableEligibility" class="bank-table-eligibility" hidden><summary>Elegibilidade do convênio (Amigoz)</summary><div></div></details>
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

const bankTableProducts = {emprestimo:'Empréstimo',cartao:'Cartão',beneficio:'Cartão benefício',consignado:'Cartão consignado'};
const bankTableCoefProducts = {cartao_credito:'Cartão Crédito',cartao_beneficio:'Cartão Benefício'};
// Colunas de cada tipo de banco: campo, título, tipo e limites (os mesmos que o banco valida).
const bankTableColumns = {
 amigoz:[['nome','Tabela','text'],['taxa','Taxa mensal (%)','num',0.01,100],['cet','CET mensal (%)','num',0,100],
  ['multiplicador','Multiplicador','num',0.01,1000],['iof_referencia','IOF de referência (R$)','num',0,140000],
  ['parcela_quitacao','Parcela de quitação (R$)','num',0,10000],['parcela_saque','Parcela de saque (R$)','num',0,10000]],
 coeficiente:[['codigo','Código','text'],['nome','Tabela','text'],['produto','Produto','produto'],['coeficiente','Coeficiente','num',0,1],['ativa','Ativa','bool']]
};
// Cabeçalhos aceitos na planilha (sem acento, minúsculos).
const bankTableAliases = {nome:['nome','tabela','nome_da_tabela'],taxa:['taxa','taxa_mensal','taxa_mensal_%','taxa_%'],cet:['cet','cet_mensal'],
 multiplicador:['multiplicador','mult'],iof_referencia:['iof_referencia','iof','iof_de_referencia'],parcela_quitacao:['parcela_quitacao','parcela_de_quitacao'],
 parcela_saque:['parcela_saque','parcela_de_saque'],codigo:['codigo','cod','codigo_da_tabela'],produto:['produto'],coeficiente:['coeficiente','coef','fator'],ativa:['ativa','ativo']};
let bankTableState = null, bankTableBusy = false;
const bankTableAdmin = () => Boolean(authenticated && currentAccess?.active && currentAccess.role==='admin');
function bankTableStatus(text) { $('#bankTableStatus').textContent=text; }
const bankTableNumber = value => {
 if(typeof value==='number')return value;
 let s=String(value??'').trim().replace(/[R$%\s]/g,'');if(!s)return null;
 if(s.includes(','))s=s.replace(/\.(?=\d{3}(\D|$))/g,'').replace(',','.');
 const n=Number(s);return Number.isFinite(n)?n:NaN;
};
const bankTableKind = () => bankTableState?.banks.find(b=>b.id===$('#bankTableBank').value)?.tipo || 'amigoz';
const bankTableCatalogLabel = code => {const row=bankTableState?.catalog.find(r=>r.codigo===code);return row?row.nome+' · '+row.uf:code;};

// Tabelas salvas do banco e convênio escolhidos.
function bankTableSaved(bank,agreement) {
 const s=bankTableState;
 if(bank==='amigoz')return structuredClone(s.amigoz.config.eligibilidade.find(rule=>rule.convenio===agreement)?.tabelas||[]);
 return structuredClone((s.simuladores.find(x=>x.codigo===bank)?.tabelas||[]).filter(t=>(t.convenio||'')===agreement))
  .map(({convenio,...t})=>t);
}
function bankTableAgreements(bank) {
 const s=bankTableState,catalog=s.catalog.map(r=>r.codigo);
 if(bank==='amigoz'){
  const own=s.amigoz.config.eligibilidade.map(rule=>rule.convenio);
  return {own,others:catalog.filter(c=>!own.includes(c))};
 }
 const sim=s.simuladores.find(x=>x.codigo===bank);
 const own=['',...new Set([...sim.tabelas.map(t=>t.convenio||'').filter(Boolean),...sim.convenios])];
 return {own,others:catalog.filter(c=>!own.includes(c))};
}
function bankTableAgreementName(bank,code) {
 if(code==='')return 'Todos os convênios (tabelas gerais)';
 const s=bankTableState;
 if(bank==='amigoz'){const rule=s.amigoz.config.eligibilidade.find(r=>r.convenio===code);if(rule?.nome)return rule.nome;}
 return bankTableCatalogLabel(code);
}
function bankTableFillAgreements(preferred) {
 const bank=$('#bankTableBank').value,{own,others}=bankTableAgreements(bank),select=$('#bankTableAgreement');
 const group=(label,codes)=>{const g=document.createElement('optgroup');g.label=label;g.append(...codes.map(c=>new Option(bankTableAgreementName(bank,c),c)));return g;};
 select.replaceChildren(group('Com tabelas ou liberados',own),...(bankTableAdmin()&&others.length?[group('Outros convênios do catálogo',others)]:[]));
 select.value=[...select.options].some(o=>o.value===preferred)?preferred:own[0]??'';
 const destination=$('#bankTableDestination');
 destination.replaceChildren(...[...own,...others].filter(c=>c!==select.value).map(c=>new Option(bankTableAgreementName(bank,c),c)));
}
function bankTableOpen(bank,agreement) {
 const s=bankTableState;
 s.bank=bank;s.agreement=agreement;s.rows=bankTableSaved(bank,agreement);s.dirty=false;
 $('#bankTableBank').value=bank;bankTableFillAgreements(agreement);s.agreement=$('#bankTableAgreement').value;
 if(s.agreement!==agreement)s.rows=bankTableSaved(bank,s.agreement);
 bankTableRender();
}
function bankTableRender() {
 const s=bankTableState,kind=bankTableKind(),admin=bankTableAdmin(),columns=bankTableColumns[kind];
 for(const el of bankTablesPanel.querySelectorAll('[data-admin-only]'))el.hidden=!admin;
 $('#bankTableHead').innerHTML='<tr>'+columns.map(c=>`<th>${escapeHTML(c[1])}</th>`).join('')+(admin?'<th><span class="sr-only">Excluir</span></th>':'')+'</tr>';
 const body=$('#bankTableRows');body.replaceChildren();
 s.rows.forEach((row,index)=>{
  const tr=document.createElement('tr');tr.dataset.index=index;
  for(const [field,title,type,min,max] of columns){
   const td=document.createElement('td');let input;
   if(type==='produto'){
    input=document.createElement('select');
    input.append(...Object.entries(bankTableCoefProducts).map(([v,l])=>new Option(l,v)));input.value=row.produto||'cartao_credito';
   }else if(type==='bool'){input=document.createElement('input');input.type='checkbox';input.checked=row[field]!==false;}
   else{
    input=document.createElement('input');input.value=row[field]==null?'':type==='num'?String(row[field]).replace('.',','):row[field];
    if(type==='num'){input.inputMode='decimal';input.dataset.min=min;input.dataset.max=max;}else input.maxLength=field==='codigo'?40:kind==='amigoz'?100:120;
   }
   input.dataset.f=field;input.disabled=!admin;input.setAttribute('aria-label',title+' da tabela '+(index+1));
   td.append(input);tr.append(td);
  }
  if(admin){const td=document.createElement('td'),b=document.createElement('button');b.type='button';b.className='danger';b.textContent='Excluir';b.dataset.remove=index;td.append(b);tr.append(td);}
  body.append(tr);
 });
 if(!s.rows.length)body.innerHTML=`<tr><td class="bank-table-empty" colspan="${columns.length+1}">Nenhuma tabela neste convênio.${admin?' Adicione uma tabela ou importe uma planilha.':''}</td></tr>`;
 const general=kind==='coeficiente'&&s.agreement==='';
 const ownCount=kind==='coeficiente'?(s.simuladores.find(x=>x.codigo===s.bank)?.tabelas||[]).filter(t=>t.convenio===s.agreement).length:0;
 $('#bankTableScope').textContent=kind==='amigoz'?'Tabelas do Amigoz usadas na simulação deste convênio (96 parcelas).'
  :general?'Valem para todos os convênios liberados deste banco que não têm tabelas próprias.'
  :ownCount||s.rows.length?'Este convênio usa só as tabelas abaixo.':'Sem tabelas próprias: este convênio usa as tabelas gerais do banco.';
 bankTableRenderEligibility();
}
function bankTableRenderEligibility() {
 const s=bankTableState,box=$('#bankTableEligibility'),admin=bankTableAdmin();
 const rule=s.bank==='amigoz'&&s.amigoz.config.eligibilidade.find(r=>r.convenio===s.agreement);
 box.hidden=!rule;const content=box.querySelector('div');content.replaceChildren();if(!rule)return;
 const products=document.createElement('fieldset'),legend=document.createElement('legend');legend.textContent='Produtos elegíveis';products.append(legend);
 for(const [key,title] of Object.entries(bankTableProducts)){
  const label=document.createElement('label'),input=document.createElement('input');
  input.type='checkbox';input.checked=rule.produtos.includes(key);input.disabled=!admin;
  input.onchange=()=>{rule.produtos=input.checked?[...rule.produtos,key]:rule.produtos.filter(p=>p!==key);s.amigozDirty=true;};
  label.append(input,' '+title);products.append(label);
 }
 const institutionLabel=document.createElement('label'),institutions=document.createElement('input');
 institutionLabel.textContent='Instituições elegíveis, separadas por vírgula';
 institutions.value=rule.instituicoes.join(', ');institutions.readOnly=!admin;
 institutions.oninput=()=>{rule.instituicoes=institutions.value.split(',').map(v=>v.trim().toLowerCase()).filter(Boolean);s.amigozDirty=true;};
 institutionLabel.append(institutions);
 const reference=document.createElement('label'),check=document.createElement('input');
 check.type='checkbox';check.checked=s.amigoz.config.default_convenio===rule.convenio;check.disabled=!admin||check.checked;
 check.onchange=()=>{if(check.checked){s.amigoz.config.default_convenio=rule.convenio;s.amigozDirty=true;check.disabled=true;}};
 reference.append(check,' Convênio de referência (usado quando o cliente não tem convênio informado)');
 content.append(products,institutionLabel,reference);
}
// Lê os campos da tela para a lista em memória.
function bankTableCollect() {
 const s=bankTableState;
 for(const tr of $('#bankTableRows').querySelectorAll('tr[data-index]')){
  const row=s.rows[Number(tr.dataset.index)];
  for(const input of tr.querySelectorAll('[data-f]')){
   const f=input.dataset.f;
   row[f]=input.type==='checkbox'?input.checked:input.tagName==='SELECT'?input.value:input.dataset.min!=null?bankTableNumber(input.value):input.value.trim();
  }
 }
}
function bankTableValidate(kind,rows) {
 const columns=bankTableColumns[kind];
 for(const [i,row] of rows.entries()){
  for(const [field,title,type,min,max] of columns){
   const v=row[field];
   if(type==='text'&&!String(v||'').trim())return `Tabela ${i+1}: informe ${title.toLowerCase()}.`;
   if(type==='num'){
    const hi=field==='iof_referencia'?Number(row.multiplicador)*140:max;
    const ok=typeof v==='number'&&Number.isFinite(v)&&(field==='coeficiente'?v>0&&v<1:v>=min&&v<=hi);
    if(!ok)return `Tabela ${i+1}: ${title} inválido${field==='coeficiente'?' (use um valor entre 0 e 1, ex.: 0,043297241)':''}.`;
   }
  }
 }
 const key=kind==='amigoz'?'nome':'codigo';
 if(new Set(rows.map(r=>String(r[key]).trim().toLowerCase())).size!==rows.length)return kind==='amigoz'?'Há tabelas com o mesmo nome.':'Há códigos de tabela repetidos.';
 if(kind==='amigoz'&&rows.length>30)return 'O convênio pode ter até 30 tabelas do Amigoz.';
 if(kind!=='amigoz'&&rows.length>200)return 'O convênio pode ter até 200 tabelas.';
 return '';
}

async function loadAmigozTables(preferred,force=false) {
 if(!authenticated||bankTableBusy||(!force&&bankTableState?.epoch===authEpoch))return;
 const epoch=authEpoch;
 bankTableBusy=true;$('#bankTableControls').disabled=true;bankTableStatus('Carregando tabelas…');
 try{
  const [[version],catalog,simuladores]=await Promise.all([
   sbRequest('/rest/v1/amigoz_model_versions?select=id,config&order=id.desc&limit=1'),
   typeof crmGetImportCatalog==='function'?crmGetImportCatalog():sbRequest('/rest/v1/crm_catalogo_importacao?select=uf,codigo,nome&order=uf.asc,nome.asc'),
   typeof loadSimuladores==='function'?loadSimuladores(true):null
  ]);
  if(epoch!==authEpoch||!authenticated)return;
  if(!version)throw Error('Nenhuma configuração Amigoz cadastrada.');
  const config=version.config;
  for(const rule of config.eligibilidade){
   rule.tabelas ??=config.tabelas.filter(t=>rule.taxas.includes(Number(t.taxa))).map(t=>({...t,id:'legacy-'+Number(t.taxa),
    nome:'Tabela '+Number(t.taxa).toLocaleString('pt-BR',{minimumFractionDigits:2})+'%'}));
  }
  const coef=(simuladores||[]).filter(x=>x.tipo==='coeficiente');
  bankTableState={epoch,catalog,amigoz:{version:version.id,config},simuladores:coef,amigozDirty:false,rows:[],dirty:false,
   banks:[{id:'amigoz',nome:'Amigoz',tipo:'amigoz'},...coef.map(x=>({id:x.codigo,nome:x.banco+(x.nome!==x.banco?' · '+x.nome:''),tipo:'coeficiente'}))]};
  $('#bankTableBank').replaceChildren(...bankTableState.banks.map(b=>new Option(b.nome,b.id)));
  const [bank,agreement]=(preferred||'').split('|');
  const startBank=bankTableState.banks.some(b=>b.id===bank)?bank:'amigoz';
  bankTableOpen(startBank,agreement??(startBank==='amigoz'?config.default_convenio:''));
  bankTableStatus('');
 }catch(error){if(epoch===authEpoch)bankTableStatus(error.message);}
 finally{bankTableBusy=false;if(epoch===authEpoch)$('#bankTableControls').disabled=!bankTableState;}
}
async function bankTableLeave() {
 bankTableCollect();
 if(!bankTableState.dirty&&!bankTableState.amigozDirty)return true;
 return askConfirm('As alterações ainda não salvas serão perdidas.',{title:'Descartar alterações?',confirmLabel:'Descartar',danger:true});
}
$('#bankTableBank').onchange=async()=>{
 const s=bankTableState;
 if(!(await bankTableLeave())){$('#bankTableBank').value=s.bank;return;}
 if(s.amigozDirty)return loadAmigozTables($('#bankTableBank').value+'|',true);
 bankTableOpen($('#bankTableBank').value,$('#bankTableBank').value==='amigoz'?s.amigoz.config.default_convenio:'');
};
$('#bankTableAgreement').onchange=async()=>{
 const s=bankTableState,next=$('#bankTableAgreement').value;
 if(!(await bankTableLeave())){$('#bankTableAgreement').value=s.agreement;return;}
 if(s.amigozDirty)return loadAmigozTables(s.bank+'|'+next,true);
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
 bankTableCollect();
 const kind=bankTableKind(),s=bankTableState;
 s.rows.push(kind==='amigoz'?{id:crypto.randomUUID(),nome:'',taxa:null,cet:null,multiplicador:null,iof_referencia:null,parcela_quitacao:0,parcela_saque:0}
  :{codigo:'',nome:'',produto:'cartao_credito',coeficiente:null,ativa:true});
 s.dirty=true;bankTableRender();
 $('#bankTableRows').querySelector('tr:last-child [data-f]')?.focus();
};
// Planilha: primeira aba, cabeçalho na primeira linha; substitui a lista do convênio (depois é só salvar).
const bankTableNormalize = h => String(h||'').normalize('NFD').replace(/[̀-ͯ]/g,'').trim().toLowerCase().replace(/[\s.-]+/g,'_');
function bankTableFromSheet(kind,rows) {
 if(!rows.length)throw Error('A planilha está vazia.');
 const headers=Object.keys(rows[0]).map(h=>[h,bankTableNormalize(h)]);
 const pick=(row,field)=>{const h=headers.find(([,n])=>bankTableAliases[field].includes(n));return h?row[h[0]]:undefined;};
 const fields=bankTableColumns[kind].map(c=>c[0]);
 const missing=fields.filter(f=>f!=='ativa'&&!headers.some(([,n])=>bankTableAliases[f].includes(n)));
 if(missing.length)throw Error('Colunas não encontradas na planilha: '+missing.join(', ')+'. Baixe o modelo para ver o formato.');
 return rows.filter(row=>Object.values(row).some(v=>String(v).trim())).map(row=>{
  const out=kind==='amigoz'?{id:crypto.randomUUID()}:{};
  for(const [field,,type] of bankTableColumns[kind]){
   const v=pick(row,field);
   if(type==='num')out[field]=bankTableNumber(v);
   else if(type==='bool')out[field]=v===undefined||v===''?true:!/^(n|nao|false|0|inativa)$/i.test(bankTableNormalize(v));
   else if(type==='produto')out[field]=/benef/i.test(String(v))?'cartao_beneficio':'cartao_credito';
   else out[field]=String(v??'').trim();
  }
  return out;
 });
}
$('#bankTableImport').onclick=()=>$('#bankTableFile').click();
$('#bankTableFile').onchange=async()=>{
 const file=$('#bankTableFile').files[0];$('#bankTableFile').value='';if(!file||!bankTableState)return;
 try{
  if(typeof XLSX==='undefined')throw Error('Leitor de planilhas indisponível. Recarregue o painel.');
  const book=XLSX.read(await file.arrayBuffer(),{type:'array'});
  const rows=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{defval:'',raw:false});
  const kind=bankTableKind(),tables=bankTableFromSheet(kind,rows);
  bankTableCollect();
  if(bankTableState.rows.length&&!(await askConfirm(`As ${bankTableState.rows.length} tabelas deste convênio serão substituídas pelas ${tables.length} da planilha.`,{title:'Substituir tabelas?',confirmLabel:'Substituir'})))return;
  bankTableState.rows=tables;bankTableState.dirty=true;bankTableRender();
  const problem=bankTableValidate(kind,tables);
  bankTableStatus(`${tables.length} tabela(s) lidas da planilha. `+(problem?'Corrija antes de salvar: '+problem:'Confira e clique em Salvar tabelas.'));
 }catch(error){bankTableStatus(error.message);}
};
$('#bankTableTemplate').onclick=()=>{
 if(typeof XLSX==='undefined')return bankTableStatus('Leitor de planilhas indisponível. Recarregue o painel.');
 const kind=bankTableKind(),columns=bankTableColumns[kind];
 const example=kind==='amigoz'?['Tabela 3,25%','3,25','3,4','25','1200','0','0']:['30077','CC_CP_SIAPE_PQ_F11_CO_CCC','Cartão Crédito','0,043297241','sim'];
 const sheet=XLSX.utils.aoa_to_sheet([columns.map(c=>c[0]),example]);
 const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,sheet,'Tabelas');
 XLSX.writeFile(book,kind==='amigoz'?'modelo-tabelas-amigoz.xlsx':'modelo-tabelas-coeficiente.xlsx');
};
$('#bankTableCopyAll').onclick=async()=>{
 const s=bankTableState,destination=$('#bankTableDestination').value;if(!s||!destination&&destination!=='')return;
 bankTableCollect();
 if(!s.rows.length)return bankTableStatus('Não há tabelas para copiar.');
 if(!(await bankTableLeaveFor(destination)))return;
 const copied=structuredClone(s.rows).map(t=>s.bank==='amigoz'?{...t,id:crypto.randomUUID()}:t);
 bankTableOpen(s.bank,destination);
 s.rows=copied;s.dirty=true;bankTableRender();
 bankTableStatus(`Tabelas copiadas para ${bankTableAgreementName(s.bank,destination)}. Clique em Salvar tabelas para confirmar.`);
};
async function bankTableLeaveFor(destination) {
 const existing=bankTableSaved(bankTableState.bank,destination).length;
 if(!existing)return true;
 return askConfirm(`${bankTableAgreementName(bankTableState.bank,destination)} já tem ${existing} tabela(s). Elas serão substituídas quando você salvar.`,{title:'Substituir tabelas do destino?',confirmLabel:'Copiar'});
}
$('#bankTableReload').onclick=async()=>{
 const s=bankTableState;if(!s)return;
 bankTableCollect();
 if((s.dirty||s.amigozDirty)&&!(await askConfirm('As alterações ainda não salvas serão perdidas.',{title:'Descartar alterações?',confirmLabel:'Descartar',danger:true})))return;
 loadAmigozTables(s.bank+'|'+s.agreement,true);
};
$('#bankTableSave').onclick=async()=>{
 const s=bankTableState;
 if(!s||bankTableBusy||!authenticated||!bankTableAdmin())return;
 bankTableCollect();
 if(!s.dirty&&!s.amigozDirty)return bankTableStatus('Nenhuma alteração para salvar.');
 const kind=bankTableKind(),problem=bankTableValidate(kind,s.rows);
 if(problem)return bankTableStatus(problem);
 const epoch=authEpoch,bank=s.bank,agreement=s.agreement;
 let body;
 if(kind==='amigoz'){
  const config=structuredClone(s.amigoz.config);
  let rule=config.eligibilidade.find(r=>r.convenio===agreement);
  if(!s.rows.length){
   if(config.default_convenio===agreement)return bankTableStatus('O convênio de referência precisa de ao menos uma tabela.');
   if(rule&&!(await askConfirm('Sem tabelas, o Amigoz deixa de simular neste convênio.',{title:'Excluir todas as tabelas?',confirmLabel:'Excluir',danger:true})))return;
   config.eligibilidade=config.eligibilidade.filter(r=>r.convenio!==agreement);
  }else{
   if(!rule){
    const base=config.eligibilidade.find(r=>r.convenio===config.default_convenio)||config.eligibilidade[0];
    rule={...structuredClone(base),convenio:agreement,nome:s.catalog.find(r=>r.codigo===agreement)?.nome||agreement};
    config.eligibilidade.push(rule);
   }
   rule.tabelas=s.rows.map(t=>({...t,nome:String(t.nome).trim()}));
   rule.taxas=[...new Set(rule.tabelas.map(t=>t.taxa))];
  }
  body=['amigoz_save_tables',{p_version:s.amigoz.version,p_config:config,p_comissoes:[]}];
 }else{
  body=['admin_simulador_tabelas_salvar',{p_simulador:bank,p_convenio:agreement,
   p_tabelas:s.rows.map(t=>({codigo:String(t.codigo).trim(),nome:String(t.nome).trim(),produto:t.produto,coeficiente:t.coeficiente,ativa:t.ativa!==false}))}];
 }
 bankTableBusy=true;$('#bankTableControls').disabled=true;bankTableStatus('Salvando…');
 let saved=false;
 try{await sbRequest('/rest/v1/rpc/'+body[0],{method:'POST',body:JSON.stringify(body[1])});s.dirty=false;s.amigozDirty=false;saved=epoch===authEpoch;}
 catch(error){if(epoch===authEpoch)bankTableStatus(error.message);}
 finally{bankTableBusy=false;if(epoch===authEpoch)$('#bankTableControls').disabled=false;}
 if(saved){
  await loadAmigozTables(bank+'|'+agreement,true);
  if(epoch===authEpoch)bankTableStatus('Tabelas salvas.');
 }
};
const bankTablesReset=resetApiSettings;
resetApiSettings=function(){
 bankTablesReset();
 bankTableState=null;
 $('#bankTableRows').replaceChildren();$('#bankTableHead').replaceChildren();
 $('#bankTableEligibility').hidden=true;
 $('#bankTableControls').disabled=true;
 bankTableStatus('');
};
