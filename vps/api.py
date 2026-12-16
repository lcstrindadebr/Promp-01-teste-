"""Small, bounded HTTP gateway. Business transactions and ownership live in Postgres."""
import hashlib,json,os,re,socket,threading,urllib.error,urllib.request,uuid
from datetime import date
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from urllib.parse import urlsplit,parse_qs

MAX_BODY=2*1024*1024

CPF_DIGITS = re.compile(r'([0-9]{3})([0-9]{3})([0-9]{3})([0-9]{2})')

def format_cpf_field(record):
 value=record.get('cpf')
 if isinstance(value,str) and CPF_DIGITS.fullmatch(value):
  record['cpf']=CPF_DIGITS.sub(r'\1.\2.\3-\4',value)

def rpc(payload):
 url=os.environ['SUPABASE_URL'].rstrip('/')+'/rest/v1/rpc/api_execute'
 key=os.environ['SUPABASE_SERVICE_ROLE_KEY'];headers={'apikey':key,'Content-Type':'application/json'}
 if not key.startswith('sb_secret_'):headers['Authorization']='Bearer '+key
 request=urllib.request.Request(url,data=json.dumps(payload).encode(),headers=headers,method='POST')
 with urllib.request.urlopen(request,timeout=20) as response:return json.loads(response.read())

def supabase_call(path,payload=None,method='POST',bearer=None):
 key=os.environ['SUPABASE_SERVICE_ROLE_KEY'];headers={'apikey':key,'Content-Type':'application/json'}
 if bearer:headers['Authorization']='Bearer '+bearer
 elif not key.startswith('sb_secret_'):headers['Authorization']='Bearer '+key
 req=urllib.request.Request(os.environ['SUPABASE_URL'].rstrip('/')+path,
  data=json.dumps(payload).encode() if payload is not None else None,headers=headers,method=method)
 with urllib.request.urlopen(req,timeout=20) as response:
  body=response.read();return json.loads(body) if body else None

class AdminError(Exception):
 def __init__(self,status,code,message):self.status=status;self.code=code;self.message=message

def session_actor(auth):
 if not auth.startswith('Bearer ') or auth[7:].startswith('apc_'):raise AdminError(401,'session_required','Entre com sua conta do ApoiarCred.')
 try:user=supabase_call('/auth/v1/user',method='GET',bearer=auth[7:])
 except urllib.error.HTTPError:raise AdminError(401,'invalid_session','Sessão inválida. Entre novamente.')
 actor=user.get('id')
 if not actor:raise AdminError(401,'invalid_session','Sessão inválida.')
 return actor

def minio_admin(auth,method,path,payload):
 import minio_settings

 actor=session_actor(auth)
 try:
  supabase_call('/rest/v1/rpc/admin_partner_manage',dict(p_actor=actor,p_action='check',p_input={}))
 except urllib.error.HTTPError as error:
  if error.code in (401,403):raise AdminError(403,'admin_required','Apenas administradores podem configurar o MinIO.') from error
  raise
 try:
  return 200,{'data':minio_settings.handle_settings(method,path,payload)}
 except minio_settings.SettingsError as error:
  raise AdminError(error.status,'minio_settings',str(error)) from None


def delete_logins(user_ids):
 """Apaga as contas de login depois de o banco já ter apagado os dados. Devolve quantas saíram."""
 removed=0
 for user_id in user_ids:
  try:supabase_call('/auth/v1/admin/users/'+str(uuid.UUID(str(user_id))),method='DELETE');removed+=1
  except urllib.error.HTTPError as error:
   if error.code==404:removed+=1
   else:print(f'Usuários | conta de login não removida ({error.code}).',flush=True)
  except Exception as error:print(f'Usuários | conta de login não removida ({type(error).__name__}).',flush=True)
 return removed

def partner_admin(auth,method,path,payload):
 actor=session_actor(auth)
 def manage(action,data=None):return supabase_call('/rest/v1/rpc/admin_partner_manage',dict(p_actor=actor,p_action=action,p_input=data or {}))
 try:manage('check')
 except urllib.error.HTTPError as error:
  if error.code in (401,403):raise AdminError(403,'admin_required','Apenas administradores podem gerenciar parceiros.')
  raise
 def limits(user=None,maximum=None,save=False):
  try:return supabase_call('/rest/v1/rpc/admin_tenant_limites',dict(p_actor=actor,p_user=user,p_max=maximum,p_gravar=save))
  except urllib.error.HTTPError as error:
   if save and error.code in (400,404,422):raise AdminError(422,'invalid_max_users',database_message(error,'Limite de usuários inválido.')) from None
   if save:raise
   return [] # Banco sem a atualização: a lista continua, sem o limite.
 if method=='GET' and path=='/api/admin/parceiros':
  rows=manage('list');by_tenant={r.get('tenant_id'):r for r in limits() if isinstance(r,dict)}
  for row in rows if isinstance(rows,list) else []:
   info=by_tenant.get(row.get('tenant_id'))
   if info:row.update(max_usuarios=info.get('max_usuarios'),usuarios_ativos=info.get('usuarios_ativos'))
  return 200,{'data':rows}
 if method!='POST':raise AdminError(404,'not_found','Rota não encontrada.')
 match=re.fullmatch(r'/api/admin/parceiros/([a-f0-9-]{36})/excluir',path)
 if match:
  confirmation=payload.get('confirmacao')
  if not isinstance(confirmation,str) or not 1<=len(confirmation)<=160:raise AdminError(422,'confirmation_required','Digite o nome da empresa para confirmar.')
  try:result=supabase_call('/rest/v1/rpc/admin_partner_delete',dict(p_actor=actor,p_user=str(uuid.UUID(match.group(1))),p_confirmation=confirmation))
  except urllib.error.HTTPError as error:
   if error.code in (400,403,404,409,422):raise AdminError(422,'partner_not_deleted',database_message(error,'Não foi possível excluir este parceiro.')) from None
   raise
  return 200,{'data':result|{'contas_removidas':delete_logins(result.get('usuarios') or [])}}
 name=payload.get('name');permissions=payload.get('permissions')
 if not isinstance(name,str) or not 1<=len(name.strip())<=160 or not isinstance(permissions,list) or len(permissions)!=2:
  raise AdminError(422,'invalid_partner','Informe nome e as permissões dos dois tipos de higienização.')
 services=set()
 for rule in permissions:
  if not isinstance(rule,dict):raise AdminError(422,'invalid_permissions','Permissões inválidas.')
  service=rule.get('service')
  if service not in ('digimais_saldo_parcela','tjba_margem'):raise AdminError(422,'invalid_permissions','Tipo de higienização inválido.')
  services.add(service);limit=rule.get('daily_limit')
  if type(limit) is not int or not 0<=limit<=100000 or any(type(rule.get(k)) is not bool for k in ('enabled','allow_individual','allow_campaign')):raise AdminError(422,'invalid_permissions','Limites e permissões inválidos.')
 if services!={'digimais_saldo_parcela','tjba_margem'} or type(payload.get('active')) is not bool:raise AdminError(422,'invalid_permissions','Permissões inválidas.')
 if 'allow_integrations' in payload and type(payload['allow_integrations']) is not bool:raise AdminError(422,'invalid_permissions','Permissão de integrações inválida.')
 data={key:payload[key] for key in ('name','permissions','active')}
 if 'allow_integrations' in payload:data['allow_integrations']=payload['allow_integrations']
 if 'allow_amigoz' in payload:
  if type(payload['allow_amigoz']) is not bool:raise AdminError(422,'invalid_permissions','Permissão Amigoz inválida.')
  data['allow_amigoz']=payload['allow_amigoz']
 if 'shared_daily_limit' in payload:
  quota=payload['shared_daily_limit']
  if quota is not None and (type(quota) is not int or not 1<=quota<=100000):
   raise AdminError(422,'invalid_daily_limit','Informe uma cota diária entre 1 e 100.000 ou selecione Ilimitadas.')
  data['shared_daily_limit']=quota
 if 'trial_until' in payload:
  trial=payload['trial_until']
  if trial is not None:
   try:
    if not isinstance(trial,str) or date.fromisoformat(trial).isoformat()!=trial:raise ValueError()
   except ValueError:raise AdminError(422,'invalid_trial_date','Informe uma data válida para o fim do teste.')
  data['trial_until']=trial
 max_users=payload.get('max_usuarios','keep')
 if max_users!='keep' and max_users is not None and (type(max_users) is not int or not 1<=max_users<=10000):
  raise AdminError(422,'invalid_max_users','Informe um limite de 1 a 10.000 usuários ou deixe sem limite.')
 if path=='/api/admin/parceiros':
  email=payload.get('email');password=payload.get('password')
  if not isinstance(email,str) or not re.fullmatch(r'[^\s@]+@[^\s@]+\.[^\s@]+',email) or len(email)>254 or not isinstance(password,str) or not 8<=len(password)<=256:
   raise AdminError(422,'invalid_credentials','Informe e-mail válido e senha de 8 a 256 caracteres.')
  try:created=supabase_call('/auth/v1/admin/users',dict(email=email.strip().lower(),password=password,email_confirm=True))
  except urllib.error.HTTPError as error:
   if error.code in (400,422):raise AdminError(422,'account_not_created','Não foi possível criar a conta. Confira se o e-mail já existe e se a senha atende às regras do projeto.')
   raise
  created=created.get('user',created)
  user_id=str(uuid.UUID(created['id']));data.update(user_id=user_id,email=created.get('email',email))
  try:result=manage('create',data)
  except Exception:
   try:supabase_call('/auth/v1/admin/users/'+user_id,method='DELETE')
   except Exception:pass
   raise AdminError(503,'profile_not_saved','Não foi possível configurar as permissões. A conta não recebeu acesso. Confira a lista antes de tentar novamente.')
  if max_users!='keep':limits(user_id,max_users,True)
  return 201,{'data':result}
 match=re.fullmatch(r'/api/admin/parceiros/([a-f0-9-]{36})',path)
 if match:
  data['user_id']=str(uuid.UUID(match.group(1)))
  try:result=manage('update',data)
  except urllib.error.HTTPError as error:
   if error.code in (400,403,404,422):raise AdminError(422,'profile_not_saved','Não foi possível alterar este parceiro. Confira o cadastro e as permissões.')
   raise
  if max_users!='keep':limits(data['user_id'],max_users,True)
  return 200,{'data':result}
 raise AdminError(404,'not_found','Rota não encontrada.')

EMAIL=re.compile(r'[^\s@]+@[^\s@]+\.[^\s@]+')

def database_message(error,fallback):
 """Mensagem de regra de negócio vinda do banco (já escrita para o usuário)."""
 try:
  body=json.loads(error.read() or b'{}')
  message=body.get('message') if isinstance(body,dict) else None
 except Exception:message=None
 return message if isinstance(message,str) and 0<len(message)<=300 else fallback

def valid_password(password):
 return isinstance(password,str) and 8<=len(password)<=256

def company_users(auth,method,path,payload):
 """Usuários da empresa: criação com senha provisória, papel, ajustes e troca no primeiro acesso."""
 actor=session_actor(auth)
 if path=='/api/admin/minha-senha':
  if method!='POST':raise AdminError(404,'not_found','Rota não encontrada.')
  password=payload.get('password')
  if not valid_password(password):raise AdminError(422,'invalid_password','A nova senha precisa ter de 8 a 256 caracteres.')
  try:supabase_call('/auth/v1/user',dict(password=password),method='PUT',bearer=auth[7:])
  except urllib.error.HTTPError as error:
   if error.code in (400,422):raise AdminError(422,'password_rejected','Senha não aceita. Use uma senha diferente da provisória, com letras e números.') from None
   if error.code in (401,403):raise AdminError(401,'invalid_session','Sessão expirada. Entre novamente com a senha provisória.') from None
   raise
  supabase_call('/rest/v1/rpc/tenant_password_changed',dict(p_actor=actor))
  return 200,{'data':{'changed':True}}

 def manage(action,data=None):
  try:return supabase_call('/rest/v1/rpc/tenant_users_manage',dict(p_actor=actor,p_action=action,p_input=data or {}))
  except urllib.error.HTTPError as error:
   if error.code in (401,403):raise AdminError(403,'users_forbidden',database_message(error,'Você não pode gerenciar usuários desta empresa.')) from None
   if error.code in (400,404,409,422):raise AdminError(422,'user_not_saved',database_message(error,'Não foi possível salvar o usuário.')) from None
   raise
 def set_ban(user_id,active):
  try:supabase_call('/auth/v1/admin/users/'+user_id,dict(ban_duration='none' if active else '876000h'),method='PUT')
  except Exception as error:print(f'Usuários | bloqueio no Auth não aplicado ({type(error).__name__}).',flush=True)

 if method=='GET' and path=='/api/admin/usuarios':
  return 200,{'data':{'empresa':manage('check'),'usuarios':manage('list')}}
 if method!='POST':raise AdminError(404,'not_found','Rota não encontrada.')
 data={}
 if 'name' in payload:
  if not isinstance(payload['name'],str) or not 1<=len(payload['name'].strip())<=160:raise AdminError(422,'invalid_name','Informe o nome do usuário.')
  data['name']=payload['name'].strip()
 if 'role' in payload:
  if payload['role'] not in ('administrador','gestor','operador','leitura'):raise AdminError(422,'invalid_role','Papel inválido.')
  data['role']=payload['role']
 if 'overrides' in payload:
  overrides=payload['overrides']
  if not isinstance(overrides,dict) or len(overrides)>50 or any(not isinstance(k,str) or type(v) is not bool for k,v in overrides.items()):
   raise AdminError(422,'invalid_overrides','Permissões inválidas.')
  data['overrides']=overrides
 if 'active' in payload:
  if type(payload['active']) is not bool:raise AdminError(422,'invalid_active','Situação inválida.')
  data['active']=payload['active']

 if path=='/api/admin/usuarios':
  email=payload.get('email');password=payload.get('password')
  if not isinstance(email,str) or len(email)>254 or not EMAIL.fullmatch(email.strip()):raise AdminError(422,'invalid_email','Informe um e-mail válido.')
  if not valid_password(password):raise AdminError(422,'invalid_password','A senha provisória precisa ter de 8 a 256 caracteres.')
  if 'name' not in data or 'role' not in data:raise AdminError(422,'invalid_user','Informe nome e papel.')
  manage('check')
  try:created=supabase_call('/auth/v1/admin/users',dict(email=email.strip().lower(),password=password,email_confirm=True))
  except urllib.error.HTTPError as error:
   if error.code in (400,422):raise AdminError(422,'account_not_created','Não foi possível criar a conta. Confira se o e-mail já está em uso e se a senha atende às regras.') from None
   raise
  created=created.get('user',created);user_id=str(uuid.UUID(created['id']))
  try:result=manage('create',{**data,'user_id':user_id,'email':created.get('email',email.strip().lower())})
  except BaseException:
   try:supabase_call('/auth/v1/admin/users/'+user_id,method='DELETE')
   except Exception:pass
   raise
  return 201,{'data':result}

 deletion=re.fullmatch(r'/api/admin/usuarios/([a-f0-9-]{36})/excluir',path)
 if deletion:
  if payload.get('confirmacao')!='EXCLUIR':raise AdminError(422,'confirmation_required','Digite EXCLUIR para confirmar.')
  user_id=str(uuid.UUID(deletion.group(1)))
  try:result=supabase_call('/rest/v1/rpc/tenant_user_delete',dict(p_actor=actor,p_user=user_id))
  except urllib.error.HTTPError as error:
   if error.code in (401,403):raise AdminError(403,'users_forbidden',database_message(error,'Você não pode excluir este usuário.')) from None
   if error.code in (400,404,409,422):raise AdminError(422,'user_not_deleted',database_message(error,'Não foi possível excluir o usuário.')) from None
   raise
  return 200,{'data':result|{'conta_removida':delete_logins([user_id])==1}}
 match=re.fullmatch(r'/api/admin/usuarios/([a-f0-9-]{36})(/senha)?',path)
 if not match:raise AdminError(404,'not_found','Rota não encontrada.')
 user_id=str(uuid.UUID(match.group(1)))
 if match.group(2):
  password=payload.get('password')
  if not valid_password(password):raise AdminError(422,'invalid_password','A senha provisória precisa ter de 8 a 256 caracteres.')
  result=manage('reset_password',{'user_id':user_id})
  try:supabase_call('/auth/v1/admin/users/'+user_id,dict(password=password),method='PUT')
  except urllib.error.HTTPError as error:
   if error.code in (400,422):raise AdminError(422,'password_rejected','Senha provisória não aceita pelas regras do projeto.') from None
   raise
  return 200,{'data':result}
 result=manage('update',{**data,'user_id':user_id})
 if 'active' in data:set_ban(user_id,data['active'])
 return 200,{'data':result}

IA_REQUESTS=threading.BoundedSemaphore(2)

def ia_boleto_admin(auth,method,path,payload):
 """Administração › IA do boleto: fornecedor, modelo e chave (salvos só na VPS) e chat de teste."""
 import ia_boleto,ia_provedores
 actor=session_actor(auth)
 try:supabase_call('/rest/v1/rpc/admin_partner_manage',dict(p_actor=actor,p_action='check',p_input={}))
 except urllib.error.HTTPError as error:
  if error.code in (401,403):raise AdminError(403,'admin_required','Apenas a equipe ApoiarCred configura a IA do boleto.') from None
  raise
 try:
  if method=='GET' and path=='/api/admin/ia-boleto':return 200,{'data':ia_provedores.publico(ia_provedores.ler())}
  if method!='POST':raise AdminError(404,'not_found','Rota não encontrada.')
  if path=='/api/admin/ia-boleto/credencial':return 200,{'data':ia_provedores.salvar(payload)}
  if path=='/api/admin/ia-boleto/modelos':
   provedor=payload.get('provedor')
   if provedor not in ia_provedores.PROVEDORES:raise AdminError(422,'invalid_provider','Escolha o fornecedor da IA.')
   chave=payload.get('chave')
   chave=ia_provedores.validar_chave(chave) if chave else ia_provedores.ler()['chaves'].get(provedor)
   if not chave:raise AdminError(422,'ia_key_missing','Informe a chave para carregar os modelos.')
   return 200,{'data':{'modelos':ia_provedores.modelos(provedor,chave)[:200]}}
  if path!='/api/admin/ia-boleto/teste':raise AdminError(404,'not_found','Rota não encontrada.')
  prompt=payload.get('prompt');mensagens=payload.get('mensagens');pedido=payload.get('pedido') or {}
  if not isinstance(prompt,str) or len(prompt)>20000:raise AdminError(422,'invalid_prompt','O prompt pode ter até 20.000 caracteres.')
  if not isinstance(mensagens,list) or len(mensagens)>80 or any(not isinstance(m,dict) or m.get('de') not in ('ia','atendente') or not isinstance(m.get('texto'),str) or len(m['texto'])>4000 for m in mensagens):
   raise AdminError(422,'invalid_messages','Conversa de teste inválida.')
  if not isinstance(pedido,dict) or any(not isinstance(v,(str,int,float,type(None))) or len(str(v))>300 for v in pedido.values()) or len(pedido)>20:
   raise AdminError(422,'invalid_order','Dados do cliente de teste inválidos.')
  if not IA_REQUESTS.acquire(blocking=False):raise AdminError(503,'ia_busy','A IA está ocupada com outro teste. Tente de novo.')
  try:return 200,{'data':ia_boleto.responder(prompt,pedido,mensagens)}
  finally:IA_REQUESTS.release()
 except ia_provedores.IAErro as error:raise AdminError(error.status,'ia_error',str(error)) from None

HIG_REQUESTS=threading.BoundedSemaphore(2)

def higienizacao_admin(auth,method,path,payload):
 """Administração › Higienização: requisição da API (salva só na VPS, segredos mascarados) e teste com um CPF."""
 import higienizacao,time
 actor=session_actor(auth)
 try:supabase_call('/rest/v1/rpc/admin_partner_manage',dict(p_actor=actor,p_action='check',p_input={}))
 except urllib.error.HTTPError as error:
  if error.code in (401,403):raise AdminError(403,'admin_required','Apenas a equipe ApoiarCred configura a higienização.') from None
  raise
 try:
  if method=='GET' and path=='/api/admin/higienizacao':return 200,{'data':higienizacao.publico(higienizacao.ler())}
  if method!='POST':raise AdminError(404,'not_found','Rota não encontrada.')
  if path=='/api/admin/higienizacao/config':return 200,{'data':higienizacao.salvar(payload)}
  if path=='/api/admin/higienizacao/remover':return 200,{'data':higienizacao.remover()}
  if path!='/api/admin/higienizacao/teste':raise AdminError(404,'not_found','Rota não encontrada.')
  cpf=re.sub(r'\D','',str(payload.get('cpf') or '')).zfill(11)
  if not re.fullmatch(r'[0-9]{11}',cpf):raise AdminError(422,'invalid_cpf','Informe o CPF de teste.')
  config=higienizacao.validar(payload['config'],higienizacao.ler()) if isinstance(payload.get('config'),dict) else higienizacao.ler()
  if not config:raise AdminError(422,'not_configured','Monte e salve a requisição antes de testar.')
  if not HIG_REQUESTS.acquire(blocking=False):raise AdminError(503,'hig_busy','Outro teste em andamento. Tente de novo.')
  try:
   inicio=time.monotonic();situacao,resultado,erro=higienizacao.consultar(config,cpf)
   return 200,{'data':{'requisicao':higienizacao.mascarar(config,cpf),'situacao':situacao,'erro':erro,'resultado':resultado,
    'tempo_ms':int((time.monotonic()-inicio)*1000)}}
  finally:HIG_REQUESTS.release()
 except higienizacao.HigErro as error:raise AdminError(error.status,'hig_error',str(error)) from None

ASAAS_REQUESTS=threading.BoundedSemaphore(4)

def cobranca_admin(auth,method,path,payload):
 """Administração › Cobrança: chave do Asaas (só na VPS) e registro do webhook."""
 import asaas
 actor=session_actor(auth)
 try:supabase_call('/rest/v1/rpc/admin_partner_manage',dict(p_actor=actor,p_action='check',p_input={}))
 except urllib.error.HTTPError as error:
  if error.code in (401,403):raise AdminError(403,'admin_required','Apenas a equipe ApoiarCred configura a cobrança.') from None
  raise
 try:
  if method=='GET' and path=='/api/admin/cobranca':return 200,{'data':asaas.publico(asaas.ler())}
  if method!='POST':raise AdminError(404,'not_found','Rota não encontrada.')
  if path=='/api/admin/cobranca/credencial':return 200,{'data':asaas.salvar(payload)}
  if path=='/api/admin/cobranca/webhook':return 200,{'data':asaas.registrar_webhook(payload.get('url'),payload.get('email'))}
  raise AdminError(404,'not_found','Rota não encontrada.')
 except asaas.AsaasErro as error:raise AdminError(error.status,'asaas_error',str(error)) from None

def creditos(auth,method,path,payload):
 """Configurações › Créditos: compra de boletos por Pix e verificação do pagamento."""
 import asaas
 actor=session_actor(auth)
 if method!='POST' or path not in ('/api/admin/creditos/comprar','/api/admin/creditos/recarregar','/api/admin/creditos/verificar'):raise AdminError(404,'not_found','Rota não encontrada.')
 def pix(g):return {k:g.get(k) for k in ('id','provedor','quantidade','valor','status','pix_copia_cola','pix_imagem','expira_em','pago_em')}
 try:
  if path.endswith('/verificar'):
   pid=payload.get('pagamento_id')
   if not isinstance(pid,str) or not re.fullmatch(r'[0-9a-fA-F-]{36}',pid):raise AdminError(422,'invalid_payment','Compra inválida.')
   g=supabase_call('/rest/v1/rpc/cobranca_pagamento_do_usuario',dict(p_actor=actor,p_pagamento=pid))
   if not isinstance(g,dict):raise AdminError(404,'payment_not_found','Compra não encontrada.')
   if g.get('status') in ('pendente','expirado','cancelado') and g.get('asaas_id'):
    info=asaas.situacao(asaas.chave_configurada(),g['asaas_id'])
    if info:
     novo=supabase_call('/rest/v1/rpc/cobranca_pagamento_atualizar',asaas.atualizacao(g['asaas_id'],info))
     if isinstance(novo,dict):g.update(status=novo.get('status'),pago_em=novo.get('pago_em'))
   return 200,{'data':pix(g)}
  chave=asaas.chave_configurada()
  documento=payload.get('documento') if isinstance(payload.get('documento'),str) else None
  try:
   if path.endswith('/recarregar'):
    # Recarga: só o valor vem do navegador; a empresa é a do usuário logado (definida no banco).
    valor=payload.get('valor')
    valor=valor if isinstance(valor,(int,float)) and not isinstance(valor,bool) else None
    info=supabase_call('/rest/v1/rpc/cobranca_recarga_iniciar',dict(p_actor=actor,p_valor=valor,p_documento=documento))
   else:
    info=supabase_call('/rest/v1/rpc/cobranca_compra_iniciar',dict(p_actor=actor,p_provedor=payload.get('provedor'),
     p_quantidade=payload.get('quantidade') if isinstance(payload.get('quantidade'),int) else None,p_documento=documento))
  except urllib.error.HTTPError as error:
   if error.code in (400,401,403,404,409,422):raise AdminError(403 if error.code in (401,403) else 422,'purchase_rejected',database_message(error,'Não foi possível iniciar a compra.')) from None
   raise
  if not ASAAS_REQUESTS.acquire(blocking=False):raise AdminError(503,'asaas_busy','Muitas compras ao mesmo tempo. Tente de novo.')
  try:
   try:
    cliente=asaas.garantir_cliente(chave,info,lambda t,c,a:supabase_call('/rest/v1/rpc/cobranca_cliente_salvar',dict(p_tenant=t,p_cliente=c,p_ambiente=a)))
    dados=asaas.criar_pix(chave,cliente,info)
   except asaas.AsaasErro as error:
    supabase_call('/rest/v1/rpc/cobranca_compra_registrar',dict(p_pagamento=info['pagamento_id'],p_falha=str(error)))
    raise
  finally:ASAAS_REQUESTS.release()
  g=supabase_call('/rest/v1/rpc/cobranca_compra_registrar',dict(p_pagamento=info['pagamento_id'],p_asaas_id=dados['asaas_id'],p_ambiente=dados['ambiente'],
   p_copia_cola=dados['copia_cola'],p_imagem=dados['imagem'],p_expira=dados['expira'],p_fatura=dados['fatura']))
  return 200,{'data':pix(g)}
 except asaas.AsaasErro as error:raise AdminError(error.status,'asaas_error',str(error)) from None

def asaas_webhook(token,body):
 """Evento do Asaas: confere o token, consulta a cobrança no Asaas e atualiza a compra. Devolve o status HTTP."""
 import asaas
 if not asaas.token_valido(token):return 401
 try:evento=json.loads(body)
 except (ValueError,UnicodeError):return 400
 if not isinstance(evento,dict):return 400
 pagamento=evento.get('payment') if isinstance(evento.get('payment'),dict) else {}
 asaas_id=pagamento.get('id')
 if not str(evento.get('event','')).startswith('PAYMENT_') or not isinstance(asaas_id,str):return 200
 try:
  info=asaas.situacao(asaas.chave_configurada(),asaas_id)
  if info:supabase_call('/rest/v1/rpc/cobranca_pagamento_atualizar',asaas.atualizacao(asaas_id,info))
 except asaas.AsaasErro as error:
  if error.status==404:return 200
  print(f'Asaas | webhook não processado ({error.status}).',flush=True);return 503
 return 200

AMIGOZ_REQUESTS=threading.BoundedSemaphore(3)

def amigoz_config_for(actor):
 """Credencial usada pela consulta do usuário: a da empresa (se cadastrada) ou a da ApoiarCred."""
 import amigoz_api as amigoz
 try:info=supabase_call('/rest/v1/rpc/amigoz_credencial',dict(p_tenant=None,p_actor=actor))
 except Exception:raise AdminError(503,'amigoz_credential_lookup','Não foi possível confirmar a API Amigoz da sua empresa. Tente novamente.') from None
 info=info[0] if isinstance(info,list) and info else info
 if isinstance(info,dict) and info.get('credencial')=='propria' and info.get('tenant_id'):
  return amigoz.configuration(info['tenant_id'])
 return amigoz.configuration()

def tenant_integrations(auth,method,path,payload):
 """Configurações › Integrações: o administrador da empresa cadastra a própria API de banco."""
 import amigoz_api as amigoz
 actor=session_actor(auth)
 context=supabase_call('/rest/v1/rpc/tenant_integracoes_contexto',dict(p_actor=actor))
 context=context[0] if isinstance(context,list) and context else context
 if not isinstance(context,dict) or not context.get('tenant_id'):raise AdminError(403,'tenant_required','Sua conta não pertence a uma empresa.')
 tenant=context['tenant_id']
 def view(ctx):
  own=amigoz.configuration(tenant) if (ctx.get('amigoz') or {}).get('credencial')=='propria' else None
  return {**ctx,'amigoz':{**(ctx.get('amigoz') or {}),**({'url':own['url'],'usuario':own['usuario']} if own else {})}}
 if method=='GET' and path=='/api/admin/integracoes':return 200,{'data':view(context)}
 if method!='POST' or path not in ('/api/admin/integracoes/amigoz','/api/admin/integracoes/amigoz/remover','/api/admin/integracoes/amigoz/testar'):
  raise AdminError(404,'not_found','Rota não encontrada.')
 if context.get('pode_configurar') is not True:raise AdminError(403,'integrations_forbidden','Apenas o administrador da empresa configura integrações.')
 if path.endswith('/testar'):
  # Testa de novo a credencial em uso (a própria ou a da ApoiarCred), sem pedir a senha.
  own=(context.get('amigoz') or {}).get('credencial')=='propria'
  config=amigoz.configuration(tenant) if own else amigoz_config_for(actor)
  if not config:raise AdminError(409,'amigoz_not_configured','A API Amigoz da sua empresa não está configurada.')
  try:amigoz.session(config,force=True)
  except amigoz.AmigozError as error:
   if own:supabase_call('/rest/v1/rpc/tenant_integracao_registrar',dict(p_actor=actor,p_provedor='amigoz',p_estado='falhou'))
   raise AdminError(422 if error.status in (401,403) else error.status,error.code,
    'A Amigoz recusou o login. Confira usuário e senha.' if error.status in (401,403) else error.message) from None
  ctx=supabase_call('/rest/v1/rpc/tenant_integracao_registrar',dict(p_actor=actor,p_provedor='amigoz',p_estado='propria')) if own else context
  return 200,{'data':view(ctx)}
 if path.endswith('/remover'):
  amigoz.delete_configuration(tenant)
  return 200,{'data':view(supabase_call('/rest/v1/rpc/tenant_integracao_registrar',dict(p_actor=actor,p_provedor='amigoz',p_estado='removida')))}
 data={k:payload.get(k) for k in ('url','usuario','senha')}
 try:amigoz.save_configuration(data,tenant=tenant,test=True)
 except amigoz.AmigozError as error:
  raise AdminError(422 if error.status in (401,403) else error.status,error.code,
   'A Amigoz recusou o login. Confira usuário e senha.' if error.status in (401,403) else error.message) from None
 return 200,{'data':view(supabase_call('/rest/v1/rpc/tenant_integracao_registrar',dict(p_actor=actor,p_provedor='amigoz',p_estado='propria')))}

def amigoz_admin(auth,method,path,payload):
 import amigoz_api as amigoz
 actor=session_actor(auth)
 route=path.removeprefix('/api/admin/amigoz')
 def authorize(consume=False):
  try:
   supabase_call('/rest/v1/rpc/authorize_amigoz',dict(p_actor=actor,p_consume=consume))
  except urllib.error.HTTPError as error:
   if error.code==429:raise AdminError(429,'daily_limit','Limite diário de consultas atingido.') from None
   if error.code in (401,403):raise AdminError(403,'amigoz_access_denied','Acesso Amigoz não liberado para esta conta ou período de teste encerrado.') from None
   raise
 if (method,route) in (('GET','/convenios'),('POST','/consultar')):
  authorize()
 else:
  try:
   supabase_call('/rest/v1/rpc/admin_partner_manage',dict(p_actor=actor,p_action='check',p_input={}))
  except urllib.error.HTTPError as error:
   if error.code in (401,403):raise AdminError(403,'admin_required','Apenas administradores podem configurar a Amigoz.') from None
   raise
 try:
  if method=='GET' and route=='/convenios':
   return 200,{'data':amigoz.public_catalog()}
  if method=='POST' and route=='/configuracao':
   return 200,{'data':amigoz.save_configuration(payload)}
  config=amigoz_config_for(actor) if route=='/consultar' else amigoz.configuration()
  if method=='GET' and route=='/configuracao':
   return 200,{'data':amigoz.public_configuration(config)}
  if method=='POST' and route in ('/testar','/consultar'):
   if not config:raise AdminError(409,'amigoz_not_configured','A API Amigoz da sua empresa não está configurada. O administrador cadastra em Configurações › Integrações.')
   if route=='/testar':
    amigoz.session(config,force=True)
    return 200,{'data':{'connected':True}}
   execution={}
   def begin():
    # Saque: só o CPF (sem convênio). Margem: o convênio escolhido.
    convenio=amigoz.CATALOG[payload['convenio_id']] if payload.get('modo')!='saque' else None
    try:
     record=supabase_call('/rest/v1/rpc/start_amigoz_individual',dict(
      p_actor=actor,p_cpf=re.sub(r'[.\-\s]','',payload['cpf']),
      p_convenio='amigoz_'+str(convenio['id']) if convenio else None,p_uf=convenio['uf'] if convenio else None,
      p_modo=payload['modo'],p_matricula=payload.get('numero_matricula')))
     job=record[0] if isinstance(record,list) and record else record
     if not isinstance(job,dict) or not job.get('id') or not job.get('lease'):
      raise AdminError(502,'amigoz_history_start','O banco não confirmou o registro da consulta.')
     execution.update(job)
    except urllib.error.HTTPError as error:
     if error.code==429:raise AdminError(429,'daily_limit','Limite diário de consultas atingido.') from None
     if error.code in (401,403):raise AdminError(403,'amigoz_access_denied','Acesso Amigoz não liberado.') from None
     raise
   diagnostics=None
   if payload.get('modo') in ('margem','ambos'):
    try:
     access=supabase_call('/rest/v1/rpc/admin_partner_manage',dict(p_actor=actor,p_action='check',p_input={}))
     if isinstance(access,dict) and access.get('admin') is True:
      diagnostics={}
    except Exception:
     pass  # Diagnostics fail closed. The customer result remains available.
   result=amigoz.consultation(config,payload,before_request=begin,diagnostics=diagnostics)
   if execution:
    state,message=amigoz.job_status(result)
    result['situacao']=state
    try:
     saved=supabase_call('/rest/v1/rpc/finish_amigoz_import_job',dict(
      p_id=execution['id'],p_lease=execution['lease'],p_status=state,p_resultado=result,p_message=message))
    except Exception as error:
     print(f'Amigoz | falha na gravação da consulta {execution["id"]} ({type(error).__name__}).',flush=True)
     saved=False
    result['consulta_id']=execution['id']
    result['salvo_no_historico']=saved is True
   if diagnostics:
    result['diagnostico_admin']=diagnostics
   return 200,{'data':result}
  raise AdminError(404,'not_found','Rota não encontrada.')
 except amigoz.AmigozError as error:
  raise AdminError(502 if error.status in (401,403) else error.status,error.code,error.message) from None

class Server(ThreadingHTTPServer):
 daemon_threads=True;request_queue_size=32
 def __init__(self,*args,**kwargs):self.slots=threading.BoundedSemaphore(16);super().__init__(*args,**kwargs)
 def process_request(self,request,address):
  if not self.slots.acquire(blocking=False):
   try:request.sendall(b'HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n')
   finally:self.shutdown_request(request)
   return
  try:super().process_request(request,address)
  except BaseException:self.slots.release();raise
 def process_request_thread(self,*args):
  try:super().process_request_thread(*args)
  finally:self.slots.release()

class Handler(BaseHTTPRequestHandler):
 server_version='ApoiarCredAPI';sys_version=''
 def setup(self):super().setup();self.connection.settimeout(10)
 def log_message(self,*args):pass # Never log tokens, CPF query strings or request bodies.
 def send_json(self,status,body,**headers):
  raw=json.dumps(body,ensure_ascii=False).encode();self.send_response(status)
  self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Content-Length',str(len(raw)))
  self.send_header('Cache-Control','no-store');self.send_header('X-Content-Type-Options','nosniff')
  for name,value in headers.items():self.send_header(name.replace('_','-'),str(value))
  self.end_headers();self.wfile.write(raw)
 def error(self,status,code,message):self.send_json(status,{'error':{'code':code,'message':message},'request_id':self.request_id})
 def handle_route(self):
  self.request_id=str(uuid.uuid4());target=urlsplit(self.path)
  if self.command=='GET' and target.path=='/api/health':
   return self.send_json(200,{'status':'ok','version':'1','session_gateway':True})
  if target.path.startswith('/api/session/'):
   import auth_session
   return auth_session.handle(self,target.path)
  if target.path=='/api/asaas/webhook':
   if self.command!='POST':return self.error(405,'method_not_allowed','Use POST.')
   try:length=int(self.headers.get('Content-Length','0'))
   except ValueError:return self.error(400,'invalid_length','Content-Length inválido.')
   if self.headers.get('Transfer-Encoding') or length<0 or length>262144:return self.error(413,'body_too_large','Evento grande demais.')
   body=self.rfile.read(length)
   try:status=asaas_webhook(self.headers.get('asaas-access-token'),body)
   except Exception:status=503
   return self.send_json(status,{'received':status==200})
  if not target.path.startswith(('/api/v1/','/api/admin/')) or '%' in target.path:return self.error(404,'not_found','Rota não encontrada.')
  auth=self.headers.get('Authorization','')
  admin=target.path.startswith('/api/admin/')
  if not admin and not re.fullmatch(r'Bearer apc_[a-f0-9]{64}',auth):return self.error(401,'invalid_token','Envie Authorization: Bearer SEU_TOKEN.')
  token=auth[7:];payload={}
  if self.headers.get('Transfer-Encoding'):return self.error(400,'invalid_body','Envie Content-Length e JSON.')
  if self.command in ('POST','PATCH'):
   if self.headers.get('Content-Type','').split(';')[0].strip().lower()!='application/json':return self.error(415,'content_type','Use application/json.')
   try:length=int(self.headers.get('Content-Length','0'))
   except ValueError:return self.error(400,'invalid_length','Content-Length inválido.')
   if length<0 or length>MAX_BODY:return self.error(413,'body_too_large','Limite de 2 MB.')
   try:
    payload=json.loads(self.rfile.read(length))
    if not isinstance(payload,dict):raise ValueError()
   except (ValueError,UnicodeError):return self.error(400,'invalid_json','Envie um objeto JSON válido.')
  else:
   query=parse_qs(target.query,keep_blank_values=True)
   allowed=('page','page_size','servico','paused','status')
   if re.fullmatch(r'/api/v1/campanhas/[^/]+/leads',target.path):allowed+=('all',)
   if target.path=='/api/v1/clientes/convenios':allowed=('uf',)
   if target.path=='/api/v1/clientes/importacoes':allowed=('offset',)
   if target.path=='/api/v1/oportunidades':allowed=('page','page_size','etapa','etapa_id','tipos','exportaveis')
   if re.fullmatch(r'/api/v1/oportunidades/[0-9a-fA-F-]{36}',target.path):allowed=('include',)
   if any(k not in allowed or len(v)!=1 for k,v in query.items()):return self.error(422,'invalid_filter','Filtros inválidos. CPF deve ser enviado por POST /leads/buscar.')
   payload={k:v[0] for k,v in query.items()}
   if 'include' in payload and payload['include']!='cliente':return self.error(422,'invalid_include','Use include=cliente.')
  key=self.headers.get('Idempotency-Key')
  if key is not None and (not 1<=len(key)<=128 or not re.fullmatch(r'[A-Za-z0-9_.:-]+',key)):return self.error(400,'invalid_idempotency_key','Use chave de 1 a 128 caracteres: letras, números, ponto, dois-pontos, hífen ou sublinhado.')
  try:
   if admin:
    if target.path in ('/api/admin/minio','/api/admin/minio/test'):handler=minio_admin
    elif target.path=='/api/admin/integracoes' or target.path.startswith('/api/admin/integracoes/'):handler=tenant_integrations
    elif target.path=='/api/admin/ia-boleto' or target.path.startswith('/api/admin/ia-boleto/'):handler=ia_boleto_admin
    elif target.path=='/api/admin/cobranca' or target.path.startswith('/api/admin/cobranca/'):handler=cobranca_admin
    elif target.path=='/api/admin/higienizacao' or target.path.startswith('/api/admin/higienizacao/'):handler=higienizacao_admin
    elif target.path.startswith('/api/admin/creditos/'):handler=creditos
    elif target.path=='/api/admin/minha-senha' or target.path=='/api/admin/usuarios' or target.path.startswith('/api/admin/usuarios/'):handler=company_users
    else:handler=amigoz_admin if target.path.startswith('/api/admin/amigoz/') else partner_admin
    limited=handler is amigoz_admin and target.path.rsplit('/',1)[-1] in ('consultar','testar') or handler is tenant_integrations and target.path=='/api/admin/integracoes/amigoz'
    if limited and not AMIGOZ_REQUESTS.acquire(blocking=False):
     return self.error(503,'amigoz_busy','A Amigoz está ocupada. Os outros serviços continuam disponíveis.')
    try:status,body=handler(auth,self.command,target.path,payload)
    finally:
     if limited:AMIGOZ_REQUESTS.release()
    body['request_id']=self.request_id;return self.send_json(status,body)
   result=rpc(dict(p_hash=hashlib.sha256(token.encode()).hexdigest(),p_method=self.command,p_route=target.path[len('/api/v1'):],p_payload=payload,p_key=key))
   status=int(result['status']);body=result['body'];body['request_id']=self.request_id
   format_cpf_field(body)
   if isinstance(body.get('data'),dict):format_cpf_field(body['data'])
   for field in ('data','accepted','duplicates'):
    rows=body.get(field)
    if isinstance(rows,list):
     for row in rows:
      if isinstance(row,dict):format_cpf_field(row)
   self.send_json(status,body,**({'Idempotency_Replayed':'true'} if result.get('replayed') else {}),**({'Retry_After':'60'} if status==429 and body.get('error',{}).get('code')=='rate_limit' else {}))
  except AdminError as e:self.error(e.status,e.code,e.message)
  except (urllib.error.URLError,socket.timeout,TimeoutError):self.error(503,'upstream_unavailable','API temporariamente indisponível. Tente novamente com a mesma Idempotency-Key.')
  except Exception:self.error(500,'internal_error','Não foi possível concluir a requisição.')
 def do_GET(self):self.handle_route()
 def do_POST(self):self.handle_route()
 def do_OPTIONS(self):self.request_id=str(uuid.uuid4());self.error(405,'method_not_allowed','Método não permitido. Integre pelo servidor, sem expor seu token no navegador público.')
 def do_PUT(self):self.do_OPTIONS()
 def do_DELETE(self):self.do_OPTIONS()
 def do_PATCH(self):
  if re.fullmatch(r'/api/v1/crm/etapas/[0-9a-fA-F-]{36}',self.path):self.handle_route()
  else:self.do_OPTIONS()

if __name__=='__main__':
 queue_stop=threading.Event()
 try:
  import amigoz_queue
  queue_stop=amigoz_queue.start(supabase_call)
 except Exception as error:
  print(f'Amigoz | executor indisponível ({type(error).__name__}).',flush=True)
 try:Server(('127.0.0.1',8877),Handler).serve_forever()
 finally:queue_stop.set()
