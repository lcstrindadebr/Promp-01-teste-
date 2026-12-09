import sys, unittest, threading
from pathlib import Path
from unittest.mock import patch
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'vps'))
import amigoz_queue as q

JOB=dict(id='job',lease='lease',cpf='00000000101',convenio='amigoz_33',modo='ambos',numero_matricula='TESTE')
class QueueTests(unittest.TestCase):
 def test_modes_and_partial_result_preserved(self):
  result={'margem':{'status':'erro','mensagem':'Falha'},'saque':{'status':'respondido','dados':{'ofertas':[]}}}
  with patch.object(q.amigoz_api,'consultation',return_value=result) as call:
   status,data,_=q.process(JOB,{})
   self.assertEqual(status,'revisao');self.assertEqual(data,result)
   self.assertEqual(call.call_args.args[1]['convenio_id'],33)
   self.assertEqual(call.call_args.args[1]['numero_matricula'],'TESTE')
  with patch.object(q.amigoz_api,'consultation',return_value={'saque':{'status':'respondido','dados':{'ofertas':[]}}}) as call:
   q.process({**JOB,'modo':'saque','convenio':None},{})
   self.assertEqual(call.call_args.args[1],{'cpf':'00000000101','modo':'saque'})
 def test_claims_as_cpf_only_version(self):
  stop=threading.Event();calls=[]
  def db(path,payload):calls.append((path,payload));stop.set();return []
  with patch.object(q.amigoz_api,'configuration',return_value={'configured':True}),patch.object(stop,'wait',return_value=True):
   q.run(db,stop)
  self.assertEqual(calls[0],('/rest/v1/rpc/claim_amigoz_import_job',{'p_versao':2}))
 def test_database_retry_does_not_repeat_provider(self):
  stop=threading.Event();saves=[]
  def db(path,payload):
   if 'amigoz_credencial' in path:return {}
   if 'claim_' in path:return [JOB]
   saves.append(payload)
   if len(saves)==1:raise RuntimeError('database unavailable')
   stop.set();return True
  with patch.object(q.amigoz_api,'configuration',return_value={'configured':True}),patch.object(q,'process',return_value=('concluida',{},'OK')) as provider,patch.object(stop,'wait',return_value=False):
   q.run(db,stop)
   self.assertEqual(provider.call_count,1);self.assertEqual(len(saves),2)
   self.assertEqual(saves[0],saves[1])
 def test_missing_config_does_not_claim_or_call_provider(self):
  stop=threading.Event()
  with patch.object(q.amigoz_api,'configuration',return_value=None),patch.object(q.amigoz_api,'tenant_has_configuration',return_value=False),patch.object(stop,'wait',side_effect=lambda _:stop.set()),patch.object(q,'process') as provider:
   calls=[];q.run(lambda *args:calls.append(args),stop)
   self.assertEqual(calls,[]);provider.assert_not_called()
 def _run_one(self,job,process_result=None,error=None):
  stop=threading.Event();saved=[];waits=[]
  def db(path,payload):
   if 'amigoz_credencial' in path:return {}
   if 'claim_' in path:
    if saved:stop.set();return []
    return [job]
   saved.append((path,payload));return True
  def wait(seconds):
   waits.append(seconds);return stop.is_set()
  provider=patch.object(q,'process',side_effect=error) if error else patch.object(q,'process',return_value=process_result)
  with patch.object(q.amigoz_api,'configuration',return_value={'configured':True}),provider,patch.object(stop,'wait',side_effect=wait):
   q.run(db,stop)
  return saved,waits
 def test_rejected_400_is_saved_without_retry(self):
  result={'saque':{'status':'erro','http_status':400,'codigo':'amigoz_upstream','detalhe':'{"detail": "CPF sem cartão"}'}}
  saved,_=self._run_one({**JOB,'modo':'saque','tentativas':0},('erro',result,'Falha'))
  self.assertEqual(saved[0][0],'/rest/v1/rpc/finish_amigoz_import_job')
  self.assertEqual(saved[0][1]['p_resultado'],result)
  self.assertFalse(hasattr(q,'RETRY_DELAY'))
 def test_rate_limit_pauses_queue_and_requeues(self):
  for result in ({'saque':{'status':'erro','http_status':429}},
                 {'saque':{'status':'erro','http_status':400,'detalhe':'Muitas requisições. Tente novamente mais tarde.'}}):
   saved,waits=self._run_one({**JOB,'modo':'saque','tentativas':0},('erro',result,'Falha'))
   self.assertEqual(saved[0][0],'/rest/v1/rpc/adiar_amigoz_import_job')
   self.assertEqual(saved[0][1]['p_segundos'],q.BACKOFF_START)
   self.assertIn(q.BACKOFF_START,waits)
  saved,_=self._run_one({**JOB,'modo':'saque','tentativas':q.MAX_TRANSIENT},('erro',{'saque':{'status':'erro','http_status':429}},'Falha'))
  self.assertEqual(saved[0][0],'/rest/v1/rpc/finish_amigoz_import_job')
 def test_provider_failure_before_query_can_be_transient(self):
  saved,_=self._run_one({**JOB,'tentativas':0},error=q.amigoz_api.AmigozError(503,'amigoz_busy','Ocupada'))
  self.assertEqual(saved[0][0],'/rest/v1/rpc/adiar_amigoz_import_job')
  saved,_=self._run_one({**JOB,'tentativas':0},error=q.amigoz_api.AmigozError(422,'invalid','CPF'))
  self.assertEqual(saved[0][0],'/rest/v1/rpc/finish_amigoz_import_job')
 def test_success_is_saved_and_calls_are_spaced(self):
  saved,_=self._run_one({**JOB,'tentativas':0},('concluida',{'saque':{'status':'respondido'}},'OK'))
  self.assertEqual(saved[0][0],'/rest/v1/rpc/finish_amigoz_import_job')
  self.assertGreaterEqual(q.INTERVAL,1)
 def test_tenant_credential_is_used_and_missing_one_waits(self):
  stop=threading.Event();saved=[]
  def db(path,payload):
   if 'amigoz_credencial' in path:return {'tenant_id':'11111111-1111-1111-1111-111111111111','credencial':'propria'}
   if 'claim_' in path:
    if saved:stop.set();return []
    return [JOB]
   saved.append((path,payload));return True
  configs={None:{'global':True},'11111111-1111-1111-1111-111111111111':{'empresa':True}}
  with patch.object(q.amigoz_api,'configuration',side_effect=lambda tenant=None:configs.get(tenant)),patch.object(q,'process',return_value=('concluida',{},'OK')) as provider,patch.object(stop,'wait',side_effect=lambda s:stop.is_set()):
   q.run(db,stop)
  self.assertEqual(provider.call_args.args[1],{'empresa':True})
  stop=threading.Event();saved.clear();configs.pop('11111111-1111-1111-1111-111111111111')
  with patch.object(q.amigoz_api,'configuration',side_effect=lambda tenant=None:configs.get(tenant)),patch.object(q,'process') as provider,patch.object(stop,'wait',side_effect=lambda s:stop.is_set()):
   q.run(db,stop)
  provider.assert_not_called();self.assertEqual(saved[0][0],'/rest/v1/rpc/adiar_amigoz_import_job');self.assertEqual(saved[0][1]['p_segundos'],600)
if __name__=='__main__':unittest.main()
