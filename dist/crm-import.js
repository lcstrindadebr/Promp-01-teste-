async function crmConfirmWithReceipt(rpcName, payload, requestId) {
  try {
    return await crmRpc(rpcName, payload);
  } catch (error) {
    const uncertain = error.name === 'TimeoutError' || error.name === 'AbortError' ||
      error instanceof TypeError || error.status >= 500;
    if (!uncertain) throw error;
    let history;
    try {
      history = await crmRpc('crm_import_history', {p_id:requestId});
    } catch (lookupError) {
      if (lookupError.status === 401) throw lookupError;
    }
    const receipt = history?.find(row => row.id === requestId);
    if (receipt?.response) return receipt.response;
    throw Error('O servidor demorou para responder. Mantenha esta janela aberta e clique no mesmo botão para verificar ou retomar a confirmação.');
  }
}


// Mantém cada CPF no mesmo lote e IDs estáveis para retentativas na mesma janela.
async function crmConfirmImportBatches(payload, requestId, filename, onProgress) {
  const groups = new Map();
  for (const row of payload.p_rows) {
    if (!groups.has(row.cpf)) groups.set(row.cpf, []);
    groups.get(row.cpf).push(row);
  }
  const batches = [];
  let batch = [];
  for (const rows of groups.values()) {
    if (batch.length && batch.length + rows.length > 100) {
      batches.push(batch);
      batch = [];
    }
    batch.push(...rows);
  }
  if (batch.length) batches.push(batch);
  const total = {clientes:0, clientes_novos:0, clientes_atualizados:0, consultas:0};
  let completed = 0;
  const batchId = async index => {
    const bytes = new Uint8Array(await crypto.subtle.digest(
      'SHA-256', new TextEncoder().encode(requestId + ':' + index)
    ));
    bytes[6] = (bytes[6] & 15) | 80;
    bytes[8] = (bytes[8] & 63) | 128;
    const hex = [...bytes.slice(0,16)].map(value=>value.toString(16).padStart(2,'0')).join('');
    return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
  };
  // Todas as partes vão para a mesma campanha: a da primeira parte (Digi+, ConsigX e Amigoz).
  const campaignId = await batchId(0);
  for (let index = 0; index < batches.length; index++) {
    const id = await batchId(index);
    onProgress(completed, payload.p_rows.length);
    try {
      const result = await crmConfirmWithReceipt('crm_confirm_import', {
        ...payload, p_rows:batches[index], p_request_id:id,
        p_arquivo:filename, p_campanha_id:campaignId
      }, id);
      for (const key of Object.keys(total)) total[key] += Number(result[key] || 0);
    } catch (error) {
      throw Error(completed + ' de ' + payload.p_rows.length +
        ' registros confirmados nesta tentativa. Mantenha esta janela aberta e clique em Confirmar importação para retomar. ' +
        (error.name === 'TimeoutError' ? 'O servidor excedeu o tempo de resposta.' : error.message));
    }
    completed += batches[index].length;
  }
  onProgress(completed, payload.p_rows.length);
  return total;
}
const crmStates = {
  AC:'Acre', AL:'Alagoas', AP:'Amapá', AM:'Amazonas', BA:'Bahia', CE:'Ceará',
  DF:'Distrito Federal', ES:'Espírito Santo', GO:'Goiás', MA:'Maranhão',
  MT:'Mato Grosso', MS:'Mato Grosso do Sul', MG:'Minas Gerais', PA:'Pará',
  PB:'Paraíba', PR:'Paraná', PE:'Pernambuco', PI:'Piauí', RJ:'Rio de Janeiro',
  RN:'Rio Grande do Norte', RS:'Rio Grande do Sul', RO:'Rondônia', RR:'Roraima',
  SC:'Santa Catarina', SP:'São Paulo', SE:'Sergipe', TO:'Tocantins'
};

async function crmReadClientFile(file, uf, convenio, convenioNome = convenio, services = null) {
  if (!/\.(csv|tsv|xlsx|xls)$/i.test(file.name)) throw Error('Envie um arquivo CSV, TSV, XLSX ou XLS.');
  if (file.size > 8_000_000) throw Error('O arquivo deve ter até 8 MB.');
  let rows, date1904 = false;
  if (/\.xlsx?$/i.test(file.name)) {
    const book = XLSX.read(await file.arrayBuffer(), {type:'array', sheetRows:10002, cellFormula:false, cellHTML:false});
    date1904 = Boolean(book.Workbook?.WBProps?.date1904);
    const sheet = book.Sheets[book.SheetNames[0]];
    if (!sheet) throw Error('A planilha está vazia.');
    rows = XLSX.utils.sheet_to_json(sheet, {header:1, raw:true, defval:'', blankrows:false});
    const range = sheet['!fullref'] || sheet['!ref'];
    if (range && XLSX.utils.decode_range(range).e.r > 20000) throw Error('Envie até 20.000 clientes por arquivo.');
  } else {
    const data = (await file.text()).replace(/^\uFEFF/,'').replace(/^sep=[;,]\r?\n/i,'');
    if (data.includes('\uFFFD')) throw Error('Salve o CSV com codificação UTF-8.');
    rows = csvParse(data);
  }
  if (rows.length < 2 || rows.length > 20001) throw Error('O arquivo deve ter um cabeçalho e entre 1 e 20.000 clientes.');
  const headers = rows.shift().map(value => importHeader(String(value)));
  if (!headers.includes('cpf') || new Set(headers).size !== headers.length) throw Error('Inclua uma coluna CPF e use cabeçalhos únicos.');
  const normalize = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]/g,'');
  const seen = new Set();
  const errors=[];
  const records=rows.map((row, index) => {
    try {
    const entry = Object.fromEntries(headers.map((key, i) => [key, String(row[i] ?? '').trim()]));
    const invalid = message => { throw Error('Registro ' + (index + 1) + ': ' + message); };
    for (const state of [entry.uf, entry.estado].filter(Boolean)) {
      if (![normalize(uf),normalize(crmStates[uf])].includes(normalize(state))) invalid('estado diferente do selecionado.');
    }
    for (const agreement of [entry.convenio, entry['orgao convenio']].filter(Boolean)) {
      if (![normalize(convenio),normalize(convenioNome)].includes(normalize(agreement))) invalid('convênio diferente do selecionado.');
    }
    const rawCpf = entry.cpf;
    const cpf = typeof row[headers.indexOf('cpf')] === 'number' && /^\d{1,11}$/.test(rawCpf)
      ? rawCpf.padStart(11,'0') : rawCpf.replace(/[.\-]/g,'');
    const telefone = (entry.telefone || '').replace(/[()\s+.-]/g,'');
    if (!/^\d{11}$/.test(cpf) || cpf === '00000000000') invalid('CPF inválido. Use 11 dígitos.');
    const matricula=entry.matricula || entry['numero matricula'] || '';
    const instituicao=(entry.instituicao||'').toLowerCase();
    const identity=JSON.stringify([cpf,matricula,instituicao||'informada']);
    if (seen.has(identity)) invalid('CPF repetido na planilha.');
    if ((entry.nome || '').length > 160 || (telefone && !/^\d{10,13}$/.test(telefone))) invalid('nome ou telefone inválido.');
    const birth = entry['data nascimento'] || entry['data de nascimento'] || entry['data nasc'] || entry.nascimento;
    let dataNascimento;
    if (birth) {
      const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(birth);
      dataNascimento = br ? br[3]+'-'+br[2]+'-'+br[1] : birth;
      const birthColumn = headers.findIndex(key => ['data nascimento','data de nascimento','data nasc','nascimento'].includes(key));
      if (typeof row[birthColumn] === 'number' && /\.xlsx?$/i.test(file.name)) {
        const parsed = XLSX.SSF.parse_date_code(row[birthColumn], {date1904});
        if (!parsed) invalid('data de nascimento inválida.');
        dataNascimento = [String(parsed.y).padStart(4,'0'),String(parsed.m).padStart(2,'0'),String(parsed.d).padStart(2,'0')].join('-');
      }
      const date = new Date(dataNascimento+'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dataNascimento) || !Number.isFinite(date.getTime()) ||
          date.toISOString().slice(0,10) !== dataNascimento) invalid('data de nascimento inválida.');
    }
    const amount = (value, label) => {
      if (!value) return null;
      const raw = value.replace(/^R\$\s*/i,'').trim();
      const normalized = /^-?(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}$/.test(raw) ? raw.replace(/\./g,'').replace(',','.') : raw;
      if (!/^-?\d{1,12}(?:\.\d{1,2})?$/.test(normalized)) invalid(label+' inválido.');
      return Number(normalized);
    };
    let dataDados=entry['data dados'];
    if(typeof row[headers.indexOf('data dados')]==='number' && /\.xlsx?$/i.test(file.name)){
      const date=XLSX.SSF.parse_date_code(Number(dataDados),{date1904});
      if(!date)invalid('Data dos dados inválida.');
      dataDados=[date.y,String(date.m).padStart(2,'0'),String(date.d).padStart(2,'0')].join('-');
    }
    if(dataDados && Date.parse(dataDados)>Date.now())invalid('Data dos dados está no futuro.');
    if(dataDados && (!/^\d{4}-\d{2}-\d{2}(T.*)?$/.test(dataDados) || !Number.isFinite(Date.parse(dataDados)))) invalid('Data dos dados inválida. Use AAAA-MM-DD.');
    const margemLivre = amount(entry['margem livre'],'Margem livre');
    const margemEmprestimo = amount(entry['margem emprestimo'],'Margem de empréstimo');
    const margemCartao = amount(entry['margem cartao'],'Margem de cartão');
    const beneficio=amount(entry['margem beneficio'],'Margem de cartão benefício');
    const consignado=amount(entry['margem consignado'],'Margem de cartão consignado');
    const saqueValor = amount(entry['saque amigoz valor'] || entry['valor saque complementar amigoz'],'Valor do saque Amigoz');
    const eligibility = normalize(entry['saque amigoz elegivel'] || entry['saque complementar amigoz']);
    let saqueElegivel = null;
    if (eligibility) {
      if (['sim','true','1'].includes(eligibility)) saqueElegivel = true;
      else if (['nao','false','0'].includes(eligibility)) saqueElegivel = false;
      else invalid('Elegibilidade de saque Amigoz deve ser Sim ou Não.');
    }
    if (saqueValor < 0 || (saqueElegivel === false && saqueValor > 0)) invalid('Dados de saque Amigoz incompatíveis.');
    if (services && [margemLivre,margemEmprestimo,margemCartao,beneficio,consignado].some(value=>value !== null)
        && !services.some(service=>service.endsWith('_margem'))) invalid('Margem indisponível neste convênio.');
    if (services && (saqueElegivel !== null || saqueValor !== null)
        && !services.includes('amigoz_saque')) invalid('Saque Amigoz indisponível neste convênio.');
    seen.add(identity);
    return {cpf, nome:entry.nome || null, telefone:telefone || null,
      ...(beneficio !== null ? {margem_beneficio:beneficio} : {}),
      ...(consignado !== null ? {margem_consignado:consignado} : {}),
      ...(instituicao ? {instituicao} : {}),
      ...(dataDados ? {data_dados:new Date(dataDados).toISOString()} : {}),
      ...(margemLivre !== null ? {margem_livre:margemLivre} : {}),
      ...(margemEmprestimo !== null ? {margem_emprestimo:margemEmprestimo} : {}),
      ...(margemCartao !== null ? {margem_cartao:margemCartao} : {}),
      ...(saqueElegivel !== null ? {saque_amigoz_elegivel:saqueElegivel} : {}),
      ...(saqueValor !== null ? {saque_amigoz_valor:saqueValor} : {}),
      ...(dataNascimento ? {data_nascimento:dataNascimento} : {}),
      ...(matricula ? {numero_matricula:matricula} : {})};
    } catch(error) {
      errors.push({linha:index+2,mensagem:error.message.replace(/^Registro \d+: /,'')});
      return null;
    }
  });
  if(errors.length){
    const error=Error('Linha '+errors[0].linha+' · '+errors[0].mensagem);
    error.rows=errors;
    throw error;
  }
  return records;
}

function crmAgreementTemplate(agreement,example) {
  const services = agreement.servicos;
  const fields = ['cpf','nome','telefone','matricula','data_nascimento'];
  const values = {cpf:'000.000.008-92',nome:'Cliente de exemplo',telefone:agreement.uf==='BA'?'75900000000':'11900000000',
    matricula:'000123',data_nascimento:'1980-05-20',uf:agreement.uf,convenio:agreement.codigo,
    margem_emprestimo:180.50,margem_cartao:65.20,saque_amigoz_elegivel:'Sim',saque_amigoz_valor:250};
  if (services.some(service=>service.endsWith('_margem'))) fields.push('margem_emprestimo','margem_cartao','margem_beneficio','margem_consignado','instituicao');
  if (services.includes('amigoz_saque')) fields.push('saque_amigoz_elegivel','saque_amigoz_valor');
  values.data_dados=new Date().toISOString().slice(0,10);
  fields.push('data_dados','uf','convenio');
  return example ? [fields,fields.map(field=>values[field])] : [fields];
}

function crmWriteAgreementTemplate(agreement,example) {
  const book=crmAgreementWorkbook(agreement,crmAgreementTemplate(agreement,example),example);
  XLSX.writeFile(book,(example?'exemplo-':'modelo-')+agreement.uf.toLowerCase()+'-'+agreement.codigo+'.xlsx',{compression:true});
}

function crmAgreementWorkbook(agreement,data,example=false) {
  const book=XLSX.utils.book_new();
  const sheet=XLSX.utils.aoa_to_sheet(data);
  sheet['!cols']=data[0].map(field=>({wch:Math.max(18,field.length+3)}));
  XLSX.utils.book_append_sheet(book,sheet,'Clientes');
  const instructions=[
    ['Convênio',agreement.nome],['UF',agreement.uf],['ID',agreement.codigo],
    ['Serviços',agreement.servicos.map(service=>crmPlannedServices[service]||service).join(', ')],
    ['Preenchimento','CPF é obrigatório. Preserve o cabeçalho e deixe valores desconhecidos em branco.'],
    ['Digi+',agreement.servicos.includes('digimais_saldo')?'Nome e telefone com DDD são obrigatórios ao solicitar consulta Digi+.':'Consulta indisponível neste convênio.'],
    ['Data dos dados','Use AAAA-MM-DD para indicar quando os valores foram observados.'],
    ['Vínculos','Use uma linha por CPF, matrícula e instituição.'],
    ['Identificadores','CPF, telefone e matrícula em texto. Data de nascimento em AAAA-MM-DD ou DD/MM/AAAA.'],
    ...(data[0].includes('margem_emprestimo')?[['Margens','Informe os valores em reais nas colunas de empréstimo e cartão. Use 0 para margem zerada.']]:[]),
    ...(data[0].includes('saque_amigoz_elegivel')?[['Saque Amigoz','Informe Sim ou Não na elegibilidade e o valor disponível em reais.']]:[]),
    ...(example?[['Exemplo','Os dados são fictícios. Remova a linha de exemplo antes de importar a sua base.']]:[])
  ];
  const guide=XLSX.utils.aoa_to_sheet(instructions);
  guide['!cols']=[{wch:20},{wch:100}];
  XLSX.utils.book_append_sheet(book,guide,'Como preencher');
  return book;
}

const crmPlannedServices = {
  consigx_margem:'Margens de empréstimo e cartão · ConsigX',
  amigoz_margem:'Margem de cartão · Amigoz',
  amigoz_saque:'Saque complementar · Amigoz',
  digimais_saldo:'Saldo e parcela · Digi+'
};

async function crmOpenClientImport(amigozCampaign=false, onlyService=null) {
  const epoch = authEpoch;
  const {dialog, form} = crmDialog(amigozCampaign?(onlyService==='amigoz_saque'?'Nova consulta em lote · Saque complementar (Amigoz)':onlyService==='amigoz_margem'?'Nova consulta em lote · Margem (Amigoz)':'Nova consulta em lote · Amigoz'):'Importar base de clientes');
  dialog.classList.add('crm-import-dialog');
  const heading = dialog.querySelector('h2');
  heading.id = 'crmImportTitle';
  dialog.setAttribute('aria-labelledby', heading.id);
  form.innerHTML = `
    ${amigozCampaign?'<label>Nome do lote<input name="nomeCampanha" required maxlength="160"></label>':''}
    <p class="crm-import-intro">Escolha o convênio e marque as consultas para iniciar automaticamente após importar. Sem opções marcadas, a planilha atualiza o cadastro sem iniciar consultas.</p>
    <ol class="crm-import-steps" aria-label="Etapas da importação">
      <li>Estado</li><li>Convênio</li><li>Consultas e planilha</li>
    </ol>
    <div class="crm-import-fields">
      <label>Estado<select name="uf" required><option value="">Selecione o estado</option></select></label>
      <label hidden>Convênio<select name="convenio" required disabled></select></label>
      <fieldset class="crm-import-services" hidden>
        <legend>Consultas automáticas</legend>
        <small>As consultas selecionadas entram na fila da VPS, mesmo se você fechar esta página.</small>
        <div data-services></div>
      </fieldset>
      <div class="crm-import-file" hidden>
        <label>Planilha de clientes<input name="arquivo" type="file" accept=".csv,.tsv,.xlsx,.xls" required disabled></label>
        <small>CPF obrigatório. O modelo do convênio indica os campos disponíveis. Até 8 MB e 20.000 clientes.</small>
        <p data-agreement-info></p>
        <div class="crm-import-downloads">
          <button type="button" data-model>Baixar modelo Excel</button>
          <button type="button" data-example>Baixar exemplo preenchido</button>
        </div>
      </div>
    </div>
    <div data-preview></div>
    <div data-errors></div>
    <button type="button" data-history>Histórico de importações</button>
    <progress class="crm-import-progress" max="4" value="0" aria-label="Etapas da importação" style="width:100%" hidden></progress>
    <p role="status" class="crm-import-status"></p>
    <footer><button type="button" data-cancel>Cancelar</button><button type="submit" class="primary" disabled>Importar clientes</button></footer>`;
  const uf = form.elements.uf, convenio = form.elements.convenio;
  const serviceGroup = form.querySelector('fieldset');
  const serviceList = form.querySelector('[data-services]');
  const file = form.elements.arquivo, submit = form.querySelector('[type=submit]');
  const status = form.querySelector('[role=status]'), steps = form.querySelectorAll('.crm-import-steps li');
  let rows = [], generation = 0, saving = false, requestId = crypto.randomUUID();
  let submitted = null, previewFingerprint = null;
  const previewPanel=form.querySelector('[data-preview]');
  const errorPanel=form.querySelector('[data-errors]');
  form.querySelector('[data-history]').onclick=crmOpenImportHistory;
  const progress=form.querySelector('progress');
  function importProgress(step){progress.hidden=false;progress.value=step;}
  function showErrors(errors){
    errorPanel.replaceChildren();
    if(!errors?.length)return;
    const list=crmElement('ul');
    for(const error of errors.slice(0,10))list.append(crmElement('li','',(error.linha?'Linha '+error.linha+' · ':'')+error.mensagem));
    const download=crmElement('button','','Baixar relatório de erros ('+errors.length+')');
    download.type='button';
    download.onclick=()=>{
      const csv='linha;mensagem\r\n'+errors.map(row=>[row.linha,row.mensagem].map(crmCsvCell).join(';')).join('\r\n');
      const url=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));
      const link=document.createElement('a');link.href=url;link.download='erros-importacao.csv';link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    };
    errorPanel.append(list,download);
  }
  const cancel = form.querySelector('[data-cancel]');
  const close = dialog.querySelector('header button');
  cancel.onclick = () => dialog.close();
  let catalog = [];
  uf.disabled = true;
  status.textContent = 'Carregando convênios cadastrados…';
  try {
    catalog = await crmGetImportCatalog();
    if(amigozCampaign)catalog=catalog.map(row=>({...row,servicos:row.servicos.filter(service=>(onlyService?[onlyService]:['amigoz_margem','amigoz_saque']).includes(service))})).filter(row=>row.servicos.length);
    if (!dialog.open || authEpoch !== epoch) return;
    const states = [...new Set(catalog.map(row => row.uf))];
    states.sort((a,b) => (crmStates[a] || a).localeCompare(crmStates[b] || b,'pt-BR'));
    for (const code of states) uf.add(new Option((crmStates[code] || code) + ' (' + code + ')', code));
    uf.disabled = false;
    const directory = document.createElement('details');
    directory.className = 'crm-import-directory';
    const summary = document.createElement('summary');
    summary.textContent = 'Lista de convênios e IDs';directory.append(summary);
    const list = document.createElement('ul');
    for (const item of catalog) {
      const line = document.createElement('li');
      line.textContent = item.uf+' · '+item.nome+' · ID '+item.codigo+' · '+item.servicos.map(service=>crmPlannedServices[service]||service).join(', ');
      list.append(line);
    }
    directory.append(list);form.querySelector('.crm-import-fields').after(directory);
    status.textContent = '';
  } catch {
    status.textContent = 'Não foi possível carregar os convênios. Feche e tente novamente.';
    return;
  }
  const selectedAgreement = () => catalog.find(row => row.uf === uf.value && row.codigo === convenio.value);
  const agreementInfo = form.querySelector('[data-agreement-info]');
  const downloadModel = example => {
    const agreement = selectedAgreement();
    if (!agreement) return;
    try { crmWriteAgreementTemplate(agreement,example); }
    catch { status.textContent = 'Não foi possível gerar a planilha. Tente novamente.'; }
  };
  form.querySelector('[data-model]').onclick = ()=>downloadModel(false);
  form.querySelector('[data-example]').onclick = ()=>downloadModel(true);
  function refresh() {
    const agreement = selectedAgreement();
    agreementInfo.textContent = agreement
      ? 'ID: '+agreement.codigo+' · CPF obrigatório.'+(agreement.servicos.includes('digimais_saldo')?' Para consultar Digi+, informe também nome e telefone com DDD.':'')
      : '';
    convenio.disabled = saving || !uf.value;
    convenio.parentElement.hidden = !uf.value;
    serviceGroup.disabled = saving;
    serviceGroup.hidden = !selectedAgreement();
    file.disabled = saving || !selectedAgreement();
    file.closest('.crm-import-file').hidden = !selectedAgreement();
    const selected = [...serviceList.querySelectorAll('input:checked')].map(input => input.value);
    submit.disabled = saving || file.disabled || !rows.length;
    submit.textContent = previewFingerprint ? (amigozCampaign?'Criar lote':'Confirmar importação') : 'Conferir importação';
    const step = !uf.value ? 0 : !convenio.value.trim() ? 1 : 2;
    steps.forEach((item,index)=>{
      if(index===step) item.setAttribute('aria-current','step');
      else item.removeAttribute('aria-current');
    });
  }
  function resetFile() {
    generation++;
    requestId = crypto.randomUUID(); submitted = null; previewFingerprint=null;
    previewPanel.replaceChildren();showErrors([]);
    file.value = '';
    rows = [];
    status.textContent = '';
    refresh();
  }
  uf.onchange = () => {
    convenio.replaceChildren(new Option('Selecione o convênio',''));
    for (const row of catalog.filter(row => row.uf === uf.value)) {
      const option=new Option(row.nome+' · '+row.codigo,row.codigo);
      option.title=row.servicos.map(service=>crmPlannedServices[service]||service).join(', ');
      convenio.add(option);
    }
    serviceList.replaceChildren();
    resetFile();
  };
  convenio.onchange = () => {
    serviceList.replaceChildren();
    for (const service of selectedAgreement()?.servicos || []) {
      const label = document.createElement('label');
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.value = service;
      const rule = service === 'consigx_margem' ? accessRule('tjba_margem') : accessRule('digimais_saldo_parcela');
      const allowed = currentAccess?.role === 'admin' || (service.startsWith('amigoz_') ? amigozCanConsult() : rule?.enabled && rule?.allow_campaign);
      checkbox.disabled = !allowed;
      // Lote aberto dentro de um módulo: a única consulta já vem marcada.
      if (onlyService && allowed) checkbox.checked = true;
      if (checkbox.disabled) label.title = 'Sem permissão para consultar em lote.';
      checkbox.onchange = ()=>{previewFingerprint=null;previewPanel.replaceChildren();showErrors([]);refresh();};
      label.append(checkbox, crmPlannedServices[service] || service);
      serviceList.append(label);
    }
    resetFile();
  };
  file.onchange = async () => {
    const request = ++generation;
    previewFingerprint=null;previewPanel.replaceChildren();showErrors([]);
    rows = [];
    progress.hidden=true;
    refresh();
    if (!file.files.length) { status.textContent = ''; return; }
    importProgress(0);
    status.textContent = 'Etapa 1 de 4 · Validando a planilha…';
    try {
      const agreement = selectedAgreement();
      const parsed = await crmReadClientFile(file.files[0], agreement.uf, agreement.codigo, agreement.nome, agreement.servicos);
      if (request !== generation) return;
      rows = parsed;
      importProgress(1);
      status.textContent = rows.length.toLocaleString('pt-BR') + ' clientes prontos para cadastrar.';
    } catch (error) {
      if (request === generation) {status.textContent=error.message;showErrors(error.rows);}
    } finally {
      if (request === generation) refresh();
    }
  };
  dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });
  form.onsubmit = async event => {
    event.preventDefault();
    if (saving || !rows.length || !authenticated || authEpoch !== epoch) return;
    saving = uf.disabled = cancel.disabled = close.disabled = true;
    refresh();
    status.textContent = 'Salvando clientes e agendando consultas…';
    try {
      const selected = [...serviceList.querySelectorAll('input:checked')].map(input => input.value);
      if(amigozCampaign&&!selected.length){status.textContent='Selecione margem ou saque complementar.';return;}
      const campaignName=form.elements.nomeCampanha?.value.trim();
      const payload = {p_uf:uf.value,p_convenio:convenio.value,p_rows:rows,p_servicos:selected};
      const fingerprint = JSON.stringify([payload,campaignName]);
      if(previewFingerprint!==fingerprint){
        importProgress(1);
        status.textContent='Etapa 2 de 4 · Validando os registros no servidor…';
        const preview=await crmRpc('crm_preview_import',payload);
        if(authEpoch!==epoch || !dialog.open)return;
        if(!preview.valido){
          status.textContent='Corrija os registros indicados antes de importar.';
          showErrors(preview.erros);
          return;
        }
        showErrors([]);
        previewPanel.replaceChildren(crmElement('h3','','Confira a importação'),
          crmElement('p','',selectedAgreement().nome+' · '+rows.length+' registros · '+preview.consultas+' consultas após confirmar.'));
        const fields=[...new Set(rows.flatMap(row=>Object.keys(row)))];
        previewPanel.append(crmElement('p','','Campos reconhecidos: '+fields.join(', ')));
        for(const item of preview.oportunidades||[])previewPanel.append(crmElement('p','',
          (crmProducts[item.produto]||item.produto)+' · '+item.criadas+' novas · '+item.atualizadas+' atualizadas'));
        previewFingerprint=fingerprint;
        importProgress(2);
        status.textContent='Revise os dados e confirme a importação.';
        return;
      }
      if (submitted && submitted !== fingerprint) requestId = crypto.randomUUID();
      submitted = fingerprint;
      importProgress(2);
      status.textContent='Etapa 3 de 4 · Salvando clientes e agendando consultas…';
      const result = amigozCampaign
        ? await crmConfirmWithReceipt('crm_criar_campanha_amigoz',{...payload,p_id:requestId,p_nome:campaignName,p_arquivo:file.files[0]?.name},requestId)
        : await crmConfirmImportBatches(payload, requestId, file.files[0]?.name, (done,total)=>{
            status.textContent='Etapa 3 de 4 · '+done.toLocaleString('pt-BR')+' de '+total.toLocaleString('pt-BR')+' registros confirmados. Mantenha esta janela aberta.';
          });
      if (authEpoch !== epoch) return;
      if(amigozCampaign){dialog.close();toast('Lote Amigoz criado · '+result.consultas+' consultas na fila.');refreshAmigozCampaignList();return;}
      importProgress(3);
      status.textContent='Etapa 4 de 4 · Atualizando a lista de clientes…';
      closeCrmHistory();
      $('#crmSearch').reset();
      crmFilters = {p_query:'',p_uf:'',p_convenio:'',p_servico:''};
      crmCursors = [''];
      await Promise.all([loadCrmClients(0),loadCrmFilterOptions()]);
      if(authEpoch!==epoch)return;
      importProgress(4);
      dialog.close();
      if (currentPage === 'clients' && authEpoch === epoch) toast((result.clientes_novos==null ? result.clientes + ' clientes processados. ' : result.clientes_novos + ' novos · ' + result.clientes_atualizados + ' atualizados. ') + (result.consultas ? result.consultas + ' consultas na fila. Acompanhe em Ver histórico.' : 'Nenhuma consulta selecionada.'));
    } catch (error) {
      if (authEpoch === epoch) status.textContent = error.message || 'Não foi possível importar a base.';
    } finally {
      saving = uf.disabled = cancel.disabled = close.disabled = false;
      refresh();
    }
  };
  refresh();
  uf.focus();
}

let crmImportCatalog, crmImportCatalogEpoch;
async function crmGetImportCatalog() {
  // A liberação de margem é da promotora de quem entrou: outro login lê de novo.
  if (!crmImportCatalog || crmImportCatalogEpoch !== authEpoch) {
    crmImportCatalogEpoch = authEpoch;
    const [rows, liberados] = await Promise.all([
      sbRequest(crmPath('crm_catalogo_importacao', {order:'nome.asc'})),
      sbRequest('/rest/v1/rpc/margem_convenios', {method:'POST', body:'{}'}).catch(error => error?.code === 'PGRST202' ? null : [])
    ]);
    // O mesmo catálogo alimenta o seletor de convênios ConsigX (tjba.js), para a importação achar o convênio lá.
    if (typeof fillConvenioSelect === 'function') fillConvenioSelect(rows.filter(row => (row.servicos || []).includes('consigx_margem')));
    // Margem só nos convênios liberados para a promotora (null: todos, equipe ApoiarCred); o banco também recusa os outros.
    const margem = ['consigx_margem','amigoz_margem'];
    crmImportCatalog = !Array.isArray(liberados) ? rows : rows
      .map(row => liberados.includes(row.codigo) ? row : {...row, servicos:(row.servicos || []).filter(s => !margem.includes(s))})
      .filter(row => row.servicos.length);
  }
  return crmImportCatalog;
}

$('#crmImportClients').onclick = ()=>crmOpenClientImport();

function crmAddPlannedActions(item, client, agreement, planned) {
  const buttons = crmElement('div','crm-planned-actions');
  const add = (label, handler) => {
    const button = crmElement('button','',label);
    button.type = 'button';
    button.onclick = handler;
    buttons.append(button);
  };
  const canOpen = service => currentAccess?.active && !currentAccess.trial_expired &&
    (currentAccess.role === 'admin' || accessRule(service)?.allow_individual && accessRule(service)?.enabled);
  const amigozMargin = planned.includes('amigoz_margem');
  const amigozSaque = planned.includes('amigoz_saque');
  if ((amigozMargin || amigozSaque) && amigozCanConsult()) {
    add('Preparar consulta Amigoz', async () => {
      const epoch = authEpoch;
      navigate('home');
      await amigozPicker.onchange({target:{value:'amigoz'}});
      if (epoch !== authEpoch || currentPage !== 'home' || !amigozCanConsult()) return;
      $('#amigozState').value = agreement.uf;
      $('#amigozState').onchange();
      $('#amigozConvenio').value = agreement.codigo.slice('amigoz_'.length);
      $('#amigozMode').value = amigozMargin && amigozSaque ? 'ambos' : amigozMargin ? 'margem' : 'saque';
      $('#amigozConvenio').onchange();
      $('#amigozConsultCpf').value = formatCpf(client.cpf);
      $('#amigozConsultCpf').focus();
    });
  }
  const prepareStandard = (service, label) => {
    if (!canOpen(service)) return;
    add(label, () => {
      navigate('home');
      amigozPicker.onchange({target:{value:service}});
      if (service === 'tjba_margem') {
        $('#convenioSelect').value = agreement.codigo;
        $('#convenioSelect').onchange();
      }
      $('#nome').value = client.nome || '';
      $('#cpf').value = formatCpf(client.cpf);
      $('#telefone').value = client.telefone || '';
      $('#cpf').focus();
    });
  };
  if (planned.includes('consigx_margem')) prepareStandard('tjba_margem','Preparar margem ConsigX');
  if (planned.includes('digimais_saldo')) prepareStandard('digimais_saldo_parcela','Preparar saldo Digi+');
  if (buttons.children.length) item.append(buttons);
}


async function crmOpenImportHistory(){
  const {dialog,form}=crmDialog('Histórico de importações');
  const status=crmElement('p','','Carregando…');
  const more=crmElement('button','','Carregar mais');
  more.type='button';
  form.append(status,more);
  let offset=0;
  more.onclick=async()=>{
    more.disabled=true;
    try{
      const rows=await crmRpc('crm_import_history',{p_offset:offset});
      if(!dialog.open)return;
      for(const row of rows){
        const result=row.response;
        const item=crmElement('section','crm-profile-section');
        item.append(crmElement('strong','',row.arquivo||'Importação'),
          crmElement('p','',[new Date(row.created_at).toLocaleString('pt-BR'),result.uf,result.convenio].filter(Boolean).join(' · ')),
          crmElement('p','',result.clientes+' clientes · '+result.consultas+' consultas'),
          crmElement('small','','Lote '+row.id));
        more.before(item);
      }
      offset+=rows.length;
      more.hidden=rows.length<50;
      status.textContent=offset?'':'Nenhuma importação registrada.';
    }catch{status.textContent='Não foi possível carregar o histórico.';}
    finally{more.disabled=false;}
  };
  more.click();
}
