"""Asaas (cobrança dos créditos de boleto por Pix). A chave fica só na VPS, num arquivo 600.

Documentação: https://docs.asaas.com/reference/comece-por-aqui
- Autenticação: header access_token; User-Agent obrigatório para contas novas.
- Ambiente pela chave: $aact_prod_ (Produção) ou $aact_hmlg_ (Sandbox).
- Cliente: POST /v3/customers (name, cpfCnpj). Cobrança: POST /v3/payments (billingType PIX).
- QR Code: GET /v3/payments/{id}/pixQrCode (encodedImage, payload, expirationDate).
- Webhook: POST/PUT /v3/webhooks; o Asaas envia o authToken no header asaas-access-token.
"""
import hmac,json,os,re,secrets,tempfile,urllib.error,urllib.request
from datetime import datetime,timedelta,timezone

ARQUIVO=os.environ.get('ASAAS_CONFIG_FILE','/var/lib/apoiarcred-asaas/config.json')
BASES={'producao':'https://api.asaas.com/v3','sandbox':'https://api-sandbox.asaas.com/v3'}
AGENTE='ApoiarCred'
EVENTOS=['PAYMENT_CONFIRMED','PAYMENT_RECEIVED','PAYMENT_OVERDUE','PAYMENT_DELETED','PAYMENT_REFUNDED',
 'PAYMENT_RECEIVED_IN_CASH_UNDONE','PAYMENT_CHARGEBACK_REQUESTED','PAYMENT_RESTORED']
SP=timezone(timedelta(hours=-3))

class AsaasErro(Exception):
 def __init__(self,mensagem,status=422):super().__init__(mensagem);self.status=status

def ler():
 try:
  with open(ARQUIVO,encoding='utf-8') as f:dados=json.load(f)
  return dados if isinstance(dados,dict) else {}
 except (FileNotFoundError,ValueError):return {}

def gravar(dados):
 pasta=os.path.dirname(ARQUIVO) or '.'
 os.makedirs(pasta,exist_ok=True)
 fd,tmp=tempfile.mkstemp(dir=pasta,prefix='.asaas-')
 try:
  os.fchmod(fd,0o600)
  with os.fdopen(fd,'w',encoding='utf-8') as f:json.dump(dados,f)
  os.replace(tmp,ARQUIVO)
 except BaseException:
  try:os.unlink(tmp)
  except FileNotFoundError:pass
  raise

def ambiente(chave):
 if not isinstance(chave,str):return None
 if chave.startswith('$aact_prod_'):return 'producao'
 if chave.startswith('$aact_hmlg_'):return 'sandbox'
 return None

def publico(dados):
 """O que o painel pode ver: nunca a chave nem o token do webhook."""
 chave=dados.get('chave') or ''
 return {'configurada':bool(chave),'ambiente':ambiente(chave),'final':chave[-4:] if chave else None,
  'webhook':{'registrado':bool(dados.get('webhook_id')),'url':dados.get('webhook_url'),'email':dados.get('webhook_email'),
   'ambiente':dados.get('webhook_ambiente'),'token_definido':bool(dados.get('webhook_token'))}}

def validar_chave(chave):
 chave=chave.strip() if isinstance(chave,str) else ''
 if not 20<=len(chave)<=400 or re.search(r'\s',chave):raise AsaasErro('Cole a chave de API do Asaas completa.')
 if not ambiente(chave):raise AsaasErro('Chave não reconhecida: a do Asaas começa com $aact_prod_ (Produção) ou $aact_hmlg_ (Sandbox).')
 return chave

def mensagem(corpo,padrao):
 try:
  erros=json.loads(corpo or b'{}').get('errors') or []
  texto='; '.join(str(e.get('description'))[:200] for e in erros if isinstance(e,dict) and e.get('description'))
  return texto[:300] or padrao
 except (ValueError,AttributeError):return padrao

def chamar(chave,metodo,caminho,corpo=None,timeout=25):
 amb=ambiente(chave)
 if not amb:raise AsaasErro('Configure a chave do Asaas em Administração › Cobrança.',409)
 cab={'access_token':chave,'User-Agent':AGENTE,'Accept':'application/json'}
 if corpo is not None:cab['Content-Type']='application/json'
 req=urllib.request.Request(BASES[amb]+caminho,data=json.dumps(corpo).encode() if corpo is not None else None,headers=cab,method=metodo)
 try:
  with urllib.request.urlopen(req,timeout=timeout) as r:
   bruto=r.read();return json.loads(bruto) if bruto else {}
 except urllib.error.HTTPError as erro:
  corpo_erro=erro.read()
  if erro.code==401:raise AsaasErro('O Asaas recusou a chave de API. Confira a chave e o ambiente.',422) from None
  if erro.code==404:raise AsaasErro(mensagem(corpo_erro,'Registro não encontrado no Asaas.'),404) from None
  if erro.code==429:raise AsaasErro('O Asaas limitou as requisições. Tente de novo em instantes.',503) from None
  if erro.code in (400,403,409,422):raise AsaasErro(mensagem(corpo_erro,'O Asaas recusou a operação.'),422) from None
  raise AsaasErro('O Asaas não respondeu. Tente de novo.',503) from None
 except (urllib.error.URLError,TimeoutError,OSError):raise AsaasErro('O Asaas não respondeu. Tente de novo.',503) from None

def chave_configurada(dados=None):
 chave=(dados or ler()).get('chave')
 if not chave:raise AsaasErro('A cobrança por Pix ainda não foi configurada pela ApoiarCred.',409)
 return chave

def salvar(payload):
 """Salva (testando) ou remove a chave. Trocar de ambiente exige registrar o webhook de novo."""
 dados=ler()
 if payload.get('remover_chave') is True:
  for k in ('chave','webhook_id','webhook_url','webhook_ambiente'):dados.pop(k,None)
  gravar(dados);return publico(dados)
 chave=validar_chave(payload.get('chave'))
 chamar(chave,'GET','/customers?limit=1')
 if dados.get('webhook_ambiente') and dados['webhook_ambiente']!=ambiente(chave):
  for k in ('webhook_id','webhook_url','webhook_ambiente'):dados.pop(k,None)
 dados['chave']=chave;gravar(dados);return publico(dados)

def registrar_webhook(url,email):
 dados=ler();chave=chave_configurada(dados)
 if not isinstance(url,str) or not re.fullmatch(r'https://[A-Za-z0-9.-]+(:[0-9]{2,5})?/api/asaas/webhook',url):
  raise AsaasErro('O endereço do webhook precisa ser https://SEU-DOMINIO/api/asaas/webhook.')
 email=email.strip() if isinstance(email,str) else ''
 if len(email)>160 or not re.fullmatch(r'[^@\s]+@[^@\s]+\.[^@\s]+',email):raise AsaasErro('Informe o e-mail que recebe os avisos do webhook.')
 token=dados.get('webhook_token') or secrets.token_urlsafe(48)
 corpo={'name':'ApoiarCred · créditos de boleto','url':url,'email':email,'enabled':True,'interrupted':False,
  'apiVersion':3,'authToken':token,'sendType':'SEQUENTIALLY','events':EVENTOS}
 resposta=None
 if dados.get('webhook_id') and dados.get('webhook_ambiente')==ambiente(chave):
  try:resposta=chamar(chave,'PUT','/webhooks/'+dados['webhook_id'],corpo)
  except AsaasErro as erro:
   if erro.status!=404:raise
 if resposta is None:resposta=chamar(chave,'POST','/webhooks',corpo)
 dados.update(webhook_token=token,webhook_id=resposta.get('id'),webhook_url=url,webhook_email=email,webhook_ambiente=ambiente(chave))
 gravar(dados);return publico(dados)

def token_valido(recebido):
 esperado=ler().get('webhook_token')
 return bool(esperado) and isinstance(recebido,str) and hmac.compare_digest(recebido.encode(),esperado.encode())

def garantir_cliente(chave,info,salvar_cliente):
 amb=ambiente(chave)
 if info.get('asaas_cliente') and info.get('asaas_ambiente')==amb:return info['asaas_cliente']
 cliente=chamar(chave,'POST','/customers',{'name':str(info.get('empresa') or 'Empresa')[:100],'cpfCnpj':info['documento'],
  **({'email':info['email']} if info.get('email') else {}),'externalReference':str(info['tenant_id']),'notificationDisabled':True})
 if not cliente.get('id'):raise AsaasErro('O Asaas não criou o cliente.',503)
 salvar_cliente(info['tenant_id'],cliente['id'],amb)
 return cliente['id']

def criar_pix(chave,cliente,info):
 nome={'digimais':'boleto(s) Digi+','master':'boleto(s) Master'}.get(info['provedor'],'consulta(s) de higienização')
 descricao='ApoiarCred · Recarga de saldo' if info['provedor']=='saldo' else f"ApoiarCred · {info['quantidade']} {nome}"
 vencimento=(datetime.now(SP)+timedelta(days=1)).date().isoformat()
 pagamento=chamar(chave,'POST','/payments',{'customer':cliente,'billingType':'PIX','value':float(info['valor']),'dueDate':vencimento,
  'description':descricao,'externalReference':str(info['pagamento_id'])})
 if not pagamento.get('id'):raise AsaasErro('O Asaas não criou a cobrança.',503)
 qr=chamar(chave,'GET',f"/payments/{pagamento['id']}/pixQrCode")
 return {'asaas_id':pagamento['id'],'ambiente':ambiente(chave),'copia_cola':qr.get('payload'),'imagem':qr.get('encodedImage'),
  'expira':qr.get('expirationDate'),'fatura':pagamento.get('invoiceUrl')}

def situacao(chave,asaas_id):
 """Cobrança como o Asaas a vê (nunca o que veio no webhook): status, valor e a referência que gravamos ao criar."""
 if not isinstance(asaas_id,str) or not re.fullmatch(r'[A-Za-z0-9_-]{3,100}',asaas_id):raise AsaasErro('Cobrança inválida.',404)
 pagamento=chamar(chave,'GET','/payments/'+asaas_id)
 status=pagamento.get('status')
 if pagamento.get('deleted') is True:status='DELETED'
 if not isinstance(status,str):return None
 valor=pagamento.get('value')
 return {'status':status,'valor':valor if isinstance(valor,(int,float)) and not isinstance(valor,bool) else None,
  'referencia':pagamento.get('externalReference') if isinstance(pagamento.get('externalReference'),str) else None}

def atualizacao(asaas_id,info):
 """Parâmetros do RPC cobranca_pagamento_atualizar: o banco só credita se valor e referência baterem."""
 return dict(p_asaas_id=asaas_id,p_status=info['status'],p_valor=info['valor'],p_referencia=info['referencia'])
