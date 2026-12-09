import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'vps'))
import amigoz_api as amigoz
import api

CONFIG={'url':'https://api.example.com','usuario':'fixture','senha':'fixture-secret','corban_id':7}


class AmigozTests(unittest.TestCase):
 def test_catalog_and_non_operational_record(self):
  self.assertEqual(len(amigoz.CATALOG),113)
  self.assertEqual({i:amigoz.CATALOG[i]['uf'] for i in (4,52,131,156,157,16,33)},
                   {4:'MG',52:'MG',131:'AM',156:'PA',157:'PA',16:'BR',33:'SP'})
  self.assertNotIn(150,amigoz.CATALOG)
  self.assertIsNone(amigoz.CATALOG[131]['averbadora'])

 def test_full_catalog_is_backend_only_and_keeps_provider_rules(self):
  row=amigoz.CATALOG[33]
  self.assertEqual(row['averbadora'],9)
  self.assertTrue(row['orgao_obrigatorio'])
  self.assertTrue(row['matricula_obrigatoria'])
  self.assertIn('sub_orgao',row)
  self.assertIn('ocupacao',row)
  public=next(r for r in amigoz.public_catalog() if r['id']==33)
  self.assertNotIn('sub_orgao',public)
  self.assertEqual(len(amigoz.public_catalog()),113)

 def test_saved_password_is_private_and_cannot_follow_a_changed_host(self):
  with tempfile.TemporaryDirectory() as directory,patch.dict(os.environ,STATE_DIRECTORY=directory):
   summary=amigoz.save_configuration(CONFIG)
   self.assertNotIn('senha',summary)
   self.assertEqual(amigoz.credentials_path().stat().st_mode & 0o777,0o600)
   self.assertEqual(amigoz.configuration(),CONFIG)
   amigoz.save_configuration({**CONFIG,'senha':'','corban_id':8})
   self.assertEqual(amigoz.configuration()['senha'],CONFIG['senha'])
   with self.assertRaises(amigoz.AmigozError):
    amigoz.save_configuration({**CONFIG,'url':'https://other.example.com','senha':''})

 def test_auth_uses_login_access_directly_and_refreshes_once(self):
  with patch.dict(amigoz.SESSIONS,clear=True),patch.object(amigoz,'request',side_effect=[
   {'access':'initial','refresh':'renew'},
   amigoz.AmigozError(401,'expired','Token expirado'),
   {'data':{'access':'renewed'}},
   [],
  ]) as transport:
   self.assertEqual(amigoz.call(CONFIG,'/api/simulacao/v2/saque-complementar',{'cpf':'00000000001'}),[])
  calls=[call.args for call in transport.call_args_list]
  self.assertEqual(calls[1][1:],('/api/simulacao/v2/saque-complementar',{'cpf':'00000000001'},'initial'))
  self.assertFalse(any('seleciona-corban' in c[1] for c in calls))
  self.assertEqual(calls[2][1:],('/api/login/refresh',{'refresh':'renew'}))
  self.assertEqual(calls[-1][-1],'renewed')

 def test_both_modes_keep_every_offer_with_its_own_convenio(self):
  with patch.object(amigoz,'call',side_effect=[
   [{'convenio_cliente':'GOVERNO DE SAO PAULO','valor_saque_disponivel':123,'numero_cartao_cliente':1234,'numero_matricula':'77'},
    {'convenio_cliente':'SP','valor_saque_disponivel':999},
    {'convenio_cliente':'Polícia Militar - São Paulo','valor_saque_disponivel':888}],
   amigoz.AmigozError(502,'fixture','Falha na margem'),
  ]) as call:
   result=amigoz.consultation(CONFIG,{'modo':'ambos','cpf':'000.000.000-01','convenio_id':23,'numero_matricula':'00001'})
  offers=result['saque']['dados']['ofertas']
  self.assertEqual([o['valor_saque_disponivel'] for o in offers],[123,999,888])
  self.assertEqual((offers[0]['convenio'],offers[0]['uf'],offers[0]['numero_matricula']),('amigoz_23','SP','77'))
  self.assertNotIn('convenio',offers[1]);self.assertEqual(offers[1]['convenio_nome'],'SP')
  self.assertNotIn('numero_cartao_cliente',offers[0])
  self.assertEqual(result['margem']['status'],'erro')
  self.assertEqual(call.call_args_list[0].args[-1],{'cpf':'00000000001'})
  self.assertEqual(call.call_args_list[1].args[-1],{'cpf':'00000000001','convenio':'23','averbadora':'9','numero_matricula':'00001'})

 def test_saque_sends_only_cpf_without_convenio(self):
  with patch.object(amigoz,'call',return_value=[{'convenio_cliente':'GOVERNO DE SAO PAULO','valor_saque_disponivel':50}]) as call:
   result=amigoz.consultation(CONFIG,{'modo':'saque','cpf':'00000000001'})
  self.assertEqual(call.call_count,1)
  self.assertEqual(call.call_args.args[1:],('/api/simulacao/v2/saque-complementar',{'cpf':'00000000001'}))
  self.assertNotIn('convenio_id',result)
  self.assertEqual(result['saque']['dados']['ofertas'][0]['convenio'],'amigoz_23')
  # Convênio enviado por engano no saque é ignorado.
  with patch.object(amigoz,'call',return_value=[]) as call:
   amigoz.consultation(CONFIG,{'modo':'saque','cpf':'00000000001','convenio_id':23,'numero_matricula':'1'})
  self.assertEqual(call.call_args.args[-1],{'cpf':'00000000001'})
  with self.assertRaises(amigoz.AmigozError):
   amigoz.consultation(CONFIG,{'modo':'margem','cpf':'00000000001'})

 def test_not_client_is_a_result(self):
  for detail in ('{ "detail": "Cliente não localizado" }','CPF não identificado','Cliente nao encontrado'):
   with patch.object(amigoz,'call',side_effect=amigoz.AmigozError(400,'amigoz_upstream','Falha',detail)):
    result=amigoz.consultation(CONFIG,{'modo':'saque','cpf':'00000000001'})
   self.assertEqual(amigoz.job_status(result),('nao_cliente','Não é cliente da Amigoz.'),detail)
  with patch.object(amigoz,'call',side_effect=amigoz.AmigozError(400,'amigoz_upstream','Falha','senha expirou')):
   result=amigoz.consultation(CONFIG,{'modo':'saque','cpf':'00000000001'})
  self.assertEqual(amigoz.job_status(result)[0],'erro')
  self.assertEqual(amigoz.job_status({'saque':{'status':'respondido','dados':{'ofertas':[]}}})[0],'concluida')

 def test_pmsp_both_with_only_cpf_client_data(self):
  with patch.object(amigoz,'call',side_effect=[[],{}]) as provider:
   result=amigoz.consultation(CONFIG,{'modo':'ambos','cpf':'00000000001','convenio_id':33})
  self.assertEqual(result['margem']['status'],'respondido')
  self.assertEqual(provider.call_count,2)
  self.assertEqual(provider.call_args_list[0].args[-1],{'cpf':'00000000001'})
  self.assertEqual(provider.call_args_list[1].args[-1],{'cpf':'00000000001','convenio':'33','averbadora':'9'})

 def test_saque_rejection_keeps_provider_reason_without_secrets(self):
  class Response:
   status=400
   def read(self,n):return b'{"detail":"CPF sem cartao ativo","token":"fixture-secret"}'
  class Conn:
   def __init__(self,*a,**k):pass
   def request(self,*a):pass
   def getresponse(self):return Response()
   def close(self):pass
  with patch.object(amigoz,'PublicHTTPS',Conn):
   with self.assertRaises(amigoz.AmigozError) as caught:
    amigoz.request(CONFIG,'/api/simulacao/v2/saque-complementar',{'cpf':'00000000001'},'tok')
  self.assertIn('CPF sem cartao ativo',caught.exception.detail)
  self.assertNotIn('fixture-secret',caught.exception.detail)
  with patch.object(amigoz,'call',side_effect=amigoz.AmigozError(400,'amigoz_upstream','Falha','CPF sem cartao ativo')):
   result=amigoz.consultation(CONFIG,{'modo':'saque','cpf':'00000000001','convenio_id':33})
  self.assertEqual(result['saque']['detalhe'],'CPF sem cartao ativo')
  self.assertFalse(amigoz.transient(result['saque']))
  self.assertTrue(amigoz.transient({**result['saque'],'detalhe':'Too Many Requests'}))
  self.assertTrue(amigoz.transient({'status':'erro','http_status':502}))

 def test_missing_averbadora_does_not_contact_provider(self):
  with patch.object(amigoz,'call') as call:
   result=amigoz.consultation(CONFIG,{'modo':'margem','cpf':'00000000001','convenio_id':131})
  self.assertEqual(result['margem']['status'],'indisponivel')
  call.assert_not_called()

 def test_admin_denial_precedes_provider_access(self):
  from urllib.error import HTTPError
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},HTTPError('',403,'Forbidden',{},None)]),patch.object(amigoz,'configuration') as config:
   with self.assertRaises(api.AdminError) as caught:
    api.amigoz_admin('Bearer fixture','POST','/api/admin/amigoz/consultar',{})
  self.assertEqual(caught.exception.status,403)
  config.assert_not_called()

 def test_partner_consultation_checks_access_and_consumes_one_shared_unit(self):
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},True,{'credencial':None},{'admin':False},{'id':'job','lease':'lease'},True]) as rpc,patch.object(amigoz,'configuration',return_value=CONFIG),patch.object(amigoz,'call',side_effect=[[],{}]) as provider:
   status,result=api.amigoz_admin('Bearer fixture','POST','/api/admin/amigoz/consultar',
    {'modo':'ambos','cpf':'00000000001','convenio_id':23,'numero_matricula':'1'})
  self.assertEqual(status,200)
  self.assertEqual(provider.call_count,2)
  self.assertEqual(rpc.call_args_list[1].args[1]['p_consume'],False)
  # Margin requests first ask whether the caller is an admin (diagnostics are admin-only).
  self.assertEqual(rpc.call_args_list[3].args[0],'/rest/v1/rpc/admin_partner_manage')
  self.assertEqual(rpc.call_args_list[4].args[0],'/rest/v1/rpc/start_amigoz_individual')
  self.assertEqual(rpc.call_args_list[5].args[1]['p_resultado']['margem']['status'],'respondido')
  self.assertTrue(result['data']['salvo_no_historico'])

 def test_exhausted_partner_never_contacts_provider(self):
  from urllib.error import HTTPError
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},True,{'credencial':None},HTTPError('',429,'Limit',{},None)]),patch.object(amigoz,'configuration',return_value=CONFIG),patch.object(amigoz,'call') as provider:
   with self.assertRaises(api.AdminError) as caught:
    api.amigoz_admin('Bearer fixture','POST','/api/admin/amigoz/consultar',{'modo':'saque','cpf':'00000000001','convenio_id':23})
  self.assertEqual(caught.exception.status,429)
  provider.assert_not_called()

 def test_tenant_credential_is_used_for_consultation(self):
  tenant='11111111-1111-1111-1111-111111111111'
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},True,{'tenant_id':tenant,'credencial':'propria'},{'id':'job','lease':'lease'},True]),patch.object(amigoz,'configuration',side_effect=lambda t=None:{**CONFIG,'usuario':'empresa'} if t==tenant else CONFIG) as config,patch.object(amigoz,'call',return_value=[]) as provider:
   api.amigoz_admin('Bearer fixture','POST','/api/admin/amigoz/consultar',{'modo':'saque','cpf':'00000000001'})
  self.assertEqual(provider.call_args.args[0]['usuario'],'empresa')

 def test_tenant_integration_saves_only_after_login_and_only_admin(self):
  tenant='11111111-1111-1111-1111-111111111111'
  ctx={'tenant_id':tenant,'pode_configurar':False,'amigoz':{}}
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},ctx]),patch.object(amigoz,'save_configuration') as save:
   with self.assertRaises(api.AdminError) as caught:
    api.tenant_integrations('Bearer fixture','POST','/api/admin/integracoes/amigoz',CONFIG)
  self.assertEqual(caught.exception.status,403);save.assert_not_called()
  ctx={**ctx,'pode_configurar':True}
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},ctx]) as rpc,patch.object(amigoz,'save_configuration',side_effect=amigoz.AmigozError(401,'amigoz_upstream','x')):
   with self.assertRaises(api.AdminError) as caught:
    api.tenant_integrations('Bearer fixture','POST','/api/admin/integracoes/amigoz',CONFIG)
  self.assertEqual(caught.exception.status,422);self.assertEqual(rpc.call_count,2)
  saved={**ctx,'amigoz':{'credencial':'propria'}}
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},ctx,saved]) as rpc,patch.object(amigoz,'save_configuration') as save,patch.object(amigoz,'configuration',return_value=CONFIG):
   status,body=api.tenant_integrations('Bearer fixture','POST','/api/admin/integracoes/amigoz',CONFIG)
  self.assertEqual(save.call_args.kwargs,{'tenant':tenant,'test':True})
  self.assertEqual(rpc.call_args.args[1]['p_estado'],'propria')
  self.assertNotIn('senha',body['data']['amigoz'])

 def test_tenant_integration_retest_records_failure_and_success(self):
  tenant='11111111-1111-1111-1111-111111111111'
  ctx={'tenant_id':tenant,'pode_configurar':True,'amigoz':{'credencial':'propria'}}
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},ctx,ctx]) as rpc,patch.object(amigoz,'configuration',return_value=CONFIG),patch.object(amigoz,'session',side_effect=amigoz.AmigozError(401,'amigoz_upstream','x')):
   with self.assertRaises(api.AdminError) as caught:
    api.tenant_integrations('Bearer fixture','POST','/api/admin/integracoes/amigoz/testar',{})
  self.assertEqual(caught.exception.status,422)
  self.assertEqual(rpc.call_args.args[1]['p_estado'],'falhou')
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},ctx,ctx]) as rpc,patch.object(amigoz,'configuration',return_value=CONFIG) as config,patch.object(amigoz,'session') as login:
   status,body=api.tenant_integrations('Bearer fixture','POST','/api/admin/integracoes/amigoz/testar',{})
  self.assertEqual(status,200);config.assert_called_with(tenant);self.assertEqual(login.call_args.kwargs,{'force':True})
  self.assertEqual(rpc.call_args.args[1]['p_estado'],'propria');self.assertNotIn('senha',body['data']['amigoz'])
  # Credencial da ApoiarCred: testa, mas não grava nada na empresa.
  shared={**ctx,'amigoz':{'credencial':'apoiarcred'}}
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},shared,{'tenant_id':tenant,'credencial':'apoiarcred'}]) as rpc,patch.object(amigoz,'configuration',return_value=CONFIG),patch.object(amigoz,'session'):
   status,body=api.tenant_integrations('Bearer fixture','POST','/api/admin/integracoes/amigoz/testar',{})
  self.assertEqual(status,200);self.assertNotIn('tenant_integracao_registrar',str(rpc.call_args_list))

 def test_history_save_failure_preserves_response_and_warns(self):
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},True,{'credencial':None},{'id':'job','lease':'lease'},RuntimeError('database unavailable')]),patch.object(amigoz,'configuration',return_value=CONFIG),patch.object(amigoz,'call',return_value=[]):
   status,result=api.amigoz_admin('Bearer fixture','POST','/api/admin/amigoz/consultar',{'modo':'saque','cpf':'00000000001','convenio_id':33})
  self.assertEqual(status,200)
  self.assertFalse(result['data']['salvo_no_historico'])
  self.assertEqual(result['data']['saque']['status'],'respondido')

 def test_partner_cannot_read_configuration(self):
  from urllib.error import HTTPError
  with patch.object(api,'supabase_call',side_effect=[{'id':'fixture'},HTTPError('',403,'Forbidden',{},None)]),patch.object(amigoz,'configuration') as config:
   with self.assertRaises(api.AdminError) as caught:
    api.amigoz_admin('Bearer fixture','GET','/api/admin/amigoz/configuracao',{})
  self.assertEqual(caught.exception.code,'admin_required')
  config.assert_not_called()

 def test_private_address_is_rejected_before_dial(self):
  with patch.object(amigoz.socket,'getaddrinfo',return_value=[(None,None,None,None,('127.0.0.1',443))]),patch.object(amigoz.socket,'create_connection') as dial:
   with self.assertRaises(amigoz.AmigozError):
    amigoz.PublicHTTPS('private.example.com').connect()
  dial.assert_not_called()


if __name__=='__main__':
 unittest.main()
