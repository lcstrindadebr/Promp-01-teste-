// Anexos do boleto Master: PDFs soltos ou em ZIP, abertos e conferidos no navegador (dist/boleto-arquivos.js).
// Os ZIPs de teste são montados aqui mesmo, byte a byte, inclusive os maliciosos.
const assert=require('assert'),zlib=require('zlib');
const {prepararPdfs,LIMITES}=require('../dist/boleto-arquivos.js');
const MB=1048576;
function crc32(b){let c=~0;for(const x of b){c^=x;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;}return (~c)>>>0;}
// itens: {nome, dados(Buffer), metodo:0|8, flags, crc, tam} → Buffer do ZIP
function zip(itens,{eocd={}}={}){
 const locais=[],centrais=[];let off=0;
 for(const it of itens){
  const nome=Buffer.from(it.nome),metodo=it.metodo??8,dados=Buffer.from(it.dados);
  const comp=metodo===8?zlib.deflateRawSync(dados):dados;
  const crc=it.crc??crc32(dados),tam=it.tam??dados.length,flags=it.flags??0;
  const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt16LE(flags,6);l.writeUInt16LE(metodo,8);
  l.writeUInt32LE(crc,14);l.writeUInt32LE(comp.length,18);l.writeUInt32LE(tam,22);l.writeUInt16LE(nome.length,26);
  const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(flags,8);c.writeUInt16LE(metodo,10);
  c.writeUInt32LE(crc,16);c.writeUInt32LE(comp.length,20);c.writeUInt32LE(tam,24);c.writeUInt16LE(nome.length,28);c.writeUInt32LE(off,42);
  locais.push(l,nome,comp);centrais.push(c,nome);off+=30+nome.length+comp.length;
 }
 const dir=Buffer.concat(centrais),e=Buffer.alloc(22);
 e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(eocd.n??itens.length,8);e.writeUInt16LE(eocd.n??itens.length,10);e.writeUInt32LE(dir.length,12);e.writeUInt32LE(off,16);
 return Buffer.concat([...locais,dir,e]);
}
const pdf=(t='boleto')=>Buffer.from(`%PDF-1.4\n% ${t}\n%%EOF\n`);
const arq=(nome,buf,type)=>new File([buf],nome,{type:type??(nome.endsWith('.zip')?'application/zip':nome.endsWith('.pdf')?'application/pdf':'')});
const recusa=async(lista,re)=>{await assert.rejects(prepararPdfs(lista),e=>{assert.ok(e.anexo,e.message);assert.match(e.message,re);return true;});};
(async()=>{
 assert.equal(LIMITES.pdfs,20);assert.equal(LIMITES.pdf,20*MB);
 // PDFs soltos
 let r=await prepararPdfs([arq('Boleto 1.pdf',pdf()),arq('b2.PDF',pdf(),'')]);
 assert.deepEqual(r.map(x=>x.nome),['Boleto 1.pdf','b2.PDF']);assert.equal(r[1].arquivo.type,'application/pdf');
 await recusa([],/Anexe o PDF do boleto/);
 await recusa([arq('foto.png',Buffer.from('x'),'image/png')],/só arquivos PDF ou ZIP/);
 await recusa([arq('falso.pdf',Buffer.from('MZ executavel'))],/não é um PDF de verdade/);
 await recusa(Array.from({length:21},(_,i)=>arq(i+'.pdf',pdf())),/no máximo 20 PDFs/);
 // ZIP bom: pastas, lixo do macOS, deflate e stored, nome com caminho vira só o nome do arquivo
 const bom=zip([{nome:'boletos/',dados:'',metodo:0},{nome:'__MACOSX/._a.pdf',dados:'x',metodo:0},{nome:'boletos/.DS_Store',dados:'x',metodo:0},
  {nome:'boletos/Boleto Ana.pdf',dados:pdf('ana')},{nome:'../../etc/Fatura.pdf',dados:pdf('fat'),metodo:0}]);
 r=await prepararPdfs([arq('lote.zip',bom),arq('solto.pdf',pdf())]);
 assert.deepEqual(r.map(x=>x.nome),['Boleto Ana.pdf','Fatura.pdf','solto.pdf']);
 assert.equal(Buffer.from(await r[0].arquivo.arrayBuffer()).toString(),pdf('ana').toString(),'Conteúdo descompactado igual ao original');
 assert.equal(r[0].arquivo.type,'application/pdf');
 // ZIPs maliciosos ou inválidos
 await recusa([arq('vazio.zip',zip([{nome:'pasta/',dados:'',metodo:0}]))],/não tem nenhum PDF/);
 await recusa([arq('x.zip',zip([{nome:'a.pdf',dados:pdf()},{nome:'virus.exe',dados:'MZ'}]))],/só pode ter PDFs.*virus\.exe/);
 await recusa([arq('x.zip',zip([{nome:'dentro.zip',dados:zip([{nome:'a.pdf',dados:pdf()}])}]))],/só pode ter PDFs.*dentro\.zip/);
 await recusa([arq('x.zip',zip([{nome:'a.pdf',dados:pdf(),flags:1}]))],/senha/);
 await recusa([arq('x.zip',zip([{nome:'a.pdf',dados:Buffer.from('<html>nao sou pdf</html>')}]))],/não é um PDF de verdade/);
 await recusa([arq('x.zip',zip([{nome:'a.pdf',dados:pdf(),crc:123}]))],/corrompido/);
 await recusa([arq('x.zip',zip([{nome:'a.pdf',dados:pdf(),metodo:12}]))],/compressão não aceita/);
 await recusa([arq('x.zip',Buffer.from('isto não é zip'))],/não é um ZIP válido/);
 // ZIP bomba: declara 1 KB mas descompacta 15 MB de zeros → para no 1º excesso
 const bomba=zip([{nome:'a.pdf',dados:Buffer.concat([pdf(),Buffer.alloc(15*MB)]),tam:1024}]);
 assert.ok(bomba.length<100000,'bomba pequena');
 await recusa([arq('bomba.zip',bomba)],/além do tamanho informado/);
 // Declarar tamanho grande é barrado antes de descompactar
 await recusa([arq('x.zip',zip([{nome:'a.pdf',dados:pdf(),tam:21*MB}]))],/até 20 MB/);
 // Muitos PDFs no ZIP
 await recusa([arq('x.zip',zip(Array.from({length:21},(_,i)=>({nome:i+'.pdf',dados:pdf()}))))],/no máximo 20 PDFs/);
 await recusa([arq('x.zip',zip(Array.from({length:201},(_,i)=>({nome:i+'/',dados:'',metodo:0}))))],/itens demais/);
 // ZIP64 / dividido
 await recusa([arq('x.zip',zip([{nome:'a.pdf',dados:pdf()}],{eocd:{n:0xFFFF}}))],/ZIP64/);
 // ZIP grande demais nem é lido
 await recusa([{name:'grande.zip',type:'application/zip',size:51*MB}],/até 50 MB/);
 // Dentro da página (jsdom): o mesmo script abre um ZIP com os objetos do navegador.
 const {JSDOM}=require('jsdom'),fs=require('fs');
 const w=new JSDOM('<!doctype html>',{runScripts:'outside-only'}).window;
 w.DecompressionStream=DecompressionStream;w.TextDecoder=TextDecoder;
 w.eval(fs.readFileSync('dist/boleto-arquivos.js','utf8'));
 r=await w.BoletoArquivos.prepararPdfs([new w.File([bom],'lote.zip',{type:'application/zip'})]);
 assert.deepEqual(r.map(x=>x.nome),['Boleto Ana.pdf','Fatura.pdf']);
 assert.ok(r[0].arquivo instanceof w.Blob);
 console.log('boleto arquivos ok');
})().catch(e=>{console.error(e);process.exit(1);});
