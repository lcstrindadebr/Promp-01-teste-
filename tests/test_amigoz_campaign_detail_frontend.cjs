// Campanha Amigoz: o cartão abre o detalhe (números, lista paginada no banco, filtro, oferta de saque) e a
// importação em partes manda o id da primeira parte em todas, para virar uma campanha só.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=body=>({ok:true,status:200,json:async()=>body,text:async()=>JSON.stringify(body)});
(async()=>{
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window,doc=w.document;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;w.HTMLElement.prototype.scrollIntoView=function(){};
 if(!w.crypto?.subtle)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 if(!w.TextEncoder)w.TextEncoder=TextEncoder;
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};}
 const calls=[];
 const offer={elegivel:'Sim',nome_oferta:'Cartão Consignado',valor_saque_disponivel:345.43,limite_cartao:3574.19,erro_informado:false};
 const jobs=[
  {id:'1',nome:'Ana',cpf:'22777039828',telefone:'11988887777',convenio:'amigoz_33',numero_matricula:'123',status:'concluida',modo:'saque',consultado_em:'2026-12-01T04:26:00Z',resultado:{saque:{status:'respondido',dados:{ofertas:[offer]}}}},
  {id:'2',nome:'Bia',cpf:'42188175883',status:'concluida',modo:'saque',consultado_em:'2026-12-01T04:27:00Z',resultado:{saque:{status:'respondido',dados:{ofertas:[]}}}},
  {id:'3',nome:'Caio',cpf:'02949551947',status:'erro',modo:'saque',consultado_em:'2026-12-01T04:28:00Z',resultado:{saque:{status:'erro',mensagem:'Não foi possível concluir a consulta na Amigoz.',detalhe:'CPF sem cartão ativo'}}},
  {id:'5',nome:'Edu',cpf:'11122233344',status:'aguardando',tentativas:1,modo:'saque',message:'A Amigoz recusou; nova tentativa automática em 30 minutos.',resultado:{saque:{status:'erro',mensagem:'Não foi possível concluir a consulta na Amigoz.'}}},
  {id:'4',nome:'Duda',cpf:'33369351803',status:'aguardando',modo:'saque',resultado:null}];
 w.fetch=async(u,o)=>{
  u=String(u);calls.push([u,o]);
  if(u.endsWith('/rpc/my_access'))return json({role:'admin',active:true,services:[]});
  if(u.endsWith('/rpc/crm_listar_campanhas_amigoz'))return json([{id:'camp1',nome:'Importação · PM SP · Amigoz',criado:'2026-12-01T04:21:09Z',leads:10000,pendentes:9632,concluidas:40,com_saque:3,sem_oferta:37,atencao:327,modo:'saque',
   posicao:1,consultas_antes:0,consultando:[{nome:'Duda',cpf:'33369351803'}]},
  {id:'camp2',nome:'Saque · SPPrev',criado:'2026-12-14T22:00:00Z',leads:6294,pendentes:6294,concluidas:0,com_saque:0,sem_oferta:0,atencao:0,modo:'saque',posicao:3,consultas_antes:9632,consultando:[]},
  {id:'camp3',nome:'Campanha pausada',criado:'2026-12-10T22:00:00Z',leads:10,pendentes:10,concluidas:0,com_saque:0,sem_oferta:0,atencao:0,modo:'saque',adiadas:10,posicao:null,consultas_antes:null,consultando:[]}]);
  if(u.includes('/rest/v1/amigoz_jobs')&&u.includes('import_id=eq.camp2'))return json([]);
  if(u.includes('/rest/v1/amigoz_jobs')){
   const status=new URL(u).searchParams.get('status');
   const params=new URL(u).searchParams;
   if(params.get('com_saque')==='is.true')return json(jobs.slice(0,1));
   if(params.get('com_saque')==='is.false')return json(jobs.slice(1,2));
   return json(status==='in.(erro,revisao)'?jobs.filter(j=>j.status==='erro'):jobs);
  }
  if(u.endsWith('/rpc/crm_refazer_falhas_amigoz'))return json(327);
  if(u.endsWith('/rpc/amigoz_exportar_estimativas'))return json(JSON.parse(o.body).p_items.map(()=>({base:200,prazo:96,motivo:'Simulação preliminar',version_id:6,
   tabelas:[3,3.25,3.5,3.75,3.98,4.5].map(taxa=>({taxa,troco:1000+taxa,regra_calculo:'limite_residual_v1',nome_tabela:'Tabela '+taxa}))})));
  if(u.endsWith('/rpc/crm_confirm_import')){const b=JSON.parse(o.body);return json({id:b.p_request_id,consultas:b.p_rows.length,clientes:b.p_rows.length,clientes_novos:0,clientes_atualizados:0});}
  return json([]);
 };
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 const run=c=>vm.runInContext(c,ctx);
 run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'a@b.c'}};currentAccess={role:'admin',active:true,services:[]};`);
 run(`navigate('campaigns')`);await tick();
 const card=doc.querySelector('[data-amigoz-campaign="camp1"]');
 assert.ok(card,'Cartão da campanha Amigoz');assert.equal(card.tagName,'BUTTON','Cartão clicável');
 assert.match(card.textContent,/3 com saque disponível · 37 sem oferta/,'Cartão separa com saque e sem oferta');
 // Ao vivo, como nas outras campanhas: quem está consultando agora, a posição na fila ou a pausa.
 assert.match(card.querySelector('.campaign-card-top').textContent,/Consultando agora/);assert.ok(card.querySelector('.live-dot'));
 assert.match(doc.querySelector('[data-amigoz-campaign="camp2"] .campaign-card-top').textContent,/Na fila · 3ª/);
 assert.match(doc.querySelector('[data-amigoz-campaign="camp3"] .campaign-card-top').textContent,/Pausada/);
 doc.querySelector('[data-amigoz-campaign="camp2"]').click();await tick();
 assert.match(doc.querySelector('#amigozCampaignLive').textContent,/9\.632 consulta\(s\) antes desta campanha \(3ª na fila\)/);
 doc.querySelector('[data-amigoz-campaign="camp3"]').click();await tick();
 assert.match(doc.querySelector('#amigozCampaignLive').textContent,/Campanha pausada/);
 doc.querySelector('[data-amigoz-campaign="camp1"]').click();await tick();
 const detail=doc.querySelector('#amigozCampaignDetail');
 assert.equal(doc.querySelector('#amigozCampaignLive').textContent,'Consultando agora: Duda · 333.693.518-03');
 assert.equal(detail.hidden,false,'Detalhe aberto');
 assert.equal(doc.querySelector('#amigozCampaignTitle').textContent,'Importação · PM SP · Amigoz');
 assert.match(doc.querySelector('#amigozCampaignCount').textContent,/368 de 10\.000 clientes/);
 const rows=[...doc.querySelectorAll('#amigozCampaignRows tr')].map(tr=>tr.textContent.replace(/\s+/g,' '));
 assert.equal(rows.length,5);
 assert.match(rows[0],/Com saque disponível.*R\$\s*345,43.*Cartão Consignado/);
 assert.match(rows[1],/Sem oferta/);assert.match(rows[2],/Erro.*Não foi possível concluir.*Amigoz: CPF sem cartão ativo/);assert.match(rows[4],/Na fila/);
 assert.match(rows[3],/Nova tentativa.*nova tentativa automática em 30 minutos/);
 const query=calls.filter(([u])=>u.includes('/rest/v1/amigoz_jobs')).pop()[0];
 assert.match(query,/tentativas/);assert.match(query,/import_id=eq\.camp1/);assert.match(query,/user_id=eq\.u1/);assert.match(query,/limit=51&offset=0/);
 // Com saque disponível e Sem oferta são contadores e filtros separados.
 const stats=doc.querySelector('#amigozCampaignStats').textContent.replace(/\s+/g,' ');
 assert.match(stats,/Com saque disponível\s*3/);assert.match(stats,/Sem oferta\s*37/);assert.doesNotMatch(stats,/Concluídas/);
 doc.querySelector('[data-amigoz-filter="com_saque"]').click();await tick();
 assert.match(calls.filter(([u])=>u.includes('/rest/v1/amigoz_jobs')).pop()[0],/com_saque=is\.true/);
 assert.match(doc.querySelector('#amigozCampaignRows').textContent,/Com saque disponível/);
 doc.querySelector('[data-amigoz-filter="sem_oferta"]').click();await tick();
 assert.match(calls.filter(([u])=>u.includes('/rest/v1/amigoz_jobs')).pop()[0],/status=eq\.concluida&com_saque=is\.false/);
 assert.match(doc.querySelector('#amigozCampaignRows').textContent,/Sem oferta/);
 // Filtro pelo contador "Com falha".
 doc.querySelector('[data-amigoz-filter="falha"]').click();await tick();
 assert.equal(doc.querySelectorAll('#amigozCampaignRows tr').length,1);
 assert.match(calls.filter(([u])=>u.includes('/rest/v1/amigoz_jobs')).pop()[0],/status=in\.\(erro,revisao\)/);
 // Refazer com falha: confirma e chama o banco com a campanha aberta.
 const retry=doc.querySelector('#amigozCampaignRetry');
 assert.equal(retry.hidden,false);assert.match(retry.textContent,/Refazer 327 com falha/);
 retry.click();await tick();
 const dialog=[...doc.querySelectorAll("dialog.confirm-dialog")].find(d=>d.querySelector("[data-answer]"));assert.ok(dialog,"Pede confirmação");assert.match(dialog.textContent,/327 consultas com falha/);
 dialog.querySelector('[data-answer="yes"]').click();await tick();
 const redo=calls.filter(([u])=>u.endsWith('/rpc/crm_refazer_falhas_amigoz'));
 assert.equal(redo.length,1);assert.deepEqual(JSON.parse(redo[0][1].body),{p_import_id:'camp1'});
 // Exportar: telefone e simulação Amigoz por tabela, como nas outras campanhas.
 let blob=null;w.URL.createObjectURL=b=>{blob=b;return 'blob:x';};w.URL.revokeObjectURL=()=>{};
 doc.querySelector('#amigozCampaignExport').click();await tick(30);
 assert.ok(blob,'Arquivo gerado');
 const csv=await new Promise(r=>{const f=new w.FileReader();f.onload=()=>r(f.result);f.readAsText(blob);});
 const lines=csv.replace(/^\ufeff/,'').split('\n');
 assert.match(lines[0],/^Nome;CPF;Telefone;Resultado;Saque disponível;/);assert.match(lines[0],/Saque líquido estimado · 3,00% a\.m\./);
 assert.match(lines[1],/^Ana;227\.770\.398-28;11988887777;Com saque disponível;345,43;/);assert.match(lines[1],/1003,00/);
 const sim=calls.filter(([u])=>u.endsWith('/rpc/amigoz_exportar_estimativas')).pop();
 assert.deepEqual(JSON.parse(sim[1].body).p_items[0],{cpf:'22777039828',convenio:'amigoz_33',matricula:'123'});
 // Abrir uma campanha Digi+/ConsigX fecha o detalhe Amigoz.
 doc.querySelector('#amigozCampaignClose').click();assert.equal(detail.hidden,true);

 // Importação em partes: todas as partes levam o id da primeira como p_campanha_id.
 const rowsToImport=[...Array(250)].map((_,i)=>({cpf:String(10000000000+i),nome:'N'+i,telefone:'11999999999'}));
 const before=calls.length;
 await run(`crmConfirmImportBatches({p_uf:'SP',p_convenio:'amigoz_33',p_servicos:['amigoz_saque'],p_rows:${JSON.stringify(rowsToImport)}},'11111111-1111-4111-8111-111111111111','base.csv',()=>{})`);
 const parts=calls.slice(before).filter(([u])=>u.endsWith('/rpc/crm_confirm_import')).map(([,o])=>JSON.parse(o.body));
 assert.equal(parts.length,3,'3 partes de até 100');
 assert.ok(parts.every(p=>p.p_campanha_id===parts[0].p_request_id),'Todas na campanha da primeira parte');
 assert.equal(new Set(parts.map(p=>p.p_request_id)).size,3,'Cada parte com id próprio');
 console.log('amigoz campaign detail ok');
})().catch(e=>{console.error(e);process.exit(1);});
