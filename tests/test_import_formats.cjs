const fs=require('fs'),vm=require('vm'),assert=require('assert');
const XLSX=require('../dist/vendor/xlsx-0.20.3.min.js');
const {setup,response}=require('./test_frontend.cjs');
function excelFile(bookType,rows){const book=XLSX.utils.book_new();XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),'Clientes');const bytes=XLSX.write(book,{bookType,type:'buffer'});return {name:'clientes.'+(bookType==='biff8'?'xls':'xlsx'),size:bytes.length,arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)};}
// app.js reads campaignFileLimit from partners.js, which the page loads right after it.
function partnerLimits(t){vm.runInContext("currentAccess={role:'partner',active:true,services:[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true,daily_limit:100000,remaining:100000}]}",t.ctx);}
function textFile(name,text){return {name,size:Buffer.byteLength(text),text:async()=>text};}
(async()=>{
 let count=0;
 for(const file of [
 textFile('clientes.csv','nome;cpf;telefone\nCLIENTE TESTE;00123456789;11999999999'),
 textFile('clientes.csv','\uFEFF"nome","cpf","telefone"\r\n"CLIENTE, TESTE","00123456789","(11) 99999-9999"'),
 textFile('clientes.csv','sep=;\r\nnome;cpf;telefone\r\nCLIENTE TESTE;00123456789;11999999999'),
 textFile('clientes.tsv','nome\tcpf\ttelefone\nCLIENTE TESTE\t00123456789\t11999999999'),
 excelFile('xlsx',[['nome','cpf','telefone'],['CLIENTE TESTE','00123456789','11999999999']]),
 excelFile('biff8',[['Nome completo','CPF','Telefone com DDD'],['CLIENTE TESTE',123456789,11999999999]])]){
 const t=setup();t.ctx.XLSX=XLSX;partnerLimits(t);let payload;
 vm.runInContext("authenticated=true;session={access_token:'x',expires_at:Date.now()/1000+3600,user:{id:'u'}}",t.ctx);
 t.handler(async(u,o)=>{if(u.includes('/rpc/create_consulta_campaign')){payload=JSON.parse(o.body);return response('new-campaign');}return response([]);});
 await t.get('#file').onchange({target:{files:[file]}});
 assert.equal(vm.runInContext('pending.length',t.ctx),1,file.name+': '+t.get('#importStatus').textContent);
 assert(t.get('#import').disabled,'Name required');t.get('#campaignName').value='Campanha '+file.name;t.get('#campaignName').oninput();assert(!t.get('#import').disabled);
 await t.get('#import').onclick();assert.equal(payload.p_items[0].cpf,'00123456789');assert.equal(payload.p_items[0].telefone,'11999999999');assert(t.get('#import').disabled);count++;
 }
 const t=setup();t.ctx.XLSX=XLSX;partnerLimits(t);t.get('#campaignName').value='Teste';
 for(const [file,reason] of [
 [textFile('modelo.csv',fs.readFileSync('dist/modelo-importacao.csv','utf8')),'Nenhum cliente válido'],
 [textFile('vazio.csv','nome;cpf;telefone'),'apenas o cabeçalho'],
 [textFile('errado.csv','nome;cpf\nTESTE;00123456789'),'Colunas ausentes'],
 [textFile('errado.csv','nome;cpf;telefone\nTESTE;00123456789;123'),'Nenhum cliente válido'],
 [textFile('errado.pdf','fake'),'Formato não suportado'],
 [excelFile('xlsx',[['nome','cpf','telefone'],...Array.from({length:11001},()=>['TESTE','00123456789','11999999999'])]),'até 11.000'],
 [{name:'corrompido.xlsx',size:4,arrayBuffer:async()=>new Uint8Array([80,75,0,0]).buffer},'Não foi possível abrir']]){
 await t.get('#file').onchange({target:{files:[file]}});assert(t.get('#import').disabled);assert(t.get('#importStatus').textContent.includes(reason),t.get('#importStatus').textContent);t.get('#campaignName').oninput();assert(t.get('#importStatus').textContent.includes(reason),'Name edit must preserve file error');
 }
 // An administrator can import more than 5,000 rows in a single campaign.
 const admin=setup();admin.ctx.XLSX=XLSX;partnerLimits(admin);
 vm.runInContext("authenticated=true;currentAccess={role:'admin',active:true};session={access_token:'x',expires_at:Date.now()/1000+3600}",admin.ctx);
 const large=excelFile('xlsx',[['nome','cpf','telefone'],...Array.from({length:5001},(_,i)=>['TESTE',String(i+1).padStart(11,'0'),'11999999999'])]);
 // Digi+ campaigns over 100 rows go up in resumable batches (save_digimais_campaign_batch).
 let submitted={p_items:[]},closed=false;
 admin.handler(async(u,o)=>{if(u.includes('/rpc/save_digimais_campaign_batch')){const body=JSON.parse(o.body);if(body.p_items.length)submitted.p_items.push(...body.p_items);else closed=true;return response(null);}return response([]);});
 admin.get('#campaignName').value='Campanha grande';
 await admin.get('#file').onchange({target:{files:[large]}});
 await admin.get('#import').onclick();
 assert.equal(submitted.p_items.length,5001);assert(closed,'Final empty batch closes the upload');
 // ConsigX campaigns over 250 CPFs also go up in parts (save_consigx_campaign_batch), in the chosen agreement,
 // and a failed part resumes where it stopped instead of starting over.
 const cx=setup();cx.ctx.XLSX=XLSX;partnerLimits(cx);vm.runInContext(fs.readFileSync('dist/tjba.js','utf8'),cx.ctx);
 vm.runInContext("authenticated=true;currentAccess={role:'admin',active:true};session={access_token:'x',expires_at:Date.now()/1000+3600}",cx.ctx);
 cx.get('#serviceSelect').value='tjba_margem';cx.get('#serviceSelect').onchange();cx.get('#convenioSelect').value='saeb';
 const cpfs=excelFile('xlsx',[['cpf'],...Array.from({length:601},(_,i)=>[String(i+1).padStart(11,'0')])]);
 const parts=[];let failOnce=true,cxClosed=false;
 cx.handler(async(u,o)=>{if(u.includes('/rpc/save_consigx_campaign_batch')){const body=JSON.parse(o.body);
  if(body.p_items.length===0){cxClosed=true;return response(601);}
  if(parts.length===1&&failOnce){failOnce=false;return {ok:false,status:500,text:async()=>JSON.stringify({message:'canceling statement due to statement timeout'})};}
  parts.push(body);return response(parts.length);}
  if(u.includes('/rpc/create_consigx_campaign'))throw Error('Large ConsigX campaign must not use the single-call RPC');return response([]);});
 cx.get('#campaignName').value='Gov BA';
 await cx.get('#file').onchange({target:{files:[cpfs]}});
 await cx.get('#import').onclick();
 assert.equal(parts.length,1,'Stopped at the failed part');assert(!cxClosed);
 await cx.get('#import').onclick();
 assert.deepEqual(parts.map(p=>p.p_items.length),[250,250,101]);assert(cxClosed,'Final empty part releases the campaign');
 assert(parts.every(p=>p.p_convenio==='saeb'&&p.p_total===601&&p.p_id===parts[0].p_id),'Same campaign, agreement and total in every part');
 assert.equal(new Set(parts.flatMap(p=>p.p_items.map(i=>i.cpf))).size,601,'No CPF sent twice after resuming');
 // ConsigX: each row by CPF or, without it, by matrícula; both may be in the same sheet.
 const mx=setup();mx.ctx.XLSX=XLSX;partnerLimits(mx);vm.runInContext(fs.readFileSync('dist/tjba.js','utf8'),mx.ctx);
 vm.runInContext("authenticated=true;currentAccess={role:'admin',active:true};session={access_token:'x',expires_at:Date.now()/1000+3600}",mx.ctx);
 mx.get('#serviceSelect').value='tjba_margem';mx.get('#serviceSelect').onchange();mx.get('#convenioSelect').value='tjba';
 assert(!mx.get('#matriculaField').hidden,'Matrícula field shown for ConsigX');assert(!mx.get('#cpf').required,'CPF optional for ConsigX');
 let mxPayload;mx.handler(async(u,o)=>{if(u.includes('/rpc/create_consigx_campaign')){mxPayload=JSON.parse(o.body);return response('c');}return response([]);});
 await mx.get('#file').onchange({target:{files:[textFile('mat.csv','nome;cpf;Matrícula\n;00123456789;999\n;;12.345-x\nSEM DADOS;;\n;;12345X')]}});
 const preview=mx.get('#preview').textContent;
 assert(preview.startsWith('2 válidos · 2 inválidos'),preview);assert(preview.includes('Linha 4: Informe o CPF ou a matrícula'),preview);assert(preview.includes('Linha 5: Matrícula duplicada'),preview);
 mx.get('#campaignName').value='Por matrícula';await mx.get('#import').onclick();
 assert.deepEqual(JSON.parse(JSON.stringify(mxPayload.p_items)),[{nome:'CPF 001.234.567-89',cpf:'00123456789',telefone:''},{nome:'Matrícula 12345X',cpf:'',telefone:'',matricula:'12345X'}]);
 // A sheet with only the matrícula column is accepted; with neither column it is refused.
 await mx.get('#file').onchange({target:{files:[textFile('so-mat.csv','matricula\n777')]}});assert.equal(vm.runInContext('pending.length',mx.ctx),1);
 await mx.get('#file').onchange({target:{files:[textFile('sem.csv','nome\nX')]}});assert(mx.get('#importStatus').textContent.includes('cpf ou matricula'),mx.get('#importStatus').textContent);
 // Individual form: matrícula without CPF.
 let single;mx.handler(async(u,o)=>{if(u.includes('/rpc/create_individual_consulta'))single=JSON.parse(o.body);return response([]);});
 const item=vm.runInContext("validate({nome:'',cpf:'',telefone:'',matricula:' 00.77-a '},'tjba_margem')",mx.ctx);
 assert.equal(item.matricula,'0077A');assert.equal(item.nome,'Matrícula 0077A');
 assert.throws(()=>vm.runInContext("validate({nome:'',cpf:'',telefone:'',matricula:''},'tjba_margem')",mx.ctx),/CPF .* ou a matrícula/);
 const both=vm.runInContext("validate({nome:'',cpf:'191',telefone:'',matricula:'5'},'tjba_margem')",mx.ctx);
 assert.equal(both.cpf,'00000000191');assert.equal(both.matricula,undefined,'CPF wins');
 const digi=vm.runInContext("validate({nome:'A',cpf:'00123456789',telefone:'11999999999',matricula:''},'digimais_saldo_parcela')",mx.ctx);assert.equal(digi.matricula,undefined);
 assert.throws(()=>vm.runInContext("validate({nome:'A',cpf:'',telefone:'11999999999',matricula:'5'},'digimais_saldo_parcela')",mx.ctx),/CPF com 11/);
 // A slow old file must never overwrite the newly selected file.
 let release;const slow={name:'slow.csv',size:100,text:()=>new Promise(r=>release=r)};
 const old=t.get('#file').onchange({target:{files:[slow]}});
 await t.get('#file').onchange({target:{files:[textFile('new.csv','nome;cpf;telefone\nNOVO;00123456789;11999999999')]}});
 release('nome;cpf;telefone\nANTIGO;00123456789;11999999999');await old;assert.equal(vm.runInContext('pending[0].nome',t.ctx),'NOVO');
 console.log(`PASS: ${count} real file variants through upload → enabled button → campaign RPC; invalid/template/header-only/corrupt/oversize-row files; persistent errors; selection race`);
})().catch(e=>{console.error(e);process.exitCode=1});
