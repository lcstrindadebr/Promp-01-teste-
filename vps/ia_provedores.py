"""Fornecedores de IA do boleto Digi+: Claude (Anthropic), GPT (OpenAI), Gemini (Google) e Grok (xAI).

O fornecedor, o modelo e as chaves são escolhidos em Administração › IA do boleto e ficam só na VPS
(/var/lib/apoiarcred-ia/config.json, legível só pelo usuário dos serviços). A chave nunca volta ao navegador.

Cada fornecedor recebe o prompt da equipe como instrução de sistema, sem nada acrescentado, e a
conversa (atendente = usuário, IA = assistente). A resposta vem no formato estruturado de cada API
(mensagem, situação, observação), que o robô precisa para saber o que enviar e quando parar.
"""
import json, os, re, tempfile, threading, urllib.error, urllib.request
from pathlib import Path

ARQUIVO = Path(os.environ.get('IA_CONFIG_FILE', '/var/lib/apoiarcred-ia/config.json'))
TRAVA = threading.Lock()
PROVEDORES = {
    'anthropic': {'nome': 'Claude (Anthropic)', 'modelo': 'claude-opus-5-5'},
    'openai': {'nome': 'GPT (OpenAI)', 'modelo': 'gpt-5'},
    'gemini': {'nome': 'Gemini (Google)', 'modelo': 'gemini-2.5-pro'},
    'xai': {'nome': 'Grok (xAI)', 'modelo': 'grok-4'},
}
SITUACOES = ('conversando', 'boleto_enviado', 'encaminhar_humano', 'encerrado')
# Formato da resposta (JSON Schema). Vai no parâmetro de saída estruturada de cada API, não no prompt.
SCHEMA = {
    'type': 'object',
    'properties': {
        'mensagem': {'type': 'string', 'description': 'Texto a enviar agora ao atendente. Vazio para não enviar nada.'},
        'situacao': {'type': 'string', 'enum': list(SITUACOES),
                     'description': 'conversando: a conversa continua. boleto_enviado: o boleto foi emitido. '
                                    'encaminhar_humano: a equipe assume. encerrado: o atendimento acabou sem boleto.'},
        'observacao': {'type': 'string', 'description': 'Nota para a equipe.'},
    },
    'required': ['mensagem', 'situacao', 'observacao'],
    'additionalProperties': False,
}
# Gemini usa o subconjunto OpenAPI (tipos em maiúsculas, sem additionalProperties).
SCHEMA_GEMINI = {
    'type': 'OBJECT',
    'properties': {
        'mensagem': {'type': 'STRING', 'description': SCHEMA['properties']['mensagem']['description']},
        'situacao': {'type': 'STRING', 'enum': list(SITUACOES), 'description': SCHEMA['properties']['situacao']['description']},
        'observacao': {'type': 'STRING', 'description': SCHEMA['properties']['observacao']['description']},
    },
    'required': ['mensagem', 'situacao', 'observacao'],
    'propertyOrdering': ['mensagem', 'situacao', 'observacao'],
}


class IAErro(Exception):
    def __init__(self, mensagem, status=422):
        super().__init__(mensagem); self.status = status


# ---------------------------------------------------------------- configuração

def ler():
    try:
        dados = json.loads(ARQUIVO.read_text(encoding='utf-8'))
    except FileNotFoundError:
        dados = {}
    except Exception:
        raise IAErro('Configuração da IA ilegível na VPS. Salve o fornecedor e a chave de novo.') from None
    provedor = dados.get('provedor') if dados.get('provedor') in PROVEDORES else 'anthropic'
    modelos = {k: (dados.get('modelos') or {}).get(k) or v['modelo'] for k, v in PROVEDORES.items()}
    chaves = {k: v for k, v in (dados.get('chaves') or {}).items() if k in PROVEDORES and isinstance(v, str) and v}
    return {'provedor': provedor, 'modelos': modelos, 'chaves': chaves}


def gravar(config):
    ARQUIVO.parent.mkdir(parents=True, exist_ok=True)
    fd, temporario = tempfile.mkstemp(dir=ARQUIVO.parent, prefix='.ia-')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(config, f); f.flush(); os.fsync(f.fileno())
        os.chmod(temporario, 0o600)
        os.replace(temporario, ARQUIVO)
    finally:
        Path(temporario).unlink(missing_ok=True)


def publico(config):
    """O que o painel vê: fornecedor, modelos e se há chave (com os 4 últimos caracteres), nunca a chave."""
    return {'provedor': config['provedor'], 'modelo': config['modelos'][config['provedor']],
            'configurada': config['provedor'] in config['chaves'],
            'provedores': [{'id': k, 'nome': v['nome'], 'modelo': config['modelos'][k], 'modelo_padrao': v['modelo'],
                            'configurada': k in config['chaves'], 'final': config['chaves'][k][-4:] if k in config['chaves'] else None}
                           for k, v in PROVEDORES.items()]}


def validar_chave(chave):
    if not isinstance(chave, str) or not 10 <= len(chave.strip()) <= 400 or re.search(r'\s', chave.strip()):
        raise IAErro('Chave em formato inválido.')
    return chave.strip()


def validar_modelo(modelo):
    if not isinstance(modelo, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}', modelo.strip()):
        raise IAErro('Informe o nome do modelo (ex.: ' + PROVEDORES['anthropic']['modelo'] + ').')
    return modelo.strip().removeprefix('models/')


def salvar(payload):
    """payload: {provedor, modelo, chave?, remover_chave?}. Chave vazia mantém a salva."""
    provedor = payload.get('provedor')
    if provedor not in PROVEDORES:
        raise IAErro('Escolha o fornecedor da IA.')
    with TRAVA:
        config = ler()
        config['provedor'] = provedor
        config['modelos'][provedor] = validar_modelo(payload.get('modelo') or PROVEDORES[provedor]['modelo'])
        if payload.get('remover_chave') is True:
            config['chaves'].pop(provedor, None)
        elif payload.get('chave'):
            config['chaves'][provedor] = validar_chave(payload['chave'])
        gravar(config)
    return publico(config)


# ---------------------------------------------------------------- chamadas

def http_json(url, *, corpo=None, cabecalhos=None, metodo=None, timeout=120):
    req = urllib.request.Request(url, data=json.dumps(corpo).encode() if corpo is not None else None,
                                 headers={'Content-Type': 'application/json', **(cabecalhos or {})},
                                 method=metodo or ('POST' if corpo is not None else 'GET'))
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resposta:
            return json.loads(resposta.read() or b'{}')
    except urllib.error.HTTPError as erro:
        raise erro_http(erro.code, ler_erro(erro)) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        raise IAErro('Sem conexão com o fornecedor da IA.', 503) from None


def ler_erro(erro):
    try:
        corpo = json.loads(erro.read() or b'{}')
        detalhe = (corpo.get('error') or {}).get('message') if isinstance(corpo.get('error'), dict) else corpo.get('error')
        return str(detalhe)[:200] if detalhe else ''
    except Exception:
        return ''


def erro_http(status, detalhe=''):
    if status in (401, 403):
        return IAErro('O fornecedor recusou a chave da IA. Confira a chave salva.')
    if status == 404:
        return IAErro('Modelo não encontrado neste fornecedor. Confira o nome do modelo.' + (' ' + detalhe if detalhe else ''))
    if status == 429:
        return IAErro('Limite de uso da IA atingido no fornecedor. Tente de novo em instantes.', 429)
    if status == 400:
        return IAErro('O fornecedor recusou o pedido.' + (' ' + detalhe if detalhe else ''))
    return IAErro(f'O fornecedor da IA não respondeu (HTTP {status}).', 502)


def conversa(historico):
    """Atendente → usuário; IA → assistente. Mensagens seguidas do mesmo lado viram uma."""
    saida = []
    for item in historico or []:
        texto = str((item or {}).get('texto') or '').strip()
        if not texto or item.get('de') not in ('atendente', 'ia'):
            continue
        papel = 'assistant' if item['de'] == 'ia' else 'user'
        if saida and saida[-1]['role'] == papel:
            saida[-1]['content'] += '\n' + texto
        else:
            saida.append({'role': papel, 'content': texto})
    while saida and saida[0]['role'] == 'assistant':
        saida.pop(0)
    if not saida or saida[-1]['role'] != 'user':
        raise IAErro('A IA responde a uma mensagem do atendente. Escreva a mensagem do atendente.')
    return saida


def chamar_anthropic(chave, modelo, sistema, mensagens):
    import anthropic
    client = anthropic.Anthropic(api_key=chave, max_retries=2, timeout=120)
    extra = {'system': sistema} if sistema.strip() else {}
    try:
        # Fallback do servidor: se o modelo recusar, outro modelo responde.
        resposta = client.beta.messages.create(
            model=modelo, max_tokens=4000, messages=mensagens, **extra,
            output_config={'effort': 'medium', 'format': {'type': 'json_schema', 'schema': SCHEMA}},
            betas=['server-side-fallback-2026-07-01'], fallbacks='default')
    except anthropic.APIConnectionError:
        raise IAErro('Sem conexão com o fornecedor da IA.', 503) from None
    except anthropic.APIStatusError as erro:
        raise erro_http(erro.status_code, str(getattr(erro, 'message', ''))[:200]) from None
    if resposta.stop_reason == 'refusal':
        raise IAErro('O modelo recusou responder a esta conversa.')
    return next((b.text for b in resposta.content if getattr(b, 'type', '') == 'text'), '')


def chamar_chat_completions(base, chave, modelo, mensagens, sistema):
    """OpenAI e xAI (API compatível): Chat Completions com saída em JSON Schema estrito."""
    corpo = {'model': modelo, 'messages': ([{'role': 'system', 'content': sistema}] if sistema.strip() else []) + mensagens,
             'response_format': {'type': 'json_schema', 'json_schema': {'name': 'resposta_atendimento', 'strict': True, 'schema': SCHEMA}}}
    dados = http_json(base + '/chat/completions', corpo=corpo, cabecalhos={'Authorization': 'Bearer ' + chave})
    escolha = (dados.get('choices') or [{}])[0]
    mensagem = escolha.get('message') or {}
    if mensagem.get('refusal') or escolha.get('finish_reason') == 'content_filter':
        raise IAErro('O modelo recusou responder a esta conversa.')
    return mensagem.get('content') or ''


def chamar_gemini(chave, modelo, sistema, mensagens):
    corpo = {'contents': [{'role': 'model' if m['role'] == 'assistant' else 'user', 'parts': [{'text': m['content']}]} for m in mensagens],
             'generationConfig': {'responseMimeType': 'application/json', 'responseSchema': SCHEMA_GEMINI}}
    if sistema.strip():
        corpo['systemInstruction'] = {'parts': [{'text': sistema}]}
    dados = http_json('https://generativelanguage.googleapis.com/v1beta/models/' + urllib.request.quote(modelo, safe='') + ':generateContent',
                      corpo=corpo, cabecalhos={'x-goog-api-key': chave})
    if (dados.get('promptFeedback') or {}).get('blockReason'):
        raise IAErro('O modelo recusou responder a esta conversa.')
    candidato = (dados.get('candidates') or [{}])[0]
    if candidato.get('finishReason') in ('SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'):
        raise IAErro('O modelo recusou responder a esta conversa.')
    partes = (candidato.get('content') or {}).get('parts') or []
    return ''.join(p.get('text', '') for p in partes if not p.get('thought'))


def gerar(config, sistema, historico):
    """Uma resposta: {'mensagem','situacao','observacao'}."""
    provedor = config['provedor']; chave = config['chaves'].get(provedor); modelo = config['modelos'][provedor]
    if not chave:
        raise IAErro('Salve a chave do fornecedor ' + PROVEDORES[provedor]['nome'] + ' em Administração › IA do boleto.')
    mensagens = conversa(historico)
    if provedor == 'anthropic':
        texto = chamar_anthropic(chave, modelo, sistema, mensagens)
    elif provedor == 'gemini':
        texto = chamar_gemini(chave, modelo, sistema, mensagens)
    else:
        texto = chamar_chat_completions('https://api.openai.com/v1' if provedor == 'openai' else 'https://api.x.ai/v1',
                                        chave, modelo, mensagens, sistema)
    try:
        dados = json.loads(texto)
        if not isinstance(dados, dict):
            raise ValueError()
    except ValueError:
        raise IAErro('Resposta da IA fora do formato esperado.') from None
    situacao = dados.get('situacao') if dados.get('situacao') in SITUACOES else 'encaminhar_humano'
    return {'mensagem': str(dados.get('mensagem') or '').strip()[:2000], 'situacao': situacao,
            'observacao': str(dados.get('observacao') or '').strip()[:1000]}


def modelos(provedor, chave):
    """Modelos de texto disponíveis para a chave (também serve de teste da chave)."""
    if provedor == 'anthropic':
        import anthropic
        try:
            return sorted((m.id for m in anthropic.Anthropic(api_key=chave, timeout=30).models.list(limit=100)), reverse=True)
        except anthropic.APIConnectionError:
            raise IAErro('Sem conexão com o fornecedor da IA.', 503) from None
        except anthropic.APIStatusError as erro:
            raise erro_http(erro.status_code) from None
    if provedor == 'gemini':
        dados = http_json('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000', cabecalhos={'x-goog-api-key': chave}, timeout=30)
        return sorted((m['name'].removeprefix('models/') for m in dados.get('models') or []
                       if 'generateContent' in (m.get('supportedGenerationMethods') or []) and m.get('name')), reverse=True)
    base = 'https://api.openai.com/v1' if provedor == 'openai' else 'https://api.x.ai/v1'
    dados = http_json(base + '/models', cabecalhos={'Authorization': 'Bearer ' + chave}, timeout=30)
    ids = [m.get('id') for m in dados.get('data') or [] if isinstance(m.get('id'), str)]
    texto = re.compile(r'^(gpt|o\d|chatgpt)' if provedor == 'openai' else r'^grok', re.I)
    fora = re.compile(r'audio|realtime|tts|transcribe|image|imagine|embedding|search|moderation|vision', re.I)
    return sorted((i for i in ids if texto.search(i) and not fora.search(i)), reverse=True)
