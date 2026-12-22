// Telefone da higienização nas planilhas das campanhas (ConsigX, saldo, Amigoz, Master).
// A linha sem telefone recebe o melhor telefone encontrado na higienização desse CPF; a coluna
// "Selo do telefone" (logo depois de Telefone) diz a nota da higienização: Ótimo, Bom, Duvidoso ou Descartar.
(function(){
 const SELOS={otimo:'Ótimo',bom:'Bom',duvidoso:'Duvidoso',descartar:'Descartar'};
 const digitos=v=>String(v??'').replace(/\D/g,'');
 async function buscar(cpfs){
  const lista=[...new Set(cpfs.map(c=>digitos(c).padStart(11,'0')).filter(c=>/^\d{11}$/.test(c)&&!/^0+$/.test(c)))],achados={};
  for(let i=0;i<lista.length;i+=5000){
   const parte=await sbRequest('/rest/v1/rpc/higienizacao_telefones',{method:'POST',body:JSON.stringify({p_cpfs:lista.slice(i,i+5000)})});
   Object.assign(achados,parte||{});
  }
  return achados;
 }
 // rows: [cabeçalho, ...linhas]; cpfs: um CPF por linha de dados, na mesma ordem.
 window.higTelefonesExport=async function(rows,cpfs){
  const col=rows[0]?.findIndex(h=>String(h).trim().toLowerCase()==='telefone');
  if(col==null||col<0||rows.length<2)return rows;
  let achados={};
  try{achados=await buscar(cpfs);}catch(error){console.warn('Telefones da higienização:',error);return rows;}
  if(!Object.keys(achados).length)return rows;
  const titulo=rows[0][col]==='telefone'?'selo_telefone':'Selo do telefone';
  return rows.map((linha,i)=>{
   const nova=linha.slice();
   if(i===0){nova.splice(col+1,0,titulo);return nova;}
   const h=achados[digitos(cpfs[i-1]).padStart(11,'0')];let selo='';
   if(h){const atual=digitos(nova[col]);
    if(!atual){nova[col]=h.telefone;selo=SELOS[h.selo]||'';}
    else if(atual.endsWith(h.telefone)||h.telefone.endsWith(atual))selo=SELOS[h.selo]||'';}
   nova.splice(col+1,0,selo);return nova;
  });
 };
})();
