// Atendimento: filtro por banco, seleção de cards e download em Excel (tipo, banco, nome, CPF, convênio).
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
const modulos=[{id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,resultados:[],provedores:[
 {id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true},
 {id:'master',nome:'Master',tipo:'manual',servico:'master_saldo',individual:true,lote:false}]}];
const services=[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true}];
const now=new Date().toISOString();
const fila=[
 {id:'a1',modulo:'saldo',provedor:'master',nome:'Ana Souza',cpf:'52998224725',convenio:'FEDERAL',valor_parcela:100,status:'aguardando',resultado:{},created_at:now,empresa:'Prom A'},
 {id:'a2',modulo:'saldo',provedor:'master',nome:'Bruno Lima',cpf:'11144477735',convenio:'Governo SP',valor_parcela:210.27,status:'processando',resultado:{},created_at:now,empresa:'Prom B'},
 {id:'a3',modulo:'boleto',provedor:'digimais',nome:'Carla Dias',cpf:'39053344705',produto:'cartao_consignado',dados:{},status:'aguardando',resultado:{},created_at:now,empresa:'Prom A'}];
const respondidos=[{id:'a4',modulo:'boleto',provedor:'master',nome:'Davi Melo',cpf:'01234567890',status:'emitido',resultado:{},created_at:now,respondido_em:now,empresa:'Prom C'}];
(async()=>{
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,doc=w.document;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;};}
 w.fetch=async(u,o={})=>{u=String(u);const body=typeof o.body==='string'?JSON.parse(o.body):null;const rpc=u.match(/\/rpc\/([a-z_]+)/)?.[1];
  if(rpc==='atendimento_listar')return json(body.p_abertos===false?respondidos:fila);
  if(rpc==='painel_resumo')return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});return json([]);};
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 let saved=null;vm.runInContext('XLSX.writeFile=(wb,n)=>{globalThis.__saved={n,rows:XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]],{header:1,raw:true})};}',ctx);
 vm.runInContext(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'op@exemplo.com'}};currentAccess=${JSON.stringify({role:'admin',active:true,services,modulos})};applyAccessUi();navigate('atendimento');`,ctx);
 await tick(30);
 const click=el=>el.dispatchEvent(new w.MouseEvent('click',{bubbles:true}));
 const marcar=el=>{el.checked=!el.checked;el.dispatchEvent(new w.Event('change',{bubbles:true}));};
 const baixar=()=>{click(doc.querySelector('[data-at-excel]'));saved=w.__saved;w.__saved=null;return saved;};
 // Filtro por banco aparece com os bancos dos pedidos.
 const bancos=[...doc.querySelectorAll('[data-at-banco]')].map(b=>b.textContent);
 assert.deepEqual(bancos,['Todos os bancos','Digi+','Master']);
 // Sem seleção: baixa todos os filtrados, com as colunas pedidas.
 assert.match(doc.querySelector('#atSelecao').textContent,/4 do filtro/);
 let s=baixar();assert.match(s.n,/^atendimento-\d{4}-\d{2}-\d{2}\.xlsx$/);
 assert.deepEqual(s.rows[0].slice(0,6),['Tipo de demanda','Banco','Situação','Nome completo','CPF','Convênio']);
 assert.equal(s.rows.length,5);
 // Saldo + Master.
 click(doc.querySelector('[data-at-tipo="saldo"]'));click(doc.querySelector('[data-at-banco="master"]'));await tick();
 assert.deepEqual([...doc.querySelectorAll('.at-card')].map(c=>c.dataset.atItem).sort(),['a1','a2']);
 s=baixar();assert.equal(s.rows.length,3);
 const ana=s.rows.find(r=>r[3]==='Ana Souza');
 assert.deepEqual(ana.slice(0,7),['Saldo','Master','Na fila','Ana Souza','529.982.247-25','FEDERAL',100]);
 // Selecionar só um card.
 marcar(doc.querySelector('[data-at-sel="a2"]'));
 assert.ok(doc.querySelector('[data-at-item="a2"]').classList.contains('is-selected'));
 assert.match(doc.querySelector('#atSelecao').textContent,/1 selecionado/);
 s=baixar();assert.equal(s.rows.length,2);assert.deepEqual(s.rows[1].slice(0,6),['Saldo','Master','Em atendimento','Bruno Lima','111.444.777-35','Governo SP']);
 // Selecionar a coluna inteira (Na fila) e limpar.
 marcar(doc.querySelector('[data-at-sel-col="fila"]'));await tick();
 assert.ok(doc.querySelector('[data-at-sel="a1"]').checked);
 assert.match(doc.querySelector('#atSelecao').textContent,/2 selecionado/);
 click(doc.querySelector('[data-at-sel-limpar]'));await tick();
 assert.equal(doc.querySelectorAll('.at-card input:checked').length,0);
 // Boleto: os de todos os bancos.
 click(doc.querySelector('[data-at-tipo="boleto"]'));click(doc.querySelector('[data-at-banco=""]'));await tick();
 s=baixar();assert.deepEqual(s.rows.slice(1).map(r=>r[0]+'/'+r[1]).sort(),['Boleto/Digi+','Boleto/Master']);
 console.log('atendimento excel ok');process.exit(0);
})().catch(e=>{console.error(e);process.exit(1);});
