import asyncio,json,sys,tempfile,types,unittest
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
  def __init__(self,status_code=500):self.status_code=status_code
 class AuthenticationError(APIStatusError):pass
 class RateLimitError(APIStatusError):pass
 for c in (APIConnectionError,APIStatusError,AuthenticationError,RateLimitError):setattr(anthropic,c.__name__,c)
 sys.modules['anthropic']=anthropic
import ia_boleto

class Block:
 def __init__(self,type,text=''):self.type=type;self.text=text
class Reply:
 def __init__(self,content,stop='end_turn'):self.content=content;self.stop_reason=stop
class FakeClient:
 def __init__(self,reply=None,error=None):
  self.calls=[];self.reply=reply;self.error=error
  self.beta=types.SimpleNamespace(messages=types.SimpleNamespace(create=self.create))
 def create(self,**kw):
  self.calls.append(kw)
  if self.error:raise self.error
  return self.reply

PEDIDO={'nome':'Ana Souza','cpf':'00000000191','telefone':'71999990000','email':'ana@exemplo.invalid','produto':'Cartão consignado','dados':{'matricula':'123','email':'x'}}

class Montagem(unittest.TestCase):
 def test_sistema_tem_regras_prompt_e_dados(self):
  s=ia_boleto.montar_sistema('Peça a segunda via.',PEDIDO)
  self.assertIn('Nunca diga que é o próprio cliente',s)
  self.assertIn('Peça a segunda via.',s)
  self.assertIn('000.000.001-91',s);self.assertIn('ana@exemplo.invalid',s);self.assertIn('Matricula: 123',s)
  self.assertNotIn('- E-mail: x',s)

 def test_mensagens_alternadas_comecam_pelo_atendente(self):
  m=ia_boleto.mensagens_api([{'de':'ia','texto':'Olá'},{'de':'atendente','texto':'Oi'},{'de':'atendente','texto':'Qual o CPF?'},{'de':'ia','texto':' '}])
  self.assertEqual([x['role'] for x in m],['user','assistant','user'])
  self.assertEqual(m[2]['content'],'Oi\nQual o CPF?')
  m=ia_boleto.mensagens_api([])
  self.assertEqual(m[0]['role'],'user')
  m=ia_boleto.mensagens_api([{'de':'atendente','texto':'Oi'},{'de':'ia','texto':'Olá'}])
  self.assertEqual(m[-1]['role'],'user')

 def test_textos_resposta_ignora_o_que_enviamos(self):
  raw={'items':[{'id':'1','direction':'I','contentText':'000.000.001-91'},{'id':'2','direction':'O','contentText':'Boa tarde, sou o João.'},{'id':'3','contentText':''}]}
  self.assertEqual(ia_boleto.textos_resposta(raw),[('2','Boa tarde, sou o João.')])

class Responder(unittest.TestCase):
 cfg={'api_key':'sk-ant-teste','modelo':'claude-opus-5-5'}
 def test_resposta_estruturada_com_fallback(self):
  client=FakeClient(Reply([Block('thinking'),Block('text',json.dumps({'mensagem':'Obrigado!','situacao':'boleto_enviado','observacao':'Vence 15/12'}))]))
  r=ia_boleto.responder('p',PEDIDO,[{'de':'atendente','texto':'Enviei ao e-mail.'}],client=client,config=self.cfg)
  self.assertEqual(r,{'mensagem':'Obrigado!','situacao':'boleto_enviado','observacao':'Vence 15/12'})
  kw=client.calls[0]
  self.assertEqual(kw['model'],'claude-opus-5-5');self.assertEqual(kw['fallbacks'],'default')
  self.assertIn('server-side-fallback-2026-07-01',kw['betas'])
  self.assertEqual(kw['output_config']['format']['schema']['additionalProperties'],False)
  self.assertNotIn('thinking',kw);self.assertNotIn('temperature',kw)

 def test_situacao_desconhecida_vira_humano(self):
  client=FakeClient(Reply([Block('text',json.dumps({'mensagem':'x','situacao':'outra','observacao':''}))]))
  self.assertEqual(ia_boleto.responder('p',PEDIDO,[],client=client,config=self.cfg)['situacao'],'encaminhar_humano')

 def test_recusa_e_erros_viram_mensagem_para_o_painel(self):
  with self.assertRaisesRegex(ia_boleto.IAErro,'recusou'):
   ia_boleto.responder('p',PEDIDO,[],client=FakeClient(Reply([],'refusal')),config=self.cfg)
  with self.assertRaisesRegex(ia_boleto.IAErro,'formato'):
   ia_boleto.responder('p',PEDIDO,[],client=FakeClient(Reply([Block('text','oi')])),config=self.cfg)
  err=anthropic.AuthenticationError.__new__(anthropic.AuthenticationError);err.status_code=401
  with self.assertRaisesRegex(ia_boleto.IAErro,'chave da IA foi recusada'):
   ia_boleto.responder('p',PEDIDO,[],client=FakeClient(error=err),config=self.cfg)

 def test_sem_chave(self):
  with self.assertRaisesRegex(ia_boleto.IAErro,'opção 9'):
   ia_boleto.cliente_api({'api_key':None})

class Chave(unittest.TestCase):
 def test_arquivo_e_situacao(self):
  with tempfile.TemporaryDirectory() as d,patch.dict('os.environ',{},clear=False) as env:
   env.pop('ANTHROPIC_API_KEY',None)
   p=Path(d)/'ia.json'
   self.assertFalse(ia_boleto.situacao_chave(p)['configurada'])
   p.write_text(json.dumps({'api_key':'sk-ant-x','modelo':'claude-opus-5-5'}))
   self.assertEqual(ia_boleto.situacao_chave(p),{'configurada':True,'modelo':'claude-opus-5-5'})
   p.write_text('{')
   self.assertFalse(ia_boleto.situacao_chave(p)['configurada'])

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
  async def quebra(job,registrar):raise RuntimeError('boom')
  with patch.object(ia_boleto,'conversar',quebra):
   with self.assertRaises(asyncio.CancelledError):asyncio.run(ia_boleto.ia_loop(request,intervalo=0))
  reg=[c for c in calls if c[0]=='rpc/ia_boleto_registrar']
  self.assertEqual(reg[0][1]['p_situacao'],'falhou');self.assertIn('RuntimeError',reg[0][1]['p_observacao'])

if __name__=='__main__':unittest.main()
