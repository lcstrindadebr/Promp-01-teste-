// Telefone da higienização nas planilhas das campanhas: linha sem telefone recebe o melhor telefone
// encontrado na higienização do CPF, com a coluna do selo logo depois de Telefone.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
(async()=>{
 const html=fs.readFileSync('dist/index.html','utf8');
 const ordem=[...html.matchAll(/<script src="([^"?]+)/g)].map(m=>m[1]);
 for(const s of ['app.js','tjba.js','lotes.js','amigoz-campaigns.js'])assert.ok(ordem.indexOf('higienizacao-export.js')>=0&&ordem.includes(s),s);
 const pedidos=[];let falhar=false;
 const ctx={window:{},console,sbRequest:async(url,o)=>{
  if(falhar)throw Error('rede');
  const corpo=JSON.parse(o.body);pedidos.push({url,cpfs:corpo.p_cpfs});
  const base={'00000000191':{telefone:'71999990000',selo:'otimo'},'52998224725':{telefone:'7133334444',selo:'descartar'},'11144477735':{telefone:'11912345678',selo:'bom'}};
  return Object.fromEntries(corpo.p_cpfs.filter(c=>base[c]).map(c=>[c,base[c]]));}};
 vm.createContext(ctx);vm.runInContext(fs.readFileSync('dist/higienizacao-export.js','utf8'),ctx);
 const f=ctx.window.higTelefonesExport;
 // CSV das campanhas (cabeçalho minúsculo).
 let rows=await f([['nome','cpf','telefone','status'],['Ana','000.000.001-91','','Concluída'],['Bia','529.982.247-25',null,'Erro'],
  ['Caio','111.444.777-35','(11) 91234-5678','Concluída'],['Duda','123','', 'Erro']],['00000000191','52998224725','11144477735','123']);
 assert.deepEqual(rows[0],['nome','cpf','telefone','selo_telefone','status']);
 assert.deepEqual(rows[1],['Ana','000.000.001-91','71999990000','Ótimo','Concluída'],'Preenche o telefone vazio');
 assert.deepEqual(rows[2].slice(2,4),['7133334444','Descartar'],'Mostra o selo mesmo quando é Descartar');
 assert.deepEqual(rows[3].slice(2,4),['(11) 91234-5678','Bom'],'Mantém o telefone da campanha; selo se for o mesmo número');
 assert.deepEqual(rows[4].slice(2,4),['',''],'Sem higienização, fica vazio');
 assert.equal(pedidos.length,1);assert.deepEqual(pedidos[0].cpfs,['00000000191','52998224725','11144477735','00000000123']);
 assert.match(pedidos[0].url,/rpc\/higienizacao_telefones$/);
 // Planilha com cabeçalho "Telefone" (Master, Amigoz).
 rows=await f([['Nome','CPF','Telefone'],['Ana','00000000191','']],['191']);
 assert.deepEqual(rows,[['Nome','CPF','Telefone','Selo do telefone'],['Ana','00000000191','71999990000','Ótimo']]);
 // Mais de 5.000 CPFs: em partes.
 pedidos.length=0;const muitos=Array.from({length:7001},(_,i)=>String(i+1).padStart(11,'0'));
 await f([['telefone'],...muitos.map(()=>[''])],muitos);
 assert.deepEqual(pedidos.map(p=>p.cpfs.length),[5000,2001]);
 // Sem coluna de telefone ou falha na busca: planilha como estava.
 const sem=[['nome','cpf'],['Ana','00000000191']];assert.equal(await f(sem,['00000000191']),sem);
 falhar=true;const orig=[['telefone'],['']];const err=console.warn;console.warn=()=>{};
 assert.equal(await f(orig,['00000000191']),orig);console.warn=err;
 console.log('ok telefone da higienização na exportação');
})().catch(e=>{console.error(e);process.exit(1);});
