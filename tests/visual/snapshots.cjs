// Capturas de tela do painel com o Supabase simulado (sem rede), para comparar o visual antes e depois.
// Uso: node tests/visual/snapshots.cjs <pasta-de-saída>
const {chromium}=require('playwright');const path=require('path');const fs=require('fs');
const out=process.argv[2]||'snapshots';fs.mkdirSync(out,{recursive:true});
const dist=path.resolve(__dirname,'../../dist');
const seen=new Set();
(async()=>{
 const browser=await chromium.launch();
 const page=await browser.newPage({viewport:{width:Number(process.env.W||1440),height:900},deviceScaleFactor:1});
 page.on('pageerror',e=>console.log('pageerror',e.message));
 await page.route('**/*',async route=>{
  const url=new URL(route.request().url());
  if(url.hostname==='app.local'&&url.pathname.startsWith('/api/admin/')){
   const fixtures=require('./fixtures.cjs');
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(fixtures(url.pathname,url.searchParams,route.request()))});
  }
  if(url.hostname==='app.local'){
   const file=path.join(dist,decodeURIComponent(url.pathname==='/'?'/index.html':url.pathname));
   if(fs.existsSync(file))return route.fulfill({path:file});
   return route.fulfill({status:404,body:''});
  }
  if(url.hostname.endsWith('supabase.co')){
   seen.add(route.request().method()+' '+url.pathname);
   const fixtures=require('./fixtures.cjs');
   const body=fixtures(url.pathname,url.searchParams,route.request());
   return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
  }
  return route.fulfill({status:404,body:''});
 });
 await page.goto('http://app.local/');
 await page.evaluate(()=>{const k='apoiarcred-auth:'+window.SUPABASE_CONFIG.url;
  localStorage.setItem(k,JSON.stringify({access_token:'x',refresh_token:'y',expires_at:Math.floor(Date.now()/1000)+86400,user:{id:'00000000-0000-0000-0000-000000000001',email:'operador@exemplo.com'}}));});
 await page.reload();await page.waitForTimeout(1500);
 const pages=['dashboard','clients','opportunities','home','campaigns','settings','admin'];
 for(const p of pages){
  await page.evaluate(p=>navigate(p),p);await page.waitForTimeout(700);
  await page.screenshot({path:path.join(out,p+'.png'),fullPage:true});
 }
 // Módulos (pelo menu): saldo (lista; "Solicitar saldo" abre Digi+ ou Master), margem, saque com escolha do banco.
 for(const [id,file,steps] of [['saldo','module-saldo',[]],['saldo','module-saldo-pick',['[data-request-toggle]']],
  ['saldo','module-saldo-master',['[data-request-toggle]','.module-banks input[value="master"]']],['margem','module-margem',[]],
  ['saque','module-saque',[]],['saque','saque-historico',[]],['saque','module-saque-aki',['.module-banks input[value="aki_siape"]']]]){
  if(!await page.$(`aside nav [data-module="${id}"]`))continue;
  await page.click(`aside nav [data-module="${id}"]`);await page.waitForTimeout(900);
  for(const step of steps){await page.click(step);await page.waitForTimeout(400);}
  if(file==='saque-historico'){await page.evaluate(()=>document.querySelector('[data-amigoz-history="0"]')?.click());await page.waitForTimeout(500);}
  await page.screenshot({path:path.join(out,file+'.png'),fullPage:file==='saque-historico'});
 }
 // Saldo: a lista única (Digi+ e Master), com a coluna Ação.
 if(await page.$('aside nav [data-module="saldo"]')){
  await page.click('aside nav [data-module="saldo"]');await page.waitForTimeout(900);
  await page.screenshot({path:path.join(out,'saldo-lista.png'),fullPage:true});
 }
 // Configurações › Integrações e API e webhook; Administração › Parceiros (editando um parceiro).
 await page.evaluate(()=>{navigate('settings');switchSettings('integrations');});await page.waitForTimeout(900);
 await page.screenshot({path:path.join(out,'integracoes.png'),fullPage:true});
 await page.evaluate(()=>{navigate('settings');switchSettings('api');});await page.waitForTimeout(700);
 await page.screenshot({path:path.join(out,'api-webhook.png'),fullPage:false});
 await page.evaluate(()=>{navigate('admin');switchSettings('partners');});await page.waitForTimeout(900);
 await page.screenshot({path:path.join(out,'parceiros.png'),fullPage:true});
 // Configurações › Usuários da empresa: acesso por módulo (editando uma usuária com Saque liberado).
 await page.evaluate(()=>{currentAccess.tenant.permissions.push('usuarios.gerenciar');applyAccessUi();navigate('settings');switchSettings('users');});await page.waitForTimeout(900);
 await page.evaluate(()=>document.querySelector('[data-company-edit="u2"]')?.click());await page.waitForTimeout(400);
 await page.screenshot({path:path.join(out,'usuarios-acesso.png'),fullPage:true});
 if(await page.$('[data-edit-partner="p1"]')){await page.click('[data-edit-partner="p1"]');await page.waitForTimeout(900);
  await page.screenshot({path:path.join(out,'parceiro-editar.png'),fullPage:true});}
 // Configurações › Tabelas.
 await page.evaluate(()=>{navigate('settings');switchSettings('tables');});await page.waitForTimeout(900);
 await page.screenshot({path:path.join(out,'tabelas.png'),fullPage:true});
 await page.evaluate(()=>{const b=$('#bankTableBank');b.value='aki_siape';b.onchange();});await page.waitForTimeout(600);
 await page.screenshot({path:path.join(out,'tabelas-aki.png'),fullPage:true});
 // Diálogo do boleto e a tela de Atendimento.
 if(await page.$('aside nav [data-module="saldo"]')){
  await page.click('aside nav [data-module="saldo"]');await page.waitForTimeout(900);
  const boleto=await page.$('[data-boleto-pedido]');
  if(boleto){await boleto.click();await page.waitForTimeout(300);await page.screenshot({path:path.join(out,'boleto-dialog.png')});await page.keyboard.press('Escape');}
 }
 if(await page.$('aside nav button[data-page="atendimento"]:not([hidden])')){
  await page.evaluate(()=>navigate('atendimento'));await page.waitForTimeout(800);
  await page.screenshot({path:path.join(out,'atendimento.png'),fullPage:true});
  if(await page.$('[data-at-open="p4"]')){await page.evaluate(()=>document.querySelector('.at-col-andamento [data-at-open="p4"]').click());await page.waitForTimeout(400);
   await page.screenshot({path:path.join(out,'atendimento-revisao.png')});await page.keyboard.press('Escape');await page.waitForTimeout(200);}
 }
 // Solicitação de boleto: a página e o formulário aberto (Digi+).
 if(await page.$('aside nav button[data-page="boletos"]:not([hidden])')){
  await page.evaluate(()=>navigate('boletos'));await page.waitForTimeout(800);
  await page.screenshot({path:path.join(out,'boletos.png'),fullPage:true});
  // Aviso de revisão (desce do topo) e a janela de correção.
  await page.evaluate(()=>window.mostrarAvisoRevisao?.([{id:'p4',nome:'Juliana Martins',motivo:'endereco'}]));await page.waitForTimeout(600);
  await page.screenshot({path:path.join(out,'revisao-aviso.png'),clip:{x:0,y:0,width:Number(process.env.W||1440),height:220}});
  if(await page.$('#revPendentes [data-revisao-open]')){await page.click('#revPendentes [data-revisao-open]');await page.waitForTimeout(400);
   await page.screenshot({path:path.join(out,'revisao-dialog.png')});await page.keyboard.press('Escape');await page.waitForTimeout(200);}
  await page.fill('#boletoDiretoCpf','52998224725');await page.click('#boletoDiretoForm button[type="submit"]');await page.waitForTimeout(300);
  await page.evaluate(()=>document.querySelector('.boleto-dialog [name="produto"]')?.click());await page.waitForTimeout(300);
  await page.screenshot({path:path.join(out,'boleto-direto-dialog.png')});await page.keyboard.press('Escape');
 }
 // Menu de conta aberto (quando existir).
 if(await page.$('#accountMenuButton')){await page.click('#accountMenuButton');await page.waitForTimeout(200);
  await page.screenshot({path:path.join(out,'account-menu.png'),clip:{x:Math.max(0,Number(process.env.W||1440)-540),y:0,width:Math.min(540,Number(process.env.W||1440)),height:260}});await page.keyboard.press('Escape');}
 // Detalhe de uma campanha.
 await page.evaluate(()=>{navigate('campaigns');activeCampaign='c1';renderCampaigns();});await page.waitForTimeout(700);
 await page.screenshot({path:path.join(out,'campaign-detail.png'),fullPage:true});
 await page.evaluate(()=>showLogin());await page.waitForTimeout(300);
 await page.screenshot({path:path.join(out,'login.png')});
 fs.writeFileSync(path.join(out,'requests.txt'),[...seen].sort().join('\n'));
 await browser.close();
})().catch(e=>{console.error(e);process.exit(1);});
