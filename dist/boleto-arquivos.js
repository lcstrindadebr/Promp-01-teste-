// Anexos do boleto Master: PDFs soltos ou dentro de arquivos ZIP.
// O ZIP é aberto aqui, no navegador do atendente, e nunca é enviado: só sobem os PDFs conferidos.
// Proteções: limite de tamanho do ZIP, de itens, de tamanho por PDF e total (contra "ZIP bomba",
// a descompressão para assim que passa do tamanho declarado); ZIP com senha, ZIP64, ZIP dentro de
// ZIP e qualquer arquivo que não seja PDF recusam o ZIP inteiro; cada PDF tem o CRC conferido e
// precisa começar como PDF de verdade (%PDF-). O nome original vira só rótulo: o arquivo é gravado
// com nome aleatório, então caminhos como "../" não têm efeito.
(function(root){
 'use strict';
 const MB=1048576;
 const LIMITES={pdfs:20,pdf:20*MB,zip:50*MB,itens:200,total:200*MB};
 const falha=m=>Object.assign(new Error(m),{anexo:true});
 const ignorar=n=>/(^|\/)__MACOSX\//.test(n)||/(^|\/)(\.DS_Store|Thumbs\.db|desktop\.ini)$/i.test(n)||/(^|\/)\._/.test(n);
 const nomeBase=n=>String(n).split(/[\\/]/).pop();
 const rotulo=n=>(nomeBase(n).replace(/[^\p{L}\p{N} ._()-]/gu,'').trim()||'boleto.pdf').slice(0,120);
 const ehZip=f=>/\.zip$/i.test(f.name)||/^application\/(x-)?zip(-compressed)?$/i.test(f.type||'');
 const ehPdfNome=f=>/\.pdf$/i.test(f.name)||f.type==='application/pdf';
 let tabela;
 function crc32(b){
  if(!tabela){tabela=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xEDB88320^(c>>>1):c>>>1;tabela[n]=c>>>0;}}
  let c=0xFFFFFFFF;for(let i=0;i<b.length;i++)c=tabela[(c^b[i])&255]^(c>>>8);return (c^0xFFFFFFFF)>>>0;
 }
 function cabecalhoPdf(b){
  const ini=b.subarray(0,1024);
  for(let i=0;i+5<=ini.length;i++)if(ini[i]===37&&ini[i+1]===80&&ini[i+2]===68&&ini[i+3]===70&&ini[i+4]===45)return true;
  return false;
 }
 function ler(blob){
  if(typeof blob.arrayBuffer==='function')return blob.arrayBuffer();
  return new Promise((ok,erro)=>{const r=new root.FileReader();r.onload=()=>ok(r.result);r.onerror=()=>erro(r.error);r.readAsArrayBuffer(blob);});
 }
 async function inflar(dados,max){
  const DS=root.DecompressionStream;
  if(typeof DS!=='function')throw falha('Este navegador não abre ZIP. Atualize o navegador ou anexe os PDFs soltos.');
  const ds=new DS('deflate-raw'),escrita=ds.writable.getWriter(),leitura=ds.readable.getReader();
  escrita.write(dados).then(()=>escrita.close()).catch(()=>{});
  const partes=[];let total=0;
  try{
   for(;;){
    const {done,value}=await leitura.read();
    if(done)break;
    total+=value.length;
    if(total>max){leitura.cancel().catch(()=>{});escrita.abort().catch(()=>{});throw falha('O ZIP descompacta além do tamanho informado e foi recusado.');}
    partes.push(value);
   }
  }catch(e){if(e.anexo)throw e;throw falha('O ZIP está corrompido.');}
  const saida=new Uint8Array(total);let p=0;for(const parte of partes){saida.set(parte,p);p+=parte.length;}
  return saida;
 }
 async function abrirZip(arquivo,conta){
  if(arquivo.size>LIMITES.zip)throw falha(`Cada ZIP pode ter até ${LIMITES.zip/MB} MB.`);
  const buf=new Uint8Array(await ler(arquivo)),v=new DataView(buf.buffer,buf.byteOffset,buf.byteLength);
  const u16=o=>v.getUint16(o,true),u32=o=>v.getUint32(o,true);
  let fim=-1;
  for(let i=buf.length-22;i>=Math.max(0,buf.length-65557);i--)if(u32(i)===0x06054b50){fim=i;break;}
  if(fim<0)throw falha(`"${rotulo(arquivo.name)}" não é um ZIP válido.`);
  const itens=u16(fim+10),tamDir=u32(fim+12),inicioDir=u32(fim+16);
  if(u16(fim+4)||u16(fim+6)||itens===0xFFFF||inicioDir===0xFFFFFFFF||u16(fim+8)!==itens)throw falha('ZIP dividido em partes ou ZIP64 não é aceito.');
  if(itens>LIMITES.itens)throw falha(`O ZIP tem itens demais (máximo ${LIMITES.itens}).`);
  if(inicioDir+tamDir>fim)throw falha('O ZIP está corrompido.');
  const dec=new TextDecoder('utf-8'),pdfs=[];
  let o=inicioDir;
  for(let k=0;k<itens;k++){
   if(o+46>fim||u32(o)!==0x02014b50)throw falha('O ZIP está corrompido.');
   const flags=u16(o+8),metodo=u16(o+10),crc=u32(o+16),comp=u32(o+20),tam=u32(o+24),nl=u16(o+28),el=u16(o+30),cl=u16(o+32),local=u32(o+42);
   if(o+46+nl>fim)throw falha('O ZIP está corrompido.');
   const nome=dec.decode(buf.subarray(o+46,o+46+nl));
   o+=46+nl+el+cl;
   if(nome.endsWith('/')||ignorar(nome))continue;
   if(flags&1)throw falha('ZIP com senha não é aceito.');
   if(!/\.pdf$/i.test(nome))throw falha(`O ZIP só pode ter PDFs. Encontrado: "${rotulo(nome)}".`);
   if(metodo!==0&&metodo!==8)throw falha('O ZIP usa uma compressão não aceita.');
   if(comp===0xFFFFFFFF||tam===0xFFFFFFFF)throw falha('ZIP64 não é aceito.');
   if(tam>LIMITES.pdf)throw falha(`Cada PDF pode ter até ${LIMITES.pdf/MB} MB ("${rotulo(nome)}").`);
   conta.total+=tam;
   if(conta.total>LIMITES.total)throw falha(`Os anexos passam de ${LIMITES.total/MB} MB no total.`);
   if(++conta.pdfs>LIMITES.pdfs)throw falha(`Anexe no máximo ${LIMITES.pdfs} PDFs.`);
   if(local+30>buf.length||u32(local)!==0x04034b50)throw falha('O ZIP está corrompido.');
   const ini=local+30+u16(local+26)+u16(local+28);
   if(ini+comp>buf.length)throw falha('O ZIP está corrompido.');
   const dados=buf.subarray(ini,ini+comp);
   let bytes;
   if(metodo===0){if(comp!==tam)throw falha('O ZIP está corrompido.');bytes=dados.slice();}
   else{bytes=await inflar(dados,tam);if(bytes.length!==tam)throw falha('O ZIP está corrompido.');}
   if(crc32(bytes)!==crc)throw falha(`"${rotulo(nome)}" está corrompido dentro do ZIP.`);
   if(!cabecalhoPdf(bytes))throw falha(`"${rotulo(nome)}" não é um PDF de verdade.`);
   pdfs.push({nome:rotulo(nome),arquivo:new root.Blob([bytes],{type:'application/pdf'})});
  }
  return pdfs;
 }
 // Recebe os arquivos escolhidos (PDFs e/ou ZIPs) e devolve [{nome, arquivo}] só com PDFs conferidos.
 async function prepararPdfs(lista){
  const arquivos=[...(lista||[])];
  if(!arquivos.length)throw falha('Anexe o PDF do boleto.');
  if(arquivos.some(f=>!ehZip(f)&&!ehPdfNome(f)))throw falha('Anexe só arquivos PDF ou ZIP com PDFs.');
  const conta={pdfs:0,total:0},saida=[];
  for(const f of arquivos){
   if(ehZip(f)){saida.push(...await abrirZip(f,conta));continue;}
   if(f.size>LIMITES.pdf)throw falha(`Cada PDF pode ter até ${LIMITES.pdf/MB} MB.`);
   conta.total+=f.size;
   if(conta.total>LIMITES.total)throw falha(`Os anexos passam de ${LIMITES.total/MB} MB no total.`);
   if(++conta.pdfs>LIMITES.pdfs)throw falha(`Anexe no máximo ${LIMITES.pdfs} PDFs.`);
   const bytes=new Uint8Array(await ler(f.slice(0,1024)));
   if(!cabecalhoPdf(bytes))throw falha(`"${rotulo(f.name)}" não é um PDF de verdade.`);
   saida.push({nome:rotulo(f.name),arquivo:f.type==='application/pdf'?f:new root.Blob([f],{type:'application/pdf'})});
  }
  if(!saida.length)throw falha('O ZIP não tem nenhum PDF.');
  return saida;
 }
 const api={prepararPdfs,LIMITES};
 root.BoletoArquivos=api;
 if(typeof module==='object'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
