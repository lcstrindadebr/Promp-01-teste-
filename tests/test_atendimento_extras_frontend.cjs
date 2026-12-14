// Atendimento: dados adicionais do cliente (botão ao lado de "Assumir pedido").
// IA do boleto: a equipe assume a conversa real, escreve ao atendente do Digi+ e dá o desfecho.
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const {JSDOM}=require('jsdom');
const tick=async(n=8)=>{for(let i=0;i<n;i++)await new Promise(r=>setTimeout(r,0));};
const json=(body,status=200)=>({ok:status<400,status,json:async()=>body,text:async()=>JSON.stringify(body)});
const modulos=[{id:'saldo',nome:'Consulta de saldo',descricao:'',icone:'wallet',ordem:1,resultados:[],provedores:[
 {id:'digimais',nome:'Digi+',tipo:'api_robo',servico:'digimais_saldo_parcela',individual:true,lote:true}]}];
const services=[{id:'digimais_saldo_parcela',enabled:true,allow_individual:true,allow_campaign:true}];
const now=new Date().toISOString();
function load(state){
 const source=fs.readFileSync('dist/index.html','utf8');
 const scripts=[...source.matchAll(/<script src="([^"?]+)(?:\?[^"]*)?"/g)].map(m=>m[1]).filter(s=>s!=='supabase-config.js'&&!s.startsWith('vendor/'));
 const dom=new JSDOM(source.replace(/<script\b[^>]*><\/script>/g,''),{url:'https://painel.test/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;
 w.SUPABASE_CONFIG={url:'https://test.supabase.co',key:'sb_publishable_test'};
 w.setInterval=()=>0;state.timers=[];const st=w.setTimeout;w.setTimeout=(f,ms)=>ms>=1000?(state.timers.push(f),0):st(f,ms);
 w.HTMLElement.prototype.scrollIntoView=function(){};w.confirm=()=>true;w.prompt=()=>state.prompt??'';
 if(!w.crypto?.randomUUID)Object.defineProperty(w,'crypto',{value:require('crypto').webcrypto});
 const proto=w.HTMLDialogElement?.prototype;if(proto&&!proto.showModal){proto.showModal=function(){this.open=true;};proto.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};}
 w.matchMedia=w.matchMedia||(()=>({matches:false,addEventListener(){},removeEventListener(){}}));
 w.fetch=async(u,o={})=>{
  u=String(u);const body=typeof o.body==='string'?JSON.parse(o.body):null;
  if(u.endsWith('/api/admin/ia-boleto'))return json({data:{provedor:'anthropic',modelo:'m',configurada:true,provedores:[{id:'anthropic',nome:'Claude',configurada:true,final:'1234',modelo:'m'}]}});
  if(u.includes('/rest/v1/pedidos?'))return json([]);
  const rpc=u.match(/\/rpc\/([a-z_]+)/)?.[1];
  if(rpc)(state.calls[rpc]=state.calls[rpc]||[]).push(body);
  if(rpc==='atendimento_listar')return json(body.p_abertos===false?[]:state.fila);
  if(rpc==='atendimento_adicionais'){
   const d=Object.fromEntries(Object.entries(body.p_dados).filter(([,v])=>v));if(d.telefone_2)d.telefone_2=d.telefone_2.replace(/\D/g,'');
   state.fila=state.fila.map(p=>p.id===body.p_id?{...p,adicionais:d}:p);return json({});
  }
  if(rpc==='admin_ia_boleto_config')return json({prompt:'Prompt principal',ativo:false,opcao_atendente:'atendente',max_turnos:20,simultaneas:9,espera_atendente_min:90,hora_inicio:8,hora_fim:18});
  if(rpc==='admin_ia_boleto_casos')return json({teste:state.conversa?.id||null,casos:state.casos||[]});
  if(rpc==='admin_ia_boleto_conversas')return json(state.historico||[]);
  if(rpc==='admin_ia_boleto_acompanhar')return json(state.conversa);
  if(rpc==='admin_ia_boleto_assumir'){Object.assign(state.conversa,body.p_assumir?{equipe:true,equipe_eu:true,equipe_nome:'Lucas'}:{equipe:false,equipe_eu:false,equipe_nome:null,pendentes:[]});return json(state.conversa);}
  if(rpc==='admin_ia_boleto_enviar'){state.conversa.pendentes=[...(state.conversa.pendentes||[]),{texto:body.p_texto,por:'Lucas'}];return json(state.conversa);}
  if(rpc==='admin_ia_boleto_finalizar'){Object.assign(state.conversa,{situacao:body.p_situacao,equipe:false});return json(state.conversa);}
  if(rpc==='painel_resumo')return json({contagens:[],atencao:[],concluidas_hoje:{},campanhas_ativas:[]});
  return json([]);
 };
 const ctx=dom.getInternalVMContext();
 for(const s of scripts)vm.runInContext(fs.readFileSync('dist/'+s,'utf8'),ctx,{filename:s});
 vm.runInContext('askConfirm=async()=>true',ctx);
 return {w,doc:w.document,run:c=>vm.runInContext(c,ctx)};
}
const login=(run,access)=>run(`authenticated=true;session={access_token:'t',expires_at:Date.now()/1000+3600,user:{id:'u1',email:'operador@exemplo.com'}};currentAccess=${JSON.stringify(access)};applyAccessUi();navigate('dashboard');`);

(async()=>{
 // ---------- Atendimento: dados adicionais ----------
 const base={modulo:'boleto',provedor:'digimais',cpf:'52998224725',produto:'cartao_consignado',dados:{email:'m@x.com'},resultado:{},created_at:now,empresa:'Promotora',adicionais:{}};
 const state={calls:{},fila:[{...base,id:'k1',nome:'Isabel',status:'aguardando'},{...base,id:'k2',nome:'Bia',status:'solicitado',atendente:'Equipe'}]};
 const {w,doc,run}=load(state);
 login(run,{role:'admin',active:true,services,modulos});await tick(20);
 run(`navigate('atendimento')`);await tick(20);
 doc.querySelector('.at-card[data-at-item="k1"] [data-at-open]').click();await tick(10);
 const dialog=()=>doc.querySelector('dialog[open]');
 // Na fila: o botão fica ao lado de "Assumir pedido".
 const linha=dialog().querySelector('[data-at-take="k1"]').closest('.actions');
 const extra=linha.querySelector('[data-at-extra-toggle="k1"]');
 assert.ok(extra,'Botão de dados adicionais ao lado de Assumir pedido');
 assert.equal(extra.textContent,'Acrescentar dados do cliente');
 const form=()=>dialog().querySelector('form[data-at-adicionais="k1"]');
 assert.equal(form().hidden,true,'Formulário fechado');
 extra.click();await tick(2);
 assert.equal(form().hidden,false,'Clique abre o formulário');
 assert.deepEqual([...form().querySelectorAll('input,textarea')].map(i=>i.name),['nome_mae','nome_pai','email_2','telefone_2','endereco_2','informacoes_adicionais']);
 const set=(k,v)=>{form().querySelector(`[name="${k}"]`).value=v;};
 set('nome_mae','Maria Perim');set('email_2','sem-arroba');
 form().requestSubmit();await tick(5);
 assert.equal(form().querySelector('[name="email_2"]').checkValidity(),false,'O navegador barra o e-mail inválido');
 assert.ok(!state.calls.atendimento_adicionais,'Nada enviado com e-mail inválido');
 // Telefone sem DDD: a checagem do painel barra.
 set('email_2','');set('telefone_2','9999');form().requestSubmit();await tick(5);
 assert.match(form().querySelector('[role="status"]').textContent,/DDD/);assert.ok(!state.calls.atendimento_adicionais);
 set('email_2','isabel2@exemplo.com');set('telefone_2','(11) 97777-6666');set('endereco_2','Rua B, 2 - Santo Antônio de Posse/SP');
 form().requestSubmit();await tick(20);
 assert.deepEqual(state.calls.atendimento_adicionais,[{p_id:'k1',p_dados:{nome_mae:'Maria Perim',nome_pai:null,email_2:'isabel2@exemplo.com',telefone_2:'(11) 97777-6666',endereco_2:'Rua B, 2 - Santo Antônio de Posse/SP',informacoes_adicionais:null}}]);
 const lista=dialog().querySelector('.at-extras-lista');
 assert.ok(lista,'Dados adicionais aparecem no detalhe');
 assert.match(lista.textContent,/Nome da mãe.*Maria Perim/s);assert.match(lista.textContent,/Segundo telefone.*\(11\) 97777-6666/s);
 assert.doesNotMatch(lista.textContent,/Nome do pai/,'Campo vazio não aparece');
 assert.equal(dialog().querySelector('[data-at-extra-toggle="k1"]').textContent,'Editar dados adicionais');
 assert.equal(form().hidden,true,'Formulário fecha depois de salvar');
 // Atualização automática não apaga o que está sendo digitado.
 dialog().querySelector('[data-at-extra-toggle="k1"]').click();set('nome_pai','José');
 run(`atendimentoRefresh()`);await tick(20);
 assert.equal(form().querySelector('[name="nome_pai"]').value,'José','Digitação preservada');
 dialog().querySelector('[data-at-close]').click();
 // Em atendimento: o botão fica no bloco de dados adicionais.
 doc.querySelector('.at-card[data-at-item="k2"] [data-at-open]').click();await tick(10);
 assert.ok(dialog().querySelector('.at-extras-head [data-at-extra-toggle="k2"]'),'Em atendimento: botão no bloco');
 assert.ok(dialog().querySelector('form[data-at-answer="k2"]'),'Resposta continua disponível');
 dialog().querySelector('[data-at-close]').click();

 // ---------- IA do boleto: equipe assume a conversa ----------
 state.casos=[{id:'k1',nome:'Isabel',cpf:'52998224725',empresa:'Promotora',created_at:now,dados:{email:'m@x.com'},adicionais:{nome_mae:'Maria Perim',telefone_2:'11977776666'}}];
 state.conversa={id:'c1',situacao:'em_andamento',teste:true,nome:'Isabel',empresa:'Promotora',atualizado_em:now,equipe:false,equipe_eu:false,pendentes:[],
  mensagens:[{de:'sistema',texto:'Robô iniciou o teste.',em:Date.now()/1000},{de:'atendente',texto:'Poderia informar o nome completo da sua mãe?',em:Date.now()/1000}]};
 run(`navigate('settings');switchSettings('ia-boleto')`);await tick(30);
 // Variáveis novas no prompt e na prévia do caso real.
 assert.ok(doc.querySelector('#iaRealVars [data-var="nome_mae"]'),'Variável nome da mãe');
 assert.ok(doc.querySelector('#iaRealVars [data-var="email_2"]'),'Variável segundo e-mail');
 doc.querySelector('#iaRealPedido').value='k1';doc.querySelector('#iaRealPedido').onchange();
 doc.querySelector('#iaRealPrompt').value='Mãe: {{nome_mae}} · Tel 2: {{telefone_2}} · Pai: {{nome_pai}}.';doc.querySelector('#iaRealPrompt').dispatchEvent(new w.Event('input'));
 assert.equal(doc.querySelector('#iaRealPrevia').textContent,'Mãe: Maria Perim · Tel 2: (11) 97777-6666 · Pai: .');
 // Teste em andamento: dá para assumir; ainda sem caixa de escrever.
 const btn=id=>doc.querySelector('#'+id);
 assert.equal(btn('iaRealAssumir').hidden,false,'Assumir aparece com o chat aberto');
 assert.equal(btn('iaRealDevolver').hidden,true);assert.equal(btn('iaRealEquipe').hidden,true,'Sem caixa antes de assumir');
 btn('iaRealAssumir').click();await tick(20);
 assert.deepEqual(state.calls.admin_ia_boleto_assumir,[{p_conversa:'c1',p_assumir:true}]);
 assert.equal(btn('iaRealEquipe').hidden,false,'Caixa de escrever aparece');
 assert.equal(btn('iaRealAssumir').hidden,true);assert.equal(btn('iaRealDevolver').hidden,false);
 assert.match(btn('iaRealSituacao').textContent,/Equipe no comando · Lucas/);
 btn('iaRealTexto').value='  O nome da minha mãe é Maria Perim. ';
 btn('iaRealTexto').dispatchEvent(new w.KeyboardEvent('keydown',{key:'Enter',bubbles:true}));await tick(20);
 assert.deepEqual(state.calls.admin_ia_boleto_enviar,[{p_conversa:'c1',p_texto:'O nome da minha mãe é Maria Perim.'}]);
 assert.equal(btn('iaRealTexto').value,'','Campo limpo depois de enviar');
 assert.match(doc.querySelector('#iaRealLog .is-pending').textContent,/Equipe · Lucas · enviando….*Maria Perim/s,'Mensagem esperando o robô');
 // O robô enviou: aparece como mensagem da equipe.
 state.conversa.pendentes=[];state.conversa.mensagens.push({de:'equipe',texto:'O nome da minha mãe é Maria Perim.',por:'Lucas',em:Date.now()/1000});
 run(`switchSettings('ia-boleto')`);await tick(20);
 const enviada=doc.querySelector('#iaRealLog .ia-msg-equipe:not(.is-pending)');
 assert.ok(enviada,'Mensagem da equipe no chat');assert.match(enviada.textContent,/Equipe · Lucas/);
 // Outra pessoa da equipe assumiu: vê quem está, pode assumir no lugar, sem caixa de escrever.
 Object.assign(state.conversa,{equipe_eu:false,equipe_nome:'Paula'});run(`switchSettings('ia-boleto')`);await tick(20);
 assert.equal(btn('iaRealEquipe').hidden,true);assert.match(btn('iaRealAssumir').textContent,/Assumir no lugar de Paula/);
 assert.match(btn('iaRealInfo').textContent,/Paula está escrevendo ao atendente/);
 btn('iaRealAssumir').click();await tick(20);
 // Desfecho dado pela equipe.
 btn('iaRealConfirmar').click();await tick(20);
 assert.deepEqual(state.calls.admin_ia_boleto_finalizar,[{p_conversa:'c1',p_situacao:'boleto_enviado'}]);
 assert.equal(btn('iaRealEquipe').hidden,true,'Conversa encerrada: sem caixa');assert.equal(btn('iaRealAssumir').hidden,true);
 // Histórico: conversa da fila em andamento pode ser acompanhada e assumida.
 state.historico=[{id:'c2',nome:'Valdemir',empresa:'Promotora',iniciado_em:now,situacao:'em_andamento',teste:false,equipe:false,mensagens:[{de:'atendente',texto:'Olá'}]}];
 state.conversa={id:'c2',situacao:'em_andamento',teste:false,nome:'Valdemir',empresa:'Promotora',atualizado_em:now,equipe:false,pendentes:[],mensagens:[{de:'atendente',texto:'Olá'}]};
 btn('iaHistRecarregar').click();await tick(20);
 doc.querySelector('[data-ia-acompanhar="c2"]').click();await tick(20);
 assert.equal(btn('iaRealNome').textContent,'Valdemir · Promotora');assert.match(btn('iaRealInfo').textContent,/Conversa da fila/);
 assert.equal(btn('iaRealAssumir').hidden,false,'Conversa da fila também pode ser assumida');
 assert.equal(btn('iaRealIniciar').disabled,false,'Acompanhar conversa da fila não bloqueia novo teste');
 console.log('atendimento extras e IA equipe frontend ok');
})().catch(e=>{console.error(e);process.exit(1);});
