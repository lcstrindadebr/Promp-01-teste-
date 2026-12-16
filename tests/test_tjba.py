import asyncio,importlib.util,sys,unittest
from pathlib import Path
from unittest.mock import AsyncMock,MagicMock,patch
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT/'vps'));import tjba
class ParseTests(unittest.TestCase):
 def test_decimal_values(self):
  for raw,want in [('R$ 1.234,56','1234.56'),('0,00','0.00'),('-10,25','-10.25'),('-R$ 28,85','-28.85'),('(15,50)','-15.50'),('1.234','1234.00'),('',''),('—','')]:self.assertEqual(tjba.parse_brl(raw),want or None)
 def test_available_header_not_fixed_index(self):
  self.assertEqual(tjba.available_index(['Serviço','Margem Disponível (R$)','Margem Total']),1)
  with self.assertRaises(tjba.Review):tjba.available_index(['Serviço','Total','Utilizada'])
 def test_only_one_verified_active(self):
  self.assertEqual(tjba.active_index(['Matrícula','Situação'],[['001','Inativo'],['002','Ativo']]),1)
  self.assertIsNone(tjba.active_index(['Matrícula','Situação'],[['001','Ativo'],['002','Ativo']]))
  self.assertIsNone(tjba.active_index(['Matrícula','Outro'],[['001','Ativo']]))
 def test_cpf_and_status(self):
  self.assertEqual(tjba.normalize_cpf('123'), '00000000123')
  result=tjba.job_result({'status':'consultado','emprestimo_disponivel':'0.00','cartao_disponivel':'-10.25','matricula':'00001'})
  self.assertEqual(result['emprestimo_disponivel'],'0.00');self.assertNotIn('saldo_liquidacao',result)
  self.assertEqual(tjba.job_result({'status':'revisao_matricula'})['status'],'revisao')
class SessionTests(unittest.IsolatedAsyncioTestCase):
 async def test_disabled_never_opens_browser(self):
  s=tjba.Session();r=await s.run({'cpf':'123','user_id':'u'},{'enabled':False},AsyncMock())
  self.assertEqual(r['status'],'revisao');self.assertIsNone(s.browser)
 async def test_same_session_for_three_cpfs_and_isolated_error(self):
  s=tjba.Session();s.identity=('u','rev');s.browser=MagicMock();s.browser.close=AsyncMock();s.page=MagicMock();s.page.is_closed.return_value=False
  with patch.object(tjba,'consult',new_callable=AsyncMock) as consult:
   consult.side_effect=[{'status':'consultado','emprestimo_disponivel':'0.00','cartao_disponivel':'-1.00'},tjba.Review('revisao_matricula','Revisar'),{'status':'nao_encontrado'}]
   result=[]
   for cpf in ('1','2','3'):result.append(await s.run({'cpf':cpf,'user_id':'u'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock()))
   self.assertEqual([r['status'] for r in result],['concluida','revisao','nao_encontrado']);self.assertEqual(consult.await_count,3);s.browser.close.assert_not_called()
 async def test_expiration_blocks_repeated_login_until_new_revision(self):
  s=tjba.Session();s.identity=('u','rev');s.browser=MagicMock();s.browser.close=AsyncMock();s.page=MagicMock();s.page.is_closed.return_value=False
  # Senha recusada pelo portal: fica pausado até salvarem o acesso de novo.
  with patch.object(tjba,'consult',new_callable=AsyncMock,side_effect=tjba.Review('sessao_expirada','O portal informou usuário ou senha inválidos.',{'invalid_password':True})) as consult:
   a=await s.run({'cpf':'1','user_id':'u'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
   b=await s.run({'cpf':'2','user_id':'u'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
   self.assertEqual(a['tjba_status'],'sessao_expirada');self.assertEqual(b['tjba_status'],'sessao_expirada');self.assertEqual(consult.await_count,1)
 async def test_unconfirmed_login_waits_and_retries_instead_of_refusing_jobs(self):
  # "Voltou ao formulário de login": a próxima consulta espera alguns minutos e tenta de novo, sem queimar a fila.
  s=tjba.Session();s.identity=('u','rev');s.browser=MagicMock();s.browser.close=AsyncMock();s.page=MagicMock();s.page.is_closed.return_value=False
  clock=[1000.0]
  async def sleep(seconds):clock[0]+=seconds
  ok={'status':'consultado','matricula':'1','emprestimo_disponivel':'1','cartao_disponivel':'1'}
  with patch.object(tjba,'consult',new_callable=AsyncMock,side_effect=[tjba.Review('sessao_expirada','O portal voltou ao formulário de login.',{'retryable_login':True}),ok]) as consult,\
   patch.object(tjba.time,'monotonic',side_effect=lambda:clock[0]),patch.object(tjba.asyncio,'sleep',side_effect=sleep) as slept,\
   patch.dict(sys.modules,{'playwright.async_api':LoanOnlyAndMigrationTests().fake_playwright()}),patch.object(tjba,'login_with_retries',new=AsyncMock()),\
   patch.object(tjba,'install_handlers',new=AsyncMock()),patch.object(tjba,'launch_options',return_value={}):
   a=await s.run({'cpf':'1','user_id':'u'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
   progress=AsyncMock()
   b=await s.run({'cpf':'2','user_id':'u'},{'enabled':True,'revision':'rev','username':'U'},progress)
  self.assertEqual(a['tjba_status'],'sessao_expirada');self.assertEqual(b['status'],'concluida');self.assertEqual(consult.await_count,2)
  self.assertGreaterEqual(sum(c.args[0] for c in slept.await_args_list),tjba.LOGIN_RETRY_SECONDS)
  self.assertIn('refazer o login',progress.await_args_list[0].args[1])
 async def test_search_timeout_keeps_the_logged_session(self):
  # Pesquisa lenta depois do login: a próxima consulta volta ao formulário, sem novo login.
  s=tjba.Session();s.identity=('u','rev');s.browser=MagicMock();s.browser.close=AsyncMock();s.page=MagicMock();s.page.is_closed.return_value=False
  class TimeoutError(Exception):pass
  async def slow(page,cpf,on_step=None,**k):
   await on_step(50,'Enviar pesquisa e aguardar retorno ConsigX');raise TimeoutError('Timeout 20000ms exceeded')
  with patch.object(tjba,'consult',new=AsyncMock(side_effect=slow)),patch.object(tjba,'login_with_retries',new_callable=AsyncMock) as login:
   r=await s.run({'cpf':'1','user_id':'u'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
  self.assertEqual(r['status'],'erro');s.browser.close.assert_not_called();self.assertIsNotNone(s.page);login.assert_not_called()
 async def test_timeout_before_search_still_recreates_the_session(self):
  s=tjba.Session();s.identity=('u','rev');s.browser=MagicMock();s.browser.close=AsyncMock();s.page=MagicMock();s.page.is_closed.return_value=False
  class TimeoutError(Exception):pass
  async def slow(page,cpf,on_step=None,**k):
   await on_step(35,'Preparar formulário TJBA');raise TimeoutError('Timeout')
  browser=s.browser
  with patch.object(tjba,'consult',new=AsyncMock(side_effect=slow)):
   await s.run({'cpf':'1','user_id':'u'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
  browser.close.assert_awaited();self.assertIsNone(s.page)
 async def test_colleagues_share_the_company_session(self):
  # Same company access (username + revision): no new login when the job owner changes.
  s=tjba.Session();s.identity=('u','rev');s.browser=MagicMock();s.browser.close=AsyncMock();s.page=MagicMock();s.page.is_closed.return_value=False
  with patch.object(tjba,'consult',new_callable=AsyncMock,return_value={'status':'consultado','matricula':'1','emprestimo_disponivel':'1','cartao_disponivel':'1'}),patch.object(tjba,'login_with_retries',new_callable=AsyncMock) as login:
   for owner in ('colega-1','colega-2'):await s.run({'cpf':'1','user_id':owner},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
  login.assert_not_called();s.browser.close.assert_not_called()
class WorkerRouteTests(unittest.IsolatedAsyncioTestCase):
 async def test_tjba_progress_uses_tjba_table_and_credentials_stay_worker_only(self):
  import importlib.util,os
  with patch.dict(os.environ,{'SUPABASE_URL':'https://test.invalid','SUPABASE_SERVICE_ROLE_KEY':'sb_secret_fake','ROBOT_MODE':'live'}):
   spec=importlib.util.spec_from_file_location('worker_tjba_test',ROOT/'vps/worker.py');worker=importlib.util.module_from_spec(spec);spec.loader.exec_module(worker)
  calls=[]
  def request(path,payload=None,method='POST',timeout=30):
   calls.append((path,payload,method))
   if path=='rpc/get_tjba_credentials':return {'enabled':True,'revision':'rev','username':'TESTE','password':'FAKE'}
  class Adapter:
   async def run(self,job,credentials,on_progress):
    await on_progress(35,'Consultar');return {'status':'concluida','emprestimo_disponivel':'0.00'}
  with patch.object(worker,'request',side_effect=request):
   result=await worker.process_tjba({'id':'j','user_id':'u','cpf':'123'},Adapter())
  self.assertEqual(result['status'],'concluida');self.assertTrue(any(p=='tjba_jobs?id=eq.j' for p,_,_ in calls));self.assertFalse(any('consulta_jobs' in p for p,_,_ in calls));self.assertNotIn('FAKE',str(result))

 async def test_tjba_job_with_login_uses_that_login_credentials(self):
  import importlib.util,os
  with patch.dict(os.environ,{'SUPABASE_URL':'https://test.invalid','SUPABASE_SERVICE_ROLE_KEY':'sb_secret_fake','ROBOT_MODE':'live'}):
   spec=importlib.util.spec_from_file_location('worker_tjba_login_test',ROOT/'vps/worker.py');worker=importlib.util.module_from_spec(spec);spec.loader.exec_module(worker)
  calls=[];seen={}
  def request(path,payload=None,method='POST',timeout=30):
   calls.append((path,payload,method))
   if path=='rpc/get_consigx_job_credentials':return {'enabled':True,'revision':'r2','username':'PREV','password':'FAKE'}
  class Adapter:
   async def run(self,job,credentials,on_progress):
    seen.update(credentials);return {'status':'concluida'}
  with patch.object(worker,'request',side_effect=request):
   await worker.process_tjba({'id':'j2','user_id':'u','cpf':'123','robot_slot':2,'login_id':'l1'},Adapter())
  self.assertIn(('rpc/get_consigx_job_credentials',{'p_job':'j2'},'POST'),calls)
  self.assertFalse(any(p in ('rpc/get_tjba_credentials','rpc/get_tjba_robot_credentials') for p,_,_ in calls))
  self.assertEqual(seen.get('username'),'PREV')

class RecoveryTests(unittest.IsolatedAsyncioTestCase):
 async def test_retry_only_before_submission_and_keep_diagnostics(self):
  import os
  from robot_failures import diagnose
  from urllib.error import HTTPError
  self.assertEqual(diagnose(HTTPError('https://user:secret@example.invalid',407,'',None,None))['categoria'],'proxy_autenticacao')
  diagnostic=diagnose(RuntimeError('net::ERR_PROXY_CONNECTION_FAILED https://user:secret@example.invalid'))
  self.assertEqual(diagnostic['codigo'],'ERR_PROXY_CONNECTION_FAILED')
  self.assertNotIn('secret',str(diagnostic))
  with patch.dict(os.environ,{'SUPABASE_URL':'https://test.invalid','SUPABASE_SERVICE_ROLE_KEY':'fake'}):
   spec=importlib.util.spec_from_file_location('worker_recovery_test',ROOT/'vps/worker.py')
   worker=importlib.util.module_from_spec(spec)
   spec.loader.exec_module(worker)
  failed={'status':'erro','resultado_tjba':{'diagnostico':{**diagnostic,'repetir':True}}}
  process=AsyncMock(side_effect=[failed,{'status':'concluida'}])
  session=AsyncMock()
  with patch.object(worker.asyncio,'sleep',new=AsyncMock()):
   result=await worker.run_with_recovery(process,{},session,'Teste')
  self.assertEqual(process.await_count,2)
  session.close.assert_awaited_once()
  self.assertIn('ERR_PROXY_CONNECTION_FAILED',result['message'])
  failed['resultado_tjba']['diagnostico']['repetir']=False
  process=AsyncMock(return_value=failed)
  session.reset_mock()
  self.assertIs(await worker.run_with_recovery(process,{},session,'Teste'),failed)
  process.assert_awaited_once()
  session.close.assert_not_awaited()

class FakeNavigation:
 def __init__(self,page):self.page=page
 async def __aenter__(self):return self
 async def __aexit__(self,*args):return False
class FakeLoginLocator:
 def __init__(self,page,selector):self.page=page;self.selector=selector
 @property
 def first(self):return self
 async def is_visible(self):
  p=self.page;s=self.selector
  return (s=='#entendi-cookies' and p.cookie) or (p.state=='login' and s in ('#txtLogin','#txtSenha','#Entrar','#chkMostrarSenha')) or (p.state=='grid' and s in ('#gvOrgao','#gvOrgao tr','[id^="gvOrgao_imgEntrar_"]')) or (p.state in ('initial','form') and s=='#descricaoOrgaoLabel') or (p.state=='form' and s in (tjba.CPF,tjba.SEARCH))
 async def wait_for(self,**kwargs):
  if not await self.is_visible():raise TimeoutError('expected control missing')
 async def all(self):return [self]
 async def all_inner_texts(self):return ['TRIBUNAL JUSTICA DA BAHIA']
 async def count(self):return 1 if await self.is_visible() else 0
 def locator(self,selector):return FakeLoginLocator(self.page, '#gvOrgao tr' if self.selector=='#gvOrgao' and selector=='tr' else selector)
 def filter(self,**kwargs):return self
 async def inner_text(self):return 'TRIBUNAL JUSTICA DA BAHIA'
 async def press(self,key):self.page.events.append(('press',self.selector))
 async def check(self,**kwargs):self.page.events.append(('check',self.selector))
 async def input_value(self):return getattr(self.page,'values',{}).get(self.selector,'')
 async def fill(self,value):
  if not hasattr(self.page,'values'):self.page.values={}
  self.page.values[self.selector]=value;self.page.events.append(('fill',self.selector))
 async def click(self,**kwargs):
  self.page.events.append(('click',self.selector))
  if self.selector=='#entendi-cookies':self.page.cookie=False
  elif self.selector=='#Entrar':
   if self.page.cookie:raise TimeoutError('cookie overlay intercepts action')
   self.page.state='grid';self.page.url=tjba.BASE+'/LoginSelecao.aspx'
  elif self.selector=='[id^="gvOrgao_imgEntrar_"]':self.page.state='initial';self.page.authenticated=True;self.page.url=tjba.BASE+'/Inicial/Inicial.aspx'
class FakeLoginPage:
 def __init__(self):self.state='blank';self.cookie=True;self.authenticated=False;self.events=[];self.url='about:blank'
 async def goto(self,url,**kwargs):
  self.events.append(('goto',url));self.url=url
  if url==tjba.BASE+'/':self.state='login'
  elif url==tjba.BASE+tjba.PATH:
   if not self.authenticated:raise AssertionError('Protected route before login')
   self.state='form'
  return type('Response',(),{'status':200})()
 def locator(self,selector):return FakeLoginLocator(self,selector)
 def expect_navigation(self,**kwargs):return FakeNavigation(self)
 def expect_response(self,*args,**kwargs):
  response=MagicMock();response.finished=AsyncMock()
  context=FakeNavigation(self)
  async def value():return response
  context.value=value();return context
 async def wait_for_load_state(self,*args):pass
 async def wait_for_function(self,*args,**kwargs):pass
class LoginFlowTests(unittest.IsolatedAsyncioTestCase):
 async def test_public_login_cookie_convenio_then_protected_route(self):
  page=FakeLoginPage();progress=[]
  async def report(p,label):progress.append(p)
  await tjba.login(page,{'username':'TEST','password':'FAKE'},on_step=report)
  self.assertEqual(page.state,'form');self.assertEqual(page.events[0],('goto',tjba.BASE+'/'))
  self.assertLess(page.events.index(('click','#entendi-cookies')),page.events.index(('click','#Entrar')))
  self.assertLess(page.events.index(('click','[id^="gvOrgao_imgEntrar_"]')),page.events.index(('goto',tjba.BASE+tjba.PATH)))
  self.assertEqual(progress,[12,15,18,22,23,24,25,28,32])
 async def test_failure_keeps_stage_and_percent_without_leaking_exception_text(self):
  session=tjba.Session();session.identity=('u','rev');session.browser=MagicMock();session.browser.close=AsyncMock();session.page=MagicMock();session.page.is_closed.return_value=False;session.page.url=tjba.BASE+tjba.PATH+'?password=SECRET'
  async def broken(page,cpf,on_step=None):
   await on_step(45,'Preencher CPF no formulário TJBA');raise TimeoutError('SECRET CPF=123 token=hidden net::ERR_CONNECTION_CLOSED')
  with patch.object(tjba,'consult',side_effect=broken):result=await session.run({'user_id':'u','cpf':'123'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
  self.assertEqual(result['progress'],45);self.assertIn('Preencher CPF',result['stage']);self.assertNotIn('SECRET',str(result));self.assertNotIn('token=',str(result));self.assertEqual(result['resultado_tjba']['diagnostico']['codigo'],'ERR_CONNECTION_CLOSED');self.assertEqual(result['resultado_tjba']['diagnostico']['rota'],tjba.PATH)
 def test_chromium_transport_is_not_digimais_specific(self):
  self.assertNotIn('--disable-http2',tjba.CHROMIUM_ARGS)
  self.assertEqual(tjba.failure_details(RuntimeError("Executable doesn't exist. SECRET"))['codigo'],'CHROMIUM_AUSENTE')

class LoginOutcomeTests(unittest.IsolatedAsyncioTestCase):
 async def test_rejected_login_does_not_wait_for_grid(self):
  original=FakeLoginLocator.click
  async def rejected(loc,**kwargs):
   if loc.selector=='#Entrar':loc.page.state='login'
   else:await original(loc,**kwargs)
  page=FakeLoginPage()
  with patch.object(FakeLoginLocator,'click',rejected):
   with self.assertRaises(tjba.Review) as error:await tjba.login(page,{'username':'TEST','password':'FAKE'})
  self.assertIn('Autenticação não confirmada',error.exception.message)
  self.assertNotIn(('goto',tjba.BASE+tjba.PATH),page.events)
 async def test_login_directly_to_agreement(self):
  original=FakeLoginLocator.click
  async def direct(loc,**kwargs):
   if loc.selector=='#Entrar':loc.page.state='initial';loc.page.authenticated=True
   else:await original(loc,**kwargs)
  page=FakeLoginPage()
  with patch.object(FakeLoginLocator,'click',direct):await tjba.login(page,{'username':'TEST','password':'FAKE'})
  self.assertEqual(page.state,'form')
  self.assertNotIn(('click','[id^="gvOrgao_imgEntrar_"]'),page.events)
 async def test_agreement_does_not_require_document_navigation(self):
  page=FakeLoginPage();calls=[]
  def expect(**kwargs):
   calls.append(page.state)
   if page.state=='grid':raise AssertionError('Do not require document navigation for agreement selection')
   return FakeNavigation(page)
  page.expect_navigation=expect
  await tjba.login(page,{'username':'TEST','password':'FAKE'})
  self.assertEqual(calls,[]);self.assertEqual(page.state,'form')

class LoginNoticeTests(unittest.IsolatedAsyncioTestCase):
 def test_classification_does_not_return_raw_secrets(self):
  self.assertEqual(tjba.login_notice('Senha incorreta SECRET'), 'O portal informou usuário ou senha inválidos.')
  self.assertIn('sessão já ativa',tjba.login_notice('Usuário já conectado SECRET'))
  self.assertNotIn('SECRET',tjba.login_notice('Mensagem desconhecida SECRET'))
 async def test_confirmation_is_not_accepted(self):
  page=MagicMock();loc=MagicMock();loc.is_visible=AsyncMock(return_value=True);loc.inner_text=AsyncMock(return_value='Usuário já conectado SECRET');page.locator.return_value=loc
  with self.assertRaises(tjba.Review) as result:await tjba.inspect_login_notice(page)
  self.assertNotIn('SECRET',result.exception.message);loc.click.assert_not_called()
 async def test_cleared_password_stops_before_submit(self):
  page=FakeLoginPage()
  with patch.object(FakeLoginLocator,'input_value',new=AsyncMock(return_value='')):
   with self.assertRaises(tjba.Review) as result:await tjba.login(page,{'username':'TEST','password':'FAKE'})
  self.assertIn('não preservado',result.exception.message)
  self.assertNotIn(('click','#Entrar'),page.events)

class LoginRetryTests(unittest.IsolatedAsyncioTestCase):
 async def test_retry_then_success_same_page(self):
  page=object();failure=tjba.Review('sessao_expirada','form',{'retryable_login':True})
  with patch.object(tjba,'login',new=AsyncMock(side_effect=[failure,None])) as login, patch.object(tjba,'challenge',new=AsyncMock()), patch.object(tjba,'inspect_login_notice',new=AsyncMock()), patch.object(tjba.asyncio,'sleep',new=AsyncMock()):
   await tjba.login_with_retries(page,{'password':'fake'})
   self.assertEqual(login.await_count,2)
   self.assertTrue(all(c.args[0] is page for c in login.await_args_list))
 async def test_stops_at_three(self):
  with patch.object(tjba,'login',new=AsyncMock(side_effect=TimeoutError())) as login, patch.object(tjba,'challenge',new=AsyncMock()), patch.object(tjba,'inspect_login_notice',new=AsyncMock()), patch.object(tjba.asyncio,'sleep',new=AsyncMock()):
   with self.assertRaises(TimeoutError):await tjba.login_with_retries(object(),{})
   self.assertEqual(login.await_count,3)
 async def test_explicit_rejection_never_retries(self):
  with patch.object(tjba,'login',new=AsyncMock(side_effect=tjba.Review('sessao_expirada','Senha inválida'))) as login:
   with self.assertRaises(tjba.Review):await tjba.login_with_retries(object(),{})
   self.assertEqual(login.await_count,1)
 async def test_timeout_with_challenge_stops_before_retry(self):
  with patch.object(tjba,'login',new=AsyncMock(side_effect=TimeoutError())) as login, patch.object(tjba,'challenge',new=AsyncMock(side_effect=tjba.Review('sessao_expirada','Verificação humana'))):
   with self.assertRaises(tjba.Review):await tjba.login_with_retries(object(),{})
   self.assertEqual(login.await_count,1)

class InvalidPasswordRetryTests(unittest.IsolatedAsyncioTestCase):
 async def test_invalid_password_repeated_once(self):
  page=MagicMock();button=MagicMock();button.is_visible=AsyncMock(return_value=True);button.click=AsyncMock();page.locator.return_value=button
  error=tjba.Review('sessao_expirada','Senha inválida',{'invalid_password':True})
  with patch.object(tjba,'login',new=AsyncMock(side_effect=error)) as login,patch.object(tjba,'challenge',new=AsyncMock()),patch.object(tjba.asyncio,'sleep',new=AsyncMock()):
   with self.assertRaises(tjba.Review):await tjba.login_with_retries(page,{})
   self.assertEqual(login.await_count,2);button.click.assert_awaited_once()
 async def test_invalid_password_second_attempt_succeeds(self):
  page=MagicMock();button=MagicMock();button.is_visible=AsyncMock(return_value=False);page.locator.return_value=button
  error=tjba.Review('sessao_expirada','Senha inválida',{'invalid_password':True})
  with patch.object(tjba,'login',new=AsyncMock(side_effect=[error,None])) as login,patch.object(tjba,'challenge',new=AsyncMock()),patch.object(tjba.asyncio,'sleep',new=AsyncMock()):
   await tjba.login_with_retries(page,{});self.assertEqual(login.await_count,2)

class ShowPasswordTests(unittest.IsolatedAsyncioTestCase):
 async def test_show_password_checked_before_fill_and_submit(self):
  page=FakeLoginPage()
  await tjba.login(page,{'username':'TEST','password':'FAKE'})
  check=page.events.index(('check','#chkMostrarSenha'))
  self.assertLess(check,page.events.index(('fill','#txtSenha')))
  self.assertLess(check,page.events.index(('click','#Entrar')))
  self.assertEqual(page.values['#txtSenha'],'FAKE')

class LoginDiagnosticTests(unittest.IsolatedAsyncioTestCase):
 def test_redaction(self):
  text=tjba.safe_login_text('Erro MinhaSenha USER senha: abc 000.430.645-74 email@site.com https://site/x?token=xyz',{'username':'USER','password':'MinhaSenha'})
  for value in ['MinhaSenha','USER','abc','430','email@','xyz']:self.assertNotIn(value,text)
 async def test_empty_popup_is_ignored(self):
  page=MagicMock();loc=MagicMock();loc.is_visible=AsyncMock(side_effect=[True,False,False,False]);loc.inner_text=AsyncMock(return_value='OK');page.locator.return_value=loc
  await tjba.inspect_login_notice(page,{})

class DisconnectConfirmationTests(unittest.IsolatedAsyncioTestCase):
 def test_only_specific_confirmation_allowed(self):
  self.assertTrue(tjba.is_disconnect_confirmation('Usuário já logado, deseja desconectar seu usuário dos outros terminais?\nConfirmar\nCancelar'))
  for text in ['Confirmar alteração de senha','Usuário já logado','Deseja confirmar reserva?','Usuário já logado, deseja desconectar todos os usuários?']:
   self.assertFalse(tjba.is_disconnect_confirmation(text))
 async def test_keyboard_confirm_with_overlay_and_waits_for_authenticated_state(self):
  page=MagicMock();message=MagicMock();message.is_visible=AsyncMock(return_value=False)
  confirm=MagicMock();confirm.is_visible=AsyncMock(return_value=True);confirm.inner_text=AsyncMock(return_value='Usuário já logado, deseja desconectar seu usuário dos outros terminais?')
  button=MagicMock();button.click=AsyncMock(side_effect=TimeoutError('overlay intercepts pointer'));button.press=AsyncMock();confirm.locator.return_value=button
  destination=MagicMock();destination.first.wait_for=AsyncMock()
  def locate(selector):
   if selector=='#ucAjaxModalPopupConfirmacao1_PanelPopup':return confirm
   if selector=='#gvOrgao:visible, #descricaoOrgaoLabel:visible':return destination
   return message
  page.locator.side_effect=locate
  await tjba.inspect_login_notice(page,{})
  confirm.locator.assert_called_once_with('#ucAjaxModalPopupConfirmacao1_btnConfirmarPopup')
  button.press.assert_awaited_once_with('Enter',timeout=10000,no_wait_after=True);button.click.assert_not_awaited();destination.first.wait_for.assert_awaited_once()

class RegistrationRenderingTests(unittest.IsolatedAsyncioTestCase):
 async def test_registration_in_document_does_not_block_login(self):
  page=MagicMock();inactive=MagicMock();inactive.is_visible=AsyncMock(return_value=False)
  registration=MagicMock();registration.is_visible=AsyncMock(return_value=True);registration.inner_text=AsyncMock(return_value='COMPLETE SEU CADASTRO')
  page.locator.side_effect=lambda s:registration if 'Cadastro' in s else inactive
  with patch.object(tjba,'active_registration_modal',new=AsyncMock(return_value=False)):
   await tjba.inspect_login_notice(page,{})
  registration.inner_text.assert_not_awaited()
 async def test_real_foreground_registration_remains_review(self):
  page=MagicMock();inactive=MagicMock();inactive.is_visible=AsyncMock(return_value=False)
  registration=MagicMock();registration.is_visible=AsyncMock(return_value=True);registration.inner_text=AsyncMock(return_value='COMPLETE SEU CADASTRO')
  page.locator.side_effect=lambda s:registration if 'Cadastro' in s else inactive
  with patch.object(tjba,'active_registration_modal',new=AsyncMock(return_value=True)):
   with self.assertRaises(tjba.Review) as result:await tjba.inspect_login_notice(page,{})
  self.assertIn('complementação',result.exception.message)

class ShowPasswordResetTests(unittest.IsolatedAsyncioTestCase):
 async def test_toggle_clearing_password_does_not_break_submit(self):
  original=FakeLoginLocator.check
  async def clearing(loc,**kwargs):
   loc.page.values={'#txtSenha':''}
   await original(loc,**kwargs)
  page=FakeLoginPage()
  with patch.object(FakeLoginLocator,'check',clearing):await tjba.login(page,{'username':'TEST','password':'FAKE'})
  self.assertEqual(page.state,'form')
  self.assertLess(page.events.index(('press','#txtLogin')),page.events.index(('fill','#txtSenha')))

class DefaultVerbaTests(unittest.IsolatedAsyncioTestCase):
 async def test_cpf_reached_without_touching_verba(self):
  page=MagicMock();matricula=MagicMock();matricula.is_visible=AsyncMock(return_value=False)
  cpf=MagicMock();cpf.fill=AsyncMock(side_effect=RuntimeError('stop-before-submit'))
  selectors=[]
  def locate(selector):
   selectors.append(selector)
   if selector=='#body_servicoDropDownList':raise AssertionError('Default verba must remain untouched')
   return cpf if selector==tjba.CPF else matricula
  page.locator.side_effect=locate
  with patch.object(tjba,'prepare',new=AsyncMock()):
   with self.assertRaisesRegex(RuntimeError,'stop-before-submit'):await tjba.consult(page,'123')
  cpf.fill.assert_awaited_once_with('00000000123')
  self.assertNotIn('#body_servicoDropDownList',selectors)

class MatriculaRecusadaTests(unittest.IsolatedAsyncioTestCase):
 async def search(self,alert=None,validators=()):
  class TimeoutError(Exception):pass
  handlers={}
  page=MagicMock();page.on=lambda ev,fn:handlers.__setitem__(ev,fn);page.remove_listener=MagicMock()
  box=MagicMock();box.is_visible=AsyncMock(return_value=True);box.fill=AsyncMock()
  val=MagicMock();val.all_inner_texts=AsyncMock(return_value=list(validators))
  async def click():
   if alert:
    d=MagicMock();d.message=alert;d.dismiss=AsyncMock();await handlers['dialog'](d)
  button=MagicMock();button.click=AsyncMock(side_effect=click)
  page.locator.side_effect=lambda sel:button if sel==tjba.SEARCH else val if sel==tjba.VALIDATION_TEXT else box
  class Pending:
   async def __aenter__(self):return self
   async def __aexit__(self,*a):raise TimeoutError('Timeout 20000ms exceeded')
  page.expect_response=lambda *a,**k:Pending()
  with patch.object(tjba,'prepare',new=AsyncMock()):
   with self.assertRaises(tjba.Review) as ctx:await tjba.consult(page,None,convenio='saeb',matricula='1234-5678')
  page.remove_listener.assert_called_once()
  return ctx.exception
 async def test_alert_becomes_review(self):
  e=await self.search(alert='Informe a matrícula com o vínculo: 12345678')
  self.assertEqual(e.status,'revisao_matricula');self.assertEqual(e.details['diagnostic_code'],'MATRICULA_NAO_ENVIADA')
  self.assertIn('não aceitou a pesquisa pela matrícula: Informe a matrícula com o vínculo',e.message)
  self.assertNotIn('12345678',e.message,'Números do cliente não vão para a mensagem')
 async def test_validator_text(self):
  e=await self.search(validators=['CPF obrigatório'])
  self.assertIn('CPF obrigatório',e.message)
 async def test_silent_timeout(self):
  e=await self.search()
  self.assertIn('não enviou a pesquisa pela matrícula',e.message);self.assertIn('consulte pelo CPF',e.message)

class MultiConvenioTests(unittest.IsolatedAsyncioTestCase):
 async def test_wrong_agreement_never_accepted(self):
  page=MagicMock();label=MagicMock();label.count=AsyncMock(return_value=1);label.inner_text=AsyncMock(return_value='TRIBUNAL JUSTICA DA BAHIA');page.locator.return_value=label
  await tjba.assert_convenio(page,'tjba')
  for convenio in ['dpeba','embasa','saeb','suprev']:
   with self.assertRaises(tjba.Review):await tjba.assert_convenio(page,convenio)
 async def test_verified_active_image_button_with_missing_beneficiary_cell(self):
  page=MagicMock();table=MagicMock();table.is_visible=AsyncMock(return_value=True);page.locator.return_value=table
  rowset=MagicMock();header=MagicMock();header.all_inner_texts=AsyncMock(return_value=['Nome','CPF','Cód. Cliente','Matrícula','Beneficiário','Situação','Selecionar']);rowset.first.locator.return_value=header
  rows=[];buttons=[]
  for status in ['Suspenso','Ativo']:
   row=MagicMock();cells=MagicMock();cells.all_inner_texts=AsyncMock(return_value=['TEST','00000000191','100','00001',status,'']);button=MagicMock();button.count=AsyncMock(return_value=1);button.click=AsyncMock();buttons.append(button)
   row.locator.side_effect=lambda selector,c=cells,b=button:c if selector=='td' else b
   rows.append(row)
  rowset.all=AsyncMock(return_value=[MagicMock(),*rows]);table.locator.return_value=rowset
  await tjba.choose_matricula(page)
  buttons[0].click.assert_not_awaited();buttons[1].click.assert_awaited_once()

class LoanOnlyAndMigrationTests(unittest.IsolatedAsyncioTestCase):
 def fake_page(self,body='resultado'):
  page=MagicMock()
  class Pending:
   async def __aenter__(self):
    response=MagicMock();response.finished=AsyncMock(return_value=None);response.status=200
    fut=asyncio.get_running_loop().create_future();fut.set_result(response);self.value=fut;return self
   async def __aexit__(self,*a):return False
  page.expect_response=lambda *a,**k:Pending()
  page.wait_for_load_state=AsyncMock();page.wait_for_function=AsyncMock()
  def locate(selector):
   loc=MagicMock();loc.is_visible=AsyncMock(return_value=False);loc.fill=AsyncMock();loc.click=AsyncMock()
   loc.inner_text=AsyncMock(return_value=body);return loc
  page.locator.side_effect=locate
  return page
 async def consult(self,convenio,fields):
  page=self.fake_page();read=AsyncMock(return_value=('150.00','300.00'))
  values={**{s:fields.get(k) for k,s in tjba.FIELDS.items()},tjba.RESULT_CPF:'000.000.001-91','#body_clienteTextBox':'Fulana'}
  with patch.object(tjba,'prepare',new=AsyncMock()),patch.object(tjba,'challenge',new=AsyncMock()),patch.object(tjba,'assert_convenio',new=AsyncMock()),\
   patch.object(tjba,'choose_matricula',new=AsyncMock(return_value=[])),patch.object(tjba,'value',new=AsyncMock(side_effect=lambda p,s:values.get(s))),\
   patch.object(tjba,'read_margin',new=read):
   return await tjba.consult(page,'00000000191',convenio=convenio),read
 async def test_saeb_and_suprev_read_only_the_loan_margin(self):
  for convenio in ('saeb','suprev'):
   raw,read=await self.consult(convenio,{'matricula':'1','situacao_atual':'Ativo'})
   self.assertEqual(raw['status'],'consultado',convenio)
   self.assertEqual(raw['emprestimo_disponivel'],'150.00');self.assertIsNone(raw['cartao_disponivel'])
   self.assertEqual([c.args[1] for c in read.await_args_list],[tjba.ROWS['emprestimo_disponivel']])
  raw,read=await self.consult('tjba',{'matricula':'1','situacao_atual':'Ativo'})
  self.assertEqual(read.await_count,2,'TJBA still reads loan and card')
 async def test_migrated_saeb_registration_stops_before_margins(self):
  raw,read=await self.consult('saeb',{'matricula':'202001913660000','situacao_atual':'Suspenso - MATRÍCULA MIGRADA'})
  self.assertEqual(raw['status'],'matricula_migrada');read.assert_not_awaited()
  raw,_=await self.consult('suprev',{'matricula':'1','situacao_atual':'Suspenso - MATRÍCULA MIGRADA'})
  self.assertNotEqual(raw['status'],'matricula_migrada','Only SAEB redirects')
 async def test_migrated_from_grid_without_active_registration(self):
  page=self.fake_page()
  grid=[{'colunas':['Matrícula','Situação'],'valores':['0001','Suspenso - MATRÍCULA MIGRADA']}]
  with patch.object(tjba,'prepare',new=AsyncMock()),patch.object(tjba,'challenge',new=AsyncMock()),patch.object(tjba,'assert_convenio',new=AsyncMock()),\
   patch.object(tjba,'choose_matricula',new=AsyncMock(side_effect=tjba.Review('revisao_matricula','x',{'vinculos':grid}))):
   self.assertEqual((await tjba.consult(page,'191',convenio='saeb'))['status'],'matricula_migrada')
   with self.assertRaises(tjba.Review):await tjba.consult(page,'191',convenio='suprev')
 def started_session(self,convenio):
  s=tjba.Session();s.identity=('u','rev',convenio);s.browser=MagicMock();s.browser.close=AsyncMock();s.page=MagicMock();s.page.is_closed.return_value=False
  return s
 def fake_playwright(self):
  page=MagicMock();page.is_closed.return_value=False
  context=MagicMock();context.new_page=AsyncMock(return_value=page)
  browser=MagicMock();browser.new_context=AsyncMock(return_value=context);browser.close=AsyncMock()
  pw=MagicMock();pw.chromium.launch=AsyncMock(return_value=browser);pw.stop=AsyncMock()
  starter=MagicMock();starter.start=AsyncMock(return_value=pw)
  module=MagicMock();module.async_playwright=lambda:starter
  return module
 async def test_migrated_saeb_is_consulted_in_suprev(self):
  s=self.started_session('saeb')
  migrated={'status':'matricula_migrada','matricula':'202001913660000','situacao_atual':'Suspenso - MATRÍCULA MIGRADA','vinculos':[]}
  suprev={'status':'consultado','nome':'Maria','matricula':'900','situacao_atual':'Ativo','emprestimo_disponivel':'321.00','cartao_disponivel':None}
  with patch.dict(sys.modules,{'playwright.async_api':self.fake_playwright()}),patch.object(tjba,'consult',new=AsyncMock(side_effect=[migrated,suprev])) as consult,\
   patch.object(tjba,'login_with_retries',new=AsyncMock()) as login,patch.object(tjba,'install_handlers',new=AsyncMock()),patch.object(tjba,'launch_options',return_value={}):
   result=await s.run({'cpf':'191','user_id':'u','convenio':'saeb'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
  self.assertEqual([c.kwargs.get('convenio') for c in consult.await_args_list],['saeb','suprev'])
  self.assertEqual(login.await_args.kwargs['convenio'],'suprev')
  self.assertEqual(result['status'],'concluida');self.assertEqual(result['convenio'],'suprev')
  self.assertEqual(result['emprestimo_disponivel'],'321.00');self.assertEqual(result['matricula'],'900')
  self.assertEqual(result['message'],'Matrícula migrada no SAEB; margem consultada no SUPREV.')
  self.assertEqual(result['resultado_tjba']['consulta_origem']['matricula'],'202001913660000')
  self.assertEqual(s.identity,('u','rev','suprev'))
 async def test_migrated_but_absent_in_suprev(self):
  s=self.started_session('saeb')
  with patch.dict(sys.modules,{'playwright.async_api':self.fake_playwright()}),\
   patch.object(tjba,'consult',new=AsyncMock(side_effect=[{'status':'matricula_migrada'},{'status':'nao_encontrado','observacoes':'O portal informou que não encontrou esse CPF no convênio.'}])),\
   patch.object(tjba,'login_with_retries',new=AsyncMock()),patch.object(tjba,'install_handlers',new=AsyncMock()),patch.object(tjba,'launch_options',return_value={}):
   result=await s.run({'cpf':'191','user_id':'u','convenio':'saeb'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
  self.assertEqual(result['status'],'nao_encontrado');self.assertEqual(result['convenio'],'suprev')
  self.assertTrue(result['message'].startswith('Matrícula migrada no SAEB, mas o CPF não foi encontrado no SUPREV.'))
 async def test_suprev_login_failure_names_the_migration(self):
  s=self.started_session('saeb')
  with patch.dict(sys.modules,{'playwright.async_api':self.fake_playwright()}),patch.object(tjba,'consult',new=AsyncMock(return_value={'status':'matricula_migrada'})),\
   patch.object(tjba,'login_with_retries',new=AsyncMock(side_effect=tjba.Review('sessao_expirada','Convênio escolhido não localizado de forma inequívoca.'))),\
   patch.object(tjba,'install_handlers',new=AsyncMock()),patch.object(tjba,'launch_options',return_value={}):
   result=await s.run({'cpf':'191','user_id':'u','convenio':'saeb'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
  self.assertEqual(result['status'],'revisao');self.assertNotIn('convenio',result,'Job stays in SAEB when SUPREV fails')
  self.assertIn('Matrícula migrada no SAEB; falha ao consultar no SUPREV.',result['message'])
class PrefeiturasTests(unittest.TestCase):
 def test_prefeituras_usam_portal_saec(self):
  for code in ('pm_camacari','pm_feira_santana','pm_salvador'):
   self.assertIn(code,tjba.CONVENIOS);self.assertEqual(tjba.portal_host(code),'saec.consigx.com.br')
  self.assertEqual(tjba.portal('tjba'),tjba.BASE);self.assertEqual(tjba.portal('saeb'),tjba.BASE)
  self.assertEqual(tjba.norm('PREFEITURA CAMAÇARI'),tjba.norm(tjba.CONVENIOS['pm_camacari']))
 def test_margem_aceita_tabela_das_prefeituras(self):
  self.assertIn('#body_rptMargens_headerservico_0',tjba.ROWS['emprestimo_disponivel'])
  self.assertIn('#body_rptMargens_headerservico_1',tjba.ROWS['cartao_disponivel'])

class MatriculaSearchTests(unittest.IsolatedAsyncioTestCase):
 def fake_page(self,body='resultado'):
  page=MagicMock();boxes={}
  class Pending:
   async def __aenter__(self):
    response=MagicMock();response.finished=AsyncMock(return_value=None);response.status=200
    fut=asyncio.get_running_loop().create_future();fut.set_result(response);self.value=fut;return self
   async def __aexit__(self,*a):return False
  page.expect_response=lambda *a,**k:Pending()
  page.wait_for_load_state=AsyncMock();page.wait_for_function=AsyncMock()
  def locate(selector):
   if selector not in boxes:
    loc=MagicMock();loc.is_visible=AsyncMock(return_value=selector==tjba.FIELDS['matricula']);loc.fill=AsyncMock();loc.click=AsyncMock()
    loc.inner_text=AsyncMock(return_value=body);boxes[selector]=loc
   return boxes[selector]
  page.locator.side_effect=locate;page.boxes=boxes
  return page
 async def consult(self,fields,page=None,matricula='0012.345-6'):
  page=page or self.fake_page()
  values={**{s:fields.get(k) for k,s in tjba.FIELDS.items()},tjba.RESULT_CPF:fields.get('cpf','000.000.001-91'),'#body_clienteTextBox':'Fulana'}
  with patch.object(tjba,'prepare',new=AsyncMock()),patch.object(tjba,'challenge',new=AsyncMock()),patch.object(tjba,'assert_convenio',new=AsyncMock()),\
   patch.object(tjba,'choose_matricula',new=AsyncMock(return_value=[])) as choose,patch.object(tjba,'value',new=AsyncMock(side_effect=lambda p,s:values.get(s))),\
   patch.object(tjba,'read_margin',new=AsyncMock(return_value=('150.00','300.00'))):
   raw=await tjba.consult(page,None,matricula=matricula)
  return raw,page,choose
 def test_normalize_matricula(self):
  self.assertEqual(tjba.normalize_matricula(' 12.345-x '),'12345X')
  self.assertTrue(tjba.same_matricula('0012345','12.345'))
  self.assertFalse(tjba.same_matricula('12345',''))
  with self.assertRaises(ValueError):tjba.normalize_matricula('--')
 async def test_searches_by_matricula_and_returns_portal_cpf(self):
  raw,page,choose=await self.consult({'matricula':'123456','situacao_atual':'Ativo'})
  page.boxes[tjba.FIELDS['matricula']].fill.assert_awaited_once_with('00123456')
  page.boxes[tjba.CPF].fill.assert_awaited_once_with('')
  self.assertEqual(choose.await_args.args[1],'00123456')
  self.assertEqual(raw['status'],'consultado');self.assertEqual(raw['cpf_encontrado'],'00000000191')
  result=tjba.job_result(raw)
  self.assertEqual(result['cpf'],'00000000191');self.assertEqual(result['nome'],'Fulana')
 async def test_other_matricula_returned_is_refused(self):
  with self.assertRaisesRegex(tjba.Review,'matrícula retornada'):await self.consult({'matricula':'999','situacao_atual':'Ativo'})
 async def test_missing_cpf_on_portal_is_refused(self):
  with self.assertRaisesRegex(tjba.Review,'não mostrou o CPF'):await self.consult({'matricula':'123456','situacao_atual':'Ativo','cpf':None})
 async def test_not_found_message_names_matricula(self):
  page=self.fake_page('Matrícula não encontrada')
  with patch.object(tjba,'prepare',new=AsyncMock()),patch.object(tjba,'challenge',new=AsyncMock()):
   raw=await tjba.consult(page,None,matricula='1')
  self.assertEqual(raw['status'],'nao_encontrado');self.assertIn('matrícula',raw['observacoes'])
 async def test_cpf_search_has_no_cpf_result_field(self):
  raw=tjba.job_result({'status':'consultado','matricula':'1'})
  self.assertNotIn('cpf',raw)
 async def test_grid_prefers_the_searched_matricula(self):
  page=MagicMock();table=MagicMock();table.is_visible=AsyncMock(return_value=True);page.locator.return_value=table
  rowset=MagicMock();header=MagicMock();header.all_inner_texts=AsyncMock(return_value=['Nome','Matrícula','Situação','Selecionar']);rowset.first.locator.return_value=header
  rows=[];buttons=[]
  for mat,status in [('111','Ativo'),('222','Suspenso')]:
   row=MagicMock();cells=MagicMock();cells.all_inner_texts=AsyncMock(return_value=['TEST',mat,status,'']);button=MagicMock();button.count=AsyncMock(return_value=1);button.click=AsyncMock();buttons.append(button)
   row.locator.side_effect=lambda selector,c=cells,b=button:c if selector=='td' else b
   rows.append(row)
  rowset.all=AsyncMock(return_value=[MagicMock(),*rows]);table.locator.return_value=rowset
  await tjba.choose_matricula(page,'0222')
  buttons[0].click.assert_not_awaited();buttons[1].click.assert_awaited_once()
 async def test_session_uses_matricula_when_job_has_no_cpf(self):
  s=tjba.Session();s.identity=('u','rev');s.browser=MagicMock();s.page=MagicMock();s.page.is_closed.return_value=False
  ok={'status':'consultado','nome':'Maria','matricula':'777','situacao_atual':'Ativo','emprestimo_disponivel':'1.00','cartao_disponivel':'2.00','cpf_encontrado':'00000000191'}
  with patch.object(tjba,'consult',new=AsyncMock(return_value=ok)) as consult:
   result=await s.run({'cpf':'','matricula_busca':'777','user_id':'u','convenio':'tjba'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
  self.assertIsNone(consult.await_args.args[1]);self.assertEqual(consult.await_args.kwargs['matricula'],'777')
  self.assertEqual(result['status'],'concluida');self.assertEqual(result['cpf'],'00000000191')
 async def test_session_prefers_cpf_when_both_exist(self):
  s=tjba.Session();s.identity=('u','rev');s.browser=MagicMock();s.page=MagicMock();s.page.is_closed.return_value=False
  with patch.object(tjba,'consult',new=AsyncMock(return_value={'status':'nao_encontrado'})) as consult:
   await s.run({'cpf':'191','matricula_busca':'777','user_id':'u','convenio':'tjba'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
  self.assertEqual(consult.await_args.args[1],'00000000191');self.assertNotIn('matricula',consult.await_args.kwargs)
 async def test_migrated_matricula_follows_portal_cpf(self):
  s=tjba.Session();s.identity=('u','rev','saeb');s.browser=MagicMock();s.browser.close=AsyncMock();s.page=MagicMock();s.page.is_closed.return_value=False
  migrated={'status':'matricula_migrada','matricula':'555','situacao_atual':'Suspenso - MATRÍCULA MIGRADA','cpf_encontrado':'00000000191'}
  suprev={'status':'consultado','nome':'Maria','matricula':'900','situacao_atual':'Ativo','emprestimo_disponivel':'321.00','cartao_disponivel':None}
  helper=LoanOnlyAndMigrationTests()
  with patch.dict(sys.modules,{'playwright.async_api':helper.fake_playwright()}),patch.object(tjba,'consult',new=AsyncMock(side_effect=[migrated,suprev])) as consult,\
   patch.object(tjba,'login_with_retries',new=AsyncMock()),patch.object(tjba,'install_handlers',new=AsyncMock()),patch.object(tjba,'launch_options',return_value={}):
   result=await s.run({'cpf':'','matricula_busca':'555','user_id':'u','convenio':'saeb'},{'enabled':True,'revision':'rev','username':'U'},AsyncMock())
  calls=consult.await_args_list
  self.assertEqual(calls[0].kwargs['matricula'],'555');self.assertEqual(calls[1].args[1],'00000000191');self.assertNotIn('matricula',calls[1].kwargs)
  self.assertEqual(result['status'],'concluida');self.assertEqual(result['cpf'],'00000000191')

class SearchNoticeTests(unittest.IsolatedAsyncioTestCase):
 def page(self,body,notice_text=None):
  page=MatriculaSearchTests().fake_page(body)
  if notice_text is not None:
   notice=page.locator('#ucAjaxModalPopup1_PanelPopup');notice.is_visible=AsyncMock(return_value=True);notice.inner_text=AsyncMock(return_value=notice_text)
  return page
 async def test_not_localized_wording_is_not_found(self):
  with patch.object(tjba,'prepare',new=AsyncMock()),patch.object(tjba,'challenge',new=AsyncMock()):
   raw=await tjba.consult(self.page('Servidor não localizado'),'191')
  self.assertEqual(raw['status'],'nao_encontrado')
 async def test_portal_notice_becomes_a_readable_reason_without_numbers(self):
  with patch.object(tjba,'prepare',new=AsyncMock()),patch.object(tjba,'challenge',new=AsyncMock()):
   with self.assertRaises(tjba.Review) as caught:await tjba.consult(self.page('x','Atenção: consulta 123.456.789-00 indisponível\nOK'),'191')
  self.assertIn('aviso na pesquisa',caught.exception.message);self.assertNotIn('123.456',caught.exception.message)
  self.assertEqual(tjba.failure_details(caught.exception)['categoria'],'retorno_portal')
