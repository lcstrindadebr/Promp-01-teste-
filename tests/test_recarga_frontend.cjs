// Saldo da empresa e recarga por Pix: chip com o saldo ao lado do nome, "Fazer recarga" no menu da conta,
// pop-up com valor -> POST só com valor/documento (a empresa vem do usuário logado, no banco) -> tela do Pix.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=10)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
function load(state){
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 assert.ok(scripts.indexOf('recarga.js')>scripts.indexOf('shell.js'),'recarga.js depois de shell.js');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};w.confirm=()=>true;
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 state.vps=[];
 w.fetch=async(u,o={})=>{
  u=String(u);const body=typeof o.body==='string'?JSON.parse(o.body):null;
  if(u.includes('/api/admin/creditos/')){state.vps.push({u,body});
   if(u.endsWith('/recarregar'))return json({data:{id:'g1',provedor:'saldo',valor:body.valor,status:'pendente',pix_copia_cola:'000201PIX',pix_imagem:'iVBORw0KGgo=',expira_em:new Date().toISOString()}});
   if(u.endsWith('/verificar'))return json({data:{id:'g1',provedor:'saldo',valor:350,status:state.pago?'pago':'pendente'}});}
  if(u.includes('/auth/v1/token'))return json({access_token:'t',refresh_token:'r',expires_in:3600,expires_at:Math.floor(Date.now()/1000)+3600,user:{id:'u1',email:'lucas@exemplo.com'}});
  const rpc=u.match(/\/rpc\/([a-z_]+)/)?.[1];
  if(rpc==='my_access')return json({role:'partner',active:true,services:[],modulos:[],tenant:{tenant_id:'t1',active:true,permissions:['boleto.solicitar','higienizacao.consultar']}});
  if(rpc==='higienizacao_info')return json({disponivel:true,ativo:true,pode:true,cobrar:true,preco:1,saldo:5,saldo_reais:50});
  if(rpc==='saldo_empresa')return json(state.saldo);
  if(rpc==='creditos_resumo')return json({pode_recarregar:true,saldo_reais:state.saldo.saldo,carteiras:[],pagamentos:[],movimentos:[
   {criado_em:new Date().toISOString(),provedor:'saldo',tipo:'recarga',quantidade:35000,saldo_apos:47050,descricao:'Pix'}]});
  return json([]);
 };
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
const login=(run,access)=>run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'lucas@exemplo.com'}};currentAccess=${JSON.stringify(access)};applyAccessUi();navigate('dashboard');`);
const admin={role:'admin',active:true,services:[],tenant:{id:'t1',permissions:[]}};
(async()=>{
 // Empresa sem cobrança: nada aparece.
 {const s={saldo:{cobrar:false,saldo:0,documento:false}};const {doc,run}=load(s);login(run,admin);await tick();
  assert.ok(doc.querySelector('#saldoChip').hidden,'chip escondido sem cobrança');assert.ok(doc.querySelector('#recargaMenu').hidden);}
 const s={saldo:{cobrar:true,saldo:120.5,documento:false}};const {w,doc,run}=load(s);login(run,admin);await tick();
 const chip=doc.querySelector('#saldoChip'),item=doc.querySelector('#recargaMenu');
 assert.ok(!chip.hidden);assert.match(chip.textContent,/R\$\s?120,50/);
 assert.ok(chip.nextElementSibling.id==='accountMenuButton','chip ao lado do nome');
 assert.ok(doc.querySelector('#accountMenu').contains(item)&&!item.hidden,'Fazer recarga no menu da conta');
 // Valor digitado.
 const v=w.recarga.valorDigitado;
 assert.equal(v('1.234,56'),1234.56);assert.equal(v('350'),350);assert.equal(v('R$ 10,5'),10.5);assert.equal(v('12.5'),12.5);
 assert.equal(v('abc'),null);assert.equal(v('1,234'),null);assert.equal(v(''),null);
 // Menu -> pop-up.
 item.click();await tick();
 const dlg=doc.querySelector('#recargaDialog');assert.ok(dlg.open,'pop-up aberto');
 assert.ok(!doc.querySelector('#recargaDocBox').hidden,'pede CPF/CNPJ na primeira recarga');
 const form=doc.querySelector('#recargaForm'),submit=()=>form.dispatchEvent(new w.Event('submit',{cancelable:true}));
 doc.querySelector('#recargaValor').value='2,00';submit();await tick();
 assert.match(doc.querySelector('#recargaStatus').textContent,/R\$ 5,00/);assert.equal(s.vps.length,0);
 doc.querySelector('[data-recarga-valor="350"]').click();
 assert.equal(v(doc.querySelector('#recargaValor').value),350);
 doc.querySelector('#recargaDoc').value='123';submit();await tick();
 assert.match(doc.querySelector('#recargaStatus').textContent,/CPF/);assert.equal(s.vps.length,0);
 doc.querySelector('#recargaDoc').value='529.982.247-25';submit();await tick(20);
 assert.equal(s.vps.length,1);assert.ok(s.vps[0].u.endsWith('/api/admin/creditos/recarregar'));
 assert.deepEqual(s.vps[0].body,{valor:350,documento:'52998224725'},'só valor e documento; nada de empresa');
 assert.ok(form.hidden&&!doc.querySelector('#recargaPix').hidden,'tela do Pix');
 assert.equal(doc.querySelector('#recargaPixCodigo').value,'000201PIX');
 assert.match(doc.querySelector('#recargaTitulo').textContent,/Recarga de R\$\s?350,00/);
 // Já paguei -> pago.
 s.pago=true;s.saldo={cobrar:true,saldo:470.5,documento:true};
 doc.querySelector('#recargaVerificar').click();await tick(20);
 assert.match(doc.querySelector('#recargaEstado').textContent,/confirmado/);
 assert.match(chip.textContent,/R\$\s?470,50/,'saldo atualizado');
 // Saldo negativo.
 s.saldo={cobrar:true,saldo:-10,documento:true};await w.recarga.atualizar();assert.ok(chip.classList.contains('negativo'));
 // Configurações › Créditos: saldo em reais e extrato em dinheiro.
 s.saldo={cobrar:true,saldo:470.5,documento:true};
 run(`switchSettings('creditos')`);await tick(20);
 assert.match(doc.querySelector('#credSaldo').textContent,/R\$\s?470,50/);
 assert.match(doc.querySelector('#credExtrato').textContent,/Recarga por Pix/);
 assert.match(doc.querySelector('#credExtrato').textContent,/\+R\$\s?350,00/);
 dlg.close();doc.querySelector('#credRecarga').click();await tick();
 assert.ok(dlg.open&&doc.querySelector('#recargaDocBox').hidden,'segunda recarga não pede documento');
 // Login de verdade com um módulo quebrando no meio: boleto, higienização e saldo aparecem sem clicar no menu.
 {const s2={saldo:{cobrar:true,saldo:80,retido:350,documento:true}};const {w:w2,doc:d2,run:run2}=load(s2);
  run2(`syncCompanyUsersUi=()=>{throw Error('módulo quebrado')}`);w2.console.error=()=>{};
  d2.querySelector('#email').value='lucas@exemplo.com';d2.querySelector('#password').value='senha-teste-123';
  d2.querySelector('#login').dispatchEvent(new w2.Event('submit',{cancelable:true}));await tick(120);
  assert.ok(!d2.querySelector('#appShell').hidden,'painel aberto');
  assert.ok(!d2.querySelector('aside nav button[data-page="boletos"]').hidden,'boleto no menu após login');
  assert.ok(!d2.querySelector('aside nav button[data-page="higienizacao"]').hidden,'higienização no menu após login');
  const c2=d2.querySelector('#saldoChip');assert.ok(!c2.hidden,'saldo no topo após login');
  assert.match(c2.textContent,/R\$\s?80,00/);assert.match(c2.textContent,/R\$\s?350,00 retido/);}
 console.log('recarga frontend OK');
})().catch(e=>{console.error(e);process.exit(1);});
