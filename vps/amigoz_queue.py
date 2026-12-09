"""Persistent Amigoz import executor, hosted by the API service on the VPS.

One bounded consumer; results survive the browser. An uncertain interrupted call
is held for review instead of blindly issuing another provider request.
"""
import os
import time
import threading
import amigoz_api

# Ritmo da fila: no mínimo este intervalo (segundos) entre o início de duas consultas à Amigoz.
INTERVAL=max(0.0,float(os.environ.get('AMIGOZ_INTERVALO','2') or 2))
# Recusa passageira (limite/instabilidade): a fila para e espera 30 s, 60 s, 120 s ... até 10 min.
BACKOFF_START,BACKOFF_MAX=30,600
MAX_TRANSIENT=5 # Repetições por consulta antes de gravar como erro.


def process(job, config):
 # Saque: só o CPF. Margem: o convênio da consulta.
 payload={'cpf':job['cpf'],'modo':job['modo']}
 if job['modo']!='saque':
  payload.update(convenio_id=int(job['convenio'].removeprefix('amigoz_')),numero_matricula=job.get('numero_matricula'))
 result=amigoz_api.consultation(config,payload)
 status,message=amigoz_api.job_status(result)
 return status,result,message


def config_for(call,job):
 """Credencial da empresa dona da consulta: a própria (Configurações › Integrações) ou a da ApoiarCred."""
 info=call('/rest/v1/rpc/amigoz_credencial',{'p_tenant':job.get('tenant_id'),'p_actor':job.get('user_id')})
 info=info[0] if isinstance(info,list) and info else info
 if isinstance(info,dict) and info.get('credencial')=='propria' and info.get('tenant_id'):
  return amigoz_api.configuration(info['tenant_id'])
 return amigoz_api.configuration()


def next_step(job,status,result,error=None):
 """Decide o que fazer com uma consulta que falhou: None (gravar o resultado) ou ('passageira',None).
 Recusa da Amigoz (400 sem motivo de limite) é o resultado do cliente: grava na hora, sem nova tentativa."""
 tries=job.get('tentativas') or 0
 if error is not None:
  # Falha antes da consulta (login, conexão ocupada): passageira quando é limite ou instabilidade.
  hit=amigoz_api.transient({'status':'erro','http_status':error.status,'detalhe':error.detail})
  return ('passageira',None) if hit and tries<MAX_TRANSIENT else None
 if status!='erro' or not isinstance(result,dict):
  return None
 operations=[result[key] for key in ('saque','margem') if isinstance(result.get(key),dict)]
 if operations and tries<MAX_TRANSIENT and any(amigoz_api.transient(op) for op in operations):
  return ('passageira',None)
 return None


def run(call, stop):
 idle=3
 backoff=0
 last=0.0
 while not stop.is_set():
  try:
   if not amigoz_api.configuration() and not amigoz_api.tenant_has_configuration():
    stop.wait(10)
    continue # Keep queued work until an administrator supplies credentials.
   jobs=call('/rest/v1/rpc/claim_amigoz_import_job',{'p_versao':2})
   if not jobs:
    stop.wait(idle)
    idle=min(30,idle*2) # Empty queue: 3 s, 6 s, 12 s ... up to 30 s between checks.
    continue
   idle=3
   job=jobs[0]
   wait=last+INTERVAL-time.monotonic()
   if wait>0 and stop.wait(wait):
    break
   try:
    config=config_for(call,job)
   except Exception:
    config=False # Banco fora: devolve a consulta para a fila sem chamar a Amigoz.
   if not config:
    path,payload='/rest/v1/rpc/adiar_amigoz_import_job',dict(p_id=job['id'],p_lease=job['lease'],p_segundos=600 if config is None else 60,
     p_message='Aguardando a API Amigoz da empresa (Configurações › Integrações).' if config is None else 'Na fila',p_resultado=None)
    try:
     call(path,payload)
    except Exception:
     pass # O prazo da reserva devolve a consulta à fila.
    stop.wait(1)
    continue
   last=time.monotonic()
   failure=None
   try:
    status,result,message=process(job,config)
   except amigoz_api.AmigozError as error:
    status,result,message,failure='erro',None,error.message,error
   except Exception:
    status,result,message='erro',None,'Falha interna no executor Amigoz. Confira a configuração e os dados obrigatórios.'
   step=next_step(job,status,result,failure)
   if step and step[0]=='passageira':
    backoff=min(BACKOFF_MAX,backoff*2 if backoff else BACKOFF_START)
    path,payload='/rest/v1/rpc/adiar_amigoz_import_job',dict(p_id=job['id'],p_lease=job['lease'],p_segundos=backoff,
     p_message='A Amigoz limitou as consultas; nova tentativa automática.',p_resultado=result)
   else:
    backoff=0
    path,payload='/rest/v1/rpc/finish_amigoz_import_job',dict(p_id=job['id'],p_lease=job['lease'],p_status=status,p_resultado=result,p_message=message)
   # Retry only saving. Never repeat an external call after a database outage.
   while not stop.is_set():
    try:
     call(path,payload)
     break
    except Exception:
     print('Amigoz | falha ao salvar resultado; repetindo somente gravação.',flush=True)
     stop.wait(5)
   if step and step[0]=='passageira':
    print(f'Amigoz | consultas limitadas pela Amigoz; pausa de {backoff} s.',flush=True)
    stop.wait(backoff)
  except Exception:
   print('Amigoz | fila indisponível; nova tentativa em 10 segundos.',flush=True)
   stop.wait(10)


def start(call):
 stop=threading.Event()
 thread=threading.Thread(target=run,args=(call,stop),name='amigoz-import-queue',daemon=True)
 thread.start()
 return stop
