import asyncio,json,os,sys,tempfile,types,unittest
from pathlib import Path
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'vps'))

# O CI não instala o SDK: um módulo falso com as mesmas exceções basta para os testes.
try:
 import anthropic
except ImportError:
 anthropic=types.ModuleType('anthropic')
 class APIError(Exception):pass
 class APIConnectionError(APIError):pass
 class APIStatusError(APIError):
  def __init__(self,status_code=500):self.status_code=status_code;self.message=''
 class AuthenticationError(APIStatusError):pass
 class RateLimitError(APIStatusError):pass
 for c in (APIConnectionError,APIStatusError,AuthenticationError,RateLimitError):setattr(anthropic,c.__name__,c)
 anthropic.Anthropic=None
 sys.modules['anthropic']=anthropic
import ia_boleto,ia_provedores
from ia_provedores import IAErro

PEDIDO={'nome':'Ana Souza','cpf':'00000000191','telefone':'71999990000','email':'ana@exemplo.invalid','produto':'Cartão consignado','convenio':'Gov BA'}
RESPOSTA={'mensagem':'Obrigado!','situacao':'boleto_enviado','observacao':'Vence 15/12'}
HIST=[{'de':'atendente','texto':'Boa tarde'},{'de':'ia','texto':'Olá'},{'de':'atendente','texto':'Enviei ao e-mail.'}]
def cfg(provedor,chave='chave-de-teste-123'):
 base={'provedor':provedor,'modelos':{k:v['modelo'] for k,v in ia_provedores.PROVEDORES.items()},'chaves':{provedor:chave} if chave else {}}
 return base

class Variaveis(unittest.TestCase):
 def test_prompt_vai_como_esta_com_variaveis(self):
  p='Cliente {{nome}} ({{ cpf }}), {{email}}, {{produto}}, {{convenio}}, {{telefone}}. {{outra}} {{contrato}}'
  self.assertEqual(ia_boleto.aplicar_variaveis(p,PEDIDO),
   'Cliente Ana Souza (000.000.001-91), ana@exemplo.invalid, Cartão consignado, Gov BA, 71999990000. {{outra}} {{contrato}}')
  self.assertEqual(ia_boleto.aplicar_variaveis('Sem variáveis.',PEDIDO),'Sem variáveis.')
  self.assertEqual(ia_boleto.aplicar_variaveis('E-mail: {{email}}.',{'nome':'X'}),'E-mail: .')
  for valor,texto in ((350.5,'R$ 350,50'),('1.234,56','R$ 1.234,56'),('99.9','R$ 99,90'),(1500,'R$ 1.500,00'),(None,''),('abc','')):
   self.assertEqual(ia_boleto.aplicar_variaveis('Parcela {{valor_parcela}}',{'valor_parcela':valor}),('Parcela '+texto))
  d={'logradouro':'Rua das Flores','numero':'120','complemento':'Apto 3','bairro':'Centro','cidade':'Salvador','uf':'ba','cep':'40000000'}
  self.assertEqual(ia_boleto.aplicar_variaveis('{{endereco}} | {{cep}}',{'dados':d}),'Rua das Flores, 120, Apto 3 - Centro - Salvador/BA - CEP 40000-000 | 40000-000')
  self.assertEqual(ia_boleto.aplicar_variaveis('{{endereco}}',{'dados':{'cidade':'Feira','uf':'BA'}}),'Feira/BA')
  self.assertEqual(ia_boleto.aplicar_variaveis('[{{endereco}}][{{cep}}]',{}),'[][]')
  self.assertEqual(ia_boleto.aplicar_variaveis('{{endereco}}',{'endereco':'Rua X, 1'}),'Rua X, 1')
  # Dados adicionais acrescentados pela equipe (ou campos do cliente de teste).
  extra={'adicionais':{'nome_mae':'Maria  da Silva','nome_pai':'João','email_2':'ana2@exemplo.invalid','telefone_2':'71988887777','endereco_2':'Rua B, 2','informacoes_adicionais':'Ligar à tarde'}}
  self.assertEqual(ia_boleto.aplicar_variaveis('{{nome_mae}}|{{nome_pai}}|{{email_2}}|{{telefone_2}}|{{endereco_2}}|{{informacoes_adicionais}}',extra),
   'Maria da Silva|João|ana2@exemplo.invalid|(71) 98888-7777|Rua B, 2|Ligar à tarde')
  self.assertEqual(ia_boleto.aplicar_variaveis('[{{nome_mae}}][{{telefone_2}}]',{'nome_mae':'Teste','telefone_2':'7133334444'}),'[Teste][(71) 3333-4444]')
  self.assertEqual(ia_boleto.aplicar_variaveis('[{{nome_mae}}]',{}),'[]')
  for pedido,texto in(({'dados':{'data_nascimento':'1980-05-31'}},'31/05/1980'),({'data_nascimento':'1975-01-02T00:00:00'},'02/01/1975'),({'dados':{'data_nascimento':'09/10/1990'}},'09/10/1990'),({'dados':{'data_nascimento':'ontem'}},''),({},'')):
   self.assertEqual(ia_boleto.aplicar_variaveis('Nasc {{data_nascimento}}',pedido),'Nasc '+texto)

 def test_sistema_recebe_so_o_prompt(self):
  visto={}
  def gerar(config,sistema,historico):visto['sistema']=sistema;return RESPOSTA
  with patch.object(ia_provedores,'gerar',gerar):
   ia_boleto.responder('Oi {{nome}}',PEDIDO,HIST,config=cfg('anthropic'))
  self.assertEqual(visto['sistema'],'Oi Ana Souza')

class Conversa(unittest.TestCase):
 def test_alterna_e_exige_mensagem_do_atendente(self):
  m=ia_provedores.conversa([{'de':'ia','texto':'x'},{'de':'atendente','texto':'a'},{'de':'atendente','texto':'b'},{'de':'ia','texto':'c'},{'de':'atendente','texto':'d'}])
  self.assertEqual(m,[{'role':'user','content':'a\nb'},{'role':'assistant','content':'c'},{'role':'user','content':'d'}])
  # Quem da equipe assumiu fala do nosso lado: para a IA, é como se ela tivesse escrito.
  m=ia_provedores.conversa([{'de':'atendente','texto':'a'},{'de':'equipe','texto':'e','por':'Lucas'},{'de':'ia','texto':'c'},{'de':'atendente','texto':'d'}])
  self.assertEqual(m,[{'role':'user','content':'a'},{'role':'assistant','content':'e\nc'},{'role':'user','content':'d'}])
  for h in ([],[{'de':'atendente','texto':'a'},{'de':'ia','texto':'b'}]):
   with self.assertRaisesRegex(IAErro,'mensagem do atendente'):ia_provedores.conversa(h)

class Provedores(unittest.TestCase):
 def chamar(self,provedor,resposta):
  chamadas=[]
  def http(url,**kw):chamadas.append((url,kw));return resposta
  with patch.object(ia_provedores,'http_json',http):
   r=ia_provedores.gerar(cfg(provedor),'PROMPT',HIST)
  return r,chamadas

 def test_openai(self):
  r,c=self.chamar('openai',{'choices':[{'message':{'content':json.dumps(RESPOSTA)},'finish_reason':'stop'}]})
  self.assertEqual(r,{**RESPOSTA,'motivo':None,'boleto':None})
  url,kw=c[0];self.assertEqual(url,'https://api.openai.com/v1/chat/completions')
  self.assertEqual(kw['cabecalhos'],{'Authorization':'Bearer chave-de-teste-123'})
  corpo=kw['corpo'];self.assertEqual(corpo['model'],'gpt-5');self.assertEqual(corpo['messages'][0],{'role':'system','content':'PROMPT'})
  self.assertEqual(corpo['response_format']['type'],'json_schema');self.assertTrue(corpo['response_format']['json_schema']['strict'])
  self.assertNotIn('temperature',corpo)

 def test_xai(self):
  r,c=self.chamar('xai',{'choices':[{'message':{'content':json.dumps(RESPOSTA)}}]})
  self.assertEqual(c[0][0],'https://api.x.ai/v1/chat/completions');self.assertEqual(c[0][1]['corpo']['model'],'grok-4')

 def test_gemini(self):
  r,c=self.chamar('gemini',{'candidates':[{'content':{'parts':[{'text':'pensando','thought':True},{'text':json.dumps(RESPOSTA)}]},'finishReason':'STOP'}]})
  self.assertEqual(r,{**RESPOSTA,'motivo':None,'boleto':None})
  url,kw=c[0];self.assertTrue(url.endswith('/v1beta/models/gemini-2.5-pro:generateContent'))
  self.assertEqual(kw['cabecalhos'],{'x-goog-api-key':'chave-de-teste-123'})
  corpo=kw['corpo'];self.assertEqual(corpo['systemInstruction'],{'parts':[{'text':'PROMPT'}]})
  self.assertEqual([x['role'] for x in corpo['contents']],['user','model','user'])
  self.assertEqual(corpo['generationConfig']['responseMimeType'],'application/json')

 def test_prompt_vazio_nao_vira_instrucao(self):
  def http(url,**kw):
   self.assertNotIn('systemInstruction',kw['corpo']);return {'candidates':[{'content':{'parts':[{'text':json.dumps(RESPOSTA)}]}}]}
  with patch.object(ia_provedores,'http_json',http):ia_provedores.gerar(cfg('gemini'),'',HIST)

 def test_recusas(self):
  for prov,resp in (('openai',{'choices':[{'message':{'refusal':'não','content':None}}]}),
                    ('gemini',{'promptFeedback':{'blockReason':'SAFETY'}}),
                    ('gemini',{'candidates':[{'finishReason':'SAFETY'}]})):
   with self.assertRaisesRegex(IAErro,'recusou'):self.chamar(prov,resp)

 def test_anthropic_com_fallback(self):
  chamadas=[]
  class Block:
   def __init__(s,t,x=''):s.type=t;s.text=x
  class Cliente:
   def __init__(s,**kw):chamadas.append(('init',kw));s.beta=types.SimpleNamespace(messages=types.SimpleNamespace(create=s.create))
   def create(s,**kw):chamadas.append(('create',kw));return types.SimpleNamespace(stop_reason='end_turn',content=[Block('thinking'),Block('text',json.dumps(RESPOSTA))])
  with patch.object(anthropic,'Anthropic',Cliente):
   r=ia_provedores.gerar(cfg('anthropic'),'PROMPT',HIST)
  self.assertEqual(r,{**RESPOSTA,'motivo':None,'boleto':None})
  kw=chamadas[1][1];self.assertEqual(kw['system'],'PROMPT');self.assertEqual(kw['model'],'claude-opus-5-5')
  self.assertEqual(kw['fallbacks'],'default');self.assertIn('server-side-fallback-2026-07-01',kw['betas'])
  self.assertNotIn('thinking',kw);self.assertNotIn('temperature',kw)

 def test_sem_chave_e_formato(self):
  with self.assertRaisesRegex(IAErro,'Salve a chave'):ia_provedores.gerar(cfg('openai',None),'p',HIST)
  with self.assertRaisesRegex(IAErro,'formato'):self.chamar('openai',{'choices':[{'message':{'content':'oi'}}]})
  r,_=self.chamar('xai',{'choices':[{'message':{'content':json.dumps({'mensagem':'x','situacao':'outra','observacao':''})}}]})
  self.assertEqual(r['situacao'],'encaminhar_humano')

 def test_erros_http(self):
  self.assertIn('recusou a chave',str(ia_provedores.erro_http(401)))
  self.assertEqual(ia_provedores.erro_http(429).status,429)
  self.assertIn('Modelo não encontrado',str(ia_provedores.erro_http(404)))

 def test_modelos_filtra_texto(self):
  with patch.object(ia_provedores,'http_json',lambda url,**kw:{'data':[{'id':'gpt-5'},{'id':'gpt-4o-audio-preview'},{'id':'text-embedding-3'},{'id':'o3'}]}):
   self.assertEqual(ia_provedores.modelos('openai','k'),['o3','gpt-5'])
  with patch.object(ia_provedores,'http_json',lambda url,**kw:{'models':[{'name':'models/gemini-2.5-pro','supportedGenerationMethods':['generateContent']},{'name':'models/embedding-001','supportedGenerationMethods':['embedContent']}]}):
   self.assertEqual(ia_provedores.modelos('gemini','k'),['gemini-2.5-pro'])

class Configuracao(unittest.TestCase):
 def test_salvar_manter_remover_sem_expor_chave(self):
  with tempfile.TemporaryDirectory() as d,patch.object(ia_provedores,'ARQUIVO',Path(d)/'ia'/'config.json'):
   self.assertFalse(ia_provedores.publico(ia_provedores.ler())['configurada'])
   p=ia_provedores.salvar({'provedor':'gemini','modelo':'models/gemini-2.5-flash','chave':'AIzaChaveSecreta1234'})
   self.assertEqual((p['provedor'],p['modelo'],p['configurada']),('gemini','gemini-2.5-flash',True))
   self.assertNotIn('AIzaChaveSecreta1234',json.dumps(p))
   self.assertEqual(next(x for x in p['provedores'] if x['id']=='gemini')['final'],'1234')
   self.assertEqual(oct(os.stat(ia_provedores.ARQUIVO).st_mode&0o777),'0o600')
   p=ia_provedores.salvar({'provedor':'gemini','modelo':'gemini-2.5-pro'})  # sem chave: mantém
   self.assertTrue(p['configurada'])
   p=ia_provedores.salvar({'provedor':'openai','modelo':'gpt-5','chave':'sk-outra-chave-999'})
   self.assertEqual(sum(x['configurada'] for x in p['provedores']),2)
   p=ia_provedores.salvar({'provedor':'openai','modelo':'gpt-5','remover_chave':True})
   self.assertFalse(p['configurada'])
   for ruim in ({'provedor':'outro'},{'provedor':'xai','modelo':'grok 4'},{'provedor':'xai','chave':'com espaço no meio'}):
    with self.assertRaises(IAErro):ia_provedores.salvar(ruim)
   Path(ia_provedores.ARQUIVO).write_text('{')
   with self.assertRaisesRegex(IAErro,'ilegível'):ia_provedores.ler()

class Loop(unittest.TestCase):
 def test_falha_do_robo_devolve_pedido(self):
  calls=[]
  job={'conversa_id':'c1','pedido':{'id':'p1'},'prompt':'x','opcao_atendente':'atendente','max_turnos':5}
  def request(path,payload=None):
   calls.append((path,payload))
   if path=='rpc/ia_boleto_proximo':
    if sum(1 for c in calls if c[0]==path)==1:return job
    raise asyncio.CancelledError()
   return True
  async def quebra(job,registrar,**kw):raise RuntimeError('boom')
  with patch.object(ia_boleto,'conversar',quebra):
   with self.assertRaises(asyncio.CancelledError):asyncio.run(ia_boleto.ia_loop(request,intervalo=0,vagas=1))
  reg=[c for c in calls if c[0]=='rpc/ia_boleto_registrar']
  self.assertEqual(reg[0][1]['p_situacao'],'falhou');self.assertIn('RuntimeError',reg[0][1]['p_observacao'])

 def test_cancelada_nao_grava_falha(self):
  calls=[]
  job={'conversa_id':'c1','teste':True,'pedido':{'id':'p1'},'prompt':'x','opcao_atendente':'atendente','max_turnos':5}
  def request(path,payload=None):
   calls.append((path,payload))
   if path=='rpc/ia_boleto_proximo':
    if sum(1 for c in calls if c[0]==path)==1:return job
    raise asyncio.CancelledError()
   return True
  async def cancela(job,registrar,**kw):raise ia_boleto.Cancelada()
  with patch.object(ia_boleto,'conversar',cancela):
   with self.assertRaises(asyncio.CancelledError):asyncio.run(ia_boleto.ia_loop(request,intervalo=0,vagas=1))
  self.assertFalse([c for c in calls if c[0]=='rpc/ia_boleto_registrar'])

 def test_vagas_simultaneas(self):
  ativos=[0];pico=[0];jobs=iter(range(3))
  def request(path,payload=None):
   n=next(jobs,None)
   if n is None:raise asyncio.CancelledError()
   return {'conversa_id':f'c{n}','pedido':{'id':f'p{n}'},'prompt':'x','opcao_atendente':'a','max_turnos':5}
  async def conversa(job,registrar,**kw):
   ativos[0]+=1;pico[0]=max(pico[0],ativos[0]);await asyncio.sleep(.05);ativos[0]-=1
  async def roda():
   with patch.object(ia_boleto,'conversar',conversa):
    await ia_boleto.ia_loop(request,intervalo=0,vagas=3)
  with self.assertRaises(asyncio.CancelledError):asyncio.run(roda())
  self.assertEqual(pico[0],3)


class ControleEquipe(unittest.TestCase):
 def rodar(self,c):return asyncio.run(c)
 def test_equipe_assume_envia_e_devolve(self):
  estados=[{'aberta':True,'equipe':False,'saida':[],'adicionais':{}},
           {'aberta':True,'equipe':True,'equipe_nome':'Lucas','saida':[{'texto':' Oi, tudo bem? ','por':'Lucas'},{'texto':'  '}],'adicionais':{'nome_mae':'Maria'}},
           {'aberta':True,'equipe':True,'saida':[]},
           {'aberta':True,'equipe':False,'saida':[]},
           {'aberta':False}]
  async def consultar():return estados.pop(0)
  pedido={'nome':'Ana'};log=[]
  c=ia_boleto.Controle(consultar,pedido,log.append,intervalo=0)
  self.rodar(c.atualizar());self.assertFalse(c.equipe);self.assertEqual(c.retirar(),[]);self.assertEqual(log,[])
  self.rodar(c.atualizar())
  self.assertTrue(c.equipe);self.assertEqual(pedido['adicionais'],{'nome_mae':'Maria'})
  self.assertEqual(c.retirar(),[{'texto':'Oi, tudo bem?','por':'Lucas'}]);self.assertEqual(c.retirar(),[])
  self.assertIn('Lucas assumiu a conversa',log[-1])
  self.rodar(c.atualizar());self.assertEqual(len(log),1)  # sem troca, sem nova nota
  self.rodar(c.atualizar());self.assertFalse(c.equipe);self.assertTrue(c.voltou);self.assertIn('voltou para a IA',log[-1])
  with self.assertRaises(ia_boleto.Cancelada):self.rodar(c.atualizar())
 def test_intervalo_e_rede(self):
  chamadas=[]
  async def consultar():chamadas.append(1);return {'aberta':True,'equipe':False}
  c=ia_boleto.Controle(consultar,{},lambda t:None,intervalo=60)
  self.rodar(c.atualizar());self.rodar(c.atualizar());self.assertEqual(len(chamadas),1)
  self.rodar(c.atualizar(forcar=True));self.assertEqual(len(chamadas),2)
  async def falha():raise OSError('rede')
  c=ia_boleto.Controle(falha,{},lambda t:None,intervalo=0);self.rodar(c.atualizar());self.assertFalse(c.equipe)
  c=ia_boleto.Controle(None,{},lambda t:None);self.rodar(c.atualizar());self.assertFalse(c.equipe)  # banco antigo: só a IA
 def test_vaga_consulta_controle(self):
  calls=[];vistos=[]
  job={'conversa_id':'c9','pedido':{'id':'p9'},'prompt':'x','opcao_atendente':'a','max_turnos':5}
  def request(path,payload=None):
   calls.append((path,payload))
   if path=='rpc/ia_boleto_proximo':
    if sum(1 for c in calls if c[0]==path)==1:return job
    raise asyncio.CancelledError()
   return {'aberta':True,'equipe':True}
  async def conversa(job,registrar,controlar=None):vistos.append(await controlar())
  with patch.object(ia_boleto,'conversar',conversa):
   with self.assertRaises(asyncio.CancelledError):asyncio.run(ia_boleto.ia_loop(request,intervalo=0,vagas=1))
  self.assertEqual(vistos,[{'aberta':True,'equipe':True}])
  self.assertIn(('rpc/ia_boleto_controle',{'p_conversa':'c9'}),calls)

class ConversaComEquipe(unittest.TestCase):
 """O laço inteiro com navegador e chat falsos: a equipe assume, escreve, o atendente responde só a ela,
 a equipe devolve e a IA responde ao que ficou sem resposta."""
 def test_equipe_no_meio_da_conversa(self):
  enviados=[];gravados=[];chamadas_ia=[]
  roteiro=[['Boa tarde, qual o nome da mãe?'],[],['Obrigado. Vou gerar o boleto.'],[],[],[],[],[],[]]
  estados=[{'aberta':True,'equipe':True,'equipe_nome':'Lucas','saida':[]},
           {'aberta':True,'equipe':True,'equipe_nome':'Lucas','saida':[{'texto':'É Maria da Silva.','por':'Lucas'}],'adicionais':{'nome_mae':'Maria da Silva'}},
           {'aberta':True,'equipe':True,'saida':[]},
           {'aberta':True,'equipe':False,'saida':[]}]
  class Leitor:
   def __init__(s,chat,context):s.chat=chat;s.ultima=0.0
   def marcar_lido(s):pass
   async def fixar_base(s):pass
   async def pagina(s):return 'chat'
   async def coletar(s,env):return roteiro.pop(0) if roteiro else []
   async def coletar_sem_consumir(s,env):return False
  class Botoes:
   async def count(s):return 0
  class Chat:
   def get_by_role(s,*a,**k):return Botoes()
  class Browser:
   async def new_context(s,**k):return object()
   async def close(s):pass
  class PW:
   async def __aenter__(s):return types.SimpleNamespace(chromium=types.SimpleNamespace(launch=s.launch))
   async def __aexit__(s,*a):return False
   async def launch(s,**k):return Browser()
  async def abrir(context,timeout=None):return Chat()
  async def pedir(chat,pedido,opcao,timeout,sistema):return 'atendente',None,None
  async def enviar(chat,texto):enviados.append(texto)
  async def registrar(situacao,mensagens,observacao=None,motivo=None):gravados.append((situacao,[dict(m) for m in mensagens],observacao));return True
  async def controlar():return estados.pop(0) if estados else {'aberta':True,'equipe':False,'saida':[]}
  def responder_ia(prompt,pedido,historico):
   chamadas_ia.append((ia_boleto.aplicar_variaveis(prompt,pedido),[(h['de'],h['texto']) for h in historico]))
   return {'mensagem':'Perfeito, obrigado!','situacao':'boleto_enviado','observacao':'ok'}
  async def nada(*a):return None
  modulos={'playwright':types.ModuleType('playwright'),'playwright.async_api':types.SimpleNamespace(async_playwright=PW),
   'chat_browser':types.SimpleNamespace(CHROMIUM_ARGS=[],open_direct_chat=abrir),'digimais_proxy':types.SimpleNamespace(launch_options=lambda:{})}
  job={'conversa_id':'c1','pedido':{'nome':'Ana','cpf':'00000000191','telefone':'71999990000'},'prompt':'Mãe: {{nome_mae}}','opcao_atendente':'a','max_turnos':5}
  with patch.dict(sys.modules,modulos),patch.object(ia_boleto,'Leitor',Leitor),patch.object(ia_boleto,'pedir_atendente',pedir),\
       patch.object(ia_boleto,'enviar',enviar),patch.object(ia_boleto.asyncio,'sleep',nada):
   asyncio.run(ia_boleto.conversar(job,registrar=registrar,controlar=controlar,responder_ia=responder_ia,silencio=(0,0),
    dormir=nada,controle_intervalo=0))
  self.assertEqual(enviados,['É Maria da Silva.','Perfeito, obrigado!'])
  self.assertEqual(len(chamadas_ia),1,'A IA só responde depois que a equipe devolve')
  sistema,hist=chamadas_ia[0]
  self.assertEqual(sistema,'Mãe: Maria da Silva','Dados adicionais lidos durante a conversa')
  self.assertEqual(hist,[('atendente','Boa tarde, qual o nome da mãe?'),('equipe','É Maria da Silva.'),('atendente','Obrigado. Vou gerar o boleto.')])
  situacao,mensagens,obs=gravados[-1]
  self.assertEqual((situacao,obs),('boleto_enviado','ok'))
  textos=[m['texto'] for m in mensagens if m['de']=='sistema']
  self.assertTrue(any('Lucas assumiu a conversa' in t for t in textos));self.assertTrue(any('voltou para a IA' in t for t in textos))
  self.assertEqual(next(m for m in mensagens if m['de']=='equipe')['por'],'Lucas')

class IAFalhaNaConversa(unittest.TestCase):
 """Fornecedor da IA no limite (429): novas tentativas; esgotadas, a conversa fica aberta para a equipe
 assumir, sem apagar nada; sem ninguém no prazo, o pedido volta para o Atendimento."""
 def rodar(self,respostas,estados,roteiro,**kw):
  enviados=[];gravados=[];chamadas=[]
  class Leitor:
   def __init__(s,chat,context):s.chat=chat;s.ultima=0.0
   def marcar_lido(s):pass
   async def fixar_base(s):pass
   async def pagina(s):return 'chat'
   async def coletar(s,env):return roteiro.pop(0) if roteiro else []
   async def coletar_sem_consumir(s,env):return False
  class Botoes:
   async def count(s):return 0
  class Chat:
   def get_by_role(s,*a,**k):return Botoes()
  class Browser:
   async def new_context(s,**k):return object()
   async def close(s):pass
  class PW:
   async def __aenter__(s):return types.SimpleNamespace(chromium=types.SimpleNamespace(launch=s.launch))
   async def __aexit__(s,*a):return False
   async def launch(s,**k):return Browser()
  async def abrir(context,timeout=None):return Chat()
  async def pedir(chat,pedido,opcao,timeout,sistema):return 'atendente',None,None
  async def enviar(chat,texto):enviados.append(texto)
  self.boletos=[]
  async def registrar(situacao,mensagens,observacao=None,motivo=None,boleto=None):
   gravados.append((situacao,[dict(m) for m in mensagens],observacao));self.boletos.append(boleto);return True
  async def controlar():return estados.pop(0) if estados else {'aberta':True,'equipe':False,'saida':[]}
  def responder_ia(prompt,pedido,historico):
   chamadas.append(1);r=respostas.pop(0) if respostas else respostas_padrao
   if isinstance(r,Exception):raise r
   return r
  respostas_padrao=kw.pop('padrao',ia_provedores.IAErro('Limite de uso da IA atingido no fornecedor.',429))
  async def nada(*a):return None
  modulos={'playwright':types.ModuleType('playwright'),'playwright.async_api':types.SimpleNamespace(async_playwright=PW),
   'chat_browser':types.SimpleNamespace(CHROMIUM_ARGS=[],open_direct_chat=abrir),'digimais_proxy':types.SimpleNamespace(launch_options=lambda:{})}
  job={'conversa_id':'c1','pedido':{'nome':'Ana','cpf':'00000000191','telefone':'71999990000'},'prompt':'P','opcao_atendente':'a','max_turnos':5}
  erro=None
  with patch.dict(sys.modules,modulos),patch.object(ia_boleto,'Leitor',Leitor),patch.object(ia_boleto,'pedir_atendente',pedir),\
       patch.object(ia_boleto,'enviar',enviar),patch.object(ia_boleto.asyncio,'sleep',nada):
   try:
    asyncio.run(ia_boleto.conversar(job,registrar=registrar,controlar=controlar,responder_ia=responder_ia,silencio=(0,0),
     dormir=nada,controle_intervalo=0,esperas_ia=(0,0,0,0),**kw))
   except Exception as e:erro=e
  return enviados,gravados,len(chamadas),erro
 def sistema(self,gravados):return [m['texto'] for m in gravados[-1][1] if m['de']=='sistema']
 def test_limite_passageiro_tenta_de_novo(self):
  limite=ia_provedores.IAErro('Limite de uso da IA atingido no fornecedor.',429)
  enviados,gravados,n,erro=self.rodar([limite,limite,{'mensagem':'Obrigado!','situacao':'boleto_enviado','observacao':'ok'}],[],[['Boa tarde, pode falar']])
  self.assertIsNone(erro);self.assertEqual(n,3);self.assertEqual(enviados,['Obrigado!'])
  self.assertEqual(gravados[-1][0],'boleto_enviado')
  self.assertEqual(sum('Nova tentativa' in t for t in self.sistema(gravados)),2)
 def test_sem_equipe_volta_para_atendimento_com_a_conversa(self):
  enviados,gravados,n,erro=self.rodar([],[],[['Boa tarde, pode falar']],espera_equipe=0)
  self.assertIsNone(erro);self.assertEqual(n,5,'1 tentativa + 4 novas');self.assertEqual(enviados,[])
  situacao,mensagens,obs=gravados[-1]
  self.assertEqual(situacao,'encaminhar_humano');self.assertIn('ninguém da equipe',obs);self.assertIn('Limite de uso',obs)
  self.assertIn(('atendente','Boa tarde, pode falar'),[(m['de'],m['texto']) for m in mensagens],'A conversa não é apagada')
  self.assertTrue(any('assuma em' in t for t in self.sistema(gravados)))
  self.assertTrue(any(g[0]=='em_andamento' and g[2] and 'aguardando a equipe' in g[2] for g in gravados))
 def test_equipe_assume_depois_da_falha(self):
  # IA falha 5 vezes; a equipe assume, escreve e encerra (a conversa deixa de estar aberta no banco).
  livre={'aberta':True,'equipe':False,'saida':[]}
  estados=[livre]*12+[{'aberta':True,'equipe':True,'equipe_nome':'Lucas','saida':[{'texto':'Pode enviar ao e-mail da cliente.','por':'Lucas'}]},
           {'aberta':True,'equipe':True,'saida':[]},{'aberta':False}]
  enviados,gravados,n,erro=self.rodar([],estados,[['Boa tarde, pode falar'],['Enviado.']],espera_equipe=3600)
  self.assertIsInstance(erro,ia_boleto.Cancelada);self.assertEqual(n,5)
  self.assertEqual(enviados,['Pode enviar ao e-mail da cliente.'])
 def test_erro_definitivo_nao_repete(self):
  enviados,gravados,n,erro=self.rodar([],[],[['Boa tarde']],espera_equipe=0,
   padrao=ia_provedores.IAErro('O fornecedor recusou a chave da IA. Confira a chave salva.'))
  self.assertEqual(n,1);self.assertEqual(gravados[-1][0],'encaminhar_humano');self.assertIn('recusou a chave',gravados[-1][2])
 def test_falha_do_robo_grava_a_conversa(self):
  gravados=[]
  async def registrar(situacao,mensagens,observacao=None,motivo=None):gravados.append((situacao,mensagens,observacao))
  asyncio.run(ia_boleto._falha(registrar,'Falha do robô (RuntimeError).',[{'de':'atendente','texto':'Oi'}]))
  self.assertEqual(gravados,[('falhou',[{'de':'atendente','texto':'Oi'}],'Falha do robô (RuntimeError).')])
  class PW:
   async def __aenter__(s):raise RuntimeError('x')
   async def __aexit__(s,*a):return False
  modulos={'playwright':types.ModuleType('playwright'),'playwright.async_api':types.SimpleNamespace(async_playwright=PW),
   'chat_browser':types.SimpleNamespace(CHROMIUM_ARGS=[],open_direct_chat=None),'digimais_proxy':types.SimpleNamespace(launch_options=lambda:{})}
  async def reg(*a,**k):return True
  with patch.dict(sys.modules,modulos):
   with self.assertRaises(RuntimeError) as ctx:
    asyncio.run(ia_boleto.conversar({'pedido':{},'prompt':'P','opcao_atendente':'a'},registrar=reg))
  self.assertEqual(ctx.exception.historico,[])
 def test_detalhe_do_limite(self):
  e=ia_provedores.erro_http(429,'Rate limit for grok-4 reached.')
  self.assertEqual(e.status,429);self.assertIn('Rate limit for grok-4',str(e))

class Humano(unittest.TestCase):
 def test_partes(self):
  self.assertEqual(ia_boleto.partes('Oi, boa tarde!\n\nPreciso do boleto.'),['Oi, boa tarde!','Preciso do boleto.'])
  longo='Boa tarde, Paula! Sou assistente da correspondente que atende a cliente Joana, CPF 000.000.001-91. Ela pede o boleto de quitação do consignado, com parcela de R$ 412,35. Pode enviar ao e-mail dela?'
  p=ia_boleto.partes(longo);self.assertEqual(len(p),2);self.assertEqual(' '.join(p),longo)
  self.assertEqual(ia_boleto.partes('Curta.'),['Curta.']);self.assertEqual(ia_boleto.partes(''),[])
  self.assertEqual(len(ia_boleto.partes('a\n\nb\n\nc\n\nd\n\ne')),3)
 def test_pausa_aleatoria(self):
  vistos={round(ia_boleto.pausa_digitando('Pode enviar ao e-mail, por favor?'),3) for _ in range(20)}
  self.assertGreater(len(vistos),5)
  self.assertTrue(all(4<=v<=25 for v in vistos))
  self.assertLessEqual(ia_boleto.pausa_digitando('x'*5000),25)

class Revisao(unittest.TestCase):
 def chamar(self,dados):
  resposta={'choices':[{'message':{'content':json.dumps(dados)},'finish_reason':'stop'}]}
  with patch.object(ia_provedores,'http_json',lambda url,**kw:resposta):
   return ia_provedores.gerar(cfg('xai'),'PROMPT',HIST)
 def test_motivo(self):
  r=self.chamar({'mensagem':'Entendi.','situacao':'revisao','motivo':'email','observacao':'E-mail não confere.'})
  self.assertEqual((r['situacao'],r['motivo']),('revisao','email'))
  self.assertEqual(self.chamar({'mensagem':'','situacao':'revisao','motivo':'nenhum','observacao':''})['motivo'],'outro')
  self.assertIsNone(self.chamar({'mensagem':'x','situacao':'conversando','motivo':'email','observacao':''})['motivo'])
  self.assertIn('motivo',ia_provedores.SCHEMA['required']);self.assertIn('revisao',ia_provedores.SCHEMA_GEMINI['properties']['situacao']['enum'])


class ValorDoBoleto(unittest.TestCase):
 """Com vencimento à frente o Digi+ muda o valor: a IA anota valor e vencimento ditos pelo atendente."""
 def chamar(self,dados):
  resposta={'choices':[{'message':{'content':json.dumps(dados)},'finish_reason':'stop'}]}
  with patch.object(ia_provedores,'http_json',lambda url,**kw:resposta):
   return ia_provedores.gerar(cfg('xai'),'PROMPT',HIST)
 def test_campos_no_formato(self):
  for campo in ('valor_boleto','vencimento_boleto'):
   self.assertIn(campo,ia_provedores.SCHEMA['required']);self.assertIn(campo,ia_provedores.SCHEMA['properties'])
   self.assertIn(campo,ia_provedores.SCHEMA_GEMINI['required']);self.assertIn(campo,ia_provedores.SCHEMA_GEMINI['propertyOrdering'])
  self.assertIn('enviado',ia_provedores.SCHEMA['properties']['situacao']['description'])
 def test_resposta_com_valor_e_vencimento(self):
  r=self.chamar({'mensagem':'Obrigada, vou conferir.','situacao':'boleto_enviado','motivo':'nenhum','observacao':'',
   'valor_boleto':'5398.70','vencimento_boleto':'17/12/2026'})
  self.assertEqual(r['boleto'],{'valor':5398.7,'vencimento':'2026-12-17'})
  self.assertIsNone(self.chamar({'mensagem':'x','situacao':'conversando','motivo':'nenhum','observacao':'','valor_boleto':'','vencimento_boleto':''})['boleto'])
  self.assertIsNone(self.chamar({'mensagem':'x','situacao':'conversando','motivo':'nenhum','observacao':''})['boleto'],'Resposta antiga, sem os campos')
 def test_valores(self):
  for texto,v in (('5398.70',5398.7),('5.398,70',5398.7),('R$ 5.398,70',5398.7),('193,88',193.88),('1.234',1234.0),(5398.7,5398.7),
                  ('',None),('abc',None),('0',None),(None,None),(True,None)):
   self.assertEqual(ia_provedores.valor_reais(texto),v,texto)
 def test_datas(self):
  from datetime import date
  hoje=date(2026,12,14)
  for texto,d in (('17/12',  '2026-12-17'),('17/12/2026','2026-12-17'),('17/12/26','2026-12-17'),('2026-12-17','2026-12-17'),
                  ('05/01','2027-01-05'),('10/12','2026-12-10'),('dia 21/12','2026-12-21'),('31/02',None),('',None),('amanhã',None)):
   self.assertEqual(ia_provedores.data_vencimento(texto,hoje),d,texto)
 def test_conversa_grava_valor_dito_antes(self):
  t=IAFalhaNaConversa()
  boleto={'valor':5398.7,'vencimento':'2026-12-17'}
  enviados,gravados,n,erro=t.rodar([{'mensagem':'Ok, aguardo.','situacao':'conversando','observacao':'','boleto':boleto},
   {'mensagem':'Obrigada, vou conferir no e-mail.','situacao':'boleto_enviado','observacao':'','boleto':None}],[],
   [['O boleto ficou em R$ 5.398,70 para 17/12. Um momento.'],[],['Pronto, o boleto foi enviado ao seu e-mail.']])
  self.assertIsNone(erro);self.assertEqual(gravados[-1][0],'boleto_enviado')
  self.assertEqual(t.boletos[-1],boleto,'Valor anotado num turno anterior vai com o desfecho')
  self.assertTrue(all(b is None for b in t.boletos[:-1]),'Só o desfecho leva o valor')
 def test_robo_envia_ao_banco(self):
  calls=[]
  job={'conversa_id':'c1','pedido':{'id':'p1'},'prompt':'x','opcao_atendente':'atendente','max_turnos':5}
  def request(path,payload=None):
   calls.append((path,payload))
   if path=='rpc/ia_boleto_proximo':
    if sum(1 for c in calls if c[0]==path)==1:return job
    raise asyncio.CancelledError()
   return True
  async def conversa(job,registrar,**kw):
   await registrar('em_andamento',[]);await registrar('boleto_enviado',[],'ok',boleto={'valor':5398.7,'vencimento':'2026-12-17'})
  with patch.object(ia_boleto,'conversar',conversa):
   with self.assertRaises(asyncio.CancelledError):asyncio.run(ia_boleto.ia_loop(request,intervalo=0,vagas=1))
  reg=[c[1] for c in calls if c[0]=='rpc/ia_boleto_registrar']
  self.assertNotIn('p_boleto',reg[0])
  self.assertEqual(reg[1]['p_boleto'],{'valor':5398.7,'vencimento':'2026-12-17'})


class Botao:
 def __init__(self,nome,chat):self.nome=nome;self.chat=chat
 async def is_visible(self):return True
 async def inner_text(self,timeout=None):return self.nome
 async def click(self,timeout=None):self.chat.cliques.append(self.nome)
class ChatFalso:
 def __init__(self,nomes):self.cliques=[];self.lista=[Botao(n,self) for n in nomes]
 def get_by_role(self,role,name=None):
  chat=self
  class L:
   async def all(_):return list(chat.lista)
  return L()
 def adicionar(self,*nomes):self.lista+=[Botao(n,self) for n in nomes]

class MenuDigi(unittest.TestCase):
 OPCAO='(falar|conversar).*(atendente|especialista|humano)|atendente|especialista|outros assuntos|outras op'
 def rodar(self,c):
  async def dormir(_):return None
  with patch.object(ia_boleto.asyncio,'sleep',dormir):return asyncio.run(c)
 def test_nao_clica_menu_antigo(self):
  chat=ChatFalso(['Central de cobrança','Empréstimo consignado','Outros assuntos']);log=[]
  menu=ia_boleto.Menu(chat,self.OPCAO,log.append)
  self.rodar(menu.marcar())
  self.assertIsNone(self.rodar(menu.escolher()))  # CPF enviado, menu novo ainda não veio
  chat.adicionar('Saldo Liquidação','Valor de Parcela','Falar com atendente')
  self.assertTrue(self.rodar(menu.escolher()))
  self.assertEqual(chat.cliques,['Falar com atendente']);self.assertIn('Saldo Liquidação',log[-1])
  self.assertIsNone(self.rodar(menu.escolher()))  # nada novo depois do clique
  chat.adicionar('Outros assuntos','Encerrar')  # submenu: escolhe no menu novo
  self.assertTrue(self.rodar(menu.escolher()));self.assertEqual(chat.cliques[-1],'Outros assuntos')
 def test_menu_sem_opcao(self):
  chat=ChatFalso(['Central de cobrança']);log=[]
  menu=ia_boleto.Menu(chat,self.OPCAO,log.append);self.rodar(menu.marcar())
  chat.adicionar('Saldo Liquidação','Valor de Parcela')
  self.assertFalse(self.rodar(menu.escolher()));self.assertEqual(chat.cliques,[])
  self.assertIn('Saldo Liquidação | Valor de Parcela',log[-1])
 def pedir(self,depois_cpf,botoes_depois=(),antes=''):
  """Roda pedir_atendente num chat falso: depois do CPF a página mostra `depois_cpf` e os botões `botoes_depois`."""
  chat=ChatFalso(['Central de cobrança']);chat.texto=antes+'Olá! Para te localizar, informe o seu CPF.'
  def por_role(role,name=None,_orig=chat.get_by_role):
   if name is None:return _orig(role)
   class B:
    async def is_visible(_):return True
    async def click(_,timeout=None):chat.cliques.append(str(name))
   return B()
  chat.get_by_role=por_role
  async def esperar(*a,**k):return None
  chat.wait_for_function=esperar
  class Corpo:
   async def inner_text(_,timeout=None):return chat.texto
  chat.locator=lambda sel:Corpo()
  async def enviar(c,texto):
   c.texto+='\n'+texto+'\n'+depois_cpf;c.adicionar(*botoes_depois)
  async def iniciar(*a,**k):return None
  robo=types.SimpleNamespace(start_chat=iniciar,wait_menu=None,format_cpf=lambda c:c,COBRANCA='Central de cobrança',CONSIGNADO='Empréstimo consignado')
  log=[]
  with patch.dict(sys.modules,{'robot':robo}),patch.object(ia_boleto,'enviar',enviar):
   estado,obs,_=self.rodar(ia_boleto.pedir_atendente(chat,{'nome':'Ana','telefone':'71999999999','cpf':'52998224725'},self.OPCAO,50,log.append))
  return estado,obs,log,chat
 def test_sem_menu_depois_do_cpf_segue_aguardando(self):
  # Caso real (22/12): o Digi+ não mostrou menu depois do CPF. Não é falha: a conversa aguarda o atendente.
  estado,obs,log,chat=self.pedir('')
  self.assertEqual((estado,obs),('atendente',None))
  self.assertIn('segue aguardando o atendente',log[-1])
 def test_direto_para_o_atendente(self):
  estado,obs,log,chat=self.pedir('Aguarde um momento, estou te transferindo para um de nossos especialistas.')
  self.assertEqual(estado,'atendente');self.assertIn('direto para o atendente',log[-1])
 def test_aviso_antigo_nao_conta(self):
  # "Aguarde um momento" que já estava na página antes do CPF não é transferência.
  estado,obs,log,chat=self.pedir('',antes='Aguarde um momento. ')
  self.assertEqual(estado,'atendente')
  self.assertNotIn('direto para o atendente',' '.join(log))
 def test_menu_sem_opcao_ainda_falha(self):
  estado,obs,log,chat=self.pedir('Digite a opção desejada:',('Saldo Liquidação','Valor de Parcela'))
  self.assertEqual(estado,'falhou');self.assertIn('não tem a opção do atendente',obs)
 def test_cpf_nao_localizado(self):
  estado,obs,log,chat=self.pedir('Não consegui localizar o seu documento.')
  self.assertEqual(estado,'encerrado')
 def test_so_encerrar_nao_e_menu(self):
  # Caso real (22/12): depois do CPF só apareceu "Encerrar" (cliente na fila do especialista). Não é menu.
  estado,obs,log,chat=self.pedir('Aguarde um momento que um especialista vai te ajudar.',('Encerrar',))
  self.assertEqual((estado,obs),('atendente',None));self.assertEqual(chat.cliques,['Central de cobrança'])
  estado,obs,log,chat=self.pedir('',('Encerrar',))
  self.assertEqual(estado,'atendente');self.assertIn('segue aguardando',log[-1])
 def test_falha_do_proxy_explicada(self):
  class Error(Exception):pass
  txt=ia_boleto.falha_robo(Error('net::ERR_TUNNEL_CONNECTION_FAILED at https://usuario:senha@proxy.exemplo:8080'))
  self.assertIn('proxy do Digi+',txt);self.assertIn('ERR_TUNNEL_CONNECTION_FAILED',txt)
  self.assertNotIn('senha',txt);self.assertNotIn('proxy.exemplo',txt)
  self.assertIn('TEMPO_EXCEDIDO',ia_boleto.falha_robo(type('TimeoutError',(Exception,),{})('x')))
  self.assertEqual(ia_boleto.falha_robo(Error('outra coisa')),'Falha do robô (Error).')
 def test_mensagens_automaticas(self):
  for t in('Digite a opção desejada:','Opção inválida, por favor selecione uma das opções abaixo.'):self.assertTrue(ia_boleto.MENU.search(t))
  self.assertTrue(ia_boleto.AUTOMATICA.search('Aguarde um momento que um especialista irá te atender.'))
  self.assertFalse(ia_boleto.AUTOMATICA.search('Boa tarde, me chamo Paula. Em que posso ajudar?'))

if __name__=='__main__':unittest.main()
