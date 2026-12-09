// Saque Amigoz só com o CPF: lote sem estado/convênio, enviado em partes; reenvio retoma o mesmo lote.
const fs=require('fs'),vm=require('vm'),assert=require('assert');const {setup,response}=require('./test_frontend.cjs');
(async()=>{
 const t=setup(),w=t.window,doc=w.document;
 vm.runInContext("authenticated=true;session={access_token:'test',expires_at:Date.now()/1000+3600,user:{id:'owner'}}",t.ctx);
 vm.runInContext(fs.readFileSync('dist/crm.js','utf8').match(/function crmElement[\s\S]*?\n}\n/)[0]+fs.readFileSync('dist/crm.js','utf8').match(/function crmDialog[\s\S]*?\n}\n/)[0],t.ctx);
 vm.runInContext(fs.readFileSync('dist/amigoz-saque-lote.js','utf8'),t.ctx);
 vm.runInContext("AMIGOZ_SAQUE_PARTE=2;toast=m=>{window.__toast=m;};openAmigozCampaign=id=>{window.__opened=id;};refreshAmigozCampaignList=async()=>{};",t.ctx);
 // Planilha: CPF repetido some, CPF inválido é ignorado, colunas de convênio não importam.
 const csv='cpf;nome;telefone;convenio\n000.000.002-01;Ana;(11) 99999-0000;QUALQUER\n00000000202;;;\n00000000201;Ana;;\n123;X;;\n00000000203;Bia;;';
 const parsed=await vm.runInContext('amigozSaqueReadFile',t.ctx)({name:'l.csv',size:csv.length,text:async()=>csv});
 assert.deepEqual(parsed.rows.map(r=>r.cpf),['00000000201','00000000202','00000000203']);
 assert.equal(parsed.rows[0].telefone,'11999990000');assert.equal(parsed.errors.length,1);
 const sent=[];let fail=true;
 t.handler(async(u,o)=>{
  if(u.includes('/rpc/amigoz_saque_lote')){const b=JSON.parse(o.body);sent.push(b);
   if(sent.length===2&&fail){fail=false;return response({message:'timeout'},500);}
   return response({id:b.p_lote,consultas:b.p_rows.length,total:3});}
  return response([]);
 });
 vm.runInContext('openAmigozSaqueLote()',t.ctx);
 const form=doc.querySelector('dialog.crm-dialog form');
 assert.equal(form.querySelector('select'),null,'Sem estado nem convênio');
 form.elements.nome.value='Lote X';
 Object.defineProperty(form.elements.arquivo,'files',{value:[{name:'l.csv',size:csv.length,text:async()=>csv}]});
 await form.elements.arquivo.onchange();
 assert.match(form.querySelector('[data-resumo]').textContent,/3 CPFs/);
 await form.onsubmit({preventDefault(){}});
 assert.match(form.querySelector('[role=status]').textContent,/retomar/);
 await form.onsubmit({preventDefault(){}});
 assert.equal(new Set(sent.map(b=>b.p_lote)).size,1,'Mesmo lote em todas as partes');
 assert.deepEqual(sent.map(b=>b.p_rows.length),[2,1,2,1]);
 for(const b of sent){assert.equal(b.p_nome,'Lote X');assert(!('p_convenio' in b)&&!('p_uf' in b));for(const r of b.p_rows)assert.deepEqual(Object.keys(r).filter(k=>!['cpf','nome','telefone'].includes(k)),[]);}
 assert.equal(w.__opened,sent[0].p_lote);assert.match(w.__toast,/3 CPFs/);
 console.log('amigoz saque cpf frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
