"""Boleto Digi+ pela IA (docs/plano-diretor.md, Fase 8).

O menu do chat do Digi+ não emite o boleto. O robô abre o chat no Chromium, informa o CPF e, no lugar
de Saldo ou Parcela, pede o atendente. Daí em diante a IA conversa com o atendente humano, seguindo
o prompt escrito pela equipe em Administração › IA do boleto.

O sistema não acrescenta nada ao prompt: os dados do cliente entram só onde o prompt tiver as
variáveis {{nome}}, {{cpf}}, {{telefone}}, {{email}}, {{produto}}, {{convenio}},
{{valor_parcela}}, {{data_nascimento}},
{{endereco}} e {{cep}}. Fornecedor, modelo
e chave: ia_provedores.py.
"""
import asyncio, random, re, time
import ia_provedores
from ia_provedores import IAErro

VARIAVEIS = ('nome', 'cpf', 'telefone', 'email', 'produto', 'convenio', 'valor_parcela', 'data_nascimento', 'endereco', 'cep')


def reais(valor):
    """350.5 / '350,50' / '1.234,56' → 'R$ 350,50' (vazio se não for número)."""
    if valor is None or valor == '':
        return ''
    if isinstance(valor, str):
        texto = re.sub(r'[^\d,.-]', '', valor)
        if ',' in texto:
            texto = texto.replace('.', '').replace(',', '.')
        try:
            valor = float(texto)
        except ValueError:
            return ''
    try:
        inteiro, centavos = f'{float(valor):,.2f}'.split('.')
    except (TypeError, ValueError):
        return ''
    return 'R$ ' + inteiro.replace(',', '.') + ',' + centavos


def data_br(valor):
    """'1980-05-31' (ou com hora) → '31/05/1980'; '31/05/1980' fica igual; outro texto → vazio."""
    texto = str(valor or '').strip()
    m = re.match(r'^(\d{4})-(\d{2})-(\d{2})', texto)
    if m:
        return f'{m.group(3)}/{m.group(2)}/{m.group(1)}'
    return texto if re.fullmatch(r'\d{2}/\d{2}/\d{4}', texto) else ''


def cep_fmt(valor):
    digitos = re.sub(r'\D', '', str(valor or ''))
    return f'{digitos[:5]}-{digitos[5:]}' if len(digitos) == 8 else ''


def endereco(d):
    """'Rua A, 123, Apto 2 - Centro, Salvador/BA - CEP 40000-000' (só as partes preenchidas)."""
    t = lambda k: re.sub(r'\s+', ' ', str(d.get(k) or '')).strip()
    rua = ', '.join(x for x in (t('logradouro'), t('numero'), t('complemento')) if x)
    local = '/'.join(x for x in (t('cidade'), t('uf').upper()) if x)
    cep = cep_fmt(d.get('cep'))
    return ' - '.join(x for x in (rua, t('bairro'), local, 'CEP ' + cep if cep else '') if x)


def valores(pedido):
    pedido = pedido or {}
    dados = pedido.get('dados') if isinstance(pedido.get('dados'), dict) else {}
    cpf = re.sub(r'\D', '', str(pedido.get('cpf') or ''))
    if len(cpf) == 11:
        cpf = f'{cpf[:3]}.{cpf[3:6]}.{cpf[6:9]}-{cpf[9:]}'
    return {'nome': pedido.get('nome'), 'cpf': cpf, 'telefone': pedido.get('telefone'),
            'email': pedido.get('email') or dados.get('email'), 'produto': pedido.get('produto') or dados.get('produto'),
            'convenio': pedido.get('convenio'), 'valor_parcela': reais(pedido.get('valor_parcela')),
            'data_nascimento': data_br(pedido.get('data_nascimento') or dados.get('data_nascimento')),
            'endereco': pedido.get('endereco') if isinstance(pedido.get('endereco'), str) else endereco(dados),
            'cep': cep_fmt(pedido.get('cep') or dados.get('cep'))}


def aplicar_variaveis(prompt, pedido):
    """Troca {{variavel}} pelo dado do pedido (vazio se o pedido não tiver). O resto do prompt fica como está."""
    dados = valores(pedido)
    def troca(m):
        nome = m.group(1).lower()
        return str(dados.get(nome) or '') if nome in VARIAVEIS else m.group(0)
    return re.sub(r'\{\{\s*([A-Za-z_]+)\s*\}\}', troca, prompt or '')


def responder(prompt, pedido, historico, *, config=None):
    """Uma resposta da IA. Devolve {'mensagem','situacao','observacao'}; erros viram IAErro com texto para o painel."""
    return ia_provedores.gerar(config or ia_provedores.ler(), aplicar_variaveis(prompt, pedido), historico)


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

    async def coletar_sem_consumir(self, enviados):
        """Há mensagem nova do atendente? Não consome: a mensagem fica para o próximo coletar()."""
        if self.rede:
            return bool(self.novas)
        texto = await self.pagina()
        novo = texto[len(self.base):] if texto.startswith(self.base) else texto
        for enviado in enviados:
            novo = novo.replace(re.sub(r'\s+', ' ', enviado).strip(), ' ')
        return bool(novo.strip())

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


def partes(texto, limite=180):
    """Quebra a resposta da IA em até 3 mensagens, como uma pessoa no chat: pelas linhas em branco; um texto
    único e longo vira 2 mensagens, cortadas no fim de frase mais perto do meio."""
    blocos = [re.sub(r'[ \t]+', ' ', b).strip() for b in re.split(r'\n\s*\n', texto or '')]
    blocos = [b for b in blocos if b]
    if len(blocos) == 1 and len(blocos[0]) > limite:
        frases = re.split(r'(?<=[.!?])\s+', blocos[0])
        if len(frases) > 1:
            meio, acumulado = len(blocos[0]) / 2, []
            for f in frases[:-1]:
                acumulado.append((acumulado[-1] if acumulado else 0) + len(f) + 1)
            corte = min(range(len(acumulado)), key=lambda i: abs(acumulado[i] - meio)) + 1
            blocos = [' '.join(frases[:corte]), ' '.join(frases[corte:])]
    while len(blocos) > 3:
        blocos[-2:] = [blocos[-2] + '\n' + blocos[-1]]
    return blocos


def pausa_digitando(texto, primeira=True):
    """Tempo aleatório antes de enviar: leitura + digitação, sem passar de ~25 s."""
    base = random.uniform(4, 9) if primeira else random.uniform(2.5, 6)
    return min(25.0, base + len(texto) / random.uniform(28, 40))


async def enviar(chat, texto):
    campo = chat.get_by_placeholder('Digitar...', exact=True)
    await campo.fill(texto)
    await chat.locator('button.send[type="submit"]').click(timeout=10000)


# Mensagens automáticas do Digi+ (menus e avisos): nunca vão para a IA.
AUTOMATICA = re.compile(r'digite a op[cç][aã]o|op[cç][aã]o inv[aá]lida|selecione uma das op|escolha uma das op|'
                        r'para te localizar|aguarde um momento|em instantes|transferi|fila de atendimento|'
                        r'(?:atendentes|especialistas) (?:est[aã]o )?ocupad|nosso hor[aá]rio de atendimento', re.I)
MENU = re.compile(r'digite a op[cç][aã]o|op[cç][aã]o inv[aá]lida|selecione uma das op|escolha uma das op', re.I)
# Botões do caminho do robô que nunca são "o atendente".
CAMINHO = re.compile(r'^(central de cobran[cç]a|empr[ée]stimo consignado|boleto|saldo liquida[cç][aã]o|valor de parcela|'
                     r'enviar|visualizar chat|novo chat)$', re.I)


async def botoes(chat):
    """Botões visíveis do chat, na ordem da página (o menu mais novo fica no fim), com o texto."""
    lista = []
    for botao in await chat.get_by_role('button').all():
        try:
            if await botao.is_visible():
                lista.append((botao, re.sub(r'\s+', ' ', await botao.inner_text(timeout=1000) or '').strip()))
        except Exception:
            pass
    return lista


class Menu:
    """Escolhe a opção do atendente só entre os botões que surgiram depois do CPF (nunca num menu antigo)."""
    def __init__(self, chat, opcao, sistema):
        self.chat, self.opcao, self.sistema, self.visto, self.cliques = chat, re.compile(opcao, re.I), sistema, 0, 0

    async def marcar(self):
        self.visto = len(await botoes(self.chat))

    async def novos(self):
        lista = await botoes(self.chat)
        return lista, [(b, n) for b, n in lista[self.visto:] if n and n.lower() not in ('enviar',)]

    async def escolher(self):
        """True: clicou no atendente. False: há menu novo sem a opção. None: nenhum menu novo ainda."""
        await asyncio.sleep(.8)  # o menu termina de desenhar
        lista, novos = await self.novos()
        if not novos:
            return None
        nomes = [n for _, n in novos]
        alvo = next(((b, n) for b, n in reversed(novos) if self.opcao.search(n) and not CAMINHO.match(n)), None)
        if not alvo:
            self.sistema('Menu do Digi+ sem a opção do atendente. Opções: ' + ' | '.join(nomes))
            return False
        await alvo[0].click(timeout=5000)
        self.cliques += 1; self.visto = len(lista)
        self.sistema(f'Robô escolheu "{alvo[1]}" (opções: {" | ".join(nomes)}).')
        return True


async def pedir_atendente(chat, pedido, opcao, timeout, sistema=lambda texto: None):
    """O mesmo caminho do robô de saldo (nome e telefone, Central de cobrança, CPF); no lugar de Saldo ou
    Parcela, escolhe o atendente. Devolve (estado, observação, menu)."""
    from robot import start_chat, wait_menu, format_cpf, COBRANCA, CONSIGNADO
    await start_chat(chat, {'nome': pedido['nome'], 'telefone': pedido['telefone']}, timeout)
    cobranca = chat.get_by_role('button', name=COBRANCA)
    if await cobranca.is_visible():
        await cobranca.click(timeout=5000)
        sistema('Robô escolheu "Central de cobrança".')
    else:
        await chat.get_by_role('button', name=CONSIGNADO).click(timeout=5000)
        boleto = await wait_menu(chat, re.compile(r'^Boleto$', re.I), timeout)
        await boleto.click(timeout=5000)
        sistema('Robô escolheu "Empréstimo consignado" › "Boleto".')
    await chat.wait_for_function("() => /para te localizar.*cpf/i.test(document.body.innerText.replace(/\\s+/g,' '))", timeout=timeout)
    menu = Menu(chat, opcao, sistema)
    await menu.marcar()
    await enviar(chat, format_cpf(pedido['cpf']))
    sistema('CPF informado. Aguardando o menu do Digi+.')
    limite = time.monotonic() + timeout / 1000
    calmo = None  # depois do clique: sem menu novo por alguns segundos = pedido aceito
    while time.monotonic() < limite:
        texto = await chat.locator('body').inner_text(timeout=5000)
        if NAO_LOCALIZADO.search(texto):
            return 'encerrado', 'O Digi+ não localizou o documento (CPF) deste cliente.', menu
        if FIM_CHAT.search(texto):
            return 'falhou', 'O chat encerrou antes de chegar ao atendente.', menu
        escolha = await menu.escolher()
        if escolha is False:
            return 'falhou', ('O menu do Digi+ não tem a opção do atendente. Confira as opções no acompanhamento e ajuste '
                              '"Texto do botão que chama o atendente" em Administração › IA do boleto.'), menu
        if escolha:
            calmo = time.monotonic() + 8; limite = max(limite, time.monotonic() + timeout / 1000)
            if menu.cliques > 4:
                return 'falhou', 'O Digi+ repetiu o menu várias vezes sem chegar ao atendente.', menu
        elif menu.cliques and (ESPECIALISTA.search(texto) or time.monotonic() >= calmo):
            return 'atendente', None, menu
        await asyncio.sleep(.5)
    return 'falhou', ('O chat não ofereceu a opção de falar com o atendente no prazo. Ajuste o texto da opção em '
                      'Administração › IA do boleto.'), menu


class Cancelada(Exception):
    """A equipe cancelou o teste (ou a conversa já foi encerrada no banco): fecha o chat sem gravar."""


async def conversar(job, *, registrar, responder_ia=responder, timeout=60000,
                    espera_atendente=None, silencio=(6, 12), sem_resposta=1800, sinal=60,
                    cutucar=(600, 900), dormir=asyncio.sleep):
    """Uma conversa completa. registrar(situacao, mensagens, observacao) grava o andamento e o desfecho
    e devolve False quando a conversa não está mais aberta no banco (cancelada pela equipe)."""
    from playwright.async_api import async_playwright
    from chat_browser import CHROMIUM_ARGS, open_direct_chat
    from digimais_proxy import launch_options
    pedido, historico = job['pedido'], []
    if espera_atendente is None:
        espera_atendente = int(job.get('espera_atendente') or 5400)  # o atendente pode levar até 1h30
    ultimo_sinal = [time.monotonic()]

    async def gravar(situacao, observacao=None, motivo=None):
        ultimo_sinal[0] = time.monotonic()
        if situacao != 'em_andamento':
            return await registrar(situacao, historico, observacao, motivo) if motivo else await registrar(situacao, historico, observacao)
        try:
            ok = await registrar(situacao, historico, observacao)
        except Exception:
            return  # rede instável: o andamento vai no próximo sinal; a conversa continua
        if ok is False and situacao == 'em_andamento':
            raise Cancelada()

    def sistema(texto):
        historico.append({'de': 'sistema', 'texto': texto, 'em': time.time()})

    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True, args=list(CHROMIUM_ARGS), **launch_options())
        try:
            sistema('Abrindo o chat do Digi+.'); await gravar('em_andamento')
            context = await browser.new_context(locale='pt-BR')
            leitor = Leitor(None, context)
            chat = await open_direct_chat(context, timeout=timeout)
            leitor.chat = chat
            estado, observacao, menu = await pedir_atendente(chat, pedido, job['opcao_atendente'], timeout, sistema)
            if estado != 'atendente':
                return await gravar(estado, observacao)
            await asyncio.sleep(2)
            leitor.marcar_lido(); await leitor.fixar_base()
            sistema(f'Pedido de atendente enviado. Aguardando até {espera_atendente // 60} minutos.')
            await gravar('em_andamento')
            enviados, turnos, entrou = [], 0, False
            espera = time.monotonic() + espera_atendente  # o especialista pode demorar a entrar
            proximo_oi = time.monotonic() + random.uniform(*cutucar)
            pendentes = []
            quieto_por = random.uniform(*silencio)
            while True:
                novas = await leitor.coletar(enviados)
                humanas = []
                for texto in novas:
                    if MENU.search(texto) or (not entrou and AUTOMATICA.search(texto)):
                        # Menu ou aviso automático do Digi+: não é o atendente; a IA não responde.
                        sistema('Digi+ (automático): ' + texto[:300])
                        if MENU.search(texto) and await menu.escolher() is False:
                            return await gravar('falhou', 'O Digi+ voltou ao menu e não tem a opção do atendente.')
                        continue
                    humanas.append(texto)
                for texto in humanas:
                    pendentes.append(texto); entrou = True
                    historico.append({'de': 'atendente', 'texto': texto, 'em': time.time()})
                if novas:
                    await gravar('em_andamento')  # acompanhamento em tempo real
                pagina = await leitor.pagina()
                if FIM_CHAT.search(pagina) or await chat.get_by_role('button', name='Novo Chat', exact=True).count():
                    return await gravar('encerrado', 'O chat foi encerrado pelo Digi+ antes de confirmar o boleto.')
                quieto = time.monotonic() - leitor.ultima >= quieto_por
                if pendentes and quieto:
                    pendentes = []; quieto_por = random.uniform(*silencio)
                    resposta = await asyncio.to_thread(responder_ia, job['prompt'], pedido,
                                                       [h for h in historico if h['de'] != 'sistema'])
                    # Mensagens curtas, uma de cada vez, com pausa aleatória (leitura + digitação).
                    for i, parte in enumerate(partes(resposta['mensagem'])):
                        await dormir(pausa_digitando(parte, i == 0))
                        if i and await leitor.coletar_sem_consumir(enviados):
                            break  # o atendente escreveu no meio: a IA lê antes de continuar
                        await enviar(chat, parte)
                        enviados.append(parte)
                        historico.append({'de': 'ia', 'texto': parte, 'em': time.time()})
                        await gravar('em_andamento')
                    if resposta['mensagem']:
                        turnos += 1
                    if resposta['situacao'] != 'conversando':
                        await asyncio.sleep(3)
                        return await gravar(resposta['situacao'], resposta['observacao'], resposta.get('motivo'))
                    if turnos >= job.get('max_turnos', 20):
                        return await gravar('encaminhar_humano', 'Limite de mensagens da IA atingido sem confirmar o boleto.')
                    await gravar('em_andamento')
                    espera = time.monotonic() + sem_resposta
                elif not pendentes and time.monotonic() > espera:
                    return await gravar('encaminhar_humano', 'O atendente não respondeu no prazo.')
                elif not entrou and not pendentes and time.monotonic() >= proximo_oi:
                    # Fila de atendentes ocupados: um "Oi?" a cada 10-15 minutos mantém o chat aberto.
                    await enviar(chat, 'Oi?'); enviados.append('Oi?')
                    sistema('Ainda sem atendente: o robô enviou "Oi?" para manter o chat aberto.')
                    proximo_oi = time.monotonic() + random.uniform(*cutucar)
                    await gravar('em_andamento')
                elif time.monotonic() - ultimo_sinal[0] >= sinal:
                    await gravar('em_andamento')  # sinal de vida: o banco não dá a conversa como parada
                await asyncio.sleep(1)
        finally:
            await browser.close()


MAX_SIMULTANEAS = 9


async def ia_loop(request, intervalo=15, vagas=MAX_SIMULTANEAS):
    """Até 9 conversas ao mesmo tempo, cada uma com o seu Chromium. O banco (ia_boleto_proximo) decide:
    teste com caso real primeiro; depois a fila, com a IA ativa, no horário e dentro do limite de simultâneas."""
    await asyncio.gather(*(_vaga(request, n, intervalo) for n in range(vagas)))


async def _vaga(request, n, intervalo):
    await asyncio.sleep(n * intervalo / MAX_SIMULTANEAS)  # vagas defasadas: um teste novo começa em segundos
    while True:
        try:
            job = await asyncio.to_thread(request, 'rpc/ia_boleto_proximo', {})
        except Exception:
            job = None
        if not job:
            await asyncio.sleep(intervalo); continue
        conversa = job['conversa_id']
        async def registrar(situacao, mensagens, observacao=None, motivo=None, conversa=conversa):
            dados = dict(p_conversa=conversa, p_situacao=situacao, p_mensagens=mensagens[-200:], p_observacao=observacao)
            if motivo:
                dados['p_motivo'] = motivo
            return await asyncio.to_thread(request, 'rpc/ia_boleto_registrar', dados)
        tipo = 'teste' if job.get('teste') else 'conversa'
        print(f'IA BOLETO | vaga {n + 1} | pedido {job["pedido"]["id"]} | {tipo} iniciada', flush=True)
        try:
            await conversar(job, registrar=registrar)
        except Cancelada:
            print(f'IA BOLETO | vaga {n + 1} | pedido {job["pedido"]["id"]} | cancelada pela equipe', flush=True)
            continue
        except IAErro as erro:
            await _falha(registrar, str(erro))
        except Exception as erro:
            await _falha(registrar, f'Falha do robô ({type(erro).__name__}).')
        print(f'IA BOLETO | vaga {n + 1} | pedido {job["pedido"]["id"]} | {tipo} encerrada', flush=True)


async def _falha(registrar, texto):
    try:
        await registrar('falhou', [], texto)
    except Exception:
        pass
