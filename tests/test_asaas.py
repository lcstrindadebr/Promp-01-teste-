import io,json,os,sys,tempfile,unittest,urllib.error
from pathlib import Path
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT/'vps'))
import asaas,api
from asaas import AsaasErro

PROD='$aact_prod_'+'x'*40
HMLG='$aact_hmlg_'+'y'*40

class Resposta:
 def __init__(self,corpo):self.corpo=json.dumps(corpo).encode()
 def read(self):return self.corpo
 def __enter__(self):return self
 def __exit__(self,*a):return False

class Base(unittest.TestCase):
 def setUp(self):
  self.dir=tempfile.TemporaryDirectory();self.addCleanup(self.dir.cleanup)
  p=patch.object(asaas,'ARQUIVO',os.path.join(self.dir.name,'config.json'));p.start();self.addCleanup(p.stop)
  self.chamadas=[]
 def falso(self,respostas):
  def urlopen(req,timeout=None):
   corpo=json.loads(req.data) if req.data else None
   self.chamadas.append((req.get_method(),req.full_url,dict(req.header_items()),corpo))
   r=respostas.pop(0)
   if isinstance(r,Exception):raise r
   return Resposta(r)
  return patch('urllib.request.urlopen',urlopen)

class AsaasTests(Base):
 def test_ambiente_pela_chave_e_cabecalhos(self):
  self.assertEqual(asaas.ambiente(PROD),'producao');self.assertEqual(asaas.ambiente(HMLG),'sandbox');self.assertIsNone(asaas.ambiente('abc'))
  with self.falso([{'data':[]}]):asaas.chamar(HMLG,'GET','/customers?limit=1')
  metodo,url,cab,_=self.chamadas[0]
  self.assertEqual(url,'https://api-sandbox.asaas.com/v3/customers?limit=1')
  self.assertEqual(cab['Access_token'],HMLG);self.assertEqual(cab['User-agent'],'ApoiarCred')

 def test_salvar_testa_a_chave_e_nunca_expoe(self):
  with self.assertRaises(AsaasErro):asaas.salvar({'chave':'sk-outra-coisa-qualquer-123456'})
  with self.falso([{'data':[]}]):pub=asaas.salvar({'chave':PROD})
  self.assertEqual(pub,{'configurada':True,'ambiente':'producao','final':PROD[-4:],'webhook':{'registrado':False,'url':None,'email':None,'ambiente':None,'token_definido':False}})
  self.assertNotIn(PROD,json.dumps(pub))
  self.assertEqual(os.stat(asaas.ARQUIVO).st_mode&0o777,0o600)
  self.assertEqual(asaas.salvar({'remover_chave':True})['configurada'],False)

 def test_chave_recusada(self):
  erro=urllib.error.HTTPError('u',401,'x',{},io.BytesIO(b'{"errors":[{"code":"invalid_access_token","description":"x"}]}'))
  with self.falso([erro]),self.assertRaises(AsaasErro) as c:asaas.salvar({'chave':PROD})
  self.assertIn('recusou a chave',str(c.exception))
  erro=urllib.error.HTTPError('u',400,'x',{},io.BytesIO('{"errors":[{"code":"invalid_cpfCnpj","description":"CPF/CNPJ inválido"}]}'.encode()))
  with self.falso([erro]),self.assertRaises(AsaasErro) as c:asaas.chamar(PROD,'POST','/customers',{})
  self.assertEqual(str(c.exception),'CPF/CNPJ inválido')

 def test_webhook_registra_com_token_e_valida(self):
  asaas.gravar({'chave':HMLG})
  with self.assertRaises(AsaasErro):asaas.registrar_webhook('http://x.com/api/asaas/webhook','a@b.co')
  with self.falso([{'id':'wh_1'}]):pub=asaas.registrar_webhook('https://painel.exemplo.com/api/asaas/webhook','a@b.co')
  metodo,url,_,corpo=self.chamadas[0]
  self.assertEqual((metodo,url),('POST','https://api-sandbox.asaas.com/v3/webhooks'))
  self.assertEqual(corpo['sendType'],'SEQUENTIALLY');self.assertIn('PAYMENT_RECEIVED',corpo['events'])
  self.assertTrue(32<=len(corpo['authToken'])<=255 and ' ' not in corpo['authToken'])
  self.assertTrue(pub['webhook']['registrado']);self.assertNotIn(corpo['authToken'],json.dumps(pub))
  self.assertTrue(asaas.token_valido(corpo['authToken']));self.assertFalse(asaas.token_valido('outro'));self.assertFalse(asaas.token_valido(None))
  # De novo: atualiza o mesmo webhook (PUT) com o mesmo token.
  with self.falso([{'id':'wh_1'}]):asaas.registrar_webhook('https://painel.exemplo.com/api/asaas/webhook','a@b.co')
  self.assertEqual(self.chamadas[1][0:2],('PUT','https://api-sandbox.asaas.com/v3/webhooks/wh_1'))
  self.assertEqual(self.chamadas[1][3]['authToken'],corpo['authToken'])

 def test_cliente_e_pix(self):
  salvos=[]
  info={'tenant_id':'t1','empresa':'Promotora X','documento':'12345678000195','email':'adm@x.co','asaas_cliente':None,'asaas_ambiente':None,
   'pagamento_id':'p1','provedor':'master','quantidade':2,'valor':700}
  with self.falso([{'id':'cus_9'}]):cliente=asaas.garantir_cliente(PROD,info,lambda *a:salvos.append(a))
  self.assertEqual((cliente,salvos),('cus_9',[('t1','cus_9','producao')]))
  self.assertEqual(self.chamadas[0][3]['cpfCnpj'],'12345678000195')
  # Cliente já criado no mesmo ambiente: não cria outro.
  self.assertEqual(asaas.garantir_cliente(PROD,{**info,'asaas_cliente':'cus_9','asaas_ambiente':'producao'},None),'cus_9')
  with self.falso([{'id':'pay_1','invoiceUrl':'https://f'},{'payload':'000201','encodedImage':'aW1n','expirationDate':'2026-12-12 23:59:59'}]):
   pix=asaas.criar_pix(PROD,'cus_9',info)
  corpo=self.chamadas[1][3]
  self.assertEqual((corpo['billingType'],corpo['value'],corpo['externalReference']),('PIX',700.0,'p1'))
  self.assertEqual(self.chamadas[2][1],'https://api.asaas.com/v3/payments/pay_1/pixQrCode')
  self.assertEqual(pix,{'asaas_id':'pay_1','ambiente':'producao','copia_cola':'000201','imagem':'aW1n','expira':'2026-12-12 23:59:59','fatura':'https://f'})

 def test_situacao(self):
  with self.falso([{'status':'RECEIVED','value':425.5,'externalReference':'ref-1'}]):
   self.assertEqual(asaas.situacao(PROD,'pay_1'),{'status':'RECEIVED','valor':425.5,'referencia':'ref-1'})
  with self.falso([{'status':'PENDING','deleted':True}]):self.assertEqual(asaas.situacao(PROD,'pay_1')['status'],'DELETED')
  with self.falso([{'status':'RECEIVED','value':True,'externalReference':5}]):
   self.assertEqual(asaas.situacao(PROD,'pay_1'),{'status':'RECEIVED','valor':None,'referencia':None})
  with self.assertRaises(AsaasErro):asaas.situacao(PROD,'../x')

class RecargaTests(Base):
 def test_recarga_usa_empresa_do_banco_e_so_o_valor(self):
  asaas.gravar({'chave':PROD})
  rpc=[]
  def call(path,payload=None,**k):
   rpc.append((path,payload))
   if path.endswith('cobranca_recarga_iniciar'):
    return {'pagamento_id':'00000000-0000-0000-0000-000000000001','tenant_id':'t1','empresa':'E','email':None,'documento':'12345678000195',
     'asaas_cliente':'cus_1','asaas_ambiente':'producao','provedor':'saldo','quantidade':42550,'valor':425.5}
   if path.endswith('cobranca_compra_registrar'):return {'id':payload['p_pagamento'],'provedor':'saldo','quantidade':42550,'valor':425.5,'status':'pendente'}
  with patch.object(api,'session_actor',lambda auth:'u1'),patch.object(api,'supabase_call',call),\
   self.falso([{'id':'pay_9'},{'payload':'000201','encodedImage':'aW1n','expirationDate':'2026-12-17 23:59:59'}]):
   st,body=api.creditos('Bearer x','POST','/api/admin/creditos/recarregar',{'valor':425.5,'tenant_id':'outra-empresa','documento':'12.345.678/0001-95'})
  self.assertEqual(st,200)
  self.assertEqual(rpc[0],('/rest/v1/rpc/cobranca_recarga_iniciar',{'p_actor':'u1','p_valor':425.5,'p_documento':'12.345.678/0001-95'}))
  pix=self.chamadas[0][3]
  self.assertEqual((pix['value'],pix['externalReference'],pix['description']),(425.5,'00000000-0000-0000-0000-000000000001','ApoiarCred · Recarga de saldo'))
 def test_valor_que_nao_e_numero_vira_nulo(self):
  asaas.gravar({'chave':PROD});rpc=[]
  def call(path,payload=None,**k):
   rpc.append(payload);raise urllib.error.HTTPError(path,422,'x',{},io.BytesIO(b'{"message":"Informe um valor de R$ 5,00 a R$ 50.000,00."}'))
  with patch.object(api,'session_actor',lambda auth:'u1'),patch.object(api,'supabase_call',call):
   with self.assertRaises(api.AdminError):api.creditos('Bearer x','POST','/api/admin/creditos/recarregar',{'valor':'1e9'})
  self.assertIsNone(rpc[0]['p_valor'])

class WebhookTests(Base):
 def test_token_invalido_e_evento_alheio(self):
  asaas.gravar({'chave':PROD,'webhook_token':'t'*40})
  self.assertEqual(api.asaas_webhook('errado',b'{}'),401)
  self.assertEqual(api.asaas_webhook('t'*40,b'nao-json'),400)
  self.assertEqual(api.asaas_webhook('t'*40,b'{"event":"TRANSFER_DONE","transfer":{"id":"x"}}'),200)

 def test_confirma_no_asaas_antes_de_creditar(self):
  asaas.gravar({'chave':PROD,'webhook_token':'t'*40})
  rpc=[]
  # Valor e referência vêm do Asaas, nunca do corpo do webhook (que poderia ser forjado).
  with self.falso([{'status':'CONFIRMED','value':100.0,'externalReference':'ref-1'}]),patch.object(api,'supabase_call',lambda path,payload=None,**k:rpc.append((path,payload))):
   st=api.asaas_webhook('t'*40,json.dumps({'id':'evt_1','event':'PAYMENT_RECEIVED','payment':{'id':'pay_1','status':'RECEIVED','value':99999,'externalReference':'outra'}}).encode())
  self.assertEqual(st,200)
  self.assertEqual(rpc,[('/rest/v1/rpc/cobranca_pagamento_atualizar',{'p_asaas_id':'pay_1','p_status':'CONFIRMED','p_valor':100.0,'p_referencia':'ref-1'})])
  # Asaas fora do ar: 503 para o Asaas reenviar.
  with self.falso([urllib.error.URLError('x')]):
   self.assertEqual(api.asaas_webhook('t'*40,b'{"event":"PAYMENT_RECEIVED","payment":{"id":"pay_1"}}'),503)

if __name__=='__main__':unittest.main()
