// Atendimento em Kanban: arrastar o card entre as colunas (Na fila, Em atendimento, Respondidos) e o botão
// Devolver à fila no detalhe do pedido.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
const saldoResults=[{codigo:'aguardando',rotulo:'Aguardando',curto:'Na fila',estado:'fila',icone:'clock'},{codigo:'concluida',rotulo:'Cliente com saldo',curto:'Cliente',estado:'positivo',icone:'ok'}];
const modulos=[{id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,resultados:saldoResults,provedores:[
 {id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true},
 {id:'master',nome:'Master',tipo:'manual',servico:'master_saldo',individual:true,lote:false}]}];
const services=[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true}];
function load(state){
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 assert.ok(scripts.indexOf('pedidos.js')>scripts.indexOf('modules.js'),'pedidos.js depois de modules.js');
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;state.timers=[];const st=w.setTimeout;w.setTimeout=(f,ms)=>ms>=1000?(state.timers.push(f),0):st(f,ms);w.URL.createObjectURL=()=>'blob:pdf';w.URL.revokeObjectURL=()=>{};
 w.HTMLAnchorElement.prototype.click=function(){state.saved=this.download;};w.HTMLElement.prototype.scrollIntoView=function(){};w.confirm=()=>true;
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async t=>{state.copied=t;}}});
 w.fetch=async(u,o={})=>{
  u=String(u);const body=typeof o.body==='string'?JSON.parse(o.body):null;
  if(u.includes('/storage/v1/object/authenticated/')){(state.downloads=state.downloads||[]).push(u);return {ok:true,status:200,blob:async()=>new w.Blob(['%PDF'],{type:'application/pdf'})};}
  if(u.includes('/storage/v1/object/')){(state.uploads=state.uploads||[]).push({url:u,type:o.headers['Content-Type'],name:o.body?.name});return json({Key:'ok'});}
  if(u.includes('/rest/v1/pedidos?'))return json(state.pedidos);
  const rpc=u.match(/\/rpc\/([a-z_]+)/)?.[1];
  if(rpc&&state.calls){(state.calls[rpc]=state.calls[rpc]||[]).push(body);}
  if(rpc==='pedido_saldo_master'){
   const p={id:'p-new',modulo:'saldo',provedor:'master',nome:body.p_nome,cpf:body.p_cpf,convenio:body.p_convenio,valor_parcela:body.p_valor_parcela,status:'aguardando',resultado:{},created_at:new Date().toISOString()};
   state.pedidos=[p,...state.pedidos];return json(p);
  }
  if(rpc==='pedido_boleto')return json({id:'b-new'});
  if(rpc==='atendimento_listar')return json(body.p_abertos===false?(state.respondidos||[]):(state.fila||[]));
  if(rpc==='atendimento_devolver'){if(state.falhaDevolver)return json({message:state.falhaDevolver},400);const r=(state.respondidos||[]).find(p=>p.id===body.p_id);if(r){state.respondidos=state.respondidos.filter(p=>p!==r);state.fila.push({...r,status:'aguardando',atendente:null,respondido_em:null});}
   state.fila=state.fila.map(p=>p.id===body.p_id?{...p,status:'aguardando',atendente:null}:p);return json({});}
  if(rpc==='atendimento_assumir'){state.fila=state.fila.map(p=>p.id===body.p_id?{...p,status:'solicitado'}:p);return json({});}
  if(rpc==='atendimento_responder'){const p=state.fila.find(x=>x.id===body.p_id);state.fila=state.fila.filter(x=>x.id!==body.p_id);(state.respondidos=state.respondidos||[]).push({...p,status:body.p_status,resultado:body.p_resultado,respondido_em:new Date().toISOString()});return json({});}
  if(rpc==='pedidos_revisao_pendentes')return json(state.pendentes||[]);
  if(rpc==='pedido_revisao_responder'){state.pendentes=[];state.pedidos=state.pedidos.map(p=>p.id===body.p_id?{...p,revisao_respondida_em:now,dados:{...p.dados,...body.p_dados}}:p);return json({});}
  if(rpc==='atendimento_pedir_revisao'){state.fila=state.fila.map(p=>p.id===body.p_id?{...p,revisao_motivo:body.p_motivo,revisao_detalhe:body.p_detalhe||null,revisao_pedida_em:now,revisao_respondida_em:null}:p);return json({});}
  if(rpc==='painel_resumo')return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
  return json([]);
 };
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 vm.runInContext('askConfirm=async()=>true',ctx);
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
const login=(run,access)=>run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'operador@exemplo.com'}};currentAccess=${JSON.stringify(access)};applyAccessUi();navigate('dashboard');`);
const now=new Date().toISOString();
const arrastar=(w,doc,id,para)=>{
 const dt={data:{},setData(k,v){this.data[k]=v;},getData(k){return this.data[k];},effectAllowed:'',dropEffect:''};
 const ev=(type,el)=>{const e=new w.Event(type,{bubbles:true,cancelable:true});e.dataTransfer=dt;el.dispatchEvent(e);return e;};
 const card=doc.querySelector(`.at-card[data-at-item="${id}"]`),col=doc.querySelector(`[data-at-drop="${para}"] .at-col-body`);
 ev('dragstart',card);const over=ev('dragover',col);const drop=ev('drop',col);ev('dragend',card);
 return {aceitou:over.defaultPrevented};
};
(async()=>{
 const base={modulo:'boleto',provedor:'digimais',cpf:'52998224725',produto:'cartao_consignado',dados:{email:'m@x.com'},resultado:{},created_at:now,empresa:'Promotora'};
 const state={pedidos:[],calls:{},fila:[{...base,id:'k1',nome:'Ana',status:'solicitado',atendente:'Equipe'},{...base,id:'k2',nome:'Bia',status:'aguardando'}],
  respondidos:[{...base,id:'k3',nome:'Caio',status:'emitido',respondido_em:now}]};
 const {w,doc,run}=load(state);
 login(run,{role:'admin',active:true,services,modulos});await tick(20);
 run(`navigate('atendimento')`);await tick(20);
 const col=id=>doc.querySelector(`.at-card[data-at-item="${id}"]`)?.closest('[data-at-drop]')?.dataset.atDrop;
 assert.equal(col('k1'),'andamento');assert.equal(col('k2'),'fila');
 assert.equal(doc.querySelector('.at-card[data-at-item="k1"]').getAttribute('draggable'),'true','Aberto arrasta');
 assert.equal(doc.querySelector('.at-card[data-at-item="k3"]').getAttribute('draggable'),'true','Respondido arrasta (para tentar de novo)');
 // Em atendimento → Na fila: devolve.
 assert.ok(arrastar(w,doc,'k1','fila').aceitou,'Fila aceita o card em atendimento');await tick(20);
 assert.deepEqual(state.calls.atendimento_devolver,[{p_id:'k1'}]);
 assert.equal(col('k1'),'fila','Card voltou para a fila');
 // Na fila → Em atendimento: assume.
 arrastar(w,doc,'k2','andamento');await tick(20);
 assert.deepEqual(state.calls.atendimento_assumir,[{p_id:'k2'}]);
 assert.equal(col('k2'),'andamento');
 // Mesma coluna: nada.
 assert.ok(!arrastar(w,doc,'k2','andamento').aceitou,'Mesma coluna não aceita');await tick(10);
 assert.equal(state.calls.atendimento_assumir.length,1);
 // Para Respondidos: abre a resposta (não responde sozinho).
 arrastar(w,doc,'k2','respondidos');await tick(20);
 assert.ok(doc.querySelector('dialog[open] form[data-at-answer="k2"]'),'Abre o formulário de resposta');
 assert.ok(!state.calls.atendimento_responder,'Não responde sozinho');
 // Botão Devolver à fila no detalhe.
 doc.querySelector('dialog[open] [data-at-devolver="k2"]').click();await tick(20);
 assert.equal(state.calls.atendimento_devolver.length,2);assert.equal(col('k2'),'fila');
 assert.ok(!doc.querySelector('dialog[open] [data-at-devolver]'),'Na fila não mostra Devolver');
 // Erro do banco (IA conversando): avisa e o card fica onde estava.
 doc.querySelector('dialog[open] [data-at-close]')?.click();
 state.falhaDevolver='A IA do boleto está atendendo este pedido. Aguarde ela terminar.';
 state.fila=state.fila.map(p=>p.id==='k1'?{...p,status:'solicitado'}:p);run(`document.querySelector('[data-at-refresh]')?.click()`);await tick(20);
 assert.equal(col('k1'),'andamento');
 arrastar(w,doc,'k1','fila');await tick(20);
 assert.equal(col('k1'),'andamento','Fica em atendimento');
 assert.match(doc.querySelector('#atendimentoStatus').textContent,/IA do boleto está atendendo/);
 // Respondido só pode voltar para a fila (não vai direto para Em atendimento).
 assert.ok(!arrastar(w,doc,'k3','andamento').aceitou,'Respondido não vai para Em atendimento');await tick(10);
 state.falhaDevolver=null;
 // O detalhe do respondido mostra "Voltar para a fila".
 run(`document.querySelector('.at-card[data-at-item="k3"] [data-at-open]')?.click()`);await tick(20);
 const voltar=doc.querySelector('dialog[open] [data-at-devolver="k3"]');
 assert.ok(voltar&&/Voltar para a fila/.test(voltar.textContent),'Respondido mostra Voltar para a fila');
 doc.querySelector('dialog[open] [data-at-close]')?.click();
 // Respondidos → Na fila: volta para tentar de novo.
 assert.ok(arrastar(w,doc,'k3','fila').aceitou,'Fila aceita o respondido');await tick(20);
 assert.deepEqual(state.calls.atendimento_devolver.at(-1),{p_id:'k3'});
 assert.equal(col('k3'),'fila','Respondido voltou para a fila');
 assert.match(doc.querySelector('#toast').textContent,/tentar de novo/);
 console.log('atendimento kanban frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
