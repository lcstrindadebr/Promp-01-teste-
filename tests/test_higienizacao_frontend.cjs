// Higienização de dados: menu só com o módulo ligado, consulta de um CPF, resultado com selo e motivos,
// lote por lista colada com prévia de custo, detalhe do lote e Administração › Higienização (requisição enxuta).
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=10)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
const now=new Date().toISOString();
const resultado={nome:'Ana Teste',nascimento:'1980-05-02',sexo:'F',telefones:[
 {numero:'71991112222',tipo:'celular',score:85,selo:'otimo',motivos:['Nenhuma outra pessoa usa o número','Celular'],ultimo_uso:'2025-01'},
 {numero:'1133334444',tipo:'fixo',score:10,selo:'descartar',motivos:['Usado por mais 8 pessoas'],ultimo_uso:'2010-01'}],
 enderecos:[{logradouro:'RUA DAS FLORES',numero:'10',cidade:'SALVADOR',uf:'BA',cep:'40000000'}],emails:['ana@exemplo.com'],
 descartados:{pessoas_nos_telefones:9,vizinhos:30,familiares:0,veiculos:1}};
function load(state){
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 assert.ok(scripts.indexOf('higienizacao.js')>scripts.indexOf('pedidos.js'),'higienizacao.js depois de pedidos.js');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};w.confirm=()=>true;
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 state.calls={};state.vps=[];
 w.fetch=async(u,o={})=>{
  u=String(u);const body=typeof o.body==='string'?JSON.parse(o.body):null;
  if(u.includes('/api/admin/higienizacao')){state.vps.push({u,body});
   if(u.endsWith('/teste'))return json({data:{requisicao:{metodo:'GET',url:'https://api.exemplo.com/v1/'+body.cpf,cabecalhos:{Accept:'application/json','x-api-key':'••••7890'}},situacao:'concluido',erro:null,tempo_ms:1200,resultado}});
   if(u.endsWith('/config'))return json({data:{configurada:true,...body,uso:{dia:'2026-12-17',usadas:1000,limite:body.limite_dia,restantes:body.limite_dia?Math.max(0,body.limite_dia-1000):null,atingido:!!body.limite_dia&&body.limite_dia<=1000},auth:body.auth?{tipo:body.auth.tipo,nome:body.auth.nome,final:'7890'}:null}});
   return json({data:state.cfg});}
  const rpc=u.match(/\/rpc\/([a-z_]+)/)?.[1];
  if(rpc)(state.calls[rpc]=state.calls[rpc]||[]).push(body);
  if(rpc==='higienizacao_info')return json(state.info);
  if(rpc==='higienizacao_solicitar'){state.lista.unshift({id:'h-new',cpf:body.p_cpf,status:'fila',criado_em:now});return json({id:'h-new',novos:1,reaproveitados:0});}
  if(rpc==='higienizacao_listar')return json(state.lista);
  if(rpc==='higienizacao_detalhe')return json({id:body.p_id,cpf:'52998224725',status:'concluido',nome:'Ana Teste',melhor_telefone:'71991112222',melhor_selo:'otimo',no_crm:true,concluido_em:now,expira_em:now,resultado});
  if(rpc==='higienizacao_previa')return json({total:body.p_cpfs.length,invalidos:1,repetidos:0,reaproveitados:1,novos:body.p_cpfs.length-2,cobrar:true,preco:0.9,custo:0.9*(body.p_cpfs.length-2),saldo:100,invalidos_exemplos:['12345678900']});
  if(rpc==='higienizacao_lote_criar'){state.lotes=[{id:'l1',nome:body.p_nome,origem:'planilha',pausado:false,criado_em:now,total:3,pendentes:1,concluidos:2,sem_dados:0,erros:0,otimo:1,bom:1,duvidoso:0,descartar:0,no_crm:1}];return json({lote_id:'l1',novos:2,reaproveitados:1});}
  if(rpc==='higienizacao_lotes')return json(state.lotes||[]);
  if(rpc==='higienizacao_lote')return json({id:'l1',nome:'Base teste',origem:'planilha',pausado:false,criado_em:now,itens:[
   {id:'i1',cpf:'52998224725',status:'concluido',nome:'Ana',melhor_telefone:'71991112222',melhor_selo:'otimo',no_crm:true,outros:[{numero:'1133334444',selo:'descartar'}]},
   {id:'i2',cpf:'11144477735',status:'concluido',nome:'Bia',melhor_telefone:'71988887777',melhor_selo:'bom',no_crm:false,outros:[]},
   {id:'i3',cpf:'22233344405',status:'fila'}]});
  if(rpc==='higienizacao_lote_pausar')return json({});
  if(rpc==='higienizacao_lote_exportar'){const todos=[
   {cpf:'52998224725',status:'concluido',nome:'Ana',nascimento:'1980-05-02',melhor_telefone:'71991112222',melhor_selo:'otimo',no_crm:true,telefones:resultado.telefones,emails:['ana@exemplo.com'],enderecos:resultado.enderecos},
   {cpf:'22233344405',status:'sem_dados',erro:'A API não trouxe dados para este CPF.',telefones:[],emails:[],enderecos:[]}];
   return json({id:body.p_id,nome:'Base teste',total:2,itens:todos.slice(body.p_offset,body.p_offset+1)});}
  if(rpc==='admin_higienizacao_config')return json({ativo:body?.p_input?.ativo??true,ttl_dias:90,preco:0.9,fila:2,processando:1,hoje:10});
  return json([]);
 };
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
const login=(run,access)=>run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'operador@exemplo.com'}};currentAccess=${JSON.stringify(access)};applyAccessUi();navigate('dashboard');`);
const parceiro={role:'partner',active:true,services:[],tenant:{permissions:['higienizacao.consultar']}};
(async()=>{
 // Desligado: sem menu.
 {const s={info:{disponivel:false,ativo:false,pode:true},lista:[]};const {doc,run}=load(s);login(run,parceiro);await tick();
  assert.equal(doc.querySelector('aside nav [data-page="higienizacao"]').hidden,true,'Sem módulo ligado, sem menu');}

 const s={info:{disponivel:true,ativo:true,pode:true,cobrar:true,preco:0.9,saldo:100,saldo_reais:90,clientes_crm:42,ttl_dias:90},lista:[
  {id:'h1',cpf:'52998224725',status:'concluido',nome:'Ana Teste',melhor_telefone:'71991112222',melhor_selo:'otimo',no_crm:true,tem_resultado:true,criado_em:now}]};
 const {w,doc,run}=load(s);login(run,parceiro);await tick();
 const nav=doc.querySelector('aside nav [data-page="higienizacao"]');
 assert.equal(nav.hidden,false,'Módulo ligado: aparece no menu');
 nav.click();await tick();
 assert.equal(doc.querySelector('#higienizacao').classList.contains('hide'),false,'Página aberta');
 assert.match(doc.querySelector('#higCreditos').textContent,/Saldo R\$\s?90,00 · R\$\s?0,90 por CPF/);
 assert.match(doc.querySelector('#higRows').textContent,/\(71\) 99111-2222/);
 assert.match(doc.querySelector('#higRows').textContent,/Ótimo/);
 assert.match(doc.querySelector('#higRows').textContent,/Na ficha do CRM/);

 // Um CPF.
 doc.querySelector('#higCpf').value='529.982.247-25';
 doc.querySelector('#higForm').dispatchEvent(new w.Event('submit',{cancelable:true}));await tick();
 assert.deepEqual(s.calls.higienizacao_solicitar[0],{p_cpf:'52998224725'});
 assert.match(doc.querySelector('#higRows').textContent,/Na fila/);

 // Resultado com selo, nota, motivos e descartados.
 doc.querySelector('[data-hig-ver="h1"]').click();await tick();
 const d=doc.querySelector('.hig-drawer');
 assert.ok(d.open,'Resultado abre');
 assert.match(d.querySelector('.hig-best').textContent,/\(71\) 99111-2222/);
 assert.match(d.textContent,/Nenhuma outra pessoa usa o número/);
 assert.match(d.textContent,/Descartar/);
 assert.match(d.querySelector('.hig-lgpd').textContent,/9 pessoa\(s\) que já usaram os telefones, 30 vizinho\(s\), 1 veículo\(s\)/);
 d.querySelector('[data-hig-fechar]').click();

 // Lote: CPFs colados, prévia com custo e envio.
 doc.querySelector('[data-hig-aba="lote"]').click();await tick();
 assert.equal(doc.querySelector('#higLote').hidden,false);
 doc.querySelector('#higColar').value='52998224725\n11144477735\n12345678900\n22233344405';
 doc.querySelector('#higColar').dispatchEvent(new w.Event('input'));
 await new Promise(r=>setTimeout(r,450));await tick();
 assert.deepEqual(s.calls.higienizacao_previa.at(-1),{p_cpfs:['52998224725','11144477735','12345678900','22233344405']});
 assert.match(doc.querySelector('#higPrevia').textContent,/R\$\s?1,80/);
 assert.equal(doc.querySelector('#higEnviarLote').disabled,false);
 doc.querySelector('#higLoteNome').value='Base teste';
 doc.querySelector('#higEnviarLote').click();await tick(14);
 assert.equal(s.calls.higienizacao_lote_criar[0].p_nome,'Base teste');
 assert.equal(doc.querySelector('#higLoteDetalhe').hidden,false,'Abre o lote enviado');
 assert.match(doc.querySelector('#higLoteDetalhe').textContent,/Pausar/);
 assert.match(doc.querySelector('#higLoteDetalhe .hig-stats').textContent.replace(/\s+/g,''),/3CPFs1Ótimo1Bom/);
 doc.querySelector('[data-hig-pausar]').click();await tick();
 assert.deepEqual(s.calls.higienizacao_lote_pausar[0],{p_id:'l1',p_pausado:true});
 // Baixar resultado: todas as páginas, abas Resumo e Telefones.
 const baixados=[];w.XLSX={utils:{book_new:()=>({abas:{}}),aoa_to_sheet:l=>l,book_append_sheet:(wb,l,n)=>{wb.abas[n]=l;}},writeFile:(wb,n)=>baixados.push({n,abas:wb.abas})};
 s.calls.higienizacao_lote_exportar=[];
 doc.querySelector('#higLoteDetalhe [data-hig-exportar]').click();await tick(20);
 assert.equal(baixados.length,1,'Baixou a planilha');
 assert.deepEqual(s.calls.higienizacao_lote_exportar.map(c=>c.p_offset),[0,1],'Busca as páginas');
 const R=baixados[0].abas.Resumo,C=baixados[0].abas.Celulares,F=baixados[0].abas.Fixos,col=n=>R[0].indexOf(n);
 assert.equal(baixados[0].n,'higienizacao-Base-teste.xlsx');
 assert.deepEqual(Object.keys(baixados[0].abas),['Resumo','Celulares','Fixos'],'Uma aba por tipo de telefone');
 assert.equal(R.length,3);assert.deepEqual(R[1].slice(0,9),['529.982.247-25','Ana','02/05/1980','Concluída','71991112222','Celular','Ótimo',85,'Sim']);
 assert.equal(R[1][col('Melhor celular')],'71991112222');assert.equal(R[1][col('Selo do celular')],'Ótimo');
 assert.equal(R[1][col('Melhor fixo')],'1133334444');assert.equal(R[1][col('Selo do fixo')],'Descartar');
 assert.equal(R[1][col('Celulares')],1);assert.equal(R[1][col('Fixos')],1);assert.equal(R[1][col('E-mail')],'ana@exemplo.com');
 assert.match(R[1][col('Endereço')],/RUA DAS FLORES, 10 · SALVADOR\/BA · 40000-000/);
 assert.match(R[2][3],/Sem dados · A API não trouxe/);assert.equal(R[2][col('Celulares')],0);
 assert.deepEqual(C.slice(1).map(l=>l[3]),['71991112222']);assert.match(C[1][7],/Nenhuma outra pessoa usa o número; Celular/);
 assert.deepEqual(F[1].slice(2,7),[1,'1133334444',10,'Descartar','01/2010']);
 doc.querySelector('[data-hig-voltar]').click();await tick();
 assert.match(doc.querySelector('#higLotesRows').textContent,/Base teste/);
 doc.querySelector('#higLotesRows [data-hig-exportar="l1"]').click();await tick(20);
 assert.equal(baixados.length,2,'Baixar direto da lista de lotes');

 // Parceiro não vê a aba de administração.
 assert.equal(doc.querySelector('#settings-tab-higienizacao').hidden,true);

 // Administração: requisição enxuta (só método e URL), blocos opcionais e teste.
 const adm={cfg:{configurada:false,metodo:'GET',url:'',auth:null,cabecalhos:[],corpo:null,timeout:30},info:{disponivel:true,ativo:true,pode:true,cobrar:false},lista:[]};
 const A=load(adm);login(A.run,{role:'admin',active:true,services:[],tenant:{permissions:['higienizacao.consultar']}});await tick();
 assert.equal(A.doc.querySelector('#settings-tab-higienizacao').hidden,false,'Equipe vê a aba');
 A.run(`navigate('admin');switchSettings('higienizacao');`);await tick();
 assert.equal(A.doc.querySelector('#higAdmPreco').value,'0.9','Preço padrão editável na tela');
 A.doc.querySelector('#higAdmPreco').value='0';
 A.doc.querySelector('#higAdmPrecoForm').dispatchEvent(new A.w.Event('submit',{cancelable:true}));await tick();
 assert.ok(!adm.calls?.admin_cobranca_config,'Preço inválido não é enviado');
 A.doc.querySelector('#higAdmPreco').value='0.45';
 A.doc.querySelector('#higAdmPrecoForm').dispatchEvent(new A.w.Event('submit',{cancelable:true}));await tick();
 assert.deepEqual(adm.calls.admin_cobranca_config,[{p_precos:{higienizacao:0.45}}],'Salva o preço padrão');
 assert.equal(A.doc.querySelector('#higBlocos').children.length,0,'Sem autorização, cabeçalho nem corpo por padrão');
 assert.equal(A.doc.querySelector('[data-hig-add="corpo"]').hidden,true,'Corpo só com POST');
 A.doc.querySelector('#higUrl').value='https://api.exemplo.com/v1/';
 A.doc.querySelector('[data-hig-var="{{cpf}}"]').click();
 assert.equal(A.doc.querySelector('#higUrl').value,'https://api.exemplo.com/v1/{{cpf}}');
 A.doc.querySelector('[data-hig-add="auth"]').click();
 A.doc.querySelector('[data-hig-auth="header"]').click();
 A.doc.querySelector('[data-bloco="auth"] [data-f="valor"]').value='segredo-1234567890';
 A.doc.querySelector('[data-hig-add="cabecalho"]').click();
 A.doc.querySelector('[data-bloco="cab"] [data-f="nome"]').value='X-Origem';
 A.doc.querySelector('[data-bloco="cab"] [data-f="valor"]').value='painel';
 A.doc.querySelector('#higReq').dispatchEvent(new A.w.Event('submit',{cancelable:true}));await tick();
 const salvo=adm.vps.find(v=>v.u.endsWith('/config')).body;
 assert.deepEqual(salvo,{metodo:'GET',url:'https://api.exemplo.com/v1/{{cpf}}',timeout:30,intervalo:0,limite_dia:0,auth:{tipo:'header',nome:'x-api-key',valor:'segredo-1234567890'},
  cabecalhos:[{nome:'X-Origem',valor:'painel'}],corpo:null});
 assert.match(A.doc.querySelector('[data-bloco="auth"] [data-f="valor"]').placeholder,/termina em 7890/,'Chave salva aparece mascarada');
 assert.equal(A.doc.querySelector('#higIntervalo').value,'0','Intervalo volta da VPS');
 // Salvar de novo sem digitar a chave: envia null (a VPS mantém a salva). Com intervalo de 2 s.
 assert.equal(A.doc.querySelector('#higLimiteDia').value,'','Sem limite por dia por padrão');
 assert.match(A.doc.querySelector('#higUso').textContent,/1\.000 requisições · sem limite por dia/);
 A.doc.querySelector('#higIntervalo').value='2';
 A.doc.querySelector('#higLimiteDia').value='1000';
 A.doc.querySelector('#higReq').dispatchEvent(new A.w.Event('submit',{cancelable:true}));await tick();
 assert.equal(adm.vps.filter(v=>v.u.endsWith('/config')).at(-1).body.auth.valor,null);
 assert.equal(adm.vps.filter(v=>v.u.endsWith('/config')).at(-1).body.intervalo,2);
 assert.equal(adm.vps.filter(v=>v.u.endsWith('/config')).at(-1).body.limite_dia,1000,'Envia o máximo por dia');
 assert.equal(A.doc.querySelector('#higLimiteDia').value,'1000','Máximo por dia volta da VPS');
 assert.match(A.doc.querySelector('#higUso').textContent,/Hoje: 1\.000 de 1\.000 requisições · limite atingido/);
 assert.ok(A.doc.querySelector('#higUso').classList.contains('atingido'));
 A.doc.querySelector('#higTesteCpf').value='529.982.247-25';
 A.doc.querySelector('#higTeste').dispatchEvent(new A.w.Event('submit',{cancelable:true}));await tick();
 const saida=A.doc.querySelector('#higTesteSaida').textContent;
 assert.match(saida,/x-api-key: ••••7890/);
 assert.match(saida,/Dados encontrados/);
 assert.match(saida,/9 pessoa\(s\) nos telefones · 30 vizinho\(s\)/);
 console.log('ok higienização frontend');process.exit(0);
})().catch(e=>{console.error(e);process.exit(1);});
