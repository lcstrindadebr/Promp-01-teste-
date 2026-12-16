// Atendimento: filtro por banco, seleção de cards e download em Excel (tipo, banco, nome, CPF, convênio).
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
const modulos=[{id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,resultados:[],provedores:[
 {id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true},
 {id:'master',nome:'Master',tipo:'manual',servico:'master_saldo',individual:true,lote:false}]}];
const services=[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true}];
const now=new Date().toISOString();const calls=[];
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
  if(rpc==='atendimento_assumir'){calls.push(['assumir',body.p_id]);if(body.p_id==='a5')return json({message:'Este pedido já foi respondido.'},400);const p=fila.find(x=>x.id===body.p_id);p.status=p.modulo==='boleto'?'solicitado':'processando';return json(p);}
  if(rpc==='atendimento_devolver'){calls.push(['devolver',body.p_id]);const p=fila.find(x=>x.id===body.p_id);p.status='aguardando';return json(p);}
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
  // Mover em massa: selecionar a fila inteira e assumir; um falha e fica selecionado.
 fila.push({id:'a5',modulo:'saldo',provedor:'master',nome:'Eva Reis',cpf:'98765432100',convenio:'FEDERAL',valor_parcela:50,status:'aguardando',resultado:{},created_at:now,empresa:'Prom A'});
 w.toast=m=>{w.__toast=m;};vm.runInContext('toast=m=>{globalThis.__toast=m;}',ctx);
 click(doc.querySelector('[data-at-tipo=""]'));await tick();
 vm.runInContext('atendimentoRefresh()',ctx);await tick(30);
 marcar(doc.querySelector('[data-at-sel-col="fila"]'));await tick();
 const btn=doc.querySelector('[data-at-mover="andamento"]');assert.match(btn.textContent,/Assumir 3 da fila/);
 assert.equal(doc.querySelector('[data-at-mover="fila"]'),null,'Só fila selecionada: nada para devolver');
 click(btn);await tick(40);
 assert.deepEqual(calls.filter(c=>c[0]==='assumir').map(c=>c[1]).sort(),['a1','a3','a5']);
 const col=id=>doc.querySelector(`.at-card[data-at-item="${id}"]`)?.closest('[data-at-drop]')?.dataset.atDrop;
 assert.equal(col('a1'),'andamento');assert.equal(col('a3'),'andamento');assert.equal(col('a5'),'fila');
 assert.match(w.__toast,/2 pedido\(s\) assumido\(s\)\. 1 não/);
 assert.ok(doc.querySelector('[data-at-sel="a5"]').checked,'O que falhou continua selecionado');
 click(doc.querySelector('[data-at-sel-limpar]'));await tick();
 // Devolver em massa os selecionados em atendimento.
 marcar(doc.querySelector('[data-at-sel="a1"]'));marcar(doc.querySelector('[data-at-sel="a2"]'));
 click(doc.querySelector('[data-at-mover="fila"]'));await tick(40);
 assert.deepEqual(calls.filter(c=>c[0]==='devolver').map(c=>c[1]).sort(),['a1','a2']);
 assert.equal(col('a1'),'fila');assert.equal(col('a2'),'fila');
 // Arrastar um card selecionado leva todos os selecionados.
 marcar(doc.querySelector('[data-at-sel="a1"]'));marcar(doc.querySelector('[data-at-sel="a2"]'));
 const dt={data:{},setData(k,v){this.data[k]=v;},getData(k){return this.data[k];}};
 const ev=(type,el)=>{const e=new w.Event(type,{bubbles:true,cancelable:true});e.dataTransfer=dt;el.dispatchEvent(e);};
 const card=doc.querySelector('.at-card[data-at-item="a1"]'),alvo=doc.querySelector('[data-at-drop="andamento"] .at-col-body');
 ev('dragstart',card);await new Promise(r=>setTimeout(r,20));ev('dragover',alvo);ev('drop',alvo);ev('dragend',card);await tick(40);
 assert.equal(col('a1'),'andamento');assert.equal(col('a2'),'andamento');
 console.log('atendimento excel ok');process.exit(0);
})().catch(e=>{console.error(e);process.exit(1);});
