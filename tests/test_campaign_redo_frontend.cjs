const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {setup,response}=require('./test_frontend.cjs');
const tick=async(n=6)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
(async()=>{
 const t=setup();const run=code=>vm.runInContext(code,t.ctx);
 for(const f of ['tjba.js','exclusao.js','workspace.js','campaign-detail.js','campaign-redo.js'])run(fs.readFileSync('dist/'+f,'utf8'));
 const doc=t.window.document;
 assert.ok(doc.querySelector('.campaign-head-actions #redoCampaign'),'Button next to pause');
 const rec=(id,status)=>({id,lote_id:'c1',status,nome:id,cpf:id,servico:'digimais_saldo_parcela',date:'2026-11-03'});
 run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600};
 campaigns=[{id:'c1',nome:'Siape',servico:'digimais_saldo_parcela',created_at:'2026-11-03',paused:false}];activeCampaign='c1';
 records=${JSON.stringify([rec('a','Concluída'),rec('b','Concluída'),rec('c','Já vendeu'),rec('d','Erro'),rec('e','Aguardando')])};
 navigate('campaigns');renderCampaigns();`);
 assert.equal(t.get('#redoCampaign').disabled,false);
 t.get('#redoCampaign').click();
 const options=[...doc.querySelectorAll('#redoOptions input')];
 const byLabel=text=>options.find(i=>i.parentElement.textContent.includes(text));
 assert.match(byLabel('Concluídas').parentElement.textContent,/\(2\)/);
 assert.equal(byLabel('Inadimplência jurídica').disabled,true,'Empty group cannot be chosen');
 assert.equal(t.get('#redoConfirm').disabled,true,'Nothing chosen');
 byLabel('Concluídas').checked=true;byLabel('Concluídas').dispatchEvent(new t.window.Event('change'));
 byLabel('Já vendeu').checked=true;byLabel('Já vendeu').dispatchEvent(new t.window.Event('change'));
 assert.match(t.get('#redoSummary').textContent,/3 consulta\(s\) voltarão/);
 // Two parts: 500 then 2; the same start time on both, so redone jobs are not picked again.
 const calls=[];const answers=[500,2];
 t.handler(async(url,options)=>{
  if(String(url).endsWith('/rpc/redo_consulta_campaign')){calls.push(JSON.parse(options.body));return response(answers.shift());}
  return response([]);
 });
 t.get('#redoConfirm').click();await tick();
 const confirm=doc.querySelector('dialog.confirm-dialog:not(.redo-dialog)');
 assert.match(confirm.textContent,/3 consulta\(s\) da campanha "Siape" serão apagados/);
 confirm.querySelector('[data-answer="yes"]').click();await tick(12);
 assert.equal(calls.length,2);
 assert.deepEqual(calls[0].p_status,['concluida','ja_vendeu']);
 assert.equal(calls[0].p_campaign_id,'c1');assert.equal(calls[0].p_limite,500);
 assert.equal(calls[0].p_ate,calls[1].p_ate);
 assert.match(t.get('#toast').textContent,/502 consulta\(s\) de volta na fila/);
 assert.equal(t.get('#redoCampaign').textContent,'Refazer consultas');
 // Cancelling the confirmation sends nothing.
 t.get('#redoCampaign').click();
 const fail=[...doc.querySelectorAll('#redoOptions input')].find(i=>i.parentElement.textContent.includes('Com falha'));
 assert.deepEqual(fail.value.split(','),['erro','revisao','interrompida']);
 fail.checked=true;fail.dispatchEvent(new t.window.Event('change'));
 t.get('#redoConfirm').click();await tick();
 [...doc.querySelectorAll('dialog.confirm-dialog:not(.redo-dialog)')].pop().querySelector('[data-answer="no"]').click();await tick();
 assert.equal(calls.length,2);
 // ConsigX campaign uses its own function and groups.
 run(`campaigns=[{id:'c2',nome:'Gov BA',servico:'tjba_margem',convenio:'saeb',created_at:'2026-11-03',paused:true}];activeCampaign='c2';
 records=[{id:'x',lote_id:'c2',status:'Concluída',nome:'x',cpf:'1',servico:'tjba_margem',date:'2026-11-03'}];renderCampaigns();`);
 t.get('#redoCampaign').click();
 const done=[...doc.querySelectorAll('#redoOptions input')].find(i=>i.parentElement.textContent.includes('Consultadas'));
 done.checked=true;done.dispatchEvent(new t.window.Event('change'));
 assert.match(t.get('#redoSummary').textContent,/pausada/);
 const tjba=[];t.handler(async(url,options)=>{if(String(url).endsWith('/rpc/redo_tjba_campaign')){tjba.push(JSON.parse(options.body));return response(1);}return response([]);});
 t.get('#redoConfirm').click();await tick();
 [...doc.querySelectorAll('dialog.confirm-dialog:not(.redo-dialog)')].pop().querySelector('[data-answer="yes"]').click();await tick(12);
 assert.equal(tjba.length,1);assert.deepEqual(tjba[0].p_status,['concluida']);
 // Only queued jobs: nothing to redo.
 run(`records=[{id:'y',lote_id:'c2',status:'Aguardando',nome:'y',cpf:'2',servico:'tjba_margem',date:'2026-11-03'}];renderCampaigns();`);
 assert.equal(t.get('#redoCampaign').disabled,true);
 console.log('campaign redo frontend ok');
})().catch(error=>{console.error(error);process.exit(1);});
