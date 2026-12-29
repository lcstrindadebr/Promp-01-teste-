// Pedidos atendidos por uma pessoa (docs/plano-diretor.md, seções 3.1 e 3.2; banco: upgrade_atendimento.sql).
// - Consulta de saldo no Master: o formulário do módulo de saldo envia nome, CPF, convênio e parcela.
// - Solicitação de boleto: depois de um saldo encontrado (consulta Digi+ ou pedido Master concluído).
// - "Pedidos ao atendimento" no módulo de saldo: situação, resultado e ações de cada pedido.
// - Tela "Atendimento" (equipe ApoiarCred): fila, assumir e responder.
// Carrega depois de modules.js.
(function(){
 const home=$('#home');if(!home)return;
 const money=v=>v==null||v===''?'—':Number(v).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 const esc=v=>escapeHTML(v);
 const cpfText=v=>typeof formatCpf==='function'?formatCpf(v):v;
 const day=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'—';
 const phone=v=>String(v||'').replace(/^(\d{2})(\d{4,5})(\d{4})$/,'($1) $2-$3');
 const dateOnly=v=>v?String(v).split('-').reverse().join('/'):'—';
 const linhaText=v=>String(v||'').replace(/(\d{5})(\d{5})(\d{5})(\d{6})(\d{5})(\d{6})(\d)(\d+)/,'$1.$2 $3.$4 $5.$6 $7 $8');
 const rpc=(name,body)=>sbRequest('/rest/v1/rpc/'+name,{method:'POST',body:JSON.stringify(body||{})});
 // Resultados de cada pedido (os mesmos do catálogo dos módulos, com o tom da etiqueta).
 const results={
  saldo:{aguardando:['Na fila','neu'],processando:['Em atendimento','run'],concluida:['Saldo encontrado','ok'],
   saldo_indisponivel:['Saldo indisponível','neu'],nao_cliente:['Não é cliente','neu'],ja_vendeu:['Já vendeu','neu'],
   inadimplencia_administrativa:['Inadimplência adm.','err'],inadimplencia_juridica:['Inadimplência jurídica','err'],erro:['Não foi possível consultar','warn']},
  boleto:{aguardando:['Na fila','neu'],solicitado:['Em atendimento','run'],emitido:['Boleto emitido','ok'],
   recusado:['Recusado pelo banco','err'],erro:['Não foi possível emitir','warn'],vencido:['Vencido','neu']}
 };
 // Boleto emitido no Digi+: o próprio Digi+ envia ao e-mail do contrato do cliente.
 const state=p=>p.modulo==='boleto'&&p.status==='emitido'&&p.provedor==='digimais'?['Enviado ao e-mail','ok']:results[p.modulo]?.[p.status]||[p.status,'neu'];
 const pill=p=>{const [label,tone]=state(p);return `<span class="pill ${tone}">${esc(label)}</span>`;};
 const bankName=id=>({digimais:'Digi+',master:'Master'})[id]||id;
 const kind=p=>p.modulo==='boleto'?'Boleto · '+bankName(p.provedor):'Saldo · '+bankName(p.provedor);
 const open=p=>['aguardando','processando','solicitado'].includes(p.status);
 // Revisão pedida pelo atendente (upgrade_atendimento_revisao.sql): 'espera' = aguardando o usuário; 'respondida' = voltou ao atendente.
 const motivos={email:'E-mail incorreto',endereco:'Endereço incorreto',contrato:'Dados do contrato incorretos',telefone:'Telefone inválido',
  dados_cliente:'Dados do cliente incorretos',protocolo:'Falta o protocolo do 0800',documento:'Falta um documento',outro:'Outro'};
 const revisao=p=>!p?.revisao_motivo||!open(p)?null:p.revisao_respondida_em?'respondida':'espera';
 const motivoNome=p=>motivos[p.revisao_motivo]||p.revisao_motivo;
 const access=()=>typeof currentAccess==='object'&&currentAccess?currentAccess:null;
 const isAdmin=()=>authenticated&&access()?.role==='admin'&&access()?.active;
 const can=key=>authenticated&&(isAdmin()||Boolean(access()?.active&&access()?.tenant?.permissions?.includes(key)));
 // Atendimento: equipe ApoiarCred (administrador da plataforma ou usuário com a permissão atendimento.atender).
 const podeAtender=()=>can('atendimento.atender');

 // ---------- Pedidos do usuário ----------
 let pedidos=[],loaded=false,loading=false,epoch=-1,lastStatus=new Map();
 const byConsulta=new Map(),byPedido=new Map();
 function index(){
  byConsulta.clear();byPedido.clear();
  for(const p of pedidos){
   if(p.modulo!=='boleto'||!['aguardando','solicitado','emitido'].includes(p.status))continue;
   if(p.origem_consulta)byConsulta.set(p.origem_consulta,p);
   if(p.origem_pedido)byPedido.set(p.origem_pedido,p);
  }
 }
 async function loadPedidos(force){
  if(!authenticated||loading)return;
  if(epoch!==authEpoch){pedidos=[];loaded=false;lastStatus.clear();epoch=authEpoch;}
  if(!force&&loaded&&!visible())return;
  loading=true;const at=authEpoch;
  try{
   const rows=await sbRequest('/rest/v1/pedidos?select=*&order=created_at.desc&limit=200');
   if(at!==authEpoch)return;
   const answered=loaded?rows.filter(p=>!open(p)&&open({status:lastStatus.get(p.id)||''})):[];
   pedidos=rows;loaded=true;index();renderPendentes();
   lastStatus=new Map(rows.map(p=>[p.id,p.status]));
   if(answered.length)toast(answered.length===1?`Pedido respondido: ${kind(answered[0])} de ${answered[0].nome}.`:`${answered.length} pedidos foram respondidos.`);
   if(typeof render==='function'&&['home','campaigns'].includes(currentPage))render();
   if(currentPage==='boletos')renderBoletos();
  }catch(error){
   if(at===authEpoch&&error.status===404){loaded=true;pedidos=[];}
  }finally{loading=false;}
 }
 const visible=()=>authenticated&&document.visibilityState!=='hidden'&&['home','campaigns','boletos'].includes(currentPage);

 // Saldo Master: "Fatura enquadrada" e "Saldo credor", informados pelo atendente.
 const caixas=r=>typeof r?.fatura_enquadrada==='boolean'?`<span class="cell-sub">Fatura enquadrada: ${r.fatura_enquadrada?'sim':'não'} · Saldo credor: ${r.saldo_credor?'sim':'não'}</span>`:'';
 const pdfIcon='<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M12 12v6M9.5 15.5 12 18l2.5-2.5"/></svg>';
 // Entrega do boleto emitido: e-mail do cliente (Digi+), PDFs anexados (Master) ou linha digitável (pedidos antigos).
 function entrega(p){
  const r=p.resultado||{},parts=[];
  if(Array.isArray(r.arquivos)&&r.arquivos.length)parts.push(`<span class="boleto-pdfs">${r.arquivos.map((a,i)=>
   `<button type="button" class="boleto-pdf" data-boleto-pdf="${esc(p.id)}" data-pdf-index="${i}">${pdfIcon}<span>${esc(a.nome||'boleto.pdf')}</span></button>`).join('')}</span>`);
  else if(r.linha_digitavel)parts.push(`<code class="boleto-linha">${esc(linhaText(r.linha_digitavel))}</code>`);
  else parts.push(`<span>Enviado pelo Digi+ para <strong>${esc(r.enviado_para||p.dados?.email||'o e-mail do contrato')}</strong></span>`);
  const sub=[r.valor!=null?money(r.valor):'',r.vencimento?'vence em '+dateOnly(r.vencimento):''].filter(Boolean).join(' · ');
  if(sub)parts.push(`<span class="cell-sub">${esc(sub)}</span>`);
  return parts.join('');
 }
 function resultCell(p){
  const r=p.resultado||{},parts=[];
  if(p.modulo==='saldo'&&p.status==='concluida')parts.push(`<strong>${money(r.saldo_liquidacao)}</strong><span class="cell-sub">Parcela ${money(r.valor_parcela)}${r.total_parcelas?' · '+esc(r.total_parcelas)+' parcelas':''}</span>${caixas(r)}`);
  else if(p.modulo==='boleto'&&p.status==='emitido')parts.push(entrega(p));
  else if(open(p))parts.push(`<span class="cell-sub">${p.modulo==='saldo'?'Convênio '+esc(p.convenio||'—')+' · parcela '+money(p.valor_parcela):p.dados?.direto?'Pedido direto, sem consulta de saldo':'Saldo de referência '+money(p.saldo_referencia)}</span>`);
  if(p.resposta)parts.push(`<span class="cell-sub">Atendente: ${esc(p.resposta)}</span>`);
  return parts.join('')||'—';
 }
 // Pedidos de saldo no Master entram na mesma lista das consultas do módulo de saldo, como linhas.
 const saldoModule=()=>currentPage==='home'&&home.classList.contains('module-saldo');
 function masterRow(p){
  const r=p.resultado||{},done=p.status==='concluida';
  return {id:'pedido:'+p.id,_pedido:p,servico:'master_saldo',lote_id:null,nome:p.nome,cpf:cpfText(p.cpf),telefone:p.telefone,
   created_at:p.created_at,date:p.respondido_em||p.created_at,consultado_em:p.respondido_em,
   status:statusNames[p.status]||p.status,progress:open(p)?(p.status==='processando'?50:0):100,convenio_nome:p.convenio,
   saldo:done&&r.saldo_liquidacao!=null?Number(r.saldo_liquidacao):null,
   valorParcela:done&&r.valor_parcela!=null?Number(r.valor_parcela):(p.valor_parcela==null?null:Number(p.valor_parcela)),
   parcelas:done?r.total_parcelas??null:null,
   message:[revisao(p)==='espera'?'Precisa da sua ação: '+motivoNome(p):'',open(p)?'Atendimento manual':'',typeof r.fatura_enquadrada==='boolean'?`Fatura enquadrada: ${r.fatura_enquadrada?'sim':'não'} · Saldo credor: ${r.saldo_credor?'sim':'não'}`:'',
    p.resposta?'Atendente: '+p.resposta:''].filter(Boolean).join(' · ')};
 }
 const baseIndividual=individualRecords;
 individualRecords=function(...args){
  const rows=baseIndividual(...args);
  // Fora do saldo (ex.: Consulta de margem), o filtro Digi+ / Master some.
  if(!saldoModule()||selectedService()!=='digimais_saldo_parcela'){saldoFiltroBox.hidden=true;return rows;}
  const master=pedidos.filter(p=>p.modulo==='saldo'&&p.provedor==='master'&&!p.lote_id).map(masterRow);
  saldoContagem={digimais:rows.length,master:master.length};syncSaldoFiltro();
  // Filtro por banco: Todos (Digi+ e Master juntos), só Digi+ ou só Master.
  if(saldoFiltro==='digimais')return rows;
  if(saldoFiltro==='master')return master.sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
  if(!master.length)return rows;
  // Ordem de solicitação: o pedido mais recente primeiro, consultas Digi+ e pedidos Master juntos.
  return rows.concat(master).sort((a,b)=>String(b.created_at||b.date).localeCompare(String(a.created_at||a.date)));
 };
 // Filtro da lista de resultados do saldo (aparece quando o usuário tem Digi+ e Master).
 let saldoFiltro='todos',saldoContagem={digimais:0,master:0};
 const saldoFiltroBox=document.createElement('div');saldoFiltroBox.className='saldo-filtro segmented';saldoFiltroBox.setAttribute('role','group');
 saldoFiltroBox.setAttribute('aria-label','Mostrar resultados do banco');saldoFiltroBox.hidden=true;
 document.querySelector('#results .tablehead')?.after(saldoFiltroBox);
 const saldoBancos=()=>{const m=typeof moduleById==='function'?moduleById('saldo'):null;return m?['digimais','master'].filter(id=>m.provedores.some(p=>p.id===id)):[];};
 function syncSaldoFiltro(){
  const show=saldoModule()&&saldoBancos().length>1;
  saldoFiltroBox.hidden=!show;if(!show)return;
  const total=saldoContagem.digimais+saldoContagem.master;
  const html=[['todos','Todos',total],['digimais','Digi+',saldoContagem.digimais],['master','Master',saldoContagem.master]]
   .map(([v,l,n])=>`<button type="button" data-saldo-filtro="${v}" aria-pressed="${saldoFiltro===v}"${saldoFiltro===v?' class="active"':''}>${l} <span class="count">${n}</span></button>`).join('');
  if(saldoFiltroBox.innerHTML!==html)saldoFiltroBox.innerHTML=html;
  const desc=$('#resultsDescription'),text=saldoFiltro==='master'?'Pedidos de saldo ao Master, do mais recente para o mais antigo.'
   :saldoFiltro==='digimais'?'Consultas de saldo no Digi+, da mais recente para a mais antiga.':'Todas as solicitações de saldo (Digi+ e Master), da mais recente para a mais antiga.';
  if(desc&&desc.textContent!==text)desc.textContent=text;
 }
 function setSaldoFiltro(v){if(v===saldoFiltro)return;saldoFiltro=v;if(typeof render==='function')render();}
 saldoFiltroBox.addEventListener('click',e=>{const b=e.target.closest('[data-saldo-filtro]');if(b)setSaldoFiltro(b.dataset.saldoFiltro);});
 // Escolher o banco em "Solicitar saldo" mostra só os resultados dele.
 document.addEventListener('change',e=>{if(e.target?.name==='moduleBank'&&saldoModule()&&['digimais','master'].includes(e.target.value))setSaldoFiltro(e.target.value);});
 window.saldoFiltrar=setSaldoFiltro;

 // Consultas Digi+: botão de boleto e situação do boleto na própria linha do resultado.
 const isDigiSaldo=r=>(r.servico||'digimais_saldo_parcela')==='digimais_saldo_parcela'&&r.status==='Concluída'&&Number(r.saldo)>0;
 // Situação do boleto no lugar do botão: na fila/em atendimento, emitido (copiar linha) ou o botão de pedir.
 function boletoParts(b,request,primary,more){
  if(b){
   const [label,tone]=state(b),r=b.resultado||{};
   if(b.status==='emitido'&&Array.isArray(r.arquivos)&&r.arquivos.length){
    primary.push(`<button type="button" class="primary" data-boleto-pdf="${esc(b.id)}" data-pdf-index="0">Baixar boleto (PDF)</button>`);
    r.arquivos.slice(1).forEach((a,i)=>more.push(`<button type="button" data-boleto-pdf="${esc(b.id)}" data-pdf-index="${i+1}">Baixar ${esc(a.nome||'PDF '+(i+2))}</button>`));
   }else if(b.status==='emitido'&&r.linha_digitavel){
    primary.push(`<button type="button" class="primary" data-boleto-copy="${esc(b.id)}" title="${esc(linhaText(r.linha_digitavel))}">Copiar linha digitável</button>`);
   }else if(b.status==='emitido'){
    primary.push(`<span class="pill ok action-state" title="${esc('Enviado para '+(r.enviado_para||b.dados?.email||'o e-mail do contrato'))}">Boleto enviado ao e-mail</span>`);
   }else primary.push(`<span class="pill ${tone} action-state">Boleto: ${esc(label)}</span>`);
   if(b.status==='aguardando')more.push(`<button type="button" data-pedido-cancel="${esc(b.id)}">Cancelar pedido de boleto</button>`);
   return;
  }
  if(request&&can('boleto.solicitar'))primary.push(request);
 }
 window.boletoRowActions=function(r,primary,more){
  if((r.servico||'digimais_saldo_parcela')!=='digimais_saldo_parcela')return;
  boletoParts(byConsulta.get(r.id),isDigiSaldo(r)?`<button type="button" class="primary" data-boleto-consulta="${esc(r.id)}">Solicitar boleto</button>`:'',primary,more);
 };
 window.pedidoRowActions=function(r,primary,more){
  const p=r._pedido;
  if(p.status==='concluida')boletoParts(byPedido.get(p.id),`<button type="button" class="primary" data-boleto-pedido="${esc(p.id)}">Solicitar boleto</button>`,primary,more);
  if(revisao(p)==='espera')primary.unshift(`<button type="button" class="primary" data-revisao-open="${esc(p.id)}">Revisar pedido</button>`);
  if(p.status==='aguardando')primary.push(`<button type="button" data-pedido-cancel="${esc(p.id)}">Cancelar pedido</button>`);
 };
 window.boletoAction=r=>{const primary=[],more=[];boletoRowActions(r,primary,more);return primary.concat(more).join('');};
 window.boletoBadge=()=>'';

 // Formulário do pedido de boleto (seção 3.2): primeiro o produto; depois os campos de cada banco.
 const UFS=['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO'];
 const produtoNome=v=>({cartao_consignado:'Cartão consignado',cartao_beneficio:'Cartão benefício'})[v]||'—';
 const simNao=v=>v===true?'Sim':v===false?'Não':'—';
 const moneyInput=v=>v==null||v===''?'':Number(v).toFixed(2).replace('.',',');
 const field=(id,label,attrs='',value='',hint='')=>`<div class="boleto-field"><label class="field" for="${id}">${label}</label><input id="${id}" name="${id.replace(/^boleto_/,'')}" value="${esc(value??'')}" ${attrs}>${hint?`<small class="muted">${hint}</small>`:''}</div>`;
 function boletoDialog(origem){
  const master=origem.banco==='master',enq=origem.fatura_enquadrada;
  const dialog=document.createElement('dialog');dialog.className='boleto-dialog';dialog.setAttribute('aria-labelledby','boletoDialogTitle');
  const digiFields=`<fieldset class="boleto-bloco"><legend>Dados do cliente</legend><div class="boleto-grid">
    ${field('boleto_nome','Nome completo','required maxlength="160" autocomplete="off"',origem.nome)}
    <div class="boleto-field"><span class="field">CPF</span><p class="boleto-fixo">${esc(cpfText(origem.cpf))}</p></div>
    ${field('boleto_convenio','Convênio','required maxlength="120" list="masterConvenios"',origem.convenio)}
    ${field('boleto_data_nascimento','Data de nascimento','required type="date"')}
    ${field('boleto_telefone','Telefone','required inputmode="tel" maxlength="20" placeholder="(71) 99999-9999"',origem.telefone?phone(origem.telefone):'')}
   </div></fieldset>
   <fieldset class="boleto-bloco boleto-contrato"><legend><span class="boleto-contrato-titulo"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/></svg>Dados do contrato Digi+</span><span class="boleto-contrato-selo">Obrigatório no Digi+</span></legend>
    <p class="boleto-aviso">Devem ser iguais aos do contrato no Digi+. Confira no extrato de consignação ou no contracheque do cliente.</p>
    <div class="boleto-grid">
    ${field('boleto_email','E-mail usado no contrato','required type="email" maxlength="160" autocomplete="off"','','O Digi+ envia o boleto para este e-mail.')}
    ${field('boleto_valor_parcela','Valor da parcela do cartão (R$)','required inputmode="decimal" placeholder="0,00"',moneyInput(origem.parcela))}
    ${field('boleto_cep','CEP','required inputmode="numeric" maxlength="9" placeholder="00000-000"')}
    ${field('boleto_logradouro','Rua / avenida','required maxlength="160"')}
    ${field('boleto_numero','Número','required maxlength="20"')}
    ${field('boleto_complemento','Complemento <small>(se houver)</small>','maxlength="80"')}
    ${field('boleto_bairro','Bairro','required maxlength="160"')}
    ${field('boleto_cidade','Cidade','required maxlength="160"')}
    <div class="boleto-field"><label class="field" for="boleto_uf">Estado (UF)</label><select id="boleto_uf" name="uf" required><option value="">Selecione</option>${UFS.map(u=>`<option>${u}</option>`).join('')}</select></div>
   </div></fieldset>`;
  const masterFields=`<fieldset class="boleto-bloco"><legend>Dados do cliente</legend><div class="boleto-grid">
    ${field('boleto_nome','Nome','required maxlength="160" autocomplete="off"',origem.nome)}
    <div class="boleto-field"><span class="field">CPF</span><p class="boleto-fixo">${esc(cpfText(origem.cpf))}</p></div>
    ${field('boleto_convenio','Convênio','required maxlength="120" list="masterConvenios"',origem.convenio)}
   </div></fieldset>
   ${origem.direto?`<fieldset class="boleto-bloco"><legend>Se a fatura estiver enquadrada</legend>
    <p class="boleto-aviso">Ligue para o 0800 Master (<a href="tel:08008810011">0800 88 10011</a>) e informe o número do protocolo. Sem enquadramento, deixe em branco.</p>
    ${field('boleto_protocolo','Número do protocolo do 0800 Master <small>(se houver)</small>','maxlength="40" autocomplete="off"')}</fieldset>`:''}
   ${enq?`<fieldset class="boleto-bloco boleto-contrato"><legend><span class="boleto-contrato-titulo"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/></svg>Fatura enquadrada</span><span class="boleto-contrato-selo">Protocolo obrigatório</span></legend>
    <p class="boleto-aviso">A fatura deste cliente está enquadrada. Ligue para o 0800 Master (<a href="tel:08008810011">0800 88 10011</a>) e informe o número do protocolo.</p>
    ${field('boleto_protocolo','Número do protocolo do 0800 Master','required maxlength="40" autocomplete="off"')}</fieldset>`:''}`;
  dialog.innerHTML=`<form method="dialog" novalidate><h2 id="boletoDialogTitle">Solicitar boleto de quitação · ${esc(bankName(origem.banco))}</h2>
  <p class="muted">${master?'O pedido vai para um atendente, que emite o boleto no Master e anexa aqui o PDF.':'O pedido vai para um atendente, que emite o boleto no Digi+. O Digi+ envia o boleto para o e-mail do contrato do cliente.'} Um cliente por vez.</p>
  <dl class="boleto-resumo"><div><dt>Cliente</dt><dd>${esc(origem.nome||'Preencha abaixo')}</dd></div><div><dt>CPF</dt><dd>${esc(cpfText(origem.cpf))}</dd></div>
  ${origem.direto?'<div><dt>Saldo devedor</dt><dd>Sem consulta de saldo</dd></div>':`<div><dt>Saldo devedor</dt><dd>${money(origem.saldo)}</dd></div>`}${origem.parcela!=null?`<div><dt>Parcela</dt><dd>${money(origem.parcela)}</dd></div>`:''}
  ${master&&(enq!=null||origem.saldo_credor!=null)?`<div><dt>Fatura enquadrada</dt><dd>${simNao(enq)}</dd></div><div><dt>Saldo credor</dt><dd>${simNao(origem.saldo_credor)}</dd></div>`:''}</dl>
  <fieldset class="boleto-produto"><legend>Produto</legend><div class="boleto-produto-opcoes">
   <label><input type="radio" name="produto" value="cartao_consignado"><span><strong>Cartão consignado</strong></span></label>
   <label><input type="radio" name="produto" value="cartao_beneficio"><span><strong>Cartão benefício</strong></span></label></div></fieldset>
  <div class="boleto-campos" hidden>${master?masterFields:digiFields}
   <label class="field" for="boletoObservacao">Observação para o atendente <small>(opcional)</small></label><textarea id="boletoObservacao" maxlength="500" rows="2"></textarea></div>
  <p class="boleto-status" role="status"></p>
  <div class="actions"><button type="submit" value="cancel">Voltar</button><button type="button" class="primary" data-confirm disabled>Solicitar boleto</button></div></form>`;
  document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove());
  const status=dialog.querySelector('.boleto-status'),confirm=dialog.querySelector('[data-confirm]'),campos=dialog.querySelector('.boleto-campos');
  const val=name=>dialog.querySelector(`[name="${name}"]`)?.value.trim()??'';
  // Os campos só abrem depois da escolha do produto.
  dialog.querySelector('.boleto-produto').addEventListener('change',()=>{
   campos.hidden=false;confirm.disabled=false;status.textContent='';
   campos.querySelector('input:not([value]),input[value=""]')?.focus();
  });
  dialog.querySelector('[name="cep"]')?.addEventListener('input',e=>{const d=e.target.value.replace(/\D/g,'').slice(0,8);e.target.value=d.length>5?d.slice(0,5)+'-'+d.slice(5):d;});
  // Mesmas regras do banco, para o erro aparecer antes de enviar.
  function check(){
   const digits=v=>v.replace(/\D/g,'');
   const nome=val('nome').replace(/\s+/g,' ');
   if(!master&&!/^\S+ \S+/.test(nome))return ['nome','Informe o nome completo do cliente.'];
   if(!nome)return ['nome','Informe o nome do cliente.'];
   if(!val('convenio'))return ['convenio','Informe o convênio do cliente.'];
   if(master){
    if(enq&&!/^[0-9A-Za-z./ -]{4,40}$/.test(val('protocolo')))return ['protocolo','Informe o número do protocolo do 0800 Master (0800 88 10011).'];
    return null;
   }
   const nasc=val('data_nascimento'),age=nasc?(Date.now()-new Date(nasc+'T12:00:00'))/31557600000:0;
   if(!nasc||age<18||age>110)return ['data_nascimento','Informe a data de nascimento do cliente.'];
   if(!/^\d{10,13}$/.test(digits(val('telefone'))))return ['telefone','Informe o telefone com DDD.'];
   if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(val('email')))return ['email','Informe o e-mail usado no contrato Digi+.'];
   if(!(parseMoney(val('valor_parcela'))>0))return ['valor_parcela','Informe o valor da parcela do cartão.'];
   if(digits(val('cep')).length!==8)return ['cep','Informe o CEP com 8 números.'];
   for(const [k,label] of [['logradouro','a rua'],['numero','o número'],['bairro','o bairro'],['cidade','a cidade'],['uf','o estado']])
    if(!val(k))return [k,`Informe ${label} do endereço do contrato.`];
   return null;
  }
  confirm.onclick=async()=>{
   const produto=dialog.querySelector('[name="produto"]:checked')?.value;
   if(!produto){status.textContent='Escolha o produto: cartão consignado ou cartão benefício.';return;}
   const problem=check();
   for(const el of dialog.querySelectorAll('[aria-invalid]'))el.removeAttribute('aria-invalid');
   if(problem){const el=dialog.querySelector(`[name="${problem[0]}"]`);el?.setAttribute('aria-invalid','true');el?.focus();status.textContent=problem[1];return;}
   const dados={nome:val('nome').replace(/\s+/g,' '),convenio:val('convenio')};
   if(master){if(val('protocolo'))dados.protocolo=val('protocolo');}
   else{
    for(const k of ['data_nascimento','email','cep','logradouro','numero','complemento','bairro','cidade','uf'])if(val(k))dados[k]=val(k);
    dados.telefone=val('telefone').replace(/\D/g,'');dados.valor_parcela=parseMoney(val('valor_parcela'));
   }
   confirm.disabled=true;status.textContent='Enviando pedido…';
   try{
    const observacao=dialog.querySelector('textarea').value.trim()||null;
    if(origem.direto)await rpc('pedido_boleto_direto',{p_banco:origem.banco,p_cpf:origem.cpf,p_observacao:observacao,p_produto:produto,p_dados:dados});
    else await rpc('pedido_boleto',{...(origem.consulta?{p_consulta:origem.consulta}:{p_pedido:origem.pedido}),p_observacao:observacao,p_produto:produto,p_dados:dados});
    dialog.close();origem.onDone?.();toast(master?'Boleto solicitado. O PDF aparece na coluna Ação quando for emitido.':'Boleto solicitado. O Digi+ envia o boleto para o e-mail do cliente quando for emitido.');
    await loadPedidos(true);
   }catch(error){status.textContent=error.message||'Não foi possível solicitar o boleto.';confirm.disabled=false;}
  };
  if(typeof dialog.showModal==='function')dialog.showModal();else dialog.open=true;
  dialog.querySelector('[name="produto"]').focus();
  return dialog;
 }
 window.boletoDialog=boletoDialog;
 document.addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t)return;
  if(t.dataset.boletoConsulta){
   const r=records.find(x=>x.id===t.dataset.boletoConsulta);if(!r)return;
   boletoDialog({consulta:r.id,banco:'digimais',nome:r.nome,cpf:String(r.cpf).replace(/\D/g,''),telefone:String(r.telefone||'').replace(/\D/g,''),saldo:r.saldo,parcela:r.valorParcela});
  }else if(t.dataset.boletoPedido){
   const p=pedidos.find(x=>x.id===t.dataset.boletoPedido);if(!p)return;
   boletoDialog({pedido:p.id,banco:p.provedor,nome:p.nome,cpf:p.cpf,convenio:p.convenio,telefone:p.telefone,saldo:p.resultado?.saldo_liquidacao,parcela:p.resultado?.valor_parcela??p.valor_parcela,
    fatura_enquadrada:p.resultado?.fatura_enquadrada,saldo_credor:p.resultado?.saldo_credor});
  }else if(t.dataset.pedidoCancel){
   const ok=typeof askConfirm==='function'?await askConfirm('O pedido ainda não foi pego por um atendente.',{title:'Cancelar pedido?',confirmLabel:'Cancelar pedido',danger:true}):confirm('Cancelar este pedido?');
   if(!ok)return;
   t.disabled=true;
   try{await rpc('pedido_cancelar',{p_id:t.dataset.pedidoCancel});toast('Pedido cancelado.');await loadPedidos(true);}
   catch(error){toast(error.message||'Não foi possível cancelar.');t.disabled=false;}
  }else if(t.dataset.boletoPdf){
   const p=pedidos.find(x=>x.id===t.dataset.boletoPdf)||fila.find(x=>x.id===t.dataset.boletoPdf);
   const a=p?.resultado?.arquivos?.[Number(t.dataset.pdfIndex)||0];if(!a)return;
   t.disabled=true;
   try{
    const url=URL.createObjectURL(await sbDownload('boletos',a.path));
    const link=Object.assign(document.createElement('a'),{href:url,download:a.nome||'boleto.pdf'});
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
   }catch(error){toast(error.message||'Não foi possível baixar o boleto.');}
   finally{t.disabled=false;}
  }else if(t.dataset.boletoCopy){
   const p=pedidos.find(x=>x.id===t.dataset.boletoCopy);if(!p?.resultado?.linha_digitavel)return;
   try{await navigator.clipboard.writeText(p.resultado.linha_digitavel);toast('Linha digitável copiada.');}
   catch{toast('Não foi possível copiar. Selecione a linha digitável e copie manualmente.');}
  }
 });

 // Formulário do Master.
 const parseMoney=v=>{let s=String(v||'').replace(/[R$\s]/g,'');if(s.includes(','))s=s.replace(/\./g,'').replace(',','.');const n=Number(s);return Number.isFinite(n)?n:NaN;};
 const form=$('#masterRequest');
 if(form){
  const list=$('#masterConvenios');
  const fill=()=>{
   const names=new Set(['INSS','SIAPE','Governo do Estado','Prefeitura','Forças Armadas']);
   for(const o of $('#convenioSelect')?.options||[])names.add(o.textContent.split(' — ').pop());
   list.innerHTML=[...names].map(n=>`<option value="${esc(n)}"></option>`).join('');
  };
  fill();
  $('#masterCpf').addEventListener('blur',e=>{const d=e.target.value.replace(/\D/g,'');if(d.length===11)e.target.value=cpfText(d);});
  form.onsubmit=async e=>{
   e.preventDefault();
   const status=$('#masterStatus'),button=form.querySelector('button[type="submit"]'),data=Object.fromEntries(new FormData(form));
   const valor=parseMoney(data.valor_parcela),cpf=String(data.cpf||'').replace(/\D/g,'');
   const problem=!String(data.nome||'').trim()?'Informe o nome do cliente.':cpf.length!==11?'Informe o CPF com 11 dígitos.'
    :!String(data.convenio||'').trim()?'Informe o convênio do servidor.':!(valor>0)?'Informe o valor da parcela.':'';
   if(problem){status.textContent=problem;return;}
   button.disabled=true;status.textContent='Enviando pedido…';
   try{
    await rpc('pedido_saldo_master',{p_nome:data.nome.trim(),p_cpf:cpf,p_convenio:data.convenio.trim(),p_valor_parcela:Math.round(valor*100)/100,
     p_telefone:String(data.telefone||'').replace(/\D/g,'')||null,p_observacao:String(data.observacao||'').trim()||null});
    form.reset();status.textContent='Pedido enviado. Ele aparece no topo da lista de resultados.';
    toast('Pedido enviado ao atendimento do Master.');
    await loadPedidos(true);
   }catch(error){status.textContent=error.message||'Não foi possível enviar o pedido.';}
   finally{button.disabled=false;}
  };
 }

 // ---------- Solicitação de boleto: pedir o boleto direto, sem consultar o saldo antes ----------
 const navModules=document.querySelector('aside nav .nav-modules');
 const boletoNav=document.createElement('button');boletoNav.type='button';boletoNav.dataset.page='boletos';
 boletoNav.title='Solicitação de boleto';boletoNav.setAttribute('aria-label','Solicitação de boleto');boletoNav.hidden=true;
 boletoNav.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h3"/></svg><span>Solicitação de boleto</span><b class="nav-badge" hidden></b>';
 boletoNav.onclick=()=>navigate('boletos');
 if(navModules)navModules.after(boletoNav);else document.querySelector('aside nav button[data-page="settings"]')?.before(boletoNav);
 const boletoPage=document.createElement('section');boletoPage.id='boletos';boletoPage.className='hide';boletoPage.setAttribute('aria-labelledby','boletosTitle');
 boletoPage.innerHTML=`<header class="page-head"><div><h1 id="boletosTitle">Solicitação de boleto</h1><p>Peça o boleto de quitação direto, sem consultar o saldo antes. Um atendente emite o boleto no banco e a resposta aparece aqui.</p></div>
  <div class="page-actions"><button type="button" data-boletos-refresh>Atualizar</button></div></header>
 <section class="card rev-pendentes" id="revPendentes" hidden aria-labelledby="revPendentesTitle"><div class="heading"><div><h2 id="revPendentesTitle">Precisam da sua ação</h2>
  <p>O atendente precisa que você confira ou corrija estes pedidos. Depois da sua resposta, o pedido volta para o atendimento.</p></div></div><div id="revPendentesList" class="rev-list"></div></section>
 <section class="card boleto-novo"><h2>Novo pedido de boleto</h2>
  <form id="boletoDiretoForm" novalidate>
   <fieldset class="consultation-options"><legend>Banco</legend><div class="consultation-options-grid">
    <label><input type="radio" name="boletoBanco" value="digimais" checked><span><strong>Digi+</strong><small>O Digi+ envia o boleto ao e-mail do contrato do cliente</small></span></label>
    <label><input type="radio" name="boletoBanco" value="master"><span><strong>Master</strong><small>O atendente anexa o PDF do boleto aqui</small></span></label>
   </div></fieldset>
   <div class="boleto-novo-linha"><div><label class="field" for="boletoDiretoCpf">CPF do cliente</label><input id="boletoDiretoCpf" inputmode="numeric" maxlength="14" placeholder="000.000.000-00" autocomplete="off" required></div>
    <button class="primary" type="submit">Preencher pedido</button></div>
   <p id="boletoDiretoStatus" role="status" class="muted"></p>
  </form></section>
 <section class="card"><div class="heading"><div><h2>Pedidos de boleto</h2><p>Todos os pedidos de boleto (diretos e depois do saldo), do mais recente para o mais antigo.</p></div></div>
  <div class="table-wrap"><table class="boletos-table"><thead><tr><th>Data</th><th>Cliente</th><th>Banco e produto</th><th>Situação</th><th>Boleto</th><th>Ação</th></tr></thead><tbody id="boletosRows"></tbody></table></div></section>`;
 $('#settings')?.before(boletoPage);
 function renderBoletos(){
  const rows=pedidos.filter(p=>p.modulo==='boleto');
  renderPendentes();
  $('#boletosRows').innerHTML=rows.length?rows.map(p=>`<tr${revisao(p)==='espera'?' class="rev-row"':''}><td>${esc(new Date(p.created_at).toLocaleString('pt-BR'))}</td>
   <td><strong>${esc(p.nome)}</strong><span class="cell-sub">${esc(cpfText(p.cpf))}${p.convenio?' · '+esc(p.convenio):''}</span></td>
   <td>${esc(bankName(p.provedor))}<span class="cell-sub">${esc(produtoNome(p.produto))} · ${p.dados?.direto?'pedido direto':'depois do saldo'}</span></td>
   <td>${pill(p)}${revTag(p)}</td><td>${resultCell(p)}</td>
   <td>${revisao(p)==='espera'?`<button type="button" class="primary" data-revisao-open="${esc(p.id)}">Revisar</button>`:''}${p.status==='aguardando'?`<button type="button" data-pedido-cancel="${esc(p.id)}">Cancelar</button>`:''}</td></tr>`).join('')
   :'<tr><td colspan="6" class="muted">Nenhum pedido de boleto ainda. Use o formulário acima para pedir o primeiro.</td></tr>';
 }
 const revTag=p=>revisao(p)==='espera'?`<span class="rev-tag rev-espera">Precisa da sua ação</span>`:revisao(p)==='respondida'?`<span class="rev-tag rev-respondida">Revisão enviada</span>`:'';
 // Pedidos (boleto e saldo Master) esperando a ação do usuário, no topo da página.
 function renderPendentes(){
  const box=$('#revPendentes'),list=pedidos.filter(p=>revisao(p)==='espera');
  box.hidden=!list.length;
  $('#revPendentesList').innerHTML=list.map(p=>`<article class="rev-item"><div><span class="rev-tag rev-espera">${esc(motivoNome(p))}</span>
   <h3>${esc(p.nome)} <small>${esc(kind(p))} · ${esc(cpfText(p.cpf))}</small></h3>${p.revisao_detalhe?`<p>${esc(p.revisao_detalhe)}</p>`:''}
   <small class="muted">Pedido pelo atendente em ${esc(day(p.revisao_pedida_em))}</small></div>
   <button type="button" class="primary" data-revisao-open="${esc(p.id)}">Revisar</button></article>`).join('');
  const n=pedidos.filter(p=>p.modulo==='boleto'&&revisao(p)==='espera').length,b=boletoNav.querySelector('.nav-badge');
  b.hidden=!n;b.textContent=n>99?'99+':String(n);
  boletoNav.setAttribute('aria-label',n?`Solicitação de boleto, ${n} pedido(s) precisam da sua ação`:'Solicitação de boleto');
 }
 $('#boletoDiretoCpf').addEventListener('input',e=>{const d=e.target.value.replace(/\D/g,'').slice(0,11);
  e.target.value=d.replace(/^(\d{3})(\d)/,'$1.$2').replace(/^(\d{3})\.(\d{3})(\d)/,'$1.$2.$3').replace(/\.(\d{3})(\d{1,2})$/,'.$1-$2');});
 $('#boletoDiretoForm').onsubmit=e=>{
  e.preventDefault();
  const cpf=$('#boletoDiretoCpf').value.replace(/\D/g,''),banco=boletoPage.querySelector('[name="boletoBanco"]:checked')?.value;
  if(!/^\d{11}$/.test(cpf)){$('#boletoDiretoStatus').textContent='Informe o CPF com 11 números.';$('#boletoDiretoCpf').focus();return;}
  if(!can('boleto.solicitar')){$('#boletoDiretoStatus').textContent='Solicitação de boleto não liberada para este usuário.';return;}
  $('#boletoDiretoStatus').textContent='';
  const conhecido=pedidos.find(p=>p.cpf===cpf&&p.nome);
  boletoDialog({direto:true,banco,cpf,nome:conhecido?.nome||'',convenio:conhecido?.convenio||'',telefone:conhecido?.telefone||'',
   onDone:()=>{$('#boletoDiretoCpf').value='';}});
 };
 boletoPage.addEventListener('click',e=>{if(e.target.closest('[data-boletos-refresh]'))loadPedidos(true);});

 // ---------- Revisão pedida pelo atendente: o usuário corrige e responde ----------
 // Campos que cada motivo deixa corrigir (os mesmos do formulário do boleto).
 // Na revisão o usuário pode alterar qualquer dado da proposta (menos o CPF). Os campos do motivo vêm primeiro.
 const campoDef={
  produto:['Produto','select'],nome:['Nome completo','maxlength="160"'],convenio:['Convênio','maxlength="120"'],data_nascimento:['Data de nascimento','type="date"'],
  telefone:['Telefone','inputmode="tel" maxlength="20"'],email:['E-mail usado no contrato','type="email" maxlength="160"'],
  valor_parcela:['Valor da parcela do cartão (R$)','inputmode="decimal"'],cep:['CEP','inputmode="numeric" maxlength="9"'],
  logradouro:['Rua / avenida','maxlength="160"'],numero:['Número','maxlength="20"'],complemento:['Complemento <small>(se houver)</small>','maxlength="80"'],
  bairro:['Bairro','maxlength="160"'],cidade:['Cidade','maxlength="160"'],uf:['Estado (UF)','maxlength="2"'],protocolo:['Número do protocolo do 0800 Master','maxlength="40"']};
 const camposRevisao={email:['email'],endereco:['cep','logradouro','numero','complemento','bairro','cidade','uf'],contrato:['email','valor_parcela'],
  telefone:['telefone'],dados_cliente:['nome','convenio','data_nascimento'],protocolo:['protocolo']};
 const endereco=['cep','logradouro','numero','complemento','bairro','cidade','uf'];
 function camposProposta(p){
  const base=p.modulo==='saldo'?['nome','convenio','valor_parcela','telefone']
   :p.provedor==='digimais'?['produto','nome','convenio','data_nascimento','telefone','email','valor_parcela',...endereco]
   :['produto','nome','convenio','protocolo'];
  const extra=Object.keys(campoDef).filter(k=>!base.includes(k)&&valorAtual(p,k)!=='');
  return [...base,...extra].filter(k=>k!=='produto'||p.modulo==='boleto');
 }
 function valorAtual(p,k){
  const v=k==='produto'?p.produto:k in (p.dados||{})?p.dados[k]:k==='telefone'?p.telefone:k==='nome'?p.nome:k==='convenio'?p.convenio:k==='valor_parcela'?p.valor_parcela:'';
  if(v==null)return '';
  if(k==='cep')return String(v).replace(/^(\d{5})(\d{3})$/,'$1-$2');
  if(k==='telefone')return phone(v);
  if(k==='valor_parcela')return moneyInput(v);
  return String(v);
 }
 // Obrigatório: os campos do motivo e os que já têm valor (não podem ficar vazios). Complemento nunca.
 function campoHtml(p,k,foco){
  const [label,attrs]=campoDef[k],v=valorAtual(p,k),req=k!=='complemento'&&(foco||v!=='')?' required':'';
  if(attrs==='select')return `<div class="boleto-field"><label class="field" for="rev_${k}">${label}</label><select id="rev_${k}" name="${k}"${req}>
   ${v?'':'<option value="">Escolha</option>'}${['cartao_consignado','cartao_beneficio'].map(o=>`<option value="${o}"${o===v?' selected':''}>${esc(produtoNome(o))}</option>`).join('')}</select></div>`;
  return `<div class="boleto-field"><label class="field" for="rev_${k}">${label}</label><input id="rev_${k}" name="${k}" value="${esc(v)}" ${attrs}${req}></div>`;
 }
 function revisaoDialog(p){
  const todos=camposProposta(p),foco=(camposRevisao[p.revisao_motivo]||[]).filter(k=>campoDef[k]);
  for(const k of foco)if(!todos.includes(k))todos.push(k);
  const outros=todos.filter(k=>!foco.includes(k)),campos=[...foco,...outros];
  const bloco=(titulo,lista,cls='')=>lista.length?`<fieldset class="boleto-bloco ${cls}"><legend>${titulo}</legend><div class="boleto-grid">${lista.map(k=>campoHtml(p,k,foco.includes(k))).join('')}</div></fieldset>`:'';
  const dialog=document.createElement('dialog');dialog.className='boleto-dialog rev-dialog';dialog.setAttribute('aria-labelledby','revDialogTitle');
  dialog.innerHTML=`<form method="dialog" novalidate><h2 id="revDialogTitle">Revisar pedido · ${esc(p.nome)}</h2>
   <p class="muted">${esc(kind(p))} · ${esc(cpfText(p.cpf))}</p>
   <div class="rev-pedido"><span class="rev-tag rev-espera">${esc(motivoNome(p))}</span>
    <p>${esc(p.revisao_detalhe||'O atendente pediu que você confira este pedido.')}</p></div>
   ${bloco('Corrija os dados',foco,'rev-foco')}
   ${bloco(foco.length?'Outros dados da proposta':'Dados da proposta',outros)}
   <p class="muted rev-dica">Você pode alterar qualquer dado da proposta. Só o que mudar é enviado ao atendente.</p>
   <label class="field" for="revResposta">Mensagem para o atendente <small>(opcional)</small></label>
   <textarea id="revResposta" maxlength="1000" rows="3" placeholder="Ex.: corrigi o número da casa."></textarea>
   <p class="boleto-status" role="status"></p>
   <div class="actions"><button type="submit" value="cancel">Depois</button><button type="button" class="primary" data-rev-send>Enviar ao atendente</button></div></form>`;
  document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove());
  const status=dialog.querySelector('.boleto-status'),send=dialog.querySelector('[data-rev-send]');
  send.onclick=async()=>{
   const dados={};
   for(const k of campos){
    const input=dialog.querySelector(`[name="${k}"]`),v=input.value.trim();
    if(!v&&input.required){status.textContent='Preencha: '+campoDef[k][0].replace(/<[^>]+>/g,'').trim()+'.';input.focus();return;}
    if(v!==valorAtual(p,k)&&(v||k==='complemento'))dados[k]=v;
   }
   const resposta=dialog.querySelector('#revResposta').value.trim();
   if(!resposta&&!Object.keys(dados).length){status.textContent='Altere algum dado ou escreva uma mensagem ao atendente.';dialog.querySelector('input,select,textarea').focus();return;}
   send.disabled=true;status.textContent='Enviando…';
   try{
    await rpc('pedido_revisao_responder',{p_id:p.id,p_resposta:resposta||null,p_dados:dados});
    dialog.close();toast('Revisão enviada. O pedido voltou para o atendimento.');
    hideNotice();await loadPedidos(true);checkRevisoes(true);
   }catch(error){status.textContent=error.message||'Não foi possível enviar.';send.disabled=false;}
  };
  if(typeof dialog.showModal==='function')dialog.showModal();else dialog.open=true;
  dialog.querySelector('.rev-foco input,.rev-foco select,input,select,textarea')?.focus();
 }
 async function abrirRevisao(id){
  let p=pedidos.find(x=>x.id===id);
  if(!p){await loadPedidos(true);p=pedidos.find(x=>x.id===id);}
  if(!p)return toast('Pedido não encontrado.');
  if(revisao(p)!=='espera')return toast('Este pedido não está mais esperando uma revisão sua.');
  revisaoDialog(p);
 }
 document.addEventListener('click',e=>{const b=e.target.closest?.('[data-revisao-open]');if(b){e.preventDefault();abrirRevisao(b.dataset.revisaoOpen);}});

 // Aviso ao entrar: desce do topo, fica alguns segundos e some. Reaparece só quando chega uma revisão nova.
 const notice=document.createElement('div');notice.className='rev-notice';notice.setAttribute('role','status');notice.setAttribute('aria-live','polite');notice.hidden=true;
 document.body.append(notice);
 let noticeTimer=0,avisados=new Set(),revEpoch=-1,checking=false;
 function hideNotice(){clearTimeout(noticeTimer);notice.classList.remove('is-in');noticeTimer=setTimeout(()=>{notice.hidden=true;},400);}
 function showNotice(list){
  clearTimeout(noticeTimer);
  const first=list[0],n=list.length;
  notice.innerHTML=`<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M12 3 2 20h20z"/><path d="M12 10v4M12 17v.01"/></svg>
   <div><strong>${n===1?'Um pedido precisa da sua ação':n+' pedidos precisam da sua ação'}</strong>
   <span>${esc(first.nome)} · ${esc(motivos[first.motivo]||first.motivo)}${n>1?` e mais ${n-1}`:''}</span></div>
   <button type="button" class="primary" data-notice-go>${n===1?'Revisar':'Ver pedidos'}</button><button type="button" class="rev-notice-close" data-notice-close aria-label="Fechar aviso">×</button>`;
  notice.hidden=false;void notice.offsetWidth;notice.classList.add('is-in');
  noticeTimer=setTimeout(hideNotice,9000);
  notice.dataset.first=first.id;notice.dataset.count=String(n);
 }
 notice.addEventListener('mouseenter',()=>clearTimeout(noticeTimer));
 notice.addEventListener('mouseleave',()=>{if(!notice.hidden)noticeTimer=setTimeout(hideNotice,4000);});
 notice.addEventListener('click',e=>{
  if(e.target.closest('[data-notice-close]'))return hideNotice();
  if(!e.target.closest('[data-notice-go]'))return;
  hideNotice();
  if(notice.dataset.count==='1'||boletoNav.hidden)abrirRevisao(notice.dataset.first);else navigate('boletos');
 });
 // Pergunta ao banco quais pedidos esperam o usuário; avisa só dos que ainda não foram avisados nesta sessão.
 async function checkRevisoes(quiet){
  if(!authenticated||checking||isAdmin()&&!access()?.tenant)return;
  if(revEpoch!==authEpoch){avisados=new Set();revEpoch=authEpoch;}
  checking=true;const at=authEpoch;
  try{
   const list=await rpc('pedidos_revisao_pendentes');
   if(at!==authEpoch||!Array.isArray(list))return;
   const novos=list.filter(x=>!avisados.has(x.id));
   for(const x of list)avisados.add(x.id);
   if(novos.length&&!quiet){showNotice(list);if(!loaded||currentPage==='boletos')loadPedidos(true);}
  }catch{}finally{checking=false;}
 }
 window.checkRevisoes=checkRevisoes;
 window.mostrarAvisoRevisao=showNotice;

 // ---------- Atendimento (equipe ApoiarCred) ----------
 const nav=document.querySelector('aside nav');
 const navButton=document.createElement('button');navButton.type='button';navButton.dataset.page='atendimento';
 navButton.title='Atendimento';navButton.setAttribute('aria-label','Atendimento');navButton.hidden=true;
 navButton.innerHTML='<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M4 13a8 8 0 0 1 16 0M4 13v4a2 2 0 0 0 2 2h1v-6H4zM20 13v4a2 2 0 0 1-2 2h-1v-6h3z"/></svg><span>Atendimento</span><b class="nav-badge" hidden></b>';
 navButton.onclick=()=>navigate('atendimento');
 const settingsButton=nav?.querySelector('button[data-page="settings"]');
 if(settingsButton)settingsButton.before(navButton);else nav?.append(navButton);
 const badge=navButton.querySelector('.nav-badge');

 const page=document.createElement('section');page.id='atendimento';page.className='hide';page.setAttribute('aria-labelledby','atendimentoTitle');
 page.innerHTML=`<header class="page-head"><div><h1 id="atendimentoTitle">Atendimento</h1><p>Pedidos de saldo no Master e de boleto. Assuma o mais antigo da fila, resolva no banco e lance o resultado.</p></div>
 <div class="page-actions"><button type="button" data-at-refresh>Atualizar</button></div></header>
 <div id="atResumo" class="at-resumo" aria-label="Resumo do atendimento"></div>
 <div class="at-toolbar"><div class="segmented" role="group" aria-label="Tipo de pedido"><button type="button" data-at-tipo="" aria-pressed="true">Todos</button><button type="button" data-at-tipo="saldo" aria-pressed="false">Saldo</button><button type="button" data-at-tipo="boleto" aria-pressed="false">Boleto</button></div>
  <div id="atBancos" class="segmented" role="group" aria-label="Banco"></div>
  <input id="atBusca" type="search" placeholder="Buscar cliente, CPF ou promotora" aria-label="Buscar pedido" autocomplete="off"></div>
 <div id="atSelecao" class="at-selecao" aria-live="polite"></div>
 <p id="atendimentoStatus" class="muted" role="status"></p>
 <div id="atendimentoBoard" class="at-board"></div>`;
 $('#settings')?.before(page);
 // Detalhe do pedido: abre por cima do quadro, com os dados para o banco e a resposta.
 const drawer=document.createElement('dialog');drawer.className='at-drawer';drawer.setAttribute('aria-labelledby','atDrawerTitle');
 document.body.append(drawer);
 let abertos=[],respondidos=[],fila=[],busyAt=false,filaLoaded=false,tipo='',banco='',busca='',maisRespondidos=false,drawerId=null;
 const selecionados=new Set();
 const finals={saldo:['concluida','saldo_indisponivel','nao_cliente','ja_vendeu','inadimplencia_administrativa','inadimplencia_juridica','erro'],
  boleto:['emitido','recusado','erro']};
 function waited(v){const m=Math.max(0,Math.round((Date.now()-new Date(v))/60000));return m<60?m+' min':m<1440?Math.floor(m/60)+' h '+(m%60)+' min':Math.floor(m/1440)+' dia(s)';}
 function answerForm(p){
  const opts=finals[p.modulo].map(c=>`<option value="${c}">${esc(state({...p,status:c})[0])}</option>`).join('');
  const valorVenc=`<div class="three"><div><label class="field">Valor do boleto (R$) <small>(opcional)</small><input name="valor" inputmode="decimal" value="${p.saldo_referencia==null?'':esc(Number(p.saldo_referencia).toFixed(2).replace('.',','))}"></label></div>
    <div><label class="field">Vencimento <small>(opcional)</small><input name="vencimento" type="date"></label></div></div>`;
  const fields=p.modulo==='saldo'
   ?`<div class="three"><div><label class="field">Saldo devedor (R$)<input name="saldo_liquidacao" inputmode="decimal" placeholder="0,00"></label></div>
    <div><label class="field">Valor da parcela (R$)<input name="valor_parcela" inputmode="decimal" value="${p.valor_parcela==null?'':esc(Number(p.valor_parcela).toFixed(2).replace('.',','))}"></label></div>
    <div><label class="field">Total de parcelas<input name="total_parcelas" inputmode="numeric" maxlength="3"></label></div></div>
    ${p.provedor==='master'?`<div class="atendimento-caixas">${[['fatura_enquadrada','Fatura enquadrada'],['saldo_credor','Saldo credor']].map(([k,l])=>
     `<fieldset><legend>${l} <small>(obrigatório com saldo encontrado)</small></legend><label><input type="radio" name="${k}" value="sim"> Sim</label><label><input type="radio" name="${k}" value="nao"> Não</label></fieldset>`).join('')}</div>`:''}`
   :p.provedor==='master'
    ?`<div class="boleto-field"><label class="field" for="pdf-${esc(p.id)}">PDF do boleto <small>(obrigatório para emitido · até 20 PDFs de 20 MB, soltos ou em ZIP)</small></label>
     <input id="pdf-${esc(p.id)}" type="file" name="arquivos" accept="application/pdf,.pdf,application/zip,.zip" multiple></div>${valorVenc}`
    :`<p class="boleto-aviso boleto-entrega">O Digi+ envia o boleto para o e-mail do contrato: <strong>${esc(p.dados?.email||'—')}</strong>. Emita no Digi+ e responda "Enviado ao e-mail".</p>${valorVenc}`;
  return `<form class="atendimento-resposta" data-at-answer="${esc(p.id)}"><label class="field">Resultado<select name="status">${opts}</select></label>${fields}
   <label class="field">Mensagem para quem pediu <small>(opcional)</small><textarea name="resposta" maxlength="1000" rows="2"></textarea></label>
   <div class="actions"><button type="submit" class="primary">Enviar resposta</button><span class="muted" role="status"></span></div></form>`;
 }
 // Dados do pedido de boleto para o atendente emitir no banco.
 function dadosBoleto(p){
  const d=p.dados||{},item=(t,v)=>v==null||v===''?'':`<div><dt>${t}</dt><dd>${esc(v)}</dd></div>`;
  if(p.modulo!=='boleto')return '';
  if(p.provedor==='master')return item('Fatura enquadrada',typeof d.fatura_enquadrada==='boolean'?simNao(d.fatura_enquadrada):'')
   +item('Saldo credor',typeof d.saldo_credor==='boolean'?simNao(d.saldo_credor):'')+item('Protocolo 0800 Master',d.protocolo);
  const end=[d.logradouro,d.numero,d.complemento,d.bairro].filter(Boolean).join(', ')+(d.cidade?' · '+d.cidade+'/'+(d.uf||''):'');
  return item('Nascimento',d.data_nascimento?dateOnly(d.data_nascimento):'')+item('E-mail do contrato (recebe o boleto)',d.email)
   +item('Endereço do contrato',end.trim())+item('CEP',d.cep?String(d.cep).replace(/^(\d{5})(\d{3})$/,'$1-$2'):'');
 }
 const espera=v=>{const m=(Date.now()-new Date(v))/60000;return m<30?'neu':m<120?'warn':'err';};
 const columns=[
  {id:'fila',titulo:'Na fila',dica:'O mais antigo primeiro',test:p=>p.status==='aguardando'},
  {id:'andamento',titulo:'Em atendimento',dica:'Assumidos pela equipe',test:p=>open(p)&&p.status!=='aguardando'},
  {id:'respondidos',titulo:'Respondidos',dica:'Últimos 30 dias',test:p=>!open(p)}];
 function chave(p){
  if(p.modulo==='saldo')return [p.convenio,p.valor_parcela!=null?'Parcela '+money(p.valor_parcela):''].filter(Boolean).join(' · ');
  return [p.saldo_referencia!=null?'Saldo '+money(p.saldo_referencia):'',p.produto?produtoNome(p.produto):''].filter(Boolean).join(' · ');
 }
 function card(p,col,i){
  const wait=open(p)?`<span class="at-espera ${espera(p.created_at)}" title="Recebido em ${esc(day(p.created_at))}"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>${esc(waited(p.created_at))}</span>`:pill(p);
  const acao=col==='fila'?`<button type="button"${i===0?' class="primary"':''} data-at-take="${esc(p.id)}">Assumir</button>`
   :col==='andamento'?`<button type="button" class="primary" data-at-open="${esc(p.id)}">Responder</button>`
   :`<button type="button" data-at-open="${esc(p.id)}">Ver</button>`;
  return `<article class="at-card atendimento-item at-${esc(p.modulo)}${col==='fila'&&i===0?' is-next':''}${selecionados.has(p.id)?' is-selected':''}" data-at-item="${esc(p.id)}" data-at-col="${col}" draggable="true" title="${col==='respondidos'?'Arraste para Na fila para tentar de novo':'Arraste para mudar de coluna'}">
   <div class="at-card-top"><label class="at-sel"><input type="checkbox" data-at-sel="${esc(p.id)}"${selecionados.has(p.id)?' checked':''} aria-label="Selecionar ${esc(p.nome)}"><span class="at-tag">${esc(kind(p))}</span></label>${wait}</div>
   ${atRevTag(p)}
   ${col==='fila'&&i===0?'<span class="at-next">Próximo da fila</span>':''}
   <h3><button type="button" class="at-card-link" data-at-open="${esc(p.id)}">${esc(p.nome)}</button></h3>
   <p class="at-cpf">${esc(cpfText(p.cpf))}</p>
   ${chave(p)?`<p class="at-chave">${esc(chave(p))}</p>`:''}
   <div class="at-card-foot"><span class="at-meta">${esc(p.empresa||'—')}${p.atendente&&col!=='fila'?' · '+esc(p.atendente):''}</span>${acao}</div>
  </article>`;
 }
 function atRevTag(p){
  const st=revisao(p);if(!st)return '';
  return st==='espera'?`<span class="rev-tag rev-espera" title="${esc(p.revisao_detalhe||'')}">Aguardando o usuário · ${esc(motivoNome(p))}</span>`
   :`<span class="rev-tag rev-respondida">Usuário respondeu</span>`;
 }
 // Bloco de revisão no detalhe do pedido: pedir ao usuário, ver a resposta ou retirar o pedido.
 function revisaoBloco(p){
  if(!open(p)||p.status==='aguardando')return '';
  const st=revisao(p);
  const form=(titulo,aberto)=>`<details class="at-revisao"${aberto?' open':''}><summary>${titulo}</summary>
   <form data-at-revisao="${esc(p.id)}"><label class="field">O que precisa ser revisto<select name="motivo" required><option value="">Escolha</option>
    ${Object.entries(motivos).map(([k,v])=>`<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
    <label class="field">Explique para o usuário <small>(aparece no aviso dele)</small><textarea name="detalhe" maxlength="500" rows="2" placeholder="Ex.: o CEP não bate com a rua. Confira o endereço do contrato."></textarea></label>
    <div class="actions"><button type="submit">Enviar ao usuário</button><span class="muted" role="status"></span></div></form></details>`;
  if(st==='espera')return `<section class="at-revisao-box espera"><h3>Aguardando o usuário · ${esc(motivoNome(p))}</h3>
   ${p.revisao_detalhe?`<p>${esc(p.revisao_detalhe)}</p>`:''}<small>Pedido em ${esc(day(p.revisao_pedida_em))}. O usuário é avisado ao entrar no sistema.</small>
   <div class="actions"><button type="button" data-at-revisao-retirar="${esc(p.id)}">Retirar o pedido de revisão</button></div></section>`;
  if(st==='respondida')return `<section class="at-revisao-box respondida"><h3>Usuário respondeu · ${esc(motivoNome(p))}</h3>
   ${p.revisao_resposta?`<p>“${esc(p.revisao_resposta)}”</p>`:''}<small>Respondido em ${esc(day(p.revisao_respondida_em))}. Os dados acima já estão corrigidos.</small></section>${form('Pedir outra revisão',false)}`;
  return form('Precisa de algo do usuário? Pedir revisão',false);
 }
 function visiveis(rows){
  const q=busca.trim().toLowerCase(),d=q.replace(/\D/g,'');
  return rows.filter(p=>(!tipo||p.modulo===tipo)&&(!banco||p.provedor===banco)&&(!q||[p.nome,p.empresa,p.solicitante].some(v=>String(v||'').toLowerCase().includes(q))||(d.length>=3&&String(p.cpf||'').includes(d))));
 }
 function renderResumo(){
  const naFila=abertos.filter(p=>p.status==='aguardando'),andamento=abertos.filter(p=>p.status!=='aguardando');
  const antigo=naFila.reduce((a,p)=>!a||p.created_at<a.created_at?p:a,null);
  const hoje=new Date().toDateString(),feitos=respondidos.filter(p=>p.respondido_em&&new Date(p.respondido_em).toDateString()===hoje).length;
  $('#atResumo').innerHTML=[
   ['Na fila',naFila.length,naFila.length?`${naFila.filter(p=>p.modulo==='saldo').length} saldo · ${naFila.filter(p=>p.modulo==='boleto').length} boleto`:'Nenhum esperando',''],
   ['Espera mais longa',antigo?waited(antigo.created_at):'—',antigo?esc(antigo.nome):'Fila vazia',antigo?espera(antigo.created_at):''],
   ['Em atendimento',andamento.length,andamento.length?`${andamento.filter(p=>revisao(p)==='espera').length} aguardando o usuário · ${andamento.filter(p=>revisao(p)==='respondida').length} respondidos por ele`:'Ninguém em atendimento',''],
   ['Respondidos hoje',feitos,`${respondidos.length} nos últimos 30 dias`,'']
  ].map(([t,v,s,tone])=>`<div class="at-kpi${tone?' '+tone:''}"><span>${t}</span><strong>${esc(v)}</strong><small>${s}</small></div>`).join('');
 }
 function renderFila(){
  fila=[...abertos,...respondidos];
  renderResumo();renderBancos();
  const ids=new Set(fila.map(p=>p.id));for(const id of [...selecionados])if(!ids.has(id))selecionados.delete(id);
  $('#atendimentoBoard').innerHTML=columns.map(c=>{
   let rows=visiveis(fila.filter(c.test));
   if(c.id==='respondidos')rows.sort((a,b)=>String(b.respondido_em).localeCompare(String(a.respondido_em)));
   else rows.sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at)));
   const total=rows.length,limite=c.id==='respondidos'&&!maisRespondidos?20:Infinity;rows=rows.slice(0,limite);
   const vazio={fila:'Nenhum pedido esperando. Os novos aparecem aqui.',andamento:'Nenhum pedido em atendimento.',respondidos:'Nenhum pedido respondido nos últimos 30 dias.'}[c.id];
   return `<section class="at-col at-col-${c.id}" data-at-drop="${c.id}" aria-labelledby="atCol-${c.id}">
    <header class="at-col-head"><h2 id="atCol-${c.id}">${c.titulo} <b>${total}</b></h2><small>${c.dica}</small>
    ${total?`<label class="at-sel at-sel-col"><input type="checkbox" data-at-sel-col="${c.id}"> Selecionar todos (${total})</label>`:''}</header>
    <div class="at-col-body">${rows.map((p,i)=>card(p,c.id,i)).join('')||`<p class="at-vazio">${busca||tipo?'Nada com esse filtro.':vazio}</p>`}
    ${total>rows.length?`<button type="button" class="at-mais" data-at-mais>Mostrar mais ${total-rows.length}</button>`:''}</div></section>`;
  }).join('');
  syncSelecao();
  if(drawer.open&&drawerId)renderDrawer(drawerId,true);
 }
 // Filtro por banco: os bancos que aparecem nos pedidos.
 function renderBancos(){
  const box=$('#atBancos'),lista=[...new Set(fila.map(p=>p.provedor).filter(Boolean))].sort((a,b)=>bankName(a).localeCompare(bankName(b)));
  if(banco&&!lista.includes(banco))banco='';
  box.hidden=lista.length<2;
  box.innerHTML=[['','Todos os bancos'],...lista.map(b=>[b,bankName(b)])].map(([v,l])=>`<button type="button" data-at-banco="${esc(v)}" aria-pressed="${banco===v}">${esc(l)}</button>`).join('');
 }
 // Seleção para baixar em Excel: cards marcados ou, sem marcação, todos os filtrados.
 const colunaDe=p=>columns.find(c=>c.test(p));
 const filtrados=()=>visiveis(fila);
 function paraBaixar(){const f=filtrados();return selecionados.size?f.filter(p=>selecionados.has(p.id)):f;}
 function syncSelecao(){
  for(const c of columns){
   const box=page.querySelector(`[data-at-sel-col="${c.id}"]`);if(!box)continue;
   const rows=visiveis(fila.filter(c.test)),n=rows.filter(p=>selecionados.has(p.id)).length;
   box.checked=n>0&&n===rows.length;box.indeterminate=n>0&&n<rows.length;
  }
  if(movendo)return;
  const n=paraBaixar().length,sel=selecionados.size>0;
  const assumir=sel?movaveis('andamento').length:0,devolver=sel?movaveis('fila').length:0;
  $('#atSelecao').innerHTML=`<span>${sel?`<strong>${n}</strong> selecionado(s)`:`Marque os pedidos para mover ou baixar, ou baixe os <strong>${n}</strong> do filtro atual`}</span>
   ${assumir?`<button type="button" class="primary" data-at-mover="andamento">Assumir ${assumir} da fila →</button>`:''}
   ${devolver?`<button type="button" data-at-mover="fila">← Devolver ${devolver} à fila</button>`:''}
   <button type="button"${sel?'':' class="primary"'} data-at-excel${n?'':' disabled'}>↓ Baixar Excel${sel?' da seleção':''}</button>${sel?'<button type="button" data-at-sel-limpar>Limpar seleção</button>':''}`;
 }
 // Mover em massa: os selecionados que podem ir para a coluna de destino (Na fila → Em atendimento assume;
 // Em atendimento ou Respondidos → Na fila devolve). Cinco de cada vez; os que falham ficam selecionados.
 let movendo=false;
 const movaveis=para=>paraBaixar().filter(p=>selecionados.has(p.id)&&destinoOk(colunaDe(p)?.id,para)&&para!=='respondidos');
 async function moverEmMassa(para){
  const lista=movaveis(para);if(!lista.length||movendo)return;
  movendo=true;const box=$('#atSelecao'),acao=para==='fila'?'Devolvendo':'Assumindo',falhas=[];let feitos=0;
  box.querySelectorAll('button').forEach(b=>b.disabled=true);
  const info=box.querySelector('span');
  for(let i=0;i<lista.length;i+=5){
   info.textContent=`${acao} ${Math.min(i+5,lista.length)} de ${lista.length}…`;
   const res=await Promise.allSettled(lista.slice(i,i+5).map(p=>rpc(para==='fila'?'atendimento_devolver':'atendimento_assumir',{p_id:p.id})));
   res.forEach((x,j)=>{if(x.status==='fulfilled'){feitos++;selecionados.delete(lista[i+j].id);}else falhas.push(x.reason?.message||'erro');});
  }
  movendo=false;await loadFila();renderFila();
  const verbo=para==='fila'?'devolvido(s) à fila':'assumido(s)';
  const msg=falhas.length?`${feitos} pedido(s) ${verbo}. ${falhas.length} não deu(eram) certo: ${falhas[0]}`:`${feitos} pedido(s) ${verbo}.`;
  toast(msg);if(falhas.length)$('#atendimentoStatus').textContent=msg;
 }
 function baixarExcel(){
  const rows=paraBaixar();if(!rows.length)return;
  const cpf=v=>{const d=String(v||'').replace(/\D/g,'').padStart(11,'0');return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/,'$1.$2.$3-$4');};
  const aoa=[['Tipo de demanda','Banco','Situação','Nome completo','CPF','Convênio','Valor da parcela','Promotora','Recebido em','Resultado'],
   ...rows.map(p=>[p.modulo==='boleto'?'Boleto':'Saldo',bankName(p.provedor),colunaDe(p)?.titulo||'',p.nome||'',cpf(p.cpf),p.convenio||'',
    p.valor_parcela!=null?Number(p.valor_parcela):'',p.empresa||'',p.created_at?day(p.created_at):'',open(p)?'':state(p)[0]])];
  const hoje=new Date().toISOString().slice(0,10),nome='atendimento-'+hoje;
  if(typeof XLSX!=='undefined'){
   const ws=XLSX.utils.aoa_to_sheet(aoa);ws['!cols']=[12,10,15,34,16,30,14,24,18,22].map(w=>({wch:w}));
   const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'Pedidos');XLSX.writeFile(wb,nome+'.xlsx');
  }else{
   const csv=aoa.map(l=>l.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(';')).join('\r\n');
   const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
   const a=document.createElement('a');a.href=url;a.download=nome+'.csv';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  toast(`Excel baixado com ${rows.length} pedido(s).`);
 }
 function detalhes(p){
  return `<dl class="atendimento-dados">
    <div><dt>Promotora</dt><dd>${esc(p.empresa||'—')}</dd></div><div><dt>Pedido por</dt><dd>${esc(p.solicitante||'—')}</dd></div>
    <div><dt>Recebido</dt><dd>${esc(day(p.created_at))}${open(p)?' · há '+esc(waited(p.created_at)):''}</dd></div>
    ${p.telefone?`<div><dt>Telefone</dt><dd>${esc(phone(p.telefone))}</dd></div>`:''}
    ${p.convenio?`<div><dt>Convênio</dt><dd>${esc(p.convenio)}</dd></div>`:''}
    ${p.valor_parcela!=null?`<div><dt>${p.modulo==='boleto'&&p.provedor==='digimais'?'Parcela do cartão':'Parcela informada'}</dt><dd>${money(p.valor_parcela)}</dd></div>`:''}
    ${p.saldo_referencia!=null?`<div><dt>Saldo da consulta</dt><dd>${money(p.saldo_referencia)}</dd></div>`:''}
    ${p.produto?`<div><dt>Produto</dt><dd>${esc(produtoNome(p.produto))}</dd></div>`:''}
    ${dadosBoleto(p)}
    ${p.atendente?`<div><dt>Atendente</dt><dd>${esc(p.atendente)}</dd></div>`:''}
   </dl>`;
 }
 // Dados adicionais do cliente: além do que a promotora enviou, o atendente acrescenta o que o banco pedir.
 // A IA do boleto usa esses dados pelas variáveis {{nome_mae}}, {{email_2}}… (upgrade_atendimento_adicionais.sql).
 const EXTRAS=[['nome_mae','Nome da mãe','maxlength="160" autocomplete="off"'],['nome_pai','Nome do pai','maxlength="160" autocomplete="off"'],
  ['email_2','Segundo e-mail','type="email" maxlength="160" autocomplete="off"'],['telefone_2','Segundo telefone','inputmode="tel" maxlength="20" placeholder="(71) 99999-9999" autocomplete="off"'],
  ['endereco_2','Segundo endereço','maxlength="300" placeholder="Rua, número, bairro, cidade/UF e CEP" autocomplete="off"'],['informacoes_adicionais','Outras informações','']];
 const extras=p=>p.adicionais&&typeof p.adicionais==='object'?p.adicionais:{};
 const temExtras=p=>EXTRAS.some(([k])=>extras(p)[k]);
 const extraBotao=p=>`<button type="button" data-at-extra-toggle="${esc(p.id)}" aria-expanded="false">${temExtras(p)?'Editar dados adicionais':'Acrescentar dados do cliente'}</button>`;
 function extrasBloco(p){
  const d=extras(p),mostra=EXTRAS.filter(([k])=>d[k]);
  const lista=mostra.length?`<dl class="atendimento-dados at-extras-lista">${mostra.map(([k,l])=>`<div${k==='informacoes_adicionais'||k==='endereco_2'?' class="at-extras-largo"':''}><dt>${l}</dt><dd>${esc(k==='telefone_2'?phone(d[k]):d[k])}</dd></div>`).join('')}</dl>`:'';
  if(!open(p))return mostra.length?`<section class="at-extras"><h3>Dados adicionais</h3>${lista}</section>`:'';
  const form=`<form class="at-extras-form" data-at-adicionais="${esc(p.id)}" hidden>
   <p class="muted">O banco pediu algo além do padrão? Acrescente aqui. Os dados ficam no pedido e a IA do boleto também pode usá-los.</p>
   <div class="at-extras-grid">${EXTRAS.map(([k,l,a])=>k==='informacoes_adicionais'
    ?`<label class="field at-extras-largo">${l}<textarea name="${k}" maxlength="1000" rows="2">${esc(d[k]||'')}</textarea></label>`
    :`<label class="field${k==='endereco_2'?' at-extras-largo':''}">${l}<input name="${k}" ${a} value="${esc(k==='telefone_2'&&d[k]?phone(d[k]):d[k]||'')}"></label>`).join('')}</div>
   <div class="actions"><button type="submit" class="primary">Salvar dados adicionais</button><button type="button" data-at-extra-cancel>Cancelar</button><span class="muted" role="status"></span></div></form>`;
  // Na fila, o botão fica ao lado de "Assumir pedido"; em atendimento, aqui.
  return `<section class="at-extras">${mostra.length||p.status!=='aguardando'?`<div class="at-extras-head"><h3>Dados adicionais</h3>${p.status!=='aguardando'?extraBotao(p):''}</div>`:''}${lista}${form}</section>`;
 }
 function renderDrawer(id,refresh){
  const p=fila.find(x=>x.id===id);if(!p){if(drawer.open)closeDrawer();return;}
  // Não apaga o que o atendente está digitando numa atualização automática.
  if(refresh&&drawer.querySelector('form[data-at-adicionais]:not([hidden])')&&open(p))return;
  if(refresh&&(drawer.querySelector('form[data-at-answer]')||drawer.querySelector('details.at-revisao[open]'))&&open(p)&&p.status!=='aguardando')return;
  drawerId=id;
  drawer.innerHTML=`<header class="at-drawer-head"><div><span class="at-tag">${esc(kind(p))}</span><h2 id="atDrawerTitle">${esc(p.nome)}</h2><p class="at-cpf">${esc(cpfText(p.cpf))}</p></div>
   <div class="at-drawer-state">${pill(p)}<button type="button" class="at-close" data-at-close aria-label="Fechar">×</button></div></header>
   <div class="at-drawer-body">${detalhes(p)}
   ${p.observacao?`<p class="atendimento-obs"><b>Observação:</b> ${esc(p.observacao)}</p>`:''}
   ${extrasBloco(p)}
   ${revisaoBloco(p)}
   ${open(p)?(p.status==='aguardando'?`<div class="actions"><button type="button" class="primary" data-at-take="${esc(p.id)}">Assumir pedido</button>${extraBotao(p)}<span class="muted">Assuma para responder.</span></div>`:answerForm(p))
    :`<div class="atendimento-final">${resultCell(p)}</div>`}
   ${open(p)&&p.status!=='aguardando'?`<div class="actions at-devolver"><button type="button" data-at-devolver="${esc(p.id)}">Devolver à fila</button><span class="muted">Outro atendente pode assumir.</span></div>`:''}
   ${!open(p)?`<div class="actions at-devolver"><button type="button" data-at-devolver="${esc(p.id)}">Voltar para a fila</button><span class="muted">Para tentar de novo. A nova resposta substitui esta.</span></div>`:''}</div>`;
  if(!drawer.open){if(typeof drawer.showModal==='function')drawer.showModal();else drawer.open=true;}
 }
 function closeDrawer(){drawerId=null;if(drawer.open)drawer.close();}
 drawer.addEventListener('close',()=>{drawerId=null;});
 drawer.addEventListener('click',e=>{if(e.target===drawer)closeDrawer();});
 async function listar(abertosOnly){const data=await rpc('atendimento_listar',{p_abertos:abertosOnly});return Array.isArray(data)?data:[];}
 async function loadFila(){
  if(!podeAtender()||busyAt)return;
  busyAt=true;const at=authEpoch;
  try{
   const [a,r]=await Promise.all([listar(true),listar(false)]);
   if(at!==authEpoch)return;
   abertos=a;respondidos=r;filaLoaded=true;
   setBadge(abertos.filter(p=>p.status==='aguardando').length);
   $('#atendimentoStatus').textContent='';
   if(currentPage==='atendimento')renderFila();
  }catch(error){if(at===authEpoch)$('#atendimentoStatus').textContent=error.status===404?'Atualize o banco de dados para usar o atendimento.':(error.message||'Não foi possível carregar a fila.');}
  finally{busyAt=false;}
 }
 function setBadge(n){badge.hidden=!n;badge.textContent=n>99?'99+':String(n);navButton.setAttribute('aria-label',n?`Atendimento, ${n} pedido(s) esperando`:'Atendimento');}
 async function assumir(t){
  const id=t.dataset.atTake;t.disabled=true;
  try{await rpc('atendimento_assumir',{p_id:id});await loadFila();renderDrawer(id);drawer.querySelector('select[name="status"]')?.focus();}
  catch(error){$('#atendimentoStatus').textContent=error.message||'Não foi possível assumir o pedido.';t.disabled=false;}
 }
 page.addEventListener('click',async e=>{
  const t=e.target.closest('button');if(!t)return;
  if('atTipo' in t.dataset){tipo=t.dataset.atTipo;for(const b of page.querySelectorAll('[data-at-tipo]'))b.setAttribute('aria-pressed',String(b===t));renderFila();}
  else if('atBanco' in t.dataset){banco=t.dataset.atBanco;renderFila();}
  else if(t.matches('[data-at-excel]'))baixarExcel();
  else if(t.dataset.atMover)moverEmMassa(t.dataset.atMover);
  else if(t.matches('[data-at-sel-limpar]')){selecionados.clear();renderFila();}
  else if(t.matches('[data-at-refresh]'))loadFila();
  else if(t.matches('[data-at-mais]')){maisRespondidos=true;renderFila();}
  else if(t.dataset.atTake)assumir(t);
  else if(t.dataset.atOpen)renderDrawer(t.dataset.atOpen);
 });
 page.addEventListener('input',e=>{if(e.target.id==='atBusca'){busca=e.target.value;renderFila();}});
 page.addEventListener('change',e=>{
  const t=e.target;
  if(t.dataset?.atSel){if(t.checked)selecionados.add(t.dataset.atSel);else selecionados.delete(t.dataset.atSel);
   t.closest('.at-card')?.classList.toggle('is-selected',t.checked);syncSelecao();}
  else if(t.dataset?.atSelCol){const c=columns.find(x=>x.id===t.dataset.atSelCol);
   for(const p of visiveis(fila.filter(c.test)))t.checked?selecionados.add(p.id):selecionados.delete(p.id);renderFila();}
 });
 // Devolver à fila: o pedido em atendimento volta para "Na fila", sem atendente.
 async function devolver(id){
  const reaberto=!open(fila.find(x=>x.id===id)||{status:'aguardando'});
  try{await rpc('atendimento_devolver',{p_id:id});toast(reaberto?'Pedido voltou para a fila para tentar de novo.':'Pedido devolvido à fila.');await loadFila();if(drawerId===id)renderDrawer(id);}
  catch(error){const msg=error.message||'Não foi possível devolver o pedido.';await loadFila();$('#atendimentoStatus').textContent=msg;toast(msg);if(drawerId===id)renderDrawer(id);}
 }
 // Kanban: arrastar o card entre as colunas.
 // Na fila → Em atendimento: assume. Em atendimento → Na fila: devolve. Para Respondidos: abre a resposta.
 // Respondidos → Na fila: volta para tentar de novo (só para a fila).
 let arrastando=null;
 const destinoOk=(de,para)=>de&&para&&de!==para&&(de!=='respondidos'||para==='fila');
 const limparDrop=()=>page.querySelectorAll('.at-drop-alvo').forEach(x=>x.classList.remove('at-drop-alvo'));
 page.addEventListener('dragstart',e=>{
  const c=e.target.closest?.('[data-at-item][draggable="true"]');if(!c)return;
  arrastando={id:c.dataset.atItem,col:c.dataset.atCol};
  e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',arrastando.id);
  requestAnimationFrame(()=>{c.classList.add('is-dragging');page.classList.add('at-arrastando');
   page.querySelectorAll('[data-at-drop]').forEach(col=>col.classList.toggle('at-drop-ok',destinoOk(arrastando?.col,col.dataset.atDrop)));});
 });
 page.addEventListener('dragend',()=>{arrastando=null;limparDrop();page.classList.remove('at-arrastando');
  page.querySelectorAll('.is-dragging,.at-drop-ok').forEach(x=>x.classList.remove('is-dragging','at-drop-ok'));});
 page.addEventListener('dragover',e=>{
  const col=e.target.closest?.('[data-at-drop]');if(!col||!arrastando||!destinoOk(arrastando.col,col.dataset.atDrop))return;
  e.preventDefault();e.dataTransfer.dropEffect='move';
  if(!col.classList.contains('at-drop-alvo')){limparDrop();col.classList.add('at-drop-alvo');}
 });
 page.addEventListener('dragleave',e=>{const col=e.target.closest?.('[data-at-drop]');if(col&&!col.contains(e.relatedTarget))col.classList.remove('at-drop-alvo');});
 page.addEventListener('drop',async e=>{
  const col=e.target.closest?.('[data-at-drop]');if(!col||!arrastando)return;
  e.preventDefault();const {id,col:de}=arrastando,para=col.dataset.atDrop;limparDrop();
  if(!destinoOk(de,para))return;
  // Arrastou um card selecionado: move todos os selecionados que podem ir para lá.
  if(selecionados.has(id)&&movaveis(para).length>1)return moverEmMassa(para);
  await moverCard(id,de,para);
 });
 async function moverCard(id,de,para){
  const p=fila.find(x=>x.id===id);if(!p)return;
  if(para==='fila')return devolver(id);
  if(de==='fila'){
   try{await rpc('atendimento_assumir',{p_id:id});await loadFila();}
   catch(error){const msg=error.message||'Não foi possível assumir o pedido.';await loadFila();$('#atendimentoStatus').textContent=msg;toast(msg);return;}
  }
  if(para==='respondidos'){renderDrawer(id);drawer.querySelector('select[name="status"]')?.focus();}
 }
 window.atendimentoMover=moverCard;
 drawer.addEventListener('click',e=>{
  const t=e.target.closest('button');if(!t)return;
  if(t.matches('[data-at-close]'))closeDrawer();
  else if(t.dataset.atExtraToggle||t.matches('[data-at-extra-cancel]')){
   const f=drawer.querySelector('form[data-at-adicionais]');if(!f)return;
   f.hidden=t.matches('[data-at-extra-cancel]')?true:!f.hidden;
   drawer.querySelectorAll('[data-at-extra-toggle]').forEach(b=>b.setAttribute('aria-expanded',String(!f.hidden)));
   if(!f.hidden){f.querySelector('input,textarea')?.focus();f.scrollIntoView?.({block:'nearest'});}
   else if(t.matches('[data-at-extra-cancel]'))renderDrawer(drawerId);
  }
  else if(t.dataset.atTake)assumir(t);
  else if(t.dataset.atDevolver){t.disabled=true;devolver(t.dataset.atDevolver);}
  else if(t.dataset.atRevisaoRetirar){
   t.disabled=true;
   rpc('atendimento_pedir_revisao',{p_id:t.dataset.atRevisaoRetirar,p_motivo:null}).then(()=>{toast('Pedido de revisão retirado.');return loadFila();})
    .then(()=>renderDrawer(t.dataset.atRevisaoRetirar)).catch(error=>{$('#atendimentoStatus').textContent=error.message;t.disabled=false;});
  }
 });
 drawer.addEventListener('submit',async e=>{
  const ex=e.target.closest('[data-at-adicionais]');
  if(ex){
   e.preventDefault();
   const data=Object.fromEntries(new FormData(ex)),status=ex.querySelector('[role="status"]'),button=ex.querySelector('button[type="submit"]');
   const dados=Object.fromEntries(EXTRAS.map(([k])=>[k,String(data[k]||'').trim()||null]));
   if(dados.email_2&&!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(dados.email_2)){status.textContent='Confira o segundo e-mail.';ex.querySelector('[name="email_2"]').focus();return;}
   if(dados.telefone_2&&!/^\d{10,13}$/.test(dados.telefone_2.replace(/\D/g,''))){status.textContent='O segundo telefone precisa ter DDD.';ex.querySelector('[name="telefone_2"]').focus();return;}
   button.disabled=true;status.textContent='Salvando…';
   try{await rpc('atendimento_adicionais',{p_id:ex.dataset.atAdicionais,p_dados:dados});
    toast('Dados adicionais salvos.');ex.hidden=true;await loadFila();renderDrawer(ex.dataset.atAdicionais);}
   catch(error){status.textContent=error.message||'Não foi possível salvar os dados adicionais.';button.disabled=false;}
   return;
  }
  const rv=e.target.closest('[data-at-revisao]');
  if(rv){
   e.preventDefault();
   const data=Object.fromEntries(new FormData(rv)),status=rv.querySelector('[role="status"]'),button=rv.querySelector('button[type="submit"]');
   if(!data.motivo){status.textContent='Escolha o que precisa ser revisto.';rv.querySelector('[name="motivo"]').focus();return;}
   if(data.motivo==='outro'&&!data.detalhe.trim()){status.textContent='Explique o que o usuário precisa fazer.';rv.querySelector('[name="detalhe"]').focus();return;}
   button.disabled=true;status.textContent='Enviando…';
   try{await rpc('atendimento_pedir_revisao',{p_id:rv.dataset.atRevisao,p_motivo:data.motivo,p_detalhe:data.detalhe.trim()||null});
    toast('Pedido de revisão enviado ao usuário.');rv.closest('details').open=false;await loadFila();renderDrawer(rv.dataset.atRevisao);}
   catch(error){status.textContent=error.message||'Não foi possível pedir a revisão.';button.disabled=false;}
   return;
  }
  const f=e.target.closest('[data-at-answer]');if(!f)return;
  e.preventDefault();
  const data=Object.fromEntries(new FormData(f)),status=f.querySelector('[role="status"]'),button=f.querySelector('button[type="submit"]');
  const num=v=>v===''||v==null?null:parseMoney(v);
  const resultado={};
  for(const k of ['saldo_liquidacao','valor_parcela','valor'])if(k in data&&num(data[k])!=null&&!Number.isNaN(num(data[k])))resultado[k]=num(data[k]);
  if(data.total_parcelas)resultado.total_parcelas=Number(data.total_parcelas);
  if(data.vencimento)resultado.vencimento=data.vencimento.trim();
  for(const k of ['fatura_enquadrada','saldo_credor'])if(data[k])resultado[k]=data[k]==='sim';
  if(f.querySelector('[name="fatura_enquadrada"]')&&data.status==='concluida'&&(!data.fatura_enquadrada||!data.saldo_credor)){
   f.querySelector('[role="status"]').textContent='Marque se a fatura está enquadrada e se há saldo credor.';return;
  }
  // Master: os PDFs sobem para o Storage, na pasta do pedido, antes da resposta.
  // ZIPs são abertos aqui e conferidos (boleto-arquivos.js); só PDFs verdadeiros sobem.
  const input=f.querySelector('input[type="file"][name="arquivos"]');let files=[];
  if(input&&data.status==='emitido'){
   if([...input.files].some(x=>/\.zip$/i.test(x.name)))status.textContent='Conferindo o ZIP…';
   button.disabled=true;
   try{files=await window.BoletoArquivos.prepararPdfs(input.files);}
   catch(e){button.disabled=false;status.textContent=e.anexo?e.message:'Não foi possível ler os anexos.';input.setAttribute('aria-invalid','true');input.focus();return;}
   input.removeAttribute('aria-invalid');
  }
  button.disabled=true;status.textContent='Enviando…';
  try{
   if(files.length){
    resultado.arquivos=[];
    for(const [i,{nome,arquivo}] of files.entries()){
     status.textContent=files.length>1?`Enviando PDF ${i+1} de ${files.length}…`:'Enviando PDF…';
     const path=`${f.dataset.atAnswer}/${crypto.randomUUID()}.pdf`;
     await sbUpload('boletos',path,arquivo);
     resultado.arquivos.push({path,nome});
    }
    status.textContent='Enviando…';
   }
   await rpc('atendimento_responder',{p_id:f.dataset.atAnswer,p_status:data.status,p_resultado:resultado,p_resposta:data.resposta?.trim()||null});
   toast('Resposta enviada.');closeDrawer();await loadFila();
  }catch(error){status.textContent=error.message||'Não foi possível responder.';button.disabled=false;}
 });

 // ---------- Navegação, acesso e atualização ----------
 const baseNavigate=navigate;
 navigate=function(target,...rest){
  const result=baseNavigate(target,...rest);
  syncNav();
  const on=target==='atendimento',boletos=target==='boletos';
  page.classList.toggle('hide',!on);navButton.classList.toggle('active',on);
  boletoPage.classList.toggle('hide',!boletos);boletoNav.classList.toggle('active',boletos);
  if(boletos){$('#pageBreadcrumb').textContent='Solicitação de boleto';renderBoletos();loadPedidos(true);}
  if(on){$('#pageBreadcrumb').textContent='Atendimento';renderFila();loadFila();}
  if(['home','campaigns'].includes(target))loadPedidos();
  return result;
 };
 const baseAccess=applyAccessUi;
 // Mostra Atendimento e Solicitação de boleto conforme o acesso. Roda mesmo se um passo anterior da cadeia
 // falhar ao entrar (antes o menu só aparecia depois de clicar em outro módulo).
 function syncNav(){navButton.hidden=!podeAtender();boletoNav.hidden=!can('boleto.solicitar');}
 applyAccessUi=function(...args){
  let result,failure=null;
  try{result=baseAccess(...args);}catch(error){failure=error;console.error('applyAccessUi',error);}
  syncNav();
  if(boletoNav.hidden&&currentPage==='boletos')navigate('dashboard');
  if(!podeAtender()&&currentPage==='atendimento')navigate('dashboard');
  if(authenticated&&!loaded)loadPedidos(true);
  if(authenticated&&revEpoch!==authEpoch)checkRevisoes();
  if(podeAtender()&&!filaLoaded)loadFila();
  if(failure)console.error('applyAccessUi',failure);
  return result;
 };
 document.addEventListener('apoiarcred:acesso',()=>{syncNav();if(authenticated&&!loaded)loadPedidos(true);});
 setInterval(()=>{
  if(document.visibilityState==='hidden'||!authenticated)return;
  if(visible())loadPedidos(true);
  if(podeAtender())loadFila();
  checkRevisoes();
 },30000);
 document.addEventListener('visibilitychange',()=>{if(document.visibilityState!=='hidden'&&visible())loadPedidos(true);});
 window.pedidosRefresh=()=>loadPedidos(true);
 window.atendimentoRefresh=loadFila;
 window.pedidosLista=()=>pedidos;
})();
