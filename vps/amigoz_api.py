"""Server-side client for the Amigoz individual consultation pilot."""
import http.client
import ipaddress
import json
import uuid
import os
from pathlib import Path
import re
import socket
import ssl
import tempfile
import threading
import unicodedata
from urllib.parse import urlsplit


class AmigozError(Exception):
 def __init__(self,status,code,message,detail=None):
  super().__init__(message)
  self.status=status
  self.code=code
  self.message=message
  self.detail=detail # Trecho (sem segredos) da resposta da Amigoz, quando ela recusa a consulta.


def load_catalog():
 rows=json.loads(Path(__file__).with_name('amigoz_convenios.json').read_text())
 result={}
 for row in rows:
  if type(row.get('id')) is not int or row['id'] in result or not row.get('uf') or not row.get('nome'):
   raise ValueError('Catálogo Amigoz inválido: identificador, estado ou nome.')
  if row.get('averbadora') is not None and type(row['averbadora']) is not int:
   raise ValueError('Catálogo Amigoz inválido: averbadora.')
  if any(type(product.get('codigo_produto')) is not int or type(product.get('tipo_margem')) is not int for product in row.get('produtos',[])):
   raise ValueError('Catálogo Amigoz inválido: produto ou margem.')
  result[row['id']]=row
 return {key:row for key,row in result.items() if row.get('operacional',True)}

CATALOG = load_catalog()


def public_catalog():
 # Full contractual metadata stays on the backend; picker receives only its fields.
 fields=('id','nome','uf','averbadora','matricula_obrigatoria','senha_servidor','produtos')
 return [{key:row[key] for key in fields} for row in CATALOG.values()]
LOCK = threading.Lock()
CONFIG_LOCK = threading.Lock()
SESSIONS = {}  # Uma sessão por credencial (ApoiarCred e cada empresa com API própria).
MAX_RESPONSE = 1024 * 1024


def credentials_path(tenant=None):
 directories=os.environ.get('STATE_DIRECTORY','/var/lib/apoiarcred-amigoz').split(os.pathsep)
 directory=next((entry for entry in directories if Path(entry).name=='apoiarcred-amigoz'),directories[0])
 if tenant is None:
  return Path(directory)/'credentials.json'
 # Credencial própria de uma empresa: um arquivo por empresa, nunca no banco.
 folder=Path(directory)/'empresas'
 folder.mkdir(mode=0o700,exist_ok=True)
 return folder/(str(uuid.UUID(str(tenant)))+'.json')


def configuration(tenant=None):
 path=credentials_path(tenant)
 try:
  return json.loads(path.read_text())
 except FileNotFoundError:
  return None


def delete_configuration(tenant):
 with CONFIG_LOCK:
  credentials_path(tenant).unlink(missing_ok=True)


def tenant_has_configuration():
 try:
  return any(credentials_path(uuid.UUID(int=0)).parent.glob('*.json'))
 except OSError:
  return False


def public_configuration(config):
 if not config:
  return {'configured':False}
 return {'configured':True,**{key:config[key] for key in ('url','usuario','corban_id')}}


def endpoint(value):
 try:
  parsed=urlsplit(value)
  if (parsed.scheme!='https' or not parsed.hostname or parsed.username is not None or
      parsed.password is not None or parsed.port not in (None,443) or
      parsed.query or parsed.fragment or parsed.path not in ('','/','/api','/api/') or
      not re.fullmatch(r'[a-zA-Z0-9.-]+',parsed.hostname) or '.' not in parsed.hostname):
   raise ValueError()
  return parsed.hostname.lower()
 except (ValueError,TypeError,AttributeError):
  raise AmigozError(422,'invalid_amigoz_url','Informe o endereço HTTPS base da Amigoz, sem caminho ou parâmetros.') from None


def save_configuration(payload,tenant=None,test=False):
 with CONFIG_LOCK:
  previous=configuration(tenant) or {}
  url='https://'+endpoint(payload.get('url'))
  user=payload.get('usuario')
  corban=payload.get('corban_id') or None
  password=payload.get('senha')
  if not isinstance(user,str) or not 1<=len(user.strip())<=200 or (corban is not None and (type(corban) is not int or not 1<=corban<=2147483647)):
   raise AmigozError(422,'invalid_amigoz_config','Informe um usuário válido.')
  user=user.strip()
  if not password and previous.get('url')==url and previous.get('usuario')==user:
   password=previous.get('senha')
  if not isinstance(password,str) or not 1<=len(password)<=512:
   raise AmigozError(422,'invalid_amigoz_password','Informe a senha da Amigoz para este usuário e endereço.')
  config={'url':url,'usuario':user,'senha':password,'corban_id':corban}
  if test:
   start_session(config)  # Só grava depois de a Amigoz aceitar o login.
  path=credentials_path(tenant)
  try:
   return persist_configuration(path,config)
  except OSError:
   raise AmigozError(503,'amigoz_config_storage','A VPS não conseguiu gravar as credenciais Amigoz. Confira o diretório de estado da API.') from None


def persist_configuration(path,config):
 file=tempfile.NamedTemporaryFile(mode='w',dir=path.parent,delete=False)
 temp=Path(file.name)
 try:
  with file:
   json.dump(config,file)
   file.flush()
   os.fsync(file.fileno())
  temp.replace(path)
 finally:
  temp.unlink(missing_ok=True)
 return public_configuration(config)


class PublicHTTPS(http.client.HTTPSConnection):
 def connect(self):
  addresses={entry[4][0] for entry in socket.getaddrinfo(self.host,443,type=socket.SOCK_STREAM)}
  if not addresses or any(not ipaddress.ip_address(address).is_global or ipaddress.ip_address(address).is_multicast for address in addresses):
   raise AmigozError(422,'invalid_amigoz_host','O endereço da Amigoz deve apontar para um servidor público.')
  sock=socket.create_connection((sorted(addresses)[0],443),timeout=self.timeout)
  try:
   self.sock=self._context.wrap_socket(sock,server_hostname=self.host)
  except BaseException:
   sock.close()
   raise


def margin_response_diagnostic(raw,path,status,secrets):
 # Read a bounded body. Keep diagnostics out of persisted customer results.
 try:
  text=raw[:8192].decode('utf-8',errors='replace')
  try:
   text=json.dumps(margin_result(json.loads(text)),ensure_ascii=False,indent=2)
  except (ValueError,RecursionError):
   pass
  for secret in sorted({v for v in secrets if isinstance(v,str) and v},key=len,reverse=True):
   for form in {secret,json.dumps(secret,ensure_ascii=True)[1:-1],json.dumps(secret,ensure_ascii=False)[1:-1]}:
    text=text.replace(form,'[oculto]')
  text=re.sub(r'(?i)\bBearer\s+[^\s",;]+','Bearer [oculto]',text)
  text=re.sub(r'\beyJ[\w-]+\.[\w-]+\.[\w-]+\b','[oculto]',text)
  text=re.sub(r'(?i)(["\x27]?(?:senha[_ ]?servidor|senha|password|access[_ ]?token|refresh[_ ]?token|authorization|cookie|secret|api[_ ]?key)["\x27]?\s*[:=]\s*)(?:"[^"]*"|\x27[^\x27]*\x27|[^\s,;]+)',r'\1[oculto]',text)
  if len(raw)>8192:text+='\n[resposta truncada]'
 except (ValueError,RecursionError):
  text='Não foi possível formatar o corpo da resposta.'
 return {'rota':path,'http_status':status,'resposta':text or 'Resposta sem corpo.'}


def request(config,path,payload,token=None,record_response=None):
 timeout = 60 if path == '/api/consulta-margem' else 30
 conn=PublicHTTPS(endpoint(config['url']),timeout=timeout,context=ssl.create_default_context())
 headers={'Content-Type':'application/json','Accept':'application/json'}
 if token:
  headers['Authorization']='Bearer '+token
 try:
  conn.request('POST',path,json.dumps(payload),headers)
  response=conn.getresponse()
  if not 200<=response.status<300:
   try:
    raw=response.read(8193)
   except (OSError,http.client.HTTPException):
    raw=b''
   diagnostic=margin_response_diagnostic(raw,path,response.status,(
    token,config.get('usuario'),config.get('senha'),payload.get('senha_servidor')))
   if record_response is not None:
    record_response(diagnostic)
   if response.status in (401,403):
    raise AmigozError(response.status,'amigoz_denied','A Amigoz recusou a autenticação ou a permissão para esta operação.')
   detail=' '.join(diagnostic['resposta'].split())[:300] if raw else None
   raise AmigozError(response.status,'amigoz_upstream','Não foi possível concluir a consulta na Amigoz. Confira o convênio e os dados informados.',detail)
  raw=response.read(MAX_RESPONSE+1)
  if record_response is not None:
   record_response(margin_response_diagnostic(raw,path,response.status,(
    token,config.get('usuario'),config.get('senha'),payload.get('senha_servidor'))))
  if len(raw)>MAX_RESPONSE:
   raise AmigozError(502,'amigoz_response','A resposta da Amigoz excedeu o tamanho permitido.')
  if not raw:
   raise AmigozError(502,'amigoz_empty_response',f'A Amigoz devolveu uma resposta vazia em {path}.')
  return json.loads(raw)
 except TimeoutError:
  raise AmigozError(504,'amigoz_timeout',f'Tempo de espera pela Amigoz excedido em {path} ({timeout} s por operação de rede).') from None
 except (json.JSONDecodeError, UnicodeDecodeError):
  raise AmigozError(502,'amigoz_invalid_json',f'A Amigoz devolveu uma resposta que não é JSON em {path}.') from None
 except (OSError,http.client.HTTPException):
  raise AmigozError(502,'amigoz_transport',f'A conexão com a Amigoz falhou em {path}.') from None
 finally:
  conn.close()


def read_tokens(response):
 if not isinstance(response,dict):
  return None,None
 data=response.get('data')
 if isinstance(data,dict):
  response={**response,**data}
 def token(*keys):
  return next((response[k] for k in keys if isinstance(response.get(k),str)
               and re.fullmatch(r'[A-Za-z0-9._~+/=-]{1,8192}',response[k])),None)
 return token('access','access_token','token'),token('refresh_token','refresh')


def start_session(config,refresh=None):
 if refresh:
  response=request(config,'/api/login/refresh',{'refresh':refresh})
 else:
  response=request(config,'/api/login',{key:config[key] for key in ('usuario','senha')})
 token,next_refresh=read_tokens(response)
 if not token:
  raise AmigozError(502,'amigoz_token','A Amigoz devolveu um formato de token não reconhecido.')
 # Match the working integration: use the access token returned by login.
 return token,next_refresh or refresh


def session(config,failed=None,force=False):
 if not LOCK.acquire(timeout=5):
  raise AmigozError(503,'amigoz_busy','A conexão Amigoz está ocupada. Tente novamente.')
 try:
  key=(config.get('url'),config.get('usuario'),config.get('senha'))
  current=SESSIONS.get(key)
  if current and not force and current[0]!=failed:
   return current[0]
  refresh=current[1] if current and not force else None
  try:
   token,new_refresh=start_session(config,refresh)
  except AmigozError as error:
   if not refresh or error.status not in (401,403):
    raise
   token,new_refresh=start_session(config)
  SESSIONS[key]=(token,new_refresh)
  return token
 finally:
  LOCK.release()


def call(config,path,payload,record_response=None):
 token=session(config)
 options={'record_response':record_response} if record_response is not None else {}
 try:
  return request(config,path,payload,token,**options)
 except AmigozError as error:
  if error.status!=401:
   raise
 return request(config,path,payload,session(config,failed=token),**options)


def normalized(value):
 return ' '.join(re.findall(r'[a-z0-9]+',unicodedata.normalize('NFKD',str(value)).encode('ascii','ignore').decode().lower()))


def offer_convenio(reference):
 """Convênio do catálogo para o convenio_cliente devolvido pela Amigoz (por id ou nome); None se não houver."""
 if reference is None:
  return None
 for row in CATALOG.values():
  if str(reference)==str(row['id']) or normalized(reference)==normalized(row['nome']):
   return row
 return None


def saque_result(response):
 """Todas as ofertas devolvidas para o CPF, cada uma com o convênio e a matrícula informados pela Amigoz."""
 if not isinstance(response,list) or any(not isinstance(item,dict) for item in response):
  raise AmigozError(502,'amigoz_saque_response','O formato do resultado de saque não corresponde ao OpenAPI.')
 fields=('elegivel','valor_saque_disponivel','valor_saque_minimo','limite_cartao','limite_disponivel_cliente','status','nome_oferta','numeroMatricula','numero_matricula','nome_matricula','convenio_cliente')
 offers=[]
 for item in response:
  row={key:item.get(key) for key in fields if type(item.get(key)) in (str,int,float,bool,type(None))}
  row['erro_informado']=bool(item.get('error'))
  convenio=offer_convenio(item.get('convenio_cliente'))
  if convenio:
   row.update(convenio='amigoz_'+str(convenio['id']),convenio_nome=convenio['nome'],uf=convenio['uf'])
  else:
   row['convenio_nome']=str(item.get('convenio_cliente') or '') or None
  offers.append(row)
 return {'ofertas':offers}


def margin_result(value):
 if isinstance(value,dict):
  return {key:margin_result(item) for key,item in value.items()
          if not re.search(r'senha|token|password|authorization|secret|credencial',normalized(key))}
 if isinstance(value,list):
  return [margin_result(item) for item in value]
 return value


def consultation(config,payload,before_request=None,diagnostics=None):
 # Saque complementar: a chamada leva só o CPF; o convênio e a matrícula vêm na resposta da Amigoz.
 # Margem: precisa do convênio (e da averbadora) escolhido.
 mode=payload.get('modo')
 convenio_id=payload.get('convenio_id')
 convenio=CATALOG.get(convenio_id) if type(convenio_id) is int and mode!='saque' else None
 raw_cpf=payload.get('cpf')
 cpf=re.sub(r'[.\-\s]','',raw_cpf) if isinstance(raw_cpf,str) else ''
 if mode not in ('saque','margem','ambos') or not re.fullmatch(r'[0-9]{11}',cpf):
  raise AmigozError(422,'invalid_amigoz_query','Informe CPF e tipo de consulta válidos.')
 if mode!='saque' and not convenio:
  raise AmigozError(422,'invalid_amigoz_query','Informe o convênio para consultar a margem.')
 margin={'cpf':cpf,'convenio':str(convenio_id),'averbadora':str(convenio['averbadora'])} if convenio else None
 if mode in ('margem','ambos') and convenio['averbadora'] is not None:
  # OpenAPI ConsultaQueryParams: these nullable fields are optional.
  for field,label in (('numero_matricula','matrícula'),('senha_servidor','senha do servidor')):
   value=payload.get(field)
   if (value is not None and (not isinstance(value,str) or len(value)>256)):
    raise AmigozError(422,'invalid_amigoz_margin_input',f'Informe {label} para este convênio.')
   if value:
    margin[field]=value
 if before_request and (mode!='margem' or convenio['averbadora'] is not None):
  before_request()
 result={'cpf':f'{cpf[:3]}.{cpf[3:6]}.{cpf[6:9]}-{cpf[9:]}'}
 if convenio:
  result['convenio_id']=convenio_id
 for operation,path,body in (('saque','/api/simulacao/v2/saque-complementar',{'cpf':cpf}),
                             ('margem','/api/consulta-margem',margin)):
  if mode not in (operation,'ambos'):
   continue
  if operation=='margem' and convenio['averbadora'] is None:
   result[operation]={'status':'indisponivel','mensagem':'Consulta de margem indisponível para este convênio. Falta o ID da averbadora.'}
   continue
  try:
   if operation=='margem' and diagnostics is not None:
    value=call(config,path,body,record_response=lambda entry:diagnostics.update(margem=entry))
   else:
    value=call(config,path,body)
   data=saque_result(value) if operation=='saque' else margin_result(value)
   result[operation]={'status':'respondido','dados':data}
  except AmigozError as error:
   if operation=='margem' and diagnostics is not None:
    diagnostics.setdefault(operation,{'rota':path,'resposta':error.message})['codigo']=error.code
   message='Não foi possível consultar a margem. Confira o convênio e os dados informados.' if operation=='margem' else error.message
   result[operation]={'status':'erro','mensagem':message,'http_status':error.status,'codigo':error.code,'operacao':operation}
   if operation=='saque' and error.detail:
    result[operation]['detalhe']=error.detail
 return result


# Recusa passageira: excesso de consultas (429, ou 400 com texto de limite) ou instabilidade (5xx, tempo esgotado).
# A fila espera e repete; não conta como resultado do cliente.
LIMIT_TEXT=re.compile(r'(?i)too many|rate.?limit|throttl|muitas (requisi|consult|solicita|tentativa)|limite de (requisi|consult|acesso|tentativa)|excedeu|aguarde|tente novamente')


def transient(operation):
 if not isinstance(operation,dict) or operation.get('status')!='erro':
  return False
 status=operation.get('http_status')
 if status==429 or (isinstance(status,int) and status>=500):
  return True
 return status==400 and bool(LIMIT_TEXT.search(operation.get('detalhe') or ''))


# A Amigoz recusa o CPF que não é cliente dela (ex.: "Cliente não localizado"): é um resultado, não uma falha.
NOT_CLIENT_TEXT=re.compile(r'(?i)(cliente|cpf)[^.]{0,40}n[ãa]o (localizad|encontrad|identificad|cadastrad)|n[ãa]o (localizad|encontrad|identificad)[^.]{0,20}(cliente|cpf)')


def not_client(operation):
 return (isinstance(operation,dict) and operation.get('status')=='erro' and operation.get('http_status') in (400,404)
         and bool(NOT_CLIENT_TEXT.search(str(operation.get('detalhe') or operation.get('mensagem') or ''))))


def job_status(result):
 """Situação da consulta para gravar: (status, mensagem)."""
 operations=[result[key] for key in ('saque','margem') if isinstance(result.get(key),dict)]
 saque=result.get('saque')
 if not_client(saque) and all(op is saque or op.get('status')!='respondido' for op in operations):
  return 'nao_cliente','Não é cliente da Amigoz.'
 failed=[op for op in operations if op.get('status')!='respondido']
 if operations and len(failed)==len(operations):
  return 'erro','Consulta finalizada.'
 if failed:
  return 'revisao','Resultado parcial; confira os detalhes.'
 return 'concluida','Consulta finalizada.'
