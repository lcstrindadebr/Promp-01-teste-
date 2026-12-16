"""Read-only TJBA adapter. References require authenticated portal homologation.
Never reserve margin, make proposals, save browser state or log portal content/secrets.
"""
import asyncio,re,time,unicodedata
from tjba_proxy import launch_options
from robot_failures import diagnose, failure, label
from decimal import Decimal,InvalidOperation
from datetime import datetime,timezone
from urllib.parse import urlsplit
BASE='https://govbahia.consigx.com.br'
# ConsigX Prefeituras: mesmo sistema, outro endereço e login em duas etapas.
SAEC='https://saec.consigx.com.br'
PATH='/Margem/ConsultaMargem.aspx'
# ConsigX uses the default Chromium HTTPS transport, independent of Digi+ workarounds.
CHROMIUM_ARGS=('--disable-dev-shm-usage',)
CPF='#body_cpfTextBox';RESULT_CPF='#body_cpf_nascimentoTextBox';SEARCH='#body_pesquisarButton';GRID='#body_servidorGridView'
FIELDS={'motivo_situacao':'#body_txtMotivo','matricula':'#body_matriculaTextBox','tipo_servidor':'#body_categoriaTextBox','situacao_atual':'#body_txtSituacao'}
# Dados do vínculo exibidos junto da margem; opcionais (nem todo convênio mostra).
EXTRA_FIELDS={'data_admissao':'#body_txtDataAdmissao','data_fim_contrato':'#body_txtDataDemissao','lotacao':'#body_txtLotacao'}
# Governo usa rptMargens1_headerservico1_N; Prefeituras usa rptMargens_headerservico_N.
ROWS={'emprestimo_disponivel':'#body_rptMargens1_headerservico1_0, #body_rptMargens_headerservico_0','cartao_disponivel':'#body_rptMargens1_headerservico1_1, #body_rptMargens_headerservico_1'}
NOTICE_BUTTONS='#body_ucModalPopupAvisos1_btnConfirmarPopup'
CONVENIOS={'tjba':'TRIBUNAL JUSTICA DA BAHIA','dpeba':'DEFENSORIA PUBLICA DO ESTADO DA BAHIA','embasa':'EMPRESA BAIANA DE AGUAS E SANEAMENTO - EMBASA','saeb':'GOVERNO ESTADO DA BAHIA','suprev':'SUPERINTENDENCIA DE PREVIDENCIA',
 'pm_camacari':'PREFEITURA CAMACARI','pm_feira_santana':'PREFEITURA FEIRA DE SANTANA','pm_salvador':'PREFEITURA SALVADOR'}
PORTALS={'pm_camacari':SAEC,'pm_feira_santana':SAEC,'pm_salvador':SAEC}
def portal(convenio='tjba'):return PORTALS.get(convenio,BASE)
def portal_host(convenio='tjba'):return urlsplit(portal(convenio)).hostname
# SAEB e SUPREV só têm margem de empréstimo no ConsigX: não há linha de cartão para ler.
LOAN_ONLY=frozenset({'saeb','suprev'})
# Servidor do Governo (SAEB) aposentado: a matrícula aparece como migrada e a margem passa a estar no SUPREV.
MIGRATED_FROM={'saeb':'suprev'}
def is_migrated(*texts):return any('migrad' in norm(text) for text in texts if text)
class Review(Exception):
 def __init__(self,status,message,details=None):self.status=status;self.message=message;self.details=details or {};super().__init__(message)
def norm(text):return ' '.join(unicodedata.normalize('NFKD',str(text)).encode('ascii','ignore').decode().lower().split())
def normalize_cpf(value):
 value=re.sub(r'\D','',str(value))
 if not value or len(value)>11:raise ValueError('CPF inválido')
 return value.zfill(11)
NOT_FOUND=r'servidor nao (encontrado|localizado)|nenhum servidor (encontrado|localizado)|cpf nao (encontrado|localizado)|matricula nao (encontrada|localizada)|nenhum registro encontrado'
# Login que só "voltou ao formulário" pausa o robô por alguns minutos, não até alguém salvar o acesso de novo.
LOGIN_RETRY_SECONDS=180
def normalize_matricula(value):
 # Matrícula como digitada no portal: só letras e números (pontos, traços e espaços saem).
 value=re.sub(r'[^0-9A-Za-z]','',str(value or '')).upper()
 if not value or len(value)>30:raise ValueError('Matrícula inválida')
 return value
def same_matricula(a,b):
 try:return normalize_matricula(a).lstrip('0')==normalize_matricula(b).lstrip('0')
 except ValueError:return False
def parse_brl(value):
 text=str(value or '').strip().replace('\xa0','').replace(' ','').replace('R$','')
 if text in ('','-','—'):return None
 if not re.fullmatch(r'\(?-?(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2}|\.\d{1,2})?\)?',text):raise ValueError('Valor de margem não reconhecido')
 negative=text.startswith('(') and text.endswith(')');text=text.strip('()')
 if ',' in text:text=text.replace('.','').replace(',','.')
 elif re.fullmatch(r'-?\d{1,3}(?:\.\d{3})+',text):text=text.replace('.','')
 try:result=Decimal(text)
 except InvalidOperation:raise ValueError('Valor de margem não reconhecido') from None
 if negative:result=-result
 return str(result.quantize(Decimal('.01')))
def available_index(headers):
 matches=[i for i,h in enumerate(headers) if norm(h) in ('margem disponivel','margem disponivel (r$)')]
 if len(matches)!=1:raise Review('revisao_margens','Cabeçalho Margem Disponível não identificado de forma inequívoca.')
 return matches[0]
def active_index(headers,rows):
 labels=[norm(h) for h in headers]
 candidates=[i for i,h in enumerate(labels) if h in ('situacao','situacao atual','situacao do vinculo','status')]
 if len(candidates)!=1:return None
 col=candidates[0];active=[i for i,row in enumerate(rows) if len(row)>col and norm(row[col]) in ('ativo','ativa','ativo - ativo','ativa - ativa')]
 return active[0] if len(active)==1 else None
async def value(page,selector):
 loc=page.locator(selector)
 if await loc.count()!=1:return None
 tag=await loc.evaluate('el=>el.tagName.toLowerCase()')
 text=await loc.input_value() if tag in ('input','textarea','select') else await loc.inner_text()
 return text.strip() or None
async def assert_convenio(page,convenio='tjba'):
 # Verified on 2026-11-02: the selected agreement is this exact header label.
 label=page.locator('#descricaoOrgaoLabel')
 if await label.count()==1 and norm(await label.inner_text())==norm(CONVENIOS[convenio]):return
 raise Review('sessao_expirada','O convênio TJBA selecionado não pôde ser confirmado pelo cabeçalho do portal.')
async def challenge(page):
 for selector in ['#txtCaptcha','iframe[src*="recaptcha"]','iframe[src*="hcaptcha"]']:
  if await page.locator(selector).first.is_visible():raise Review('sessao_expirada','O portal exige verificação humana. Retome a autenticação autorizada antes de consultar.',{'diagnostic_code':'VERIFICACAO_HUMANA'})
async def report_step(callback,percent,label):
 if callback:await callback(percent,label)
async def dismiss_cookies(page):
 button=page.locator('#entendi-cookies')
 if await button.is_visible():
  # O handler global pode fechar o aviso no meio do clique; só falha se continuar aberto.
  try:await button.click(timeout=5000)
  except Exception:
   if await button.is_visible():raise
async def confirm_notices(page):
 # Avisos do convênio ("Confirmar leitura") abrem ao entrar; o robô confirma a leitura e segue.
 button=page.locator(NOTICE_BUTTONS)
 for _ in range(5):
  if not await button.is_visible():return
  await button.click(timeout=5000,no_wait_after=True)
  try:await button.wait_for(state='hidden',timeout=4000)
  except Exception:await page.wait_for_load_state('domcontentloaded')
async def install_handlers(page):
 async def dismiss(target):await target.click(timeout=5000)
 await page.add_locator_handler(page.locator('#entendi-cookies'),dismiss)
def login_notice(text):
 value=norm(text)
 for pattern,message in [
  (r'(usuario|login|senha).*(invalid|incorret)|invalid.*(usuario|senha)', 'O portal informou usuário ou senha inválidos.'),
  (r'(ja.*(logado|conectado)|sessao.*(ativa|aberta)|acesso simultaneo)', 'O portal informou sessão já ativa ou acesso simultâneo.'),
  (r'(bloquead|suspens)', 'O portal informou bloqueio ou suspensão do acesso.'),
  (r'(senha.*(expir|venc)|alter.*senha|trocar.*senha)', 'O portal solicitou alteração de senha.'),
  (r'(cookie)', 'O portal exibiu uma mensagem relacionada a cookies.'),
  (r'(ip.*(autoriz|permit|restri)|acesso.*(negado|restrito))', 'O portal informou restrição de acesso ou de IP.')]:
  if re.search(pattern,value):return message
 return 'O portal exibiu uma mensagem de login não reconhecida; requer inspeção manual.'

def safe_login_text(text,credentials=None):
 for value in (credentials or {}).values():
  if isinstance(value,str) and value:text=re.sub(re.escape(value),'[oculto]',text,flags=re.I)
 text=re.sub(r'https?://\S+','[endereço omitido]',text)
 text=re.sub(r'[\w.+-]+@[\w.-]+','[email omitido]',text)
 text=re.sub(r'\d[\d. /()-]{3,}\d','[número omitido]',text)
 text=re.sub(r'(?i)(senha|password|token|secret)\s*[:=]\s*\S+',r'\1: [oculto]',text)
 return ' '.join(text.split())[:300]

def is_disconnect_confirmation(text):
 value=norm(text)
 value=re.sub(r'[^a-z0-9 ]',' ',value)
 value=' '.join(value.split())
 value=re.sub(r' (confirmar|cancelar)( (confirmar|cancelar))*$','',value)
 return value=='usuario ja logado deseja desconectar seu usuario dos outros terminais'

async def active_registration_modal(loc):
 # ASP.NET renders these forms in the document even when they are not open.
 # Require an actual foreground dialog layer, not just nonzero dimensions.
 return await loc.evaluate("""el => {
  const r=el.getBoundingClientRect();
  if (!r.width || !r.height) return false;
  let layer=false;
  for(let n=el;n;n=n.parentElement){
   const s=getComputedStyle(n);
   if(s.display==='none'||s.visibility==='hidden'||Number(s.opacity)===0) return false;
   if(n.getAttribute('aria-modal')==='true'||
      (['absolute','fixed'].includes(s.position)&&parseInt(s.zIndex,10)>0)) layer=true;
  }
  const x=Math.min(innerWidth-1,Math.max(0,r.left+r.width/2));
  const y=Math.min(innerHeight-1,Math.max(0,r.top+Math.min(r.height/2,100)));
  const hit=document.elementFromPoint(x,y);
  return layer && !!hit && el.contains(hit);
 }""")

async def inspect_login_notice(page,credentials=None):
 # Only inspect known login modal text; never return raw content or field values.
 for selector,kind in [('#ucAjaxModalPopup1_PanelPopup','mensagem'),
                       ('#ucAjaxModalPopupConfirmacao1_PanelPopup','confirmacao'),
                       ('#ucComplementoCadastro_PanelPopup','cadastro'),
                       ('#ucComplementoCadastroPadrao_PanelPopup','cadastro')]:
  loc=page.locator(selector)
  if await loc.is_visible():
   if kind=='cadastro' and not await active_registration_modal(loc):continue
   text=await loc.inner_text()
   useful=re.sub(r'(?im)^\s*(OK|Confirmar|Cancelar)\s*$','',text).strip()
   if kind!='cadastro' and not useful:continue
   if kind=='confirmacao' and is_disconnect_confirmation(useful):
    # Keyboard activation targets the actual submit control despite visual overlap.
    confirm=loc.locator('#ucAjaxModalPopupConfirmacao1_btnConfirmarPopup')
    # Prefeituras: Enter dispara o botão padrão (Entrar) com a senha já limpa; lá o clique é o que funciona.
    if str(page.url).startswith(SAEC+'/'):await confirm.click(timeout=10000,no_wait_after=True)
    else:await confirm.press('Enter',timeout=10000,no_wait_after=True)
    await page.locator('#gvOrgao:visible, #descricaoOrgaoLabel:visible').first.wait_for(state='visible',timeout=20000)
    return
   if kind=='cadastro':message='O portal solicitou complementação de cadastro. Conclua essa etapa manualmente no portal.'
   elif kind=='confirmacao':message='O portal solicitou confirmação adicional de login. '+login_notice(text)
   else:message=login_notice(text)
   invalid=kind=='mensagem' and message=='O portal informou usuário ou senha inválidos.'
   raise Review('sessao_expirada',message,{'aviso_login':kind,'invalid_password':invalid})

async def login(page,credentials,on_step=None,convenio='tjba'):
 await report_step(on_step,12,'Abrir página pública de login ConsigX')
 host=portal_host(convenio)
 response=await page.goto(portal(convenio)+'/',wait_until='domcontentloaded',timeout=30000)
 if response and response.status>=400:raise Review('sessao_expirada',f'Entrada do portal retornou HTTP {response.status}. Nenhuma credencial foi enviada.',{'http_status':response.status})
 await challenge(page);await dismiss_cookies(page)
 if urlsplit(page.url).hostname!=host:raise Review('sessao_expirada','O portal redirecionou a autenticação para outro domínio.')
 # A reused, authenticated browser may already have the agreement selected.
 if await page.locator('#descricaoOrgaoLabel').is_visible():
  await assert_convenio(page,convenio)
 else:
  await report_step(on_step,15,'Identificar formulário de login')
  if not await page.locator('#gvOrgao').is_visible():
   await page.locator('#txtLogin').wait_for(state='visible',timeout=12000)
   two_step=await page.locator('#txtSenha').count()==0
   if not two_step:await page.locator('#txtSenha').wait_for(state='visible',timeout=12000)
   await report_step(on_step,18,'Enviar login ao ConsigX')
   await dismiss_cookies(page)
   show_password=page.locator('#chkMostrarSenha')
   if await show_password.is_visible():await show_password.check(timeout=5000)
   await page.wait_for_function("()=>window.Sys?.WebForms?.PageRequestManager?!Sys.WebForms.PageRequestManager.getInstance().get_isInAsyncPostBack():document.readyState!=='loading'",timeout=12000)
   await page.locator('#txtLogin').fill(credentials['username'])
   await page.locator('#txtLogin').press('Tab')
   await page.wait_for_function("()=>window.Sys?.WebForms?.PageRequestManager?!Sys.WebForms.PageRequestManager.getInstance().get_isInAsyncPostBack():document.readyState!=='loading'",timeout=12000)
   if two_step:
    # Prefeituras: usuário e "Próxima" em uma página, senha na seguinte.
    await challenge(page)
    if await page.locator('#txtLogin').input_value()!=credentials['username']:
     raise Review('sessao_expirada','Campo de login não preservado antes de avançar. Nenhuma credencial foi registrada no log.',{'retryable_login':True})
    async with page.expect_response(lambda r: r.request.method=='POST' and urlsplit(r.url).hostname==host and urlsplit(r.url).path in ('/','/Default.aspx'),timeout=25000) as first:
     await page.locator('#Entrar').click(no_wait_after=True)
    await (await first.value).finished()
    await page.wait_for_load_state('domcontentloaded')
    await challenge(page);await dismiss_cookies(page)
    if not await page.locator('#txtSenha').is_visible():
     await inspect_login_notice(page,credentials)
     await page.locator('#txtSenha').wait_for(state='visible',timeout=12000)
    show_password=page.locator('#chkMostrarSenha')
    if await show_password.is_visible():await show_password.check(timeout=5000)
   await page.locator('#txtSenha').fill(credentials['password'])
   await challenge(page)
   if (not two_step and await page.locator('#txtLogin').input_value()!=credentials['username']) or await page.locator('#txtSenha').input_value()!=credentials['password']:
    raise Review('sessao_expirada','Campo de login ou senha não preservado após aguardar a atualização do formulário. Nenhuma credencial foi registrada no log.',{'retryable_login':True})
   # The validated success flow navigates to LoginSelecao.aspx.
   async with page.expect_response(lambda r: r.request.method=='POST' and urlsplit(r.url).hostname==host and urlsplit(r.url).path in ('/','/Default.aspx','/LoginSegundaEtapa.aspx'),timeout=25000) as submitted:
    await page.locator('#Entrar').click(no_wait_after=True)
   response=await submitted.value
   await response.finished()
   await page.wait_for_load_state('domcontentloaded')
   if two_step:
    # Na segunda etapa a senha vai por postback assíncrono ("processing..."):
    # espera a seleção de convênio ou um aviso aparecer antes de inspecionar.
    try:await page.locator('#gvOrgao:visible, #descricaoOrgaoLabel:visible, #ucAjaxModalPopup1_PanelPopup:visible, #ucAjaxModalPopupConfirmacao1_PanelPopup:visible').first.wait_for(state='visible',timeout=20000)
    except Exception:pass
   await challenge(page);await dismiss_cookies(page)
  await report_step(on_step,22,'Confirmar resposta do login ConsigX')
  await inspect_login_notice(page,credentials)
  # Login navigation may land directly in an already selected agreement, or
  # return to the login form. Neither case should wait for a nonexistent grid.
  if await page.locator('#descricaoOrgaoLabel').is_visible():
   await assert_convenio(page,convenio)
  else:
   grid=page.locator('#gvOrgao')
   if not await grid.is_visible() and await page.locator('#txtSenha').is_visible():
    await challenge(page)
    raise Review('sessao_expirada','O portal voltou ao formulário de login. Autenticação não confirmada; confira o acesso no portal antes de repetir. Nenhuma consulta de CPF foi feita.',{'retryable_login':True})
   await grid.wait_for(state='visible',timeout=12000)
   await report_step(on_step,23,'Localizar botão do convênio TJBA')
   candidates=await grid.locator('tr').all()
   targets=[row for row in candidates if norm((await row.locator('td').all_inner_texts() or [''])[0])==norm(CONVENIOS[convenio])]
   if len(targets)!=1:raise Review('sessao_expirada','Convênio escolhido não localizado de forma inequívoca.')
   target=targets[0]
   if await target.count()!=1:raise Review('sessao_expirada','Convênio TJBA não localizado de forma inequívoca.')
   entry=target.locator('[id^="gvOrgao_imgEntrar_"]')
   if await entry.count()!=1:raise Review('sessao_expirada','Botão de entrada no convênio TJBA não reconhecido.')
   await dismiss_cookies(page)
   await report_step(on_step,24,'Acionar entrada no convênio TJBA')
   await entry.click(timeout=10000,no_wait_after=True)
   await report_step(on_step,25,'Confirmar cabeçalho do convênio TJBA')
   # Wait for the actual success condition, including partial postbacks.
   # A full document navigation is not required for a successful selection.
   await page.locator('#descricaoOrgaoLabel').wait_for(state='visible',timeout=20000)
   await assert_convenio(page,convenio)
 await confirm_notices(page)
 await report_step(on_step,28,'Abrir formulário de consulta TJBA')
 await page.goto(portal(convenio)+PATH,wait_until='domcontentloaded',timeout=20000)
 await dismiss_cookies(page);await challenge(page)
 await page.locator(SEARCH).wait_for(state='visible',timeout=12000)
 await page.locator(CPF).wait_for(state='visible',timeout=12000)
 await assert_convenio(page,convenio)
 await report_step(on_step,32,'Login e convênio TJBA confirmados')
async def login_with_retries(page,credentials,on_step=None,convenio='tjba'):
 # Keep one browser/context/proxy and its cookies throughout all attempts.
 # Retry only a plain return to the form, cleared fields or a transient timeout.
 async with asyncio.timeout(90):
  for attempt in range(1,4):
   async def progress(percent,label):
    await report_step(on_step,percent,f'{label} · login {attempt}/3')
   try:
    await login(page,credentials,on_step=progress,**({'convenio':convenio} if convenio!='tjba' else {}))
    return
   except Exception as exc:
    invalid=isinstance(exc,Review) and exc.details.get('invalid_password') is True
    if invalid:
     if attempt>=2:raise
     await challenge(page)
     button=page.locator('#ucAjaxModalPopup1_btnConfirmarPopup')
     if await button.is_visible():await button.click(timeout=5000)
     await report_step(on_step,22,'Repetir login após aviso de senha inválida · tentativa 2/3')
     await asyncio.sleep(2)
     continue
    retryable=(isinstance(exc,Review) and exc.details.get('retryable_login') is True) or type(exc).__name__=='TimeoutError'
    if not retryable or attempt==3:raise
    # A timeout does not authorize ignoring a challenge or portal warning.
    await challenge(page)
    await inspect_login_notice(page,credentials)
    await report_step(on_step,22,f'Aguardar nova tentativa de login {attempt+1}/3')
    await asyncio.sleep(2)

async def prepare(page,convenio='tjba'):
 await dismiss_cookies(page)
 if not await page.locator(CPF).is_visible() or not await page.locator(SEARCH).is_visible():
  back=page.locator('#body_voltarButton')
  if await back.is_visible():await back.click();await page.locator(SEARCH).wait_for(state='visible',timeout=12000)
  else:await page.goto(portal(convenio)+PATH,wait_until='domcontentloaded',timeout=20000)
 if not await page.locator(CPF).is_visible() or not await page.locator(SEARCH).is_visible():
  if await page.locator('#txtSenha').is_visible():
   raise Review('sessao_expirada','O portal voltou ao login antes da pesquisa.',{'diagnostic_code':'SESSAO_EXPIRADA_ANTES_CONSULTA'})
  raise Review('sessao_expirada','O formulário de consulta não está disponível.',{'diagnostic_code':'FORMULARIO_INDISPONIVEL'})
 await assert_convenio(page,convenio)
async def choose_matricula(page,matricula=None):
 table=page.locator(GRID)
 if not await table.is_visible():return []
 headers=await table.locator('tr').first.locator('th,td').all_inner_texts()
 rowlocs=await table.locator('tr').all();rows=[];locs=[]
 for row in rowlocs[1:]:
  cells=await row.locator('td').all_inner_texts()
  if cells:
   if len(cells)==len(headers)-1 and any(norm(h)=='beneficiario' for h in headers):cells.insert(next(i for i,h in enumerate(headers) if norm(h)=='beneficiario'),'')
   rows.append(cells);locs.append(row)
 idx=active_index(headers,rows)
 # Pesquisa por matrícula: vale a linha daquela matrícula, ativa ou não.
 col=next((i for i,h in enumerate(headers) if norm(h)=='matricula'),None)
 if matricula and col is not None:
  found=[i for i,r in enumerate(rows) if len(r)>col and same_matricula(r[col],matricula)]
  if len(found)==1:idx=found[0]
 if idx is None:raise Review('revisao_matricula','Matrículas encontradas sem uma única situação ativa verificável.',{'vinculos':[{'colunas':headers,'valores':r} for r in rows]})
 actions=locs[idx].locator('[id^="body_servidorGridView_selectImageButton_"]')
 if await actions.count()!=1:raise Review('revisao_matricula','Ação de seleção da matrícula ainda precisa ser validada.',{'vinculos':[{'colunas':headers,'valores':r} for r in rows]})
 await actions.click();return [{'matricula':r[headers.index(next(h for h in headers if norm(h)=='matricula'))] if any(norm(h)=='matricula' for h in headers) else None,'situacao':r[next(i for i,h in enumerate(headers) if norm(h) in ('situacao','situacao atual','situacao do vinculo','status'))]} for r in rows]
async def read_margin(page,selector,*,include_total=False):
 row=page.locator(selector)
 if not await row.is_visible():return None
 # Locate the real table header; do not assume that the fourth cell is availability.
 header= row.locator('xpath=ancestor::table[1]').locator('tr').first.locator('th,td')
 for cell in await header.all():
  if (await cell.get_attribute('colspan') or '1')!='1':raise Review('revisao_margens','Cabeçalho agrupado: validar as colunas de Margem Disponível.')
 headers=await header.all_inner_texts()
 index=available_index(headers);cells=await row.locator('td').all_inner_texts()
 if index>=len(cells):raise Review('revisao_margens','A estrutura das colunas de margem mudou.')
 expected='emprestimo' if selector==ROWS['emprestimo_disponivel'] else 'cartao'
 if not cells or expected not in norm(cells[0]):raise Review('revisao_margens','A verba da linha de margem não corresponde ao resultado esperado.')
 try:available=parse_brl(cells[index])
 except ValueError:raise Review('revisao_margens','Não foi possível interpretar o valor da margem disponível.') from None
 if not include_total:return available
 totals=[i for i,h in enumerate(headers) if norm(h) in ('margem total','margem total (r$)')]
 total=None
 if len(totals)==1 and totals[0]<len(cells):
  try:total=parse_brl(cells[totals[0]])
  except ValueError:pass
 return available,total
def migrated_vinculos(vinculos):
 return any(is_migrated(*(v.get('valores') or [v.get('situacao')])) for v in vinculos or [])
VALIDATION_TEXT='[id*="Validator"]:visible, [id*="ValidationSummary"]:visible, .validation-summary-errors:visible, .field-validation-error:visible'
async def matricula_recusada(page,alerts):
 # Motivo legível de o portal não ter enviado a pesquisa pela matrícula (sem números do cliente).
 texts=list(alerts)
 try:texts+=await page.locator(VALIDATION_TEXT).all_inner_texts()
 except Exception:pass
 reason=safe_login_text(' '.join(t for t in texts if t and t.strip()))
 tip='Confira a matrícula completa como aparece no ConsigX ou consulte pelo CPF.'
 if reason:return f'O portal não aceitou a pesquisa pela matrícula: {reason}. {tip}'
 return f'O portal não enviou a pesquisa pela matrícula (sem resposta em 20 s). {tip}'
async def consult(page,cpf,on_step=None,convenio='tjba',matricula=None):
 # Pesquisa pelo CPF ou, sem CPF, pela matrícula; o CPF devolvido pelo portal completa a consulta.
 by_matricula=bool(matricula) and not cpf
 if by_matricula:matricula=normalize_matricula(matricula)
 kind='matrícula' if by_matricula else 'CPF'
 await report_step(on_step,35,'Preparar formulário TJBA')
 await prepare(page,**({'convenio':convenio} if convenio!='tjba' else {}))
 # Live validated: default Cartão returns both loan and card detail rows.
 # Preserve the portal's selection; no dropdown interaction or reload needed.
 await report_step(on_step,40,'Preparar pesquisa por '+kind)
 matricula_box=page.locator(FIELDS['matricula'])
 if by_matricula:
  if not await matricula_box.is_visible():raise Review('revisao_matricula','O formulário do convênio não oferece pesquisa por matrícula. Consulte pelo CPF.')
  await report_step(on_step,45,'Preencher matrícula no formulário TJBA')
  await page.locator(CPF).fill('')
  await matricula_box.fill(matricula)
 else:
  if await matricula_box.is_visible():await matricula_box.fill('')
  await report_step(on_step,45,'Preencher CPF no formulário TJBA')
  await page.locator(CPF).fill(normalize_cpf(cpf))
 await report_step(on_step,50,'Enviar pesquisa e aguardar retorno ConsigX')
 # Wait for an actual postback response, never accept old details from a previous CPF.
 # Pela matrícula, o portal pode recusar a pesquisa no próprio navegador (alerta ou validação) e não
 # enviar nada: o robô guarda o aviso e explica, em vez de esperar o tempo esgotar.
 alerts=[]
 async def on_dialog(dialog):
  alerts.append(dialog.message)
  try:await dialog.dismiss()
  except Exception:pass
 if by_matricula:page.on('dialog',on_dialog)
 try:
  async with page.expect_response(lambda r: r.request.method=='POST' and urlsplit(r.url).hostname==portal_host(convenio),timeout=20000) as pending:
   await page.locator(SEARCH).click()
  response=await pending.value
 except Exception as exc:
  if not by_matricula or type(exc).__name__!='TimeoutError':raise
  raise Review('revisao_matricula',await matricula_recusada(page,alerts),{'diagnostic_code':'MATRICULA_NAO_ENVIADA'}) from None
 finally:
  if by_matricula:page.remove_listener('dialog',on_dialog)
 if await response.finished():
  raise Review('erro','O portal não terminou de enviar a resposta.',{'diagnostic_code':'RESPOSTA_INTERROMPIDA'})
 if response.status>=400:
  raise Review('erro',f'O portal retornou HTTP {response.status} na pesquisa.',{'http_status':response.status})
 await page.wait_for_load_state('domcontentloaded')
 await page.wait_for_function("()=>window.Sys?.WebForms?.PageRequestManager?!Sys.WebForms.PageRequestManager.getInstance().get_isInAsyncPostBack():document.readyState==='complete'",timeout=15000)
 await page.wait_for_function("""()=>{
 const visible=s=>{const e=document.querySelector(s);return !!e&&e.getClientRects().length>0};
 const body=document.body.innerText.toLowerCase();
 return visible('#body_servidorGridView')||visible('#body_rptMargens1_headerservico1_0')||visible('#body_rptMargens_headerservico_0')||visible('#txtSenha')||visible('#ucAjaxModalPopup1_PanelPopup')||/servidor n[aã]o (encontrado|localizado)|nenhum servidor (encontrado|localizado)|cpf n[aã]o (encontrado|localizado)|matr[ií]cula n[aã]o (encontrada|localizada)|nenhum registro encontrado/.test(body);
 }""",timeout=15000)
 await challenge(page)
 if await page.locator('#txtSenha').is_visible():raise Review('sessao_expirada','A sessão do portal expirou durante a consulta.')
 text=norm(await page.locator('body').inner_text())
 if re.search(NOT_FOUND,text):return {'status':'nao_encontrado','observacoes':f'O portal informou que não encontrou essa {kind} no convênio.' if by_matricula else 'O portal informou que não encontrou esse CPF no convênio.'}
 # Aviso do portal no lugar do resultado: vira motivo legível (sem dados do cliente), não espera até o tempo esgotar.
 notice=page.locator('#ucAjaxModalPopup1_PanelPopup')
 if await notice.is_visible():
  raise Review('erro','O portal exibiu um aviso na pesquisa: '+safe_login_text(await notice.inner_text()))
 await assert_convenio(page,convenio)
 await report_step(on_step,65,'Verificar vínculo e matrícula retornados')
 try:vinculos=await choose_matricula(page,matricula if by_matricula else None)
 except Review as error:
  # Nenhuma matrícula ativa, mas alguma migrada: a consulta continua no convênio de destino.
  if convenio in MIGRATED_FROM and error.status=='revisao_matricula' and migrated_vinculos(error.details.get('vinculos')):
   return {'status':'matricula_migrada','vinculos':error.details['vinculos'],'observacoes':'Matrícula migrada.'}
  raise
 # Matrícula migrada pode vir sem margens: espera pelas margens ou pela situação migrada, o que vier antes.
 await page.wait_for_function("""()=>{
 const visible=s=>{const e=document.querySelector(s);return !!e&&e.getClientRects().length>0};
 const situation=document.querySelector('#body_txtSituacao');
 return visible('#body_rptMargens1_headerservico1_0')||visible('#body_rptMargens_headerservico_0')||(!!situation&&/migrad/i.test(situation.value||situation.innerText||''));
 }""",timeout=12000)
 fields={k:await value(page,s) for k,s in FIELDS.items()}
 fields.update({k:v for k,s in EXTRA_FIELDS.items() if (v:=await value(page,s))})
 # Where available, verify the returned CPF as well as the completed postback.
 returned=await value(page,RESULT_CPF)
 found={}
 if by_matricula:
  # Sem CPF para conferir: confere a matrícula devolvida e guarda o CPF que o portal mostrou.
  if not same_matricula(fields.get('matricula'),matricula):raise Review('erro','A matrícula retornada pelo portal não corresponde à consulta.')
  try:found['cpf_encontrado']=normalize_cpf(returned)
  except ValueError:raise Review('erro','O portal não mostrou o CPF da matrícula consultada.') from None
 elif not returned or normalize_cpf(returned)!=normalize_cpf(cpf):raise Review('erro','O CPF retornado pelo portal não corresponde à consulta.')
 nome=await value(page,'#body_clienteTextBox')
 if convenio in MIGRATED_FROM and is_migrated(fields['situacao_atual'],fields['motivo_situacao']):
  return dict(nome=nome,status='matricula_migrada',observacoes='Matrícula migrada.',vinculos=vinculos,**fields,**found)
 await report_step(on_step,78,'Ler margens totais e disponíveis e confirmar CPF')
 rows={k:v for k,v in ROWS.items() if convenio not in LOAN_ONLY or k=='emprestimo_disponivel'}
 margins={'emprestimo_disponivel':None,'emprestimo_bruta':None,'cartao_disponivel':None,'cartao_bruta':None}
 for field,selector in rows.items():
  available,total=await read_margin(page,selector,include_total=True) or (None,None)
  margins[field]=available
  margins[field.replace('_disponivel','_bruta')]=total
 if not fields['matricula'] or not fields['situacao_atual']:raise Review('revisao_matricula','Resultado sem matrícula ou situação verificável.')
 complete=all(margins[field] is not None for field in rows)
 missing='A margem de empréstimo não foi retornada pelo portal.' if convenio in LOAN_ONLY else 'Uma das margens disponíveis não foi retornada pelo portal.'
 return dict(nome=nome,status='consultado' if complete else 'revisao_margens',observacoes=None if complete else missing,vinculos=vinculos,**fields,**margins,**found)
def job_result(raw):
 status=raw['status'];result=dict(status='concluida' if status=='consultado' else 'nao_encontrado' if status=='nao_encontrado' else 'erro' if status=='erro' else 'revisao',tjba_status=status,resultado_tjba=raw,matricula=raw.get('matricula'),tipo_servidor=raw.get('tipo_servidor'),situacao_atual=raw.get('situacao_atual'),emprestimo_disponivel=raw.get('emprestimo_disponivel'),cartao_disponivel=raw.get('cartao_disponivel'),message=raw.get('observacoes'),progress=100,stage='Consulta TJBA finalizada')
 if raw.get('nome'):result['nome']=str(raw['nome'])[:160]
 # Consulta pela matrícula: o CPF que o portal mostrou passa a ser o CPF da consulta.
 if raw.get('cpf_encontrado'):result['cpf']=raw['cpf_encontrado']
 # Matrícula migrada: a consulta passa a ser do convênio onde a margem foi encontrada.
 if raw.get('migrado_de') and raw.get('convenio') in CONVENIOS:result['convenio']=raw['convenio']
 return result
def failure_details(exc,page=None):
 diagnostic=diagnose(exc)
 if isinstance(exc,Review):
  details=exc.details
  if details.get('http_status'):
   exc.http_status=details['http_status']
   diagnostic=diagnose(exc)
  elif details.get('diagnostic_code')=='VERIFICACAO_HUMANA':
   diagnostic=failure('acesso_portal','VERIFICACAO_HUMANA')
  elif details.get('diagnostic_code')=='SESSAO_EXPIRADA_ANTES_CONSULTA':
   diagnostic=failure('login','SESSAO_EXPIRADA_ANTES_CONSULTA',True)
  elif details.get('diagnostic_code') in ('FORMULARIO_INDISPONIVEL','RESPOSTA_INTERROMPIDA'):
   diagnostic=failure('portal',details['diagnostic_code'],True)
  elif exc.status=='sessao_expirada':
   known={
    'O portal informou usuário ou senha inválidos.':'CREDENCIAIS_INVALIDAS',
    'O portal informou sessão já ativa ou acesso simultâneo.':'SESSAO_SIMULTANEA',
    'O portal informou bloqueio ou suspensão do acesso.':'CONTA_BLOQUEADA',
    'O portal solicitou alteração de senha.':'ALTERACAO_DE_SENHA_EXIGIDA',
    'O portal informou restrição de acesso ou de IP.':'RESTRICAO_DE_ACESSO',
    'O portal exibiu uma mensagem relacionada a cookies.':'AVISO_DE_COOKIES',
   }
   code=next((value for message,value in known.items() if message in exc.message),'AUTENTICACAO_NAO_CONFIRMADA')
   if details.get('invalid_password'):code='CREDENCIAIS_INVALIDAS'
   if 'expirou durante' in exc.message:code='SESSAO_EXPIRADA_DURANTE_CONSULTA'
   if 'convênio' in exc.message:code='CONVENIO_NAO_CONFIRMADO'
   if details.get('aviso_login')=='cadastro':code='CADASTRO_COMPLEMENTAR_EXIGIDO'
   diagnostic=failure('login',code)
  else:
   diagnostic=failure('retorno_portal','RETORNO_NAO_VALIDADO')
 route=None
 try:
  path=urlsplit(str(page.url)).path if page else ''
  if path in ('/','/LoginSelecao.aspx','/Inicial/Inicial.aspx',PATH,'/Margem/ConsultaMargemDados.aspx'):route=path
 except (ValueError,TypeError):pass
 return {**diagnostic,'tipo':type(exc).__name__,'rota':route}

class Session:
 """One live browser per worker; owner-scoped session and bounded login retries."""
 def __init__(self):self.pw=None;self.browser=None;self.context=None;self.page=None;self.identity=None;self.blocked=None;self.blocked_diagnostic=None;self.blocked_until=None;self.last_used=0
 async def close(self):
  browser,pw=self.browser,self.pw
  self.pw=self.browser=self.context=self.page=None;self.identity=None
  if browser:
   try:await browser.close()
   except Exception:pass
  if pw:
   try:await pw.stop()
   except Exception:pass
 async def close_idle(self):
  if self.browser and time.monotonic()-self.last_used>120:await self.close()
 async def run(self,job,credentials,on_progress):
  cpf=normalize_cpf(job['cpf']) if job.get('cpf') else None
  busca=job.get('matricula_busca') if not cpf else None
  base=dict(cpf=cpf,tipo_higienizacao='margem',provedor='tjba',data_consulta=datetime.now(timezone.utc).isoformat())
  if busca:base['matricula_busca']=busca
  if not cpf and not busca:return failed(dict(base,status='erro',observacoes='Informe o CPF ou a matrícula.'))
  percent=0;stage='Preparar execução TJBA'
  async def report(p,label):
   nonlocal percent,stage
   percent=p;stage=label;await on_progress(p,label)
  def failed(raw):
   diagnostic=raw.get('diagnostico')
   if diagnostic:
    diagnostic['etapa']=stage
    raw['observacoes']=f"{label(diagnostic)} {raw['observacoes']}"
   result=job_result(raw);result['progress']=percent;result['stage']='Falha TJBA | '+stage;return result
  if not credentials or not credentials.get('enabled'):return failed(dict(base,status='sessao_expirada',observacoes='Configure e habilite o acesso ConsigX.',diagnostico=failure('login','CREDENCIAL_NAO_CONFIGURADA')))
  convenio=job.get('convenio','tjba')
  if convenio not in CONVENIOS:return failed(dict(base,status='revisao_margens',observacoes='Convênio não reconhecido.'))
  base['convenio']=convenio
  # A sessão segue o acesso (da empresa), não o usuário: colegas reaproveitam o mesmo login.
  def identity_for(convenio):return (credentials.get('username','').strip().casefold(),credentials['revision'])+((convenio,) if convenio!='tjba' else ())
  identity=identity_for(convenio)
  if identity==self.blocked and self.blocked_until is not None:
   # Pausa temporária: espera e tenta o login de novo, em vez de recusar consulta atrás de consulta.
   while (left:=self.blocked_until-time.monotonic())>0:
    await report(2,f'Aguardar {int(left)+1} s para refazer o login ConsigX')
    await asyncio.sleep(min(30,left))
   self.blocked=None;self.blocked_until=None;self.blocked_diagnostic=None
  if identity==self.blocked:return failed(dict(base,status='sessao_expirada',observacoes='Autenticação pausada. Verifique o acesso e salve novamente as configurações.',diagnostico=self.blocked_diagnostic.copy()))
  migrated_from=None
  async def consult_in(convenio):
   nonlocal identity
   identity=identity_for(convenio)
   if self.identity!=identity or not self.page or self.page.is_closed():
    await self.close();await report(5,'Carregar Playwright do robô TJBA')
    from playwright.async_api import async_playwright
    self.pw=await async_playwright().start()
    await report(8,'Iniciar Chromium na VPS')
    self.browser=await self.pw.chromium.launch(headless=True,args=list(CHROMIUM_ARGS),**launch_options())
    await report(10,'Criar contexto do navegador TJBA')
    self.context=await self.browser.new_context(accept_downloads=False,locale='pt-BR');self.page=await self.context.new_page();self.page.set_default_timeout(12000)
    await install_handlers(self.page)
    await login_with_retries(self.page,credentials,on_step=report,**({'convenio':convenio} if convenio!='tjba' else {}))
    self.identity=identity
   extra={'convenio':convenio} if convenio!='tjba' else {}
   if not cpf:extra['matricula']=busca
   return await consult(self.page,cpf,on_step=report,**extra)
  try:
   raw=await consult_in(convenio)
   if raw.get('status')=='matricula_migrada' and convenio in MIGRATED_FROM:
    origin,target=convenio,MIGRATED_FROM[convenio]
    original={k:raw.get(k) for k in ('matricula','situacao_atual','motivo_situacao','tipo_servidor','vinculos') if raw.get(k) is not None}
    await report(34,f'Matrícula migrada no {origin.upper()}: consultar no {target.upper()}')
    convenio=target;base['convenio']=target;migrated_from=origin
    # No convênio de destino a matrícula é outra: segue pelo CPF que o portal mostrou.
    if not cpf:
     cpf=raw.get('cpf_encontrado')
     if not cpf:raise Review('revisao_matricula',f'Matrícula migrada no {origin.upper()}, mas o portal não mostrou o CPF. Consulte pelo CPF no {target.upper()}.')
     base['cpf']=cpf;base['cpf_encontrado']=cpf
    raw=await consult_in(target)
    note=f'Matrícula migrada no {origin.upper()}; margem consultada no {target.upper()}.'
    if raw.get('status')=='nao_encontrado':note=f'Matrícula migrada no {origin.upper()}, mas o CPF não foi encontrado no {target.upper()}.'
    raw=dict(raw,migrado_de=origin,consulta_origem=original,observacoes=' '.join(x for x in (note,raw.get('observacoes')) if x))
   elif raw.get('status')=='matricula_migrada':
    raw=dict(raw,status='revisao_matricula',observacoes='Matrícula migrada; convênio de destino não configurado.')
   await report(90,'Salvar margens TJBA')
   return job_result(dict(base,**raw))
  except Exception as error:
   diagnostic=failure_details(error,self.page)
   diagnostic['repetir']=diagnostic['transitorio'] and percent<50
   status=error.status if isinstance(error,Review) else 'erro'
   if isinstance(error,Review):
    message=error.message
    details={key:value for key,value in error.details.items() if key!='diagnostico'}
   else:
    message=f'Falha na etapa {stage}.'
    details={}
   if migrated_from:message=f'Matrícula migrada no {migrated_from.upper()}; falha ao consultar no {convenio.upper()}. '+message
   if diagnostic['codigo']=='CHROMIUM_AUSENTE':
    message+=' Execute Atualizar no instalador para instalar o Chromium.'
   blocked_login=diagnostic['categoria']=='login' and not diagnostic['transitorio'] and diagnostic['codigo']!='SESSAO_EXPIRADA_DURANTE_CONSULTA'
   if blocked_login or diagnostic['codigo']=='VERIFICACAO_HUMANA':
    self.blocked=identity
    self.blocked_diagnostic=diagnostic.copy()
    # Só "voltou ao formulário de login" (senha não recusada): nova tentativa depois de alguns minutos.
    self.blocked_until=time.monotonic()+LOGIN_RETRY_SECONDS if diagnostic['codigo']=='AUTENTICACAO_NAO_CONFIRMADA' else None
   # Depois do login, uma pesquisa lenta ou um retorno estranho não derrubam a sessão:
   # a próxima consulta só volta ao formulário (Voltar) e pesquisa de novo, sem refazer o login.
   keep=diagnostic['categoria']=='retorno_portal' or (percent>=45 and diagnostic['categoria']=='portal')
   if not keep:await self.close()
   return failed(dict(base,status=status,observacoes=message,diagnostico=diagnostic,**details))
  finally:self.last_used=time.monotonic()
