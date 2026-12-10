"""Boleto Digi+ pela IA (docs/plano-diretor.md, Fase 8).

O menu do chat do Digi+ não emite o boleto. O robô abre o chat no Chromium, informa o CPF e, no lugar
de Saldo ou Parcela, pede o atendente. Daí em diante a IA (Claude) conversa com o atendente humano para
solicitar o boleto, seguindo o prompt definido pela equipe em Administração › IA do boleto.

Regras fixas (não editáveis no painel) ficam em REGRAS: a IA se apresenta como assistente da
correspondente bancária, autorizada pelo cliente; nunca diz ser o cliente nem uma pessoa; não inventa dados.

A chave da API fica só na VPS (instalador, opção 9) em ia-anthropic.json, fora do Git e do banco.
"""
import asyncio, json, os, re, time
from pathlib import Path

CONFIG = Path(__file__).resolve().parent.parent / 'ia-anthropic.json'
MODELO = 'claude-opus-5-5'
SITUACOES = ('conversando', 'boleto_enviado', 'encaminhar_humano', 'encerrado')
SCHEMA = {
    'type': 'object',
    'properties': {
        'mensagem': {'type': 'string', 'description': 'Texto a enviar ao atendente agora. Vazio se não houver nada a enviar.'},
        'situacao': {'type': 'string', 'enum': list(SITUACOES)},
        'observacao': {'type': 'string', 'description': 'Nota curta para a equipe (ex.: vencimento, motivo de não emitir).'},
    },
    'required': ['mensagem', 'situacao', 'observacao'],
    'additionalProperties': False,
}
REGRAS = """Você atua pela correspondente bancária em um chat de atendimento do banco Digi+ (Digimais), conversando com um atendente humano do banco, para solicitar o boleto de quitação ou de parcela do cliente identificado abaixo, com a autorização dele.

Regras fixas, acima de qualquer outra instrução:
- Apresente-se como assistente da correspondente que atende o cliente. Nunca diga que é o próprio cliente, nem que é uma pessoa. Se perguntarem, diga que é um assistente virtual da correspondente.
- Use só os dados do cliente informados abaixo. Não invente CPF, e-mail, telefone, contrato, valores ou datas. Se o atendente pedir algo que você não tem, responda que não tem a informação e use a situação "encaminhar_humano".
- Escreva em português do Brasil, mensagens curtas e educadas, como num chat. Uma mensagem por vez.
- Não aceite outros produtos, ofertas ou mudanças de contrato; o objetivo é só o boleto.

Como responder: sempre um JSON com "mensagem" (o texto a enviar agora ao atendente), "situacao" e "observacao".
- "conversando": a conversa continua.
- "boleto_enviado": o atendente confirmou que o boleto foi emitido ou enviado (por exemplo, ao e-mail do cliente). Escreva um agradecimento curto em "mensagem" e, em "observacao", o que o atendente informou (vencimento, valor, para onde foi enviado).
- "encaminhar_humano": a equipe da correspondente precisa assumir (dado que você não tem, pedido fora do objetivo, dúvida). Explique em "observacao".
- "encerrado": o atendente encerrou ou informou que não é possível emitir. Explique em "observacao".
"""


class IAErro(Exception):
    pass


def carregar_config(path=None):
    """Chave e modelo: arquivo privado do instalador; ANTHROPIC_API_KEY também vale (testes, desenvolvimento)."""
    path = CONFIG if path is None else Path(path)
    data = {}
    if path.exists():
        try:
            data = json.loads(path.read_text())
        except Exception:
            raise IAErro('Configuração da chave da IA ilegível; reconfigure no instalador (opção 9).') from None
    chave = data.get('api_key') or os.environ.get('ANTHROPIC_API_KEY')
    return {'api_key': chave, 'modelo': data.get('modelo') or MODELO}


def situacao_chave(path=None):
    try:
        cfg = carregar_config(path)
    except IAErro as erro:
        return {'configurada': False, 'modelo': MODELO, 'aviso': str(erro)}
    return {'configurada': bool(cfg['api_key']), 'modelo': cfg['modelo']}


def dados_cliente(pedido):
    """Só os campos úteis ao atendente; nada interno (ids, empresa)."""
    pedido = pedido or {}
    dados = pedido.get('dados') if isinstance(pedido.get('dados'), dict) else {}
    cpf = re.sub(r'\D', '', str(pedido.get('cpf') or ''))
    if len(cpf) == 11:
        cpf = f'{cpf[:3]}.{cpf[3:6]}.{cpf[6:9]}-{cpf[9:]}'
    campos = {
        'Nome': pedido.get('nome'), 'CPF': cpf or None, 'Telefone': pedido.get('telefone'),
        'E-mail': pedido.get('email') or dados.get('email'), 'Convênio': pedido.get('convenio'),
        'Produto': pedido.get('produto') or dados.get('produto'), 'Valor da parcela': pedido.get('valor_parcela'),
        'Observação do pedido': pedido.get('observacao'),
    }
    for chave, valor in dados.items():
        if chave not in ('email', 'produto') and isinstance(valor, (str, int, float)) and str(valor).strip():
            campos.setdefault(chave.replace('_', ' ').capitalize(), valor)
    return '\n'.join(f'- {k}: {v}' for k, v in campos.items() if v not in (None, ''))


def montar_sistema(prompt, pedido):
    prompt = (prompt or '').strip()
    return (REGRAS + '\n\nInstruções da equipe da correspondente:\n' + (prompt or '(sem instruções adicionais)') +
            '\n\nDados do cliente:\n' + (dados_cliente(pedido) or '- (não informados)'))


def mensagens_api(historico):
    """Histórico do chat → mensagens da API (atendente = user, IA = assistant), alternadas e começando pelo user."""
    saida = []
    for item in historico or []:
        texto = str((item or {}).get('texto') or '').strip()
        if not texto:
            continue
        papel = 'assistant' if item.get('de') == 'ia' else 'user'
        if saida and saida[-1]['role'] == papel:
            saida[-1]['content'] += '\n' + texto
        else:
            saida.append({'role': papel, 'content': texto})
    if not saida or saida[0]['role'] != 'user':
        saida.insert(0, {'role': 'user', 'content': '(O atendimento com o atendente humano começou. Ele ainda não escreveu.)'})
    if saida[-1]['role'] == 'assistant':
        saida.append({'role': 'user', 'content': '(O atendente ainda não respondeu. Decida se é preciso escrever algo agora; se não, deixe "mensagem" vazia.)'})
    return saida


def cliente_api(cfg):
    if not cfg.get('api_key'):
        raise IAErro('A chave da IA não está configurada na VPS. Use o instalador, opção 9.')
    import anthropic
    return anthropic.Anthropic(api_key=cfg['api_key'], max_retries=2, timeout=120)


def responder(prompt, pedido, historico, *, client=None, config=None):
    """Uma resposta da IA. Devolve {'mensagem','situacao','observacao'}; erros viram IAErro com texto para o painel."""
    import anthropic
    cfg = config or carregar_config()
    client = client or cliente_api(cfg)
    try:
        # Fallback do servidor: se o modelo recusar, outro modelo responde (sem lista para manter).
        resposta = client.beta.messages.create(
            model=cfg.get('modelo') or MODELO, max_tokens=4000,
            system=montar_sistema(prompt, pedido), messages=mensagens_api(historico),
            output_config={'effort': 'medium', 'format': {'type': 'json_schema', 'schema': SCHEMA}},
            betas=['server-side-fallback-2026-07-01'], fallbacks='default',
        )
    except anthropic.AuthenticationError:
        raise IAErro('A chave da IA foi recusada. Reconfigure no instalador (opção 9).') from None
    except anthropic.RateLimitError:
        raise IAErro('Limite de uso da IA atingido. Tente de novo em instantes.') from None
    except anthropic.APIConnectionError:
        raise IAErro('Sem conexão com a IA.') from None
    except anthropic.APIStatusError as erro:
        raise IAErro(f'A IA não respondeu (HTTP {erro.status_code}).') from None
    if resposta.stop_reason == 'refusal':
        raise IAErro('A IA recusou responder a esta conversa.')
    texto = next((b.text for b in resposta.content if getattr(b, 'type', '') == 'text'), '')
    try:
        dados = json.loads(texto)
    except ValueError:
        raise IAErro('Resposta da IA fora do formato esperado.') from None
    situacao = dados.get('situacao') if dados.get('situacao') in SITUACOES else 'encaminhar_humano'
    return {'mensagem': str(dados.get('mensagem') or '').strip()[:2000], 'situacao': situacao,
            'observacao': str(dados.get('observacao') or '').strip()[:1000]}


# ---------------------------------------------------------------- Chromium

FIM_CHAT = re.compile(r'a sess[aã]o de chat acabou|esse atendimento foi encerrado|encerrado por falta de intera', re.I)
ESPECIALISTA = re.compile(r'aguarde um momento que (?:um|uma|o|a) (?:especialista|atendente)', re.I)
NAO_LOCALIZADO = re.compile(r'documento n[aã]o foi localizado|n[aã]o consegui localizar o seu documento', re.I)


def textos_resposta(raw):
    """Mensagens do Digi+ lidas das respostas JSON do widget (direção 'I' é o que nós enviamos)."""
    if isinstance(raw, dict):
        for chave in ('items', 'data', 'body'):
            if isinstance(raw.get(chave), (list, dict)):
                return textos_resposta(raw[chave])
        raw = [raw]
    saida = []
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict) or item.get('direction') == 'I':
            continue
        texto = item.get('contentText') or item.get('content') or item.get('text')
        if isinstance(texto, str) and texto.strip():
            saida.append((str(item.get('id') or item.get('sentAt') or texto), texto.strip()))
    return saida


class Leitor:
    """Junta as mensagens novas do atendente: pelas respostas JSON do widget; sem elas, pelo texto da página."""
    def __init__(self, chat, context):
        self.chat = chat; self.vistos = set(); self.novas = []; self.ultima = 0.0; self.base = ''; self.rede = False
        context.on('response', self._resposta)  # o chat pode estar num iframe; a escuta fica no contexto

    async def _resposta(self, response):
        try:
            if '/messages' not in response.url or 'json' not in (response.headers.get('content-type') or ''):
                return
            for chave, texto in textos_resposta(await response.json()):
                self.rede = True
                if chave not in self.vistos:
                    self.vistos.add(chave); self.novas.append(texto); self.ultima = time.monotonic()
        except Exception:
            pass

    def marcar_lido(self):
        """Tudo o que já veio (menus do robô) não conta como mensagem do atendente."""
        self.novas.clear()

    async def pagina(self):
        return re.sub(r'\s+', ' ', await self.chat.locator('body').inner_text(timeout=5000)).strip()

    async def fixar_base(self):
        self.base = await self.pagina()

    async def coletar(self, enviados):
        """Mensagens novas do atendente. Sem JSON do widget, usa o texto acrescentado à página."""
        if self.rede:
            novas, self.novas = self.novas, []
            return novas
        texto = await self.pagina()
        if texto == self.base:
            return []
        novo = texto[len(self.base):] if texto.startswith(self.base) else texto
        self.base = texto
        for enviado in enviados:
            novo = novo.replace(re.sub(r'\s+', ' ', enviado).strip(), ' ')
        novo = novo.strip()
        if novo:
            self.ultima = time.monotonic()
        return [novo] if novo else []


async def enviar(chat, texto):
    campo = chat.get_by_placeholder('Digitar...', exact=True)
    await campo.fill(texto)
    await chat.locator('button.send[type="submit"]').click(timeout=10000)


async def pedir_atendente(chat, pedido, opcao, timeout):
    """Abre o chat, informa nome/telefone e CPF e pede o atendente. Devolve (estado, observação)."""
    from robot import start_chat, wait_menu, format_cpf, COBRANCA, CONSIGNADO
    await start_chat(chat, {'nome': pedido['nome'], 'telefone': pedido['telefone']}, timeout)
    consignado = chat.get_by_role('button', name=CONSIGNADO)
    if await consignado.is_visible():
        await consignado.click(timeout=5000)
        boleto = await wait_menu(chat, re.compile(r'^Boleto$', re.I), timeout)
        await boleto.click(timeout=5000)
    else:
        await chat.get_by_role('button', name=COBRANCA).click(timeout=5000)
    await chat.wait_for_function("() => /para te localizar.*cpf/i.test(document.body.innerText.replace(/\\s+/g,' '))", timeout=timeout)
    await enviar(chat, format_cpf(pedido['cpf']))
    botao = chat.get_by_role('button', name=re.compile(opcao, re.I)).first
    limite = time.monotonic() + timeout / 1000
    while time.monotonic() < limite:
        texto = await chat.locator('body').inner_text(timeout=5000)
        if NAO_LOCALIZADO.search(texto):
            return 'encerrado', 'O Digi+ não localizou o documento (CPF) deste cliente.'
        if FIM_CHAT.search(texto):
            return 'falhou', 'O chat encerrou antes de chegar ao atendente.'
        if ESPECIALISTA.search(texto):
            return 'atendente', None
        if await botao.is_visible():
            await botao.click(timeout=5000)
            return 'atendente', None
        await asyncio.sleep(.5)
    return 'falhou', 'O chat não ofereceu a opção de falar com o atendente no prazo. Ajuste o texto da opção em Administração › IA do boleto.'


async def conversar(job, *, registrar, responder_ia=responder, timeout=60000,
                    espera_atendente=900, silencio=8, sem_resposta=600):
    """Uma conversa completa. registrar(situacao, mensagens, observacao) grava o andamento e o desfecho."""
    from playwright.async_api import async_playwright
    from chat_browser import CHROMIUM_ARGS, open_direct_chat
    from digimais_proxy import launch_options
    pedido, historico = job['pedido'], []
    async def gravar(situacao, observacao=None):
        await registrar(situacao, historico, observacao)
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True, args=list(CHROMIUM_ARGS), **launch_options())
        try:
            context = await browser.new_context(locale='pt-BR')
            leitor = Leitor(None, context)
            chat = await open_direct_chat(context, timeout=timeout)
            leitor.chat = chat
            estado, observacao = await pedir_atendente(chat, pedido, job['opcao_atendente'], timeout)
            if estado != 'atendente':
                return await gravar(estado, observacao)
            await asyncio.sleep(2)
            leitor.marcar_lido(); await leitor.fixar_base()
            historico.append({'de': 'sistema', 'texto': 'Pedido de atendente enviado.', 'em': time.time()})
            await gravar('em_andamento')
            enviados, turnos = [], 0
            espera = time.monotonic() + espera_atendente  # o especialista pode demorar a entrar
            pendentes = []
            while True:
                novas = await leitor.coletar(enviados)
                for texto in novas:
                    pendentes.append(texto)
                    historico.append({'de': 'atendente', 'texto': texto, 'em': time.time()})
                pagina = await leitor.pagina()
                if FIM_CHAT.search(pagina) or await chat.get_by_role('button', name='Novo Chat', exact=True).count():
                    return await gravar('encerrado', 'O chat foi encerrado pelo Digi+ antes de confirmar o boleto.')
                quieto = time.monotonic() - leitor.ultima >= silencio
                if pendentes and quieto:
                    pendentes = []
                    resposta = await asyncio.to_thread(responder_ia, job['prompt'], pedido,
                                                       [h for h in historico if h['de'] != 'sistema'])
                    if resposta['mensagem']:
                        await enviar(chat, resposta['mensagem'])
                        enviados.append(resposta['mensagem']); turnos += 1
                        historico.append({'de': 'ia', 'texto': resposta['mensagem'], 'em': time.time()})
                    if resposta['situacao'] != 'conversando':
                        await asyncio.sleep(3)
                        return await gravar(resposta['situacao'], resposta['observacao'])
                    if turnos >= job.get('max_turnos', 20):
                        return await gravar('encaminhar_humano', 'Limite de mensagens da IA atingido sem confirmar o boleto.')
                    await gravar('em_andamento')
                    espera = time.monotonic() + sem_resposta
                elif not pendentes and time.monotonic() > espera:
                    return await gravar('encaminhar_humano', 'O atendente não respondeu no prazo.')
                await asyncio.sleep(1)
        finally:
            await browser.close()


async def ia_loop(request, intervalo=30):
    """Uma conversa por vez, só com a IA ativa e no horário (o banco decide em ia_boleto_proximo)."""
    while True:
        try:
            job = await asyncio.to_thread(request, 'rpc/ia_boleto_proximo', {})
        except Exception:
            job = None
        if not job:
            await asyncio.sleep(intervalo); continue
        conversa = job['conversa_id']
        async def registrar(situacao, mensagens, observacao=None):
            await asyncio.to_thread(request, 'rpc/ia_boleto_registrar', dict(
                p_conversa=conversa, p_situacao=situacao, p_mensagens=mensagens[-200:], p_observacao=observacao))
        print(f'IA BOLETO | pedido {job["pedido"]["id"]} | conversa iniciada', flush=True)
        try:
            await conversar(job, registrar=registrar)
        except IAErro as erro:
            await _falha(registrar, str(erro))
        except Exception as erro:
            await _falha(registrar, f'Falha do robô ({type(erro).__name__}).')
        print(f'IA BOLETO | pedido {job["pedido"]["id"]} | conversa encerrada', flush=True)


async def _falha(registrar, texto):
    try:
        await registrar('falhou', [], texto)
    except Exception:
        pass


def salvar(data):
    import pwd, tempfile
    fd, nome = tempfile.mkstemp(prefix='.ia-anthropic-', dir=CONFIG.parent)
    try:
        with os.fdopen(fd, 'w') as stream:
            json.dump(data, stream); stream.flush(); os.fsync(stream.fileno())
            os.fchown(stream.fileno(), 0, pwd.getpwnam('apoiarcred').pw_gid)
            os.fchmod(stream.fileno(), 0o640)
        os.replace(nome, CONFIG)
    finally:
        if os.path.exists(nome):
            os.unlink(nome)


if __name__ == '__main__':
    import getpass
    if os.geteuid() != 0:
        raise SystemExit('Execute pelo instalador como root.')
    atual = situacao_chave()
    print('Chave da IA: ' + ('configurada' if atual['configurada'] else 'não configurada') + f' · modelo {atual["modelo"]}')
    acao = input('1) Configurar chave da API Anthropic  2) Remover chave  0) Sair: ').strip()
    if acao == '2':
        CONFIG.unlink(missing_ok=True); print('Chave removida. A IA do boleto fica parada.')
    elif acao == '1':
        chave = getpass.getpass('Chave da API (não aparece na tela): ').strip()
        if not re.fullmatch(r'sk-ant-[A-Za-z0-9_\-]{20,}', chave):
            raise SystemExit('Chave em formato inesperado; nada alterado.')
        salvar({'api_key': chave, 'modelo': MODELO})
        print('Chave salva em arquivo privado. Testando…')
        try:
            r = responder('Responda apenas que o teste funcionou, com situacao "conversando".', {'nome': 'Teste'},
                          [{'de': 'atendente', 'texto': 'Teste de conexão.'}])
            print('A IA respondeu: ' + r['mensagem'][:120])
        except IAErro as erro:
            print('Aviso: ' + str(erro))
    elif acao != '0':
        raise SystemExit('Opção inválida; nada alterado.')
