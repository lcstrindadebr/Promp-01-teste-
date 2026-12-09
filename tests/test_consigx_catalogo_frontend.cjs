// Convênios ConsigX vêm do catálogo do banco (crm_catalogo_importacao com consigx_margem), não de uma lista fixa.
const fs=require('fs'),vm=require('vm'),assert=require('assert');const {setup,response}=require('./test_frontend.cjs');
(async()=>{
 const t=setup();for(const f of ['amigoz','exclusao','tjba'])vm.runInContext(fs.readFileSync(`dist/${f}.js`,'utf8'),t.ctx);
 vm.runInContext("authenticated=true;session={access_token:'test',expires_at:Date.now()/1000+3600,user:{id:'owner'}}",t.ctx);
 const catalog=[{uf:'BA',codigo:'pm_camacari',nome:'Prefeitura de Camaçari',servicos:['consigx_margem']},{uf:'BA',codigo:'tjba',nome:'Tribunal de Justiça da Bahia (TJBA)',servicos:['consigx_margem']}];
 let url='';t.handler(async u=>{if(u.includes('crm_catalogo_importacao')){url=u;return response(catalog);}return response([]);});
 await vm.runInContext('loadConsigxConvenios()',t.ctx);
 assert(url.includes('servicos=cs.%7Bconsigx_margem%7D'),url);
 const opts=[...t.get('#convenioSelect').options].map(o=>[o.value,o.textContent,o.dataset.uf]);
 assert.deepEqual(opts,[['pm_camacari','Prefeitura de Camaçari','BA'],['tjba','Tribunal de Justiça da Bahia (TJBA)','BA']]);
 assert.equal(vm.runInContext("convenioLabel('pm_camacari')",t.ctx),'Prefeitura de Camaçari');
 // Já carregado nesta sessão: não lê de novo.
 url='';await vm.runInContext('loadConsigxConvenios()',t.ctx);assert.equal(url,'');
 console.log('ok');
})().catch(e=>{console.error(e);process.exit(1);});
