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
 // Módulos (pelo menu): saldo com Digi+ e Master, margem com estado e convênio, saque direto no Amigoz.
 for(const [id,file,after] of [['saldo','module-saldo',null],['saldo','module-saldo-master','master'],['margem','module-margem',null],['saque','module-saque',null]]){
  if(!await page.$(`aside nav [data-module="${id}"]`))continue;
  await page.click(`aside nav [data-module="${id}"]`);await page.waitForTimeout(900);
  if(after){await page.click(`.module-banks input[value="${after}"]`);await page.waitForTimeout(300);}
  await page.screenshot({path:path.join(out,file+'.png'),fullPage:false});
 }
 // Pedidos: lista no saldo (Digi+), diálogo do boleto e a tela de Atendimento.
 if(await page.$('aside nav [data-module="saldo"]')){
  await page.click('aside nav [data-module="saldo"]');await page.waitForTimeout(900);
  const list=await page.$('.pedidos-card');
  if(list){await list.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(out,'pedidos.png'),fullPage:false});}
  const boleto=await page.$('[data-boleto-pedido]');
  if(boleto){await boleto.click();await page.waitForTimeout(300);await page.screenshot({path:path.join(out,'boleto-dialog.png')});await page.keyboard.press('Escape');}
 }
 if(await page.$('aside nav button[data-page="atendimento"]:not([hidden])')){
  await page.evaluate(()=>navigate('atendimento'));await page.waitForTimeout(800);
  await page.screenshot({path:path.join(out,'atendimento.png'),fullPage:true});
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
