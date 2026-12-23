"""Higienização de dados por CPF.

A equipe ApoiarCred monta a requisição em Administração › Higienização: método, URL com {{cpf}} (ou
{{cpf_formatado}}) e, só se quiser, autorização, cabeçalhos e corpo. A configuração fica só na VPS
(/var/lib/apoiarcred-ia/higienizacao.json, legível só pelo usuário dos serviços); o painel vê os segredos
mascarados (4 últimos caracteres).

O robô chama a API, e `normalizar` guarda só os dados do titular (LGPD): nome, nascimento, endereços,
e-mails e os telefones com nota de 0 a 100 e selo. Quem mais usou o telefone, vizinhos e familiares
servem só para calcular a nota e são descartados aqui; nunca vão para o banco.
"""
import asyncio, base64, fcntl, http.client, ipaddress, json, os, re, socket, ssl, tempfile, threading, unicodedata
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import quote, urlsplit

ARQUIVO = Path(os.environ.get('HIG_CONFIG_FILE', '/var/lib/apoiarcred-ia/higienizacao.json'))
TRAVA = threading.Lock()
METODOS = ('GET', 'POST')
PROIBIDOS = {'host', 'content-length', 'transfer-encoding', 'connection', 'upgrade', 'te', 'trailer', 'proxy-authorization'}
SENSIVEL = re.compile(r'key|token|auth|secret|senha|pass|cookie|session|assinatura|signature', re.I)
MAX_RESPOSTA = 5 * 1024 * 1024
# O dia do limite de requisições vira à meia-noite de Brasília (sem horário de verão desde 2019).
BRASILIA = timezone(timedelta(hours=-3))
MAX_LIMITE_DIA = 1_000_000
CPF_EXEMPLO = '52998224725'


class HigErro(Exception):
    def __init__(self, mensagem, status=422):
        super().__init__(mensagem); self.status = status


class LimiteDiario(HigErro):
    """O máximo de requisições do dia acabou: a consulta volta para a fila e segue amanhã."""
    def __init__(self, limite):
        super().__init__(f'Limite de {limite} requisições por dia atingido. As consultas seguem amanhã (meia-noite de Brasília).', 429)


# ---------------------------------------------------------------- configuração

def ler():
    try:
        dados = json.loads(ARQUIVO.read_text(encoding='utf-8'))
    except FileNotFoundError:
        return None
    except Exception:
        raise HigErro('Configuração da higienização ilegível na VPS. Salve a requisição de novo.') from None
    return dados if isinstance(dados, dict) and dados.get('url') else None


def gravar(config):
    ARQUIVO.parent.mkdir(parents=True, exist_ok=True)
    fd, temporario = tempfile.mkstemp(dir=ARQUIVO.parent, prefix='.hig-')
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            json.dump(config, f); f.flush(); os.fsync(f.fileno())
        os.chmod(temporario, 0o600)
        os.replace(temporario, ARQUIVO)
    finally:
        Path(temporario).unlink(missing_ok=True)


# ---------------------------------------------------------------- uso do dia
# Contador de requisições feitas hoje, ao lado da configuração. A API e o robô são processos
# diferentes; o flock garante que os dois contam no mesmo arquivo sem perder chamadas.

def _uso_arquivo():
    return ARQUIVO.with_name(ARQUIVO.stem + '-uso.json')


def hoje_brasilia(agora=None):
    return (agora or datetime.now(BRASILIA)).astimezone(BRASILIA).date().isoformat()


def _uso_ler(dia):
    try:
        dados = json.loads(_uso_arquivo().read_text(encoding='utf-8'))
    except Exception:
        dados = None
    if not isinstance(dados, dict) or dados.get('dia') != dia or not isinstance(dados.get('usadas'), int):
        return 0
    return max(0, dados['usadas'])


def uso_hoje(config=None):
    dia = hoje_brasilia()
    limite = int((config or {}).get('limite_dia') or 0)
    usadas = _uso_ler(dia)
    return {'dia': dia, 'usadas': usadas, 'limite': limite, 'restantes': max(0, limite - usadas) if limite else None,
            'atingido': bool(limite) and usadas >= limite}


def reservar(config):
    """Conta uma requisição à API no dia de hoje. LimiteDiario se o máximo do dia já foi usado."""
    limite = int((config or {}).get('limite_dia') or 0)
    arquivo = _uso_arquivo()
    arquivo.parent.mkdir(parents=True, exist_ok=True)
    with open(arquivo.with_suffix('.lock'), 'a') as trava:
        fcntl.flock(trava, fcntl.LOCK_EX)
        try:
            dia = hoje_brasilia()
            usadas = _uso_ler(dia)
            if limite and usadas >= limite:
                raise LimiteDiario(limite)
            fd, temporario = tempfile.mkstemp(dir=arquivo.parent, prefix='.hig-uso-')
            try:
                with os.fdopen(fd, 'w', encoding='utf-8') as f:
                    json.dump({'dia': dia, 'usadas': usadas + 1}, f)
                os.chmod(temporario, 0o600)
                os.replace(temporario, arquivo)
            finally:
                Path(temporario).unlink(missing_ok=True)
            return usadas + 1
        finally:
            fcntl.flock(trava, fcntl.LOCK_UN)


def _final(valor):
    return valor[-4:] if isinstance(valor, str) and len(valor) >= 8 else None


def publico(config):
    """O que o painel vê. Segredos: só se existem e os 4 últimos caracteres."""
    if not config:
        return {'configurada': False, 'metodo': 'GET', 'url': '', 'auth': None, 'cabecalhos': [], 'corpo': None, 'timeout': 30, 'intervalo': 0,
                'limite_dia': 0, 'uso': uso_hoje(None)}
    auth = config.get('auth')
    vista = None
    if auth:
        vista = {'tipo': auth['tipo']}
        if auth['tipo'] == 'bearer':
            vista['final'] = _final(auth.get('token'))
        elif auth['tipo'] == 'header':
            vista |= {'nome': auth.get('nome'), 'final': _final(auth.get('valor'))}
        else:
            vista |= {'usuario': auth.get('usuario'), 'final': _final(auth.get('senha'))}
    cabecalhos = [{'nome': c['nome'], 'secreto': True, 'final': _final(c['valor'])} if SENSIVEL.search(c['nome'])
                  else {'nome': c['nome'], 'valor': c['valor']} for c in config.get('cabecalhos') or []]
    return {'configurada': True, 'metodo': config['metodo'], 'url': config['url'], 'auth': vista,
            'cabecalhos': cabecalhos, 'corpo': config.get('corpo'), 'timeout': config.get('timeout', 30),
            'intervalo': config.get('intervalo', 0), 'limite_dia': config.get('limite_dia', 0), 'uso': uso_hoje(config)}


def _texto(valor, nome, maximo, vazio=False):
    if valor is None and vazio:
        return None
    if not isinstance(valor, str) or (not vazio and not valor.strip()) or len(valor) > maximo or re.search(r'[\r\n\x00]', valor):
        raise HigErro(f'{nome} inválido.')
    return valor.strip()


def _cabecalho_nome(nome):
    if not isinstance(nome, str) or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9-]{0,63}', nome.strip()):
        raise HigErro('Nome de cabeçalho inválido (letras, números e hífen).')
    if nome.strip().lower() in PROIBIDOS:
        raise HigErro(f'O cabeçalho {nome.strip()} é definido pela VPS.')
    return nome.strip()


def validar(payload, anterior=None):
    """payload do painel → configuração a gravar. Segredo vazio/nulo mantém o já salvo."""
    anterior = anterior or {}
    metodo = str(payload.get('metodo') or 'GET').upper()
    if metodo not in METODOS:
        raise HigErro('Escolha o método: GET ou POST.')
    url = _texto(payload.get('url'), 'Endereço (URL)', 2000)
    partes = urlsplit(url.replace('{{cpf}}', CPF_EXEMPLO).replace('{{cpf_formatado}}', formatar(CPF_EXEMPLO)))
    if partes.scheme != 'https' or not partes.hostname or partes.username or partes.password:
        raise HigErro('Use um endereço https:// (sem usuário e senha na URL).')
    try:
        timeout = int(payload.get('timeout') or 30)
    except (TypeError, ValueError):
        timeout = 0
    if not 5 <= timeout <= 120:
        raise HigErro('Tempo limite de 5 a 120 segundos.')
    # Intervalo entre uma consulta e outra (segundos). 0 = sem espera, até 4 consultas ao mesmo tempo.
    try:
        intervalo = round(float(payload.get('intervalo') or 0), 1)
    except (TypeError, ValueError):
        intervalo = -1
    if not 0 <= intervalo <= 300:
        raise HigErro('Intervalo entre consultas de 0 a 300 segundos.')
    # Máximo de requisições à API por dia (0 ou vazio = sem limite). Ao atingir, o robô pausa até a meia-noite.
    bruto = payload.get('limite_dia')
    try:
        limite_dia = int(bruto) if bruto not in (None, '') else 0
        if isinstance(bruto, float) and not bruto.is_integer():
            raise ValueError
    except (TypeError, ValueError):
        limite_dia = -1
    if not 0 <= limite_dia <= MAX_LIMITE_DIA:
        raise HigErro('Máximo de requisições por dia: de 1 a 1.000.000 (vazio = sem limite).')

    auth = None
    pedido = payload.get('auth')
    velho = anterior.get('auth') or {}
    if pedido:
        if not isinstance(pedido, dict) or pedido.get('tipo') not in ('bearer', 'header', 'basic'):
            raise HigErro('Tipo de autorização inválido.')
        tipo = pedido['tipo']
        mesmo = velho.get('tipo') == tipo
        if tipo == 'bearer':
            token = pedido.get('token') or (velho.get('token') if mesmo else None)
            auth = {'tipo': tipo, 'token': _texto(token, 'Token', 4000)}
        elif tipo == 'header':
            nome = _cabecalho_nome(pedido.get('nome') or '')
            valor = pedido.get('valor') or (velho.get('valor') if mesmo and velho.get('nome') == nome else None)
            auth = {'tipo': tipo, 'nome': nome, 'valor': _texto(valor, 'Valor da chave', 4000)}
        else:
            usuario = _texto(pedido.get('usuario'), 'Usuário', 200)
            senha = pedido.get('senha') or (velho.get('senha') if mesmo else None)
            auth = {'tipo': tipo, 'usuario': usuario, 'senha': _texto(senha, 'Senha', 400)}

    salvos = {c['nome'].lower(): c['valor'] for c in anterior.get('cabecalhos') or []}
    cabecalhos, vistos = [], set()
    lista = payload.get('cabecalhos') or []
    if not isinstance(lista, list) or len(lista) > 20:
        raise HigErro('Até 20 cabeçalhos.')
    for item in lista:
        if not isinstance(item, dict):
            raise HigErro('Cabeçalho inválido.')
        nome = _cabecalho_nome(item.get('nome') or '')
        if nome.lower() in vistos or (auth and auth['tipo'] == 'header' and auth['nome'].lower() == nome.lower()):
            raise HigErro(f'Cabeçalho {nome} repetido.')
        if auth and auth['tipo'] in ('bearer', 'basic') and nome.lower() == 'authorization':
            raise HigErro('A autorização já define o cabeçalho Authorization.')
        valor = item.get('valor')
        if valor is None:
            valor = salvos.get(nome.lower())
        cabecalhos.append({'nome': nome, 'valor': _texto(valor, f'Valor do cabeçalho {nome}', 4000)})
        vistos.add(nome.lower())

    corpo = payload.get('corpo')
    if corpo is not None and corpo != '':
        corpo = _texto(corpo, 'Corpo', 20000, vazio=True)
        if metodo == 'GET':
            raise HigErro('Corpo só com POST.')
        try:
            json.loads(substituir(corpo, CPF_EXEMPLO))
        except ValueError:
            raise HigErro('O corpo precisa ser um JSON válido (use "{{cpf}}" entre aspas).') from None
    else:
        corpo = None
    tudo = url + ''.join(c['valor'] for c in cabecalhos) + (corpo or '')
    if '{{cpf}}' not in tudo and '{{cpf_formatado}}' not in tudo:
        raise HigErro('Coloque {{cpf}} ou {{cpf_formatado}} na URL, num cabeçalho ou no corpo.')
    return {'metodo': metodo, 'url': url, 'auth': auth, 'cabecalhos': cabecalhos, 'corpo': corpo, 'timeout': timeout,
            'intervalo': intervalo, 'limite_dia': limite_dia}


def salvar(payload):
    with TRAVA:
        config = validar(payload, ler())
        gravar(config)
    return publico(config)


def remover():
    with TRAVA:
        ARQUIVO.unlink(missing_ok=True)
    return publico(None)


# ---------------------------------------------------------------- requisição

def formatar(cpf):
    return f'{cpf[:3]}.{cpf[3:6]}.{cpf[6:9]}-{cpf[9:]}'


def substituir(texto, cpf, url=False):
    f = (lambda v: quote(v, safe='')) if url else (lambda v: v)
    return texto.replace('{{cpf_formatado}}', f(formatar(cpf))).replace('{{cpf}}', f(cpf))


def montar(config, cpf):
    """(método, url, cabeçalhos, corpo) prontos para enviar."""
    cabecalhos = {'Accept': 'application/json', 'User-Agent': 'HiperConsultas-Higienizacao/1.0'}
    auth = config.get('auth')
    if auth:
        if auth['tipo'] == 'bearer':
            cabecalhos['Authorization'] = 'Bearer ' + auth['token']
        elif auth['tipo'] == 'header':
            cabecalhos[auth['nome']] = substituir(auth['valor'], cpf)
        else:
            cabecalhos['Authorization'] = 'Basic ' + base64.b64encode(f"{auth['usuario']}:{auth['senha']}".encode()).decode()
    for c in config.get('cabecalhos') or []:
        cabecalhos[c['nome']] = substituir(c['valor'], cpf)
    corpo = None
    if config.get('corpo'):
        corpo = substituir(config['corpo'], cpf).encode('utf-8')
        if not any(k.lower() == 'content-type' for k in cabecalhos):
            cabecalhos['Content-Type'] = 'application/json'
    return config['metodo'], substituir(config['url'], cpf, url=True), cabecalhos, corpo


def mascarar(config, cpf):
    """A requisição como foi enviada, com os segredos escondidos (para o teste no painel)."""
    metodo, url, cabecalhos, corpo = montar(config, cpf)
    vistos = {}
    for k, v in cabecalhos.items():
        secreto = k.lower() == 'authorization' or SENSIVEL.search(k) or (config.get('auth') or {}).get('nome') == k
        vistos[k] = ('••••' + v[-4:]) if secreto and len(v) >= 8 else ('••••' if secreto else v)
    return {'metodo': metodo, 'url': url, 'cabecalhos': vistos, 'corpo': corpo.decode() if corpo else None}


class _Conexao(http.client.HTTPSConnection):
    def __init__(self, host, porta, ip, timeout):
        super().__init__(host, porta, timeout=timeout, context=ssl.create_default_context()); self.ip = ip

    def connect(self):
        bruto = socket.create_connection((self.ip, self.port), timeout=self.timeout)
        try:
            self.sock = self._context.wrap_socket(bruto, server_hostname=self.host)
        except BaseException:
            bruto.close(); raise


def _destino(url):
    partes = urlsplit(url)
    host = partes.hostname
    if partes.scheme != 'https' or not host or partes.username or partes.password:
        raise HigErro('Endereço não permitido. Use https://.')
    try:
        porta = partes.port or 443
        host = host.encode('idna').decode('ascii')
        ips = list(dict.fromkeys(i[4][0] for i in socket.getaddrinfo(host, porta, type=socket.SOCK_STREAM)))
    except (ValueError, UnicodeError, OSError):
        raise HigErro('Não foi possível encontrar o endereço da API (DNS).', 503) from None
    if not ips or any(not ipaddress.ip_address(ip).is_global for ip in ips):
        raise HigErro('Endereço não permitido: a API precisa estar na internet pública.')
    caminho = partes.path or '/'
    if partes.query:
        caminho += '?' + partes.query
    return host, porta, ips[0], caminho


def chamar(config, cpf):
    """(status HTTP, JSON ou None). HigErro com status 503 = vale tentar de novo."""
    metodo, url, cabecalhos, corpo = montar(config, cpf)
    host, porta, ip, caminho = _destino(url)
    reservar(config)
    conexao = _Conexao(host, porta, ip, config.get('timeout', 30))
    try:
        conexao.request(metodo, caminho, body=corpo, headers=cabecalhos)
        resposta = conexao.getresponse()
        bruto = resposta.read(MAX_RESPOSTA + 1)
    except ssl.SSLCertVerificationError:
        raise HigErro('Certificado TLS inválido na API.') from None
    except (OSError, http.client.HTTPException):
        raise HigErro('A API não respondeu (conexão ou tempo esgotado).', 503) from None
    finally:
        conexao.close()
    if len(bruto) > MAX_RESPOSTA:
        raise HigErro('Resposta da API grande demais (mais de 5 MB).')
    try:
        dados = json.loads(bruto.decode('utf-8')) if bruto.strip() else None
    except (ValueError, UnicodeError):
        dados = None
    return resposta.status, dados


def consultar(config, cpf):
    """→ (situação para o banco, resultado do titular ou None, mensagem de erro ou None)."""
    if not config:
        return 'erro', None, 'A requisição da API não está configurada na VPS.'
    try:
        status, dados = chamar(config, cpf)
    except HigErro as erro:
        return ('fila' if erro.status in (503, 429) else 'erro'), None, str(erro)
    if status in (404, 204):
        return 'sem_dados', None, None
    if status in (401, 403):
        return 'erro', None, f'A API recusou a autorização (HTTP {status}). Confira a configuração.'
    if status in (408, 425, 429) or status >= 500:
        return 'fila', None, f'API indisponível (HTTP {status}).'
    if not 200 <= status < 300:
        return 'erro', None, f'A API respondeu HTTP {status}.'
    if not isinstance(dados, dict):
        return 'erro', None, 'A API não devolveu um JSON.'
    try:
        resultado = normalizar(dados, cpf)
    except HigErro as erro:
        return 'sem_dados', None, str(erro)
    return ('concluido', resultado, None) if resultado else ('sem_dados', None, None)


# ---------------------------------------------------------------- normalização e nota dos telefones

DDD_UF = {}
for _uf, _ddds in {'SP': '11-19', 'RJ': '21 22 24', 'ES': '27 28', 'MG': '31-35 37 38', 'PR': '41-46', 'SC': '47-49', 'RS': '51 53 54 55',
                   'DF': '61', 'GO': '62 64', 'TO': '63', 'MT': '65 66', 'MS': '67', 'AC': '68', 'RO': '69', 'BA': '71 73 74 75 77',
                   'SE': '79', 'PE': '81 87', 'AL': '82', 'PB': '83', 'RN': '84', 'CE': '85 88', 'PI': '86 89', 'PA': '91 93 94',
                   'AM': '92 97', 'RR': '95', 'AP': '96', 'MA': '98 99'}.items():
    for _p in _ddds.split():
        a, _, b = _p.partition('-')
        for _d in range(int(a), int(b or a) + 1):
            DDD_UF[str(_d)] = _uf


def _digitos(v):
    return re.sub(r'\D', '', str(v)) if v is not None else ''


def _data(v):
    texto = str(v or '').strip()
    for formato, tamanho in (('%Y-%m-%d', 10), ('%d/%m/%Y', 10)):
        try:
            return datetime.strptime(texto[:tamanho], formato).date()
        except ValueError:
            pass
    return None


def _simples(v):
    texto = unicodedata.normalize('NFKD', str(v or '')).encode('ascii', 'ignore').decode().upper()
    return re.sub(r'\s+', ' ', re.sub(r'[^A-Z ]', ' ', texto)).strip()


def _sobrenome(nome):
    partes = [p for p in _simples(nome).split() if p not in ('DE', 'DA', 'DO', 'DAS', 'DOS', 'E', 'JUNIOR', 'FILHO', 'NETO', 'SOBRINHO')]
    return partes[-1] if len(partes) > 1 else ''


def _telefone(v):
    d = _digitos(v).lstrip('0')
    if len(d) in (12, 13) and d.startswith('55'):
        d = d[2:]
    return d if len(d) in (10, 11) and d[:2] in DDD_UF else None


def _celular(numero, tipo=None):
    if str(tipo).strip().lower() in ('3', 'celular', 'movel', 'móvel'):
        return True
    return (len(numero) == 11 and numero[2] == '9') or (len(numero) == 10 and numero[2] in '6789')


def selo(nota):
    return 'otimo' if nota >= 75 else 'bom' if nota >= 55 else 'duvidoso' if nota >= 35 else 'descartar'


def _anos(d, hoje):
    return (hoje - d).days / 365.25


def _nota(tel, titular, hoje, uf_endereco):
    """Nota de 0 a 100 e os motivos, a partir de quem mais usou o número e quando."""
    nota, motivos = 20, []
    estranhos, familia = tel['estranhos'], tel['familia']
    proprio = [d for d in tel['titular_datas'] if d]
    ultima = max(proprio) if proprio else tel['data_cadastro']
    outros = max(tel['estranhos_datas']) if tel['estranhos_datas'] else None
    if not estranhos:
        nota += 25; motivos.append('Nenhuma outra pessoa usa o número')
    elif estranhos <= 2:
        nota += 10; motivos.append(f'Usado também por mais {estranhos} pessoa(s)')
    elif estranhos <= 5:
        nota -= 5; motivos.append(f'Usado por mais {estranhos} pessoas')
    else:
        nota -= 20; motivos.append(f'Usado por mais {estranhos} pessoas')
    if familia:
        motivos.append('Também usado por familiar')
    if not tel['titular_datas'] and not tel['cadastro']:
        nota -= 25; motivos.append('O titular não aparece no histórico do número')
    elif ultima and outros and outros > ultima:
        nota -= 15; motivos.append('Outra pessoa passou a usar depois (' + outros.strftime('%m/%Y') + ')')
    elif proprio:
        nota += 20; motivos.append('O titular é o último a usar')
    elif tel['titular_datas']:
        nota += 10; motivos.append('O titular aparece no histórico do número')
    if ultima:
        anos = _anos(ultima, hoje)
        if anos <= 2:
            nota += 10; motivos.append('Atualizado nos últimos 2 anos')
        elif anos <= 5:
            nota += 5
        elif anos > 8:
            nota -= 10; motivos.append('Sem atualização há mais de 8 anos')
    if tel['celular']:
        nota += 10; motivos.append('Celular')
    else:
        motivos.append('Telefone fixo')
    if uf_endereco and DDD_UF.get(tel['numero'][:2]) == uf_endereco:
        nota += 5; motivos.append('DDD da cidade do endereço')
    if len(tel['fontes']) >= 2:
        nota += 10; motivos.append(f'Confirmado por {len(tel["fontes"])} fontes')
    classe = (tel['classificacao'] or '')[:1].upper()
    if classe == 'A':
        nota += 10; motivos.append('Boa classificação na fonte')
    elif classe == 'B':
        nota += 5
    elif classe == 'D':
        nota -= 5; motivos.append('Classificação baixa na fonte')
    if tel['cadastro']:
        nota += 5; motivos.append('Está no cadastro atual')
    return max(0, min(100, nota)), motivos, ultima


def normalizar(dados, cpf, hoje=None):
    """JSON da API → dados do titular com telefones ordenados pela nota. None se não houver nada útil."""
    hoje = hoje or date.today()
    pessoais = dados.get('dadosPessoais') if isinstance(dados.get('dadosPessoais'), dict) else {}
    devolvido = _digitos(pessoais.get('cpf')).zfill(11) if pessoais.get('cpf') else None
    if devolvido and devolvido != cpf:
        raise HigErro('A API devolveu dados de outro CPF.')
    contato = dados.get('contato') if isinstance(dados.get('contato'), dict) else {}
    mae = _simples(pessoais.get('nomeMae'))
    sobrenome = _sobrenome(pessoais.get('nome'))

    enderecos = []
    for e in contato.get('enderecos') or []:
        if not isinstance(e, dict):
            continue
        rua = ' '.join(str(x).strip() for x in (e.get('tipoLogradouro'), e.get('logradouro')) if x and str(x).strip())
        cep = _digitos(e.get('cep'))
        item = {'logradouro': rua[:200] or None, 'numero': str(e.get('numero') or '').strip()[:20] or None,
                'complemento': str(e.get('complemento') or '').strip()[:100] or None, 'bairro': str(e.get('bairro') or '').strip()[:100] or None,
                'cidade': str(e.get('cidade') or '').strip()[:100] or None, 'uf': str(e.get('uf') or '').strip().upper()[:2] or None,
                'cep': cep if len(cep) == 8 else None}
        quando = _data(e.get('dataAtualizacao')) or _data(e.get('dataInclusao'))
        item['atualizado'] = quando.isoformat() if quando else None
        if item['logradouro'] or item['cep'] or item['cidade']:
            enderecos.append(item)
    enderecos.sort(key=lambda e: e['atualizado'] or '', reverse=True)
    enderecos = enderecos[:5]
    uf_endereco = enderecos[0]['uf'] if enderecos else None

    emails = []
    for e in contato.get('emails') or []:
        texto = (e.get('email') or e.get('endereco')) if isinstance(e, dict) else e
        texto = str(texto or '').strip().lower()
        if re.fullmatch(r'[^@\s]{1,64}@[^@\s]{1,190}\.[a-z]{2,}', texto) and texto not in emails:
            emails.append(texto)
    emails = emails[:5]

    telefones, terceiros = {}, set()

    def tel(numero):
        return telefones.setdefault(numero, {'numero': numero, 'cadastro': False, 'data_cadastro': None, 'titular_datas': [],
                                             'estranhos': 0, 'familia': 0, 'estranhos_datas': [], 'fontes': set(),
                                             'classificacao': None, 'celular': False, '_outros': set(), '_familia': set()})

    for t in contato.get('telefones') or []:
        if not isinstance(t, dict):
            continue
        numero = _telefone(t.get('completo')) or _telefone(_digitos(t.get('ddd')) + _digitos(t.get('numero')))
        if not numero:
            continue
        item = tel(numero)
        item['cadastro'] = True
        item['data_cadastro'] = max(filter(None, (item['data_cadastro'], _data(t.get('dataInclusao')))), default=None)
        item['classificacao'] = item['classificacao'] or t.get('classificacao') or None
        item['celular'] = item['celular'] or _celular(numero, t.get('tipoTelefone'))

    for h in dados.get('telefonesHistorico') or []:
        if not isinstance(h, dict):
            continue
        numero = _telefone(h.get('telefone')) or _telefone(_digitos(h.get('ddd')) + _digitos(h.get('numero')))
        if not numero:
            continue
        item = tel(numero)
        item['celular'] = item['celular'] or _celular(numero, h.get('tipoTelefone'))
        item['classificacao'] = item['classificacao'] or h.get('classificacao') or None
        for p in h.get('pessoas') or []:
            if not isinstance(p, dict):
                continue
            outro = _digitos(p.get('cpf'))
            quando = _data(p.get('dataInclusao'))
            if outro.zfill(11) == cpf:
                item['titular_datas'].append(quando)
                if p.get('fonte'):
                    item['fontes'].add(str(p['fonte'])[:40])
                if p.get('classificacao') and not item['classificacao']:
                    item['classificacao'] = p['classificacao']
                continue
            if not outro:
                continue
            terceiros.add(outro)
            familiar = (mae and _simples(p.get('nomeMae')) == mae) or (sobrenome and _sobrenome(p.get('nome')) == sobrenome)
            if familiar:
                item['_familia'].add(outro)
            else:
                item['_outros'].add(outro)
                if quando:
                    item['estranhos_datas'].append(quando)

    lista = []
    for item in telefones.values():
        item['estranhos'], item['familia'] = len(item['_outros']), len(item['_familia'] - item['_outros'])
        nota, motivos, ultima = _nota(item, cpf, hoje, uf_endereco)
        lista.append({'numero': item['numero'], 'ddd': item['numero'][:2], 'tipo': 'celular' if item['celular'] else 'fixo',
                      'score': nota, 'selo': selo(nota), 'motivos': motivos,
                      'ultimo_uso': ultima.strftime('%Y-%m') if ultima else None,
                      'outras_pessoas': item['estranhos'], 'familiares': item['familia']})
    lista.sort(key=lambda t: (-t['score'], t['tipo'] != 'celular', -(int((t['ultimo_uso'] or '0000-00').replace('-', '')))))
    lista = lista[:15]

    nome = str(pessoais.get('nome') or '').strip()[:200] or None
    if not nome and not lista and not enderecos:
        return None
    nascimento = _data(pessoais.get('dataNascimento'))
    contagem = lambda chave: len(dados.get(chave)) if isinstance(dados.get(chave), list) else 0
    return {
        'nome': nome,
        'nascimento': nascimento.isoformat() if nascimento else None,
        'sexo': str(pessoais.get('sexo') or '').strip().upper()[:1] or None,
        'nome_mae': str(pessoais.get('nomeMae') or '').strip()[:200] or None,
        'nome_pai': str(pessoais.get('nomePai') or '').strip()[:200] or None,
        'obito': bool(pessoais.get('flagObito')) or bool(pessoais.get('dataObito')),
        'situacao_rf': str(pessoais.get('situacaoRF') or '').strip()[:60] or None,
        'telefones': lista,
        'enderecos': enderecos,
        'emails': emails,
        'descartados': {'pessoas_nos_telefones': len(terceiros), 'vizinhos': contagem('vizinhos'),
                        'familiares': contagem('familiares'), 'veiculos': contagem('veiculos')},
    }


# ---------------------------------------------------------------- robô

async def loop(request, intervalo=10, simultaneas=4):
    """Pega consultas da fila (avulsas antes dos lotes) e grava o resultado.
    Sem intervalo configurado: até `simultaneas` ao mesmo tempo. Com intervalo: uma por vez,
    esperando o intervalo entre o fim de uma consulta e o início da próxima.
    Com máximo por dia: ao atingir, não pega mais nada da fila até virar o dia (meia-noite de Brasília);
    as consultas esperam na fila e seguem sozinhas no dia seguinte."""
    avisado = None
    while True:
        try:
            config = ler()
        except HigErro:
            config = None
        espera = float((config or {}).get('intervalo') or 0)
        lote = 1 if espera else simultaneas
        uso = uso_hoje(config)
        if uso['atingido']:
            if avisado != uso['dia']:
                avisado = uso['dia']
                print(f'HIGIENIZACAO | limite de {uso["limite"]} requisições do dia {uso["dia"]} atingido; pausado até a meia-noite', flush=True)
            # Revê a cada 5 min no máximo: se o limite for aumentado no painel, volta antes.
            amanha = datetime.combine(date.fromisoformat(uso['dia']) + timedelta(days=1), datetime.min.time(), BRASILIA)
            await asyncio.sleep(max(1.0, min(300.0, (amanha - datetime.now(BRASILIA)).total_seconds() + 1)))
            continue
        if uso['restantes'] is not None:
            lote = min(lote, uso['restantes'])
        try:
            trabalhos = await asyncio.to_thread(request, 'rpc/higienizacao_proximo', {'p_limite': lote})
        except Exception:
            trabalhos = None
        if not trabalhos:
            await asyncio.sleep(intervalo); continue
        await asyncio.gather(*(_processar(request, config, t) for t in trabalhos))
        if espera:
            await asyncio.sleep(espera)


async def _processar(request, config, trabalho):
    try:
        situacao, resultado, erro = await asyncio.to_thread(consultar, config, trabalho['cpf'])
    except Exception as falha:
        situacao, resultado, erro = 'fila', None, f'Falha do robô ({type(falha).__name__}).'
    for tentativa in range(3):
        try:
            await asyncio.to_thread(request, 'rpc/higienizacao_registrar',
                                    {'p_id': trabalho['id'], 'p_status': situacao, 'p_resultado': resultado, 'p_erro': erro})
            return
        except Exception:
            await asyncio.sleep(2 * (tentativa + 1))
    print(f'HIGIENIZACAO | consulta {trabalho["id"]} | não gravou o resultado (volta para a fila em 10 min)', flush=True)
