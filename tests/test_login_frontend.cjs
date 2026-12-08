// Login: "Manter conectado", "Esqueci a senha" e criação da nova senha pelo link do e-mail.
const assert=require('assert'),vm=require('vm');
const {setup,response}=require('./test_frontend.cjs');
const key='apoiarcred-auth:https://test.supabase.co';
const tokenOk=u=>u.includes('/token?')?response({access_token:'a',refresh_token:'r',expires_in:3600,user:{id:'u1',email:'ana@exemplo.com'}}):response([]);
(async()=>{
 // Marcado: a sessão fica no navegador.
 let t=setup();t.handler(async u=>tokenOk(String(u)));
 assert.equal(t.get('#rememberMe').checked,true);
 t.get('#email').value='ana@exemplo.com';t.get('#password').value='senha123';
 await t.get('#login').onsubmit({preventDefault(){}});
 assert.equal(t.get('#appShell').hidden,false);
 assert.ok(t.window.localStorage.getItem(key));assert.equal(t.window.sessionStorage.getItem(key),null);

 // Desmarcado: só nesta aba.
 t=setup();t.handler(async u=>tokenOk(String(u)));
 t.get('#rememberMe').checked=false;
 t.get('#email').value='ana@exemplo.com';t.get('#password').value='senha123';
 await t.get('#login').onsubmit({preventDefault(){}});
 assert.equal(t.window.localStorage.getItem(key),null);assert.ok(t.window.sessionStorage.getItem(key));

 // Esqueci a senha: leva o e-mail digitado, valida e pede o link ao Supabase.
 t=setup();let recover=null;
 t.handler(async(u,o)=>{u=String(u);if(u.includes('/auth/v1/recover')){recover={u,body:JSON.parse(o.body)};return response({});}return response([]);});
 t.get('#email').value='ana@exemplo.com';
 t.get('#forgotPassword').onclick();
 assert.equal(t.get('#forgotView').hidden,false);assert.equal(t.get('#loginView').hidden,true);
 assert.equal(t.get('#forgotEmail').value,'ana@exemplo.com');
 t.get('#forgotEmail').value='x';await t.get('#forgotForm').onsubmit({preventDefault(){}});
 assert.match(t.get('#forgotStatus').textContent,/e-mail válido/);assert.equal(recover,null);
 t.get('#forgotEmail').value='ana@exemplo.com';await t.get('#forgotForm').onsubmit({preventDefault(){}});
 assert.deepEqual(recover.body,{email:'ana@exemplo.com'});
 assert.match(recover.u,/redirect_to=https%3A%2F%2Fpainel\.test%2F/);
 assert.match(t.get('#forgotStatus').textContent,/receber um link/);assert.equal(t.get('#forgotStatus').dataset.tone,'ok');
 t.get('#forgotBack').onclick();assert.equal(t.get('#loginView').hidden,false);

 // Link do e-mail: abre "Nova senha", valida, salva e entra.
 t=setup();let put=null;
 t.window.history.replaceState(null,'','/#access_token=rec&refresh_token=rr&expires_in=3600&type=recovery');
 t.handler(async(u,o)=>{u=String(u);if(u.endsWith('/auth/v1/user')){if(o?.method==='PUT'){put=JSON.parse(o.body);}return response({id:'u1',email:'ana@exemplo.com'});}return response([]);});
 assert.equal(vm.runInContext('readRecoveryLink()',t.ctx),true);
 await new Promise(r=>setTimeout(r,10));
 assert.equal(t.get('#resetView').hidden,false);assert.equal(t.get('#resetEmail').textContent,'ana@exemplo.com');
 assert.equal(t.window.location.hash,'','O token sai da barra de endereço');
 t.get('#newPassword').value='curta';await t.get('#resetForm').onsubmit({preventDefault(){}});
 assert.match(t.get('#resetStatus').textContent,/8 caracteres/);
 t.get('#newPassword').value='novaSenha1';t.get('#newPassword2').value='outra';await t.get('#resetForm').onsubmit({preventDefault(){}});
 assert.match(t.get('#resetStatus').textContent,/não são iguais/);assert.equal(put,null);
 t.get('#newPassword2').value='novaSenha1';await t.get('#resetForm').onsubmit({preventDefault(){}});
 assert.deepEqual(put,{password:'novaSenha1'});
 assert.equal(t.get('#appShell').hidden,false,'Entra no painel depois de salvar');

 // Link vencido.
 t=setup();t.window.history.replaceState(null,'','/#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid');
 assert.equal(vm.runInContext('readRecoveryLink()',t.ctx),false);
 assert.match(t.get('#loginError').textContent,/expirou/);
 console.log('login ok');
})().catch(e=>{console.error(e);process.exit(1);});
