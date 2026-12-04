// Consultas Digi+: "Concluída" aparece como "Cliente" (o status gravado não muda; ConsigX continua "Concluída")
// e "Cliente · saldo indisponível" orienta a pedir o saldo no SAC do banco.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const source=fs.readFileSync('dist/index.html','utf8');
const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
const w=dom.window;
w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
if(!w.crypto?.subtle)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
if(!w.TextEncoder)w.TextEncoder=TextEncoder;
w.fetch=async()=>({ok:true,status:200,json:async()=>[],text:async()=>'[]'});
const ctx=dom.getInternalVMContext();
for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
const run=c=>vm.runInContext(c,ctx);
const base={id:'1',nome:'Ana',cpf:'07055754895',telefone:'11999999999',progress:100};
const html=rows=>{const t=w.document.createElement('tbody');t.innerHTML=run(`rowsHTML(${JSON.stringify(rows)})`);return [...t.querySelectorAll('tr')].map(tr=>tr.textContent.replace(/\s+/g,' '));};
const [digi,cx,semSaldo,parcela,inad]=html([
 {...base,servico:'digimais_saldo_parcela',status:'Concluída',saldo:1000},
 {...base,id:'2',servico:'tjba_margem',convenio:'saeb',status:'Concluída'},
 {...base,id:'3',servico:'digimais_saldo_parcela',status:'Cliente · saldo indisponível'},
 {...base,id:'4',servico:'digimais_saldo_parcela',status:'Cliente · saldo indisponível',saldo:500},
 {...base,id:'5',servico:'digimais_saldo_parcela',status:'Inadimplência administrativa',message:'Assessoria: MZ · (11)4293-0260'}]);
assert.match(digi,/Cliente/);assert.doesNotMatch(digi,/Concluída/);
assert.match(cx,/Concluída/);
assert.match(semSaldo,/Cliente · saldo indisponível.*Oriente o cliente a ligar no SAC do banco para solicitar o saldo: 4020 3300 \(capitais e regiões metropolitanas\) ou 0800 646 7676 \(outras localidades\), de segunda a sexta, das 9h às 18h, exceto feriados nacionais\./);
assert.match(parcela,/Saldo obtido\. Oriente o cliente.*valor da parcela/);
assert.match(inad,/Assessoria: MZ/);
console.log('digimais status labels ok');
