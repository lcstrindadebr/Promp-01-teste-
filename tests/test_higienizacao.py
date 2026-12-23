import json
import sys
import tempfile
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'vps'))
import higienizacao as hig

CPF = '52998224725'
OUTRO = '11144477735'
HOJE = date(2026, 12, 14)


def pessoa(cpf, data, nome='Fulano de Tal', mae='Maria Teste', fonte='bigdata'):
    return {'cpf': cpf, 'dataInclusao': data, 'nome': nome, 'nomeMae': mae, 'fonte': fonte, 'classificacao': 'D'}


def resposta():
    # Dados fictícios no formato da API.
    return {
        'dadosPessoais': {'cpf': CPF, 'nome': 'Ana Teste Silva', 'dataNascimento': '1980-05-02 00:00:00', 'nomeMae': 'Joana Teste',
                          'sexo': 'F', 'flagObito': False, 'rg': '123', 'tituloEleitor': '999'},
        'contato': {
            'telefones': [{'completo': '71991112222', 'ddd': '71', 'numero': '991112222', 'tipoTelefone': '3', 'dataInclusao': '2025-01-10 00:00:00', 'classificacao': 'A1'},
                          {'completo': '1133334444', 'ddd': '11', 'numero': '33334444', 'tipoTelefone': '1', 'dataInclusao': '2010-01-10 00:00:00', 'classificacao': 'D'}],
            'enderecos': [{'tipoLogradouro': 'RUA', 'logradouro': 'DAS FLORES', 'numero': '10', 'bairro': 'CENTRO', 'cidade': 'SALVADOR', 'uf': 'BA',
                           'cep': '40000000', 'dataAtualizacao': '2024-03-01 10:00:00.000'},
                          {'tipoLogradouro': 'AV', 'logradouro': 'ANTIGA', 'numero': '1', 'cidade': 'SAO PAULO', 'uf': 'SP', 'cep': '01000000',
                           'dataInclusao': '2012-01-01 00:00:00.000'}],
            'emails': ['Ana@Exemplo.com', 'ana@exemplo.com', 'invalido'],
        },
        'telefonesHistorico': [
            {'telefone': '71991112222', 'tipoTelefone': '3', 'pessoas': [
                pessoa(CPF, '2025-01-10 00:00:00', fonte='bigdata'), pessoa(CPF, '2024-06-01 00:00:00', fonte='credilink'),
                pessoa('22233344405', '2019-01-01 00:00:00', nome='Pedro Teste Silva', mae='Joana Teste')]},
            {'telefone': '1133334444', 'tipoTelefone': '1', 'pessoas': [
                pessoa(CPF, '2010-01-10 00:00:00')] + [pessoa(f'3334445550{i}', '2022-01-01 00:00:00', nome=f'Estranho {i}', mae='Outra') for i in range(7)]},
            {'telefone': '71988887777', 'tipoTelefone': '3', 'pessoas': [pessoa(OUTRO, '2023-01-01 00:00:00', nome='Outro', mae='X')]},
        ],
        'vizinhos': [{'cpf': '1', 'nome': 'Vizinho'}], 'familiares': [{}, {}], 'veiculos': [{}],
    }


class NormalizarTests(unittest.TestCase):
    def test_ranking_and_lgpd(self):
        r = hig.normalizar(resposta(), CPF, HOJE)
        self.assertEqual(r['nome'], 'Ana Teste Silva')
        self.assertEqual(r['nascimento'], '1980-05-02')
        self.assertEqual((r['nome_mae'], r['nome_pai']), ('Joana Teste', None), 'Sem nome do pai na API: fica vazio')
        dados = resposta(); dados['dadosPessoais']['nomePai'] = 'José Teste'
        self.assertEqual(hig.normalizar(dados, CPF, HOJE)['nome_pai'], 'José Teste')
        nums = [t['numero'] for t in r['telefones']]
        self.assertEqual(nums[0], '71991112222')
        bom = r['telefones'][0]
        self.assertEqual(bom['selo'], 'otimo')
        self.assertEqual(bom['familiares'], 1)          # mesma mãe: familiar, não estranho
        self.assertEqual(bom['outras_pessoas'], 0)
        self.assertIn('Confirmado por 2 fontes', bom['motivos'])
        self.assertIn('DDD da cidade do endereço', bom['motivos'])
        fixo = next(t for t in r['telefones'] if t['numero'] == '1133334444')
        self.assertEqual(fixo['selo'], 'descartar')
        self.assertTrue(any('passou a usar depois' in m for m in fixo['motivos']))
        alheio = next(t for t in r['telefones'] if t['numero'] == '71988887777')
        self.assertIn(alheio['selo'], ('duvidoso', 'descartar'))
        self.assertIn('O titular não aparece no histórico do número', alheio['motivos'])
        # Só dados do titular: nenhum CPF/nome de terceiros vai para o banco.
        texto = json.dumps(r)
        for alheio_txt in ('22233344405', 'Pedro', 'Estranho', 'Vizinho', OUTRO, '123', '999'):
            self.assertNotIn(alheio_txt, texto)
        self.assertEqual(r['descartados'], {'pessoas_nos_telefones': 9, 'vizinhos': 1, 'familiares': 2, 'veiculos': 1})
        self.assertEqual(r['emails'], ['ana@exemplo.com'])
        self.assertEqual(r['enderecos'][0]['cidade'], 'SALVADOR')
        self.assertEqual(r['enderecos'][0]['logradouro'], 'RUA DAS FLORES')

    def test_other_cpf_and_empty(self):
        dados = resposta(); dados['dadosPessoais']['cpf'] = OUTRO
        with self.assertRaises(hig.HigErro):
            hig.normalizar(dados, CPF, HOJE)
        self.assertIsNone(hig.normalizar({'dadosPessoais': {}, 'contato': {}}, CPF, HOJE))

    def test_selo_bands(self):
        self.assertEqual([hig.selo(n) for n in (90, 75, 60, 40, 10)], ['otimo', 'otimo', 'bom', 'duvidoso', 'descartar'])


class ConfigTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.patch = patch.object(hig, 'ARQUIVO', Path(self.tmp.name) / 'h.json'); self.patch.start()

    def tearDown(self):
        self.patch.stop(); self.tmp.cleanup()

    def test_lean_request_only_method_and_url(self):
        pub = hig.salvar({'metodo': 'GET', 'url': 'https://api.exemplo.com/v1/pessoa/{{cpf}}'})
        self.assertTrue(pub['configurada'])
        self.assertIsNone(pub['auth'])
        m, url, cab, corpo = hig.montar(hig.ler(), CPF)
        self.assertEqual((m, url, corpo), ('GET', 'https://api.exemplo.com/v1/pessoa/' + CPF, None))
        self.assertNotIn('Authorization', cab)

    def test_secrets_masked_and_kept(self):
        hig.salvar({'metodo': 'POST', 'url': 'https://api.exemplo.com/v1/consulta', 'auth': {'tipo': 'header', 'nome': 'x-api-key', 'valor': 'segredo-1234567890'},
                    'cabecalhos': [{'nome': 'X-Origem', 'valor': 'painel'}], 'corpo': '{"documento":"{{cpf_formatado}}"}'})
        pub = hig.publico(hig.ler())
        self.assertNotIn('segredo', json.dumps(pub))
        self.assertEqual(pub['auth']['final'], '7890')
        self.assertEqual(pub['cabecalhos'], [{'nome': 'X-Origem', 'valor': 'painel'}])
        # Salvar de novo sem o segredo mantém o salvo.
        hig.salvar({'metodo': 'POST', 'url': 'https://api.exemplo.com/v1/consulta', 'auth': {'tipo': 'header', 'nome': 'x-api-key'},
                    'cabecalhos': [{'nome': 'X-Origem', 'valor': 'painel'}], 'corpo': '{"documento":"{{cpf_formatado}}"}'})
        m, url, cab, corpo = hig.montar(hig.ler(), CPF)
        self.assertEqual(cab['x-api-key'], 'segredo-1234567890')
        self.assertEqual(json.loads(corpo), {'documento': '529.982.247-25'})
        self.assertEqual(cab['Content-Type'], 'application/json')
        vista = hig.mascarar(hig.ler(), CPF)
        self.assertEqual(vista['cabecalhos']['x-api-key'], '••••7890')

    def test_bearer_and_basic(self):
        hig.salvar({'metodo': 'GET', 'url': 'https://a.exemplo.com/?cpf={{cpf}}', 'auth': {'tipo': 'bearer', 'token': 'tok-abcdefgh'}})
        self.assertEqual(hig.montar(hig.ler(), CPF)[2]['Authorization'], 'Bearer tok-abcdefgh')
        hig.salvar({'metodo': 'GET', 'url': 'https://a.exemplo.com/?cpf={{cpf}}', 'auth': {'tipo': 'basic', 'usuario': 'u', 'senha': 'p'}})
        self.assertEqual(hig.montar(hig.ler(), CPF)[2]['Authorization'], 'Basic dTpw')

    def test_interval_saved_and_default(self):
        self.assertEqual(hig.publico(None)['intervalo'], 0)
        self.assertEqual(hig.salvar({'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}'})['intervalo'], 0)
        self.assertEqual(hig.salvar({'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'intervalo': '2.5'})['intervalo'], 2.5)
        self.assertEqual(hig.ler()['intervalo'], 2.5)

    def test_loop_with_interval_one_at_a_time(self):
        hig.salvar({'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'intervalo': 3})
        pedidos, esperas, fila = [], [], [[{'id': 'a', 'cpf': CPF}], [{'id': 'b', 'cpf': OUTRO}]]

        def request(rota, corpo):
            pedidos.append((rota, corpo))
            if rota == 'rpc/higienizacao_proximo':
                if not fila:
                    raise KeyboardInterrupt
                return fila.pop(0)
            return True

        async def dormir(s):
            esperas.append(s)

        async def rodar():
            with patch.object(hig, 'consultar', return_value=('sem_dados', None, None)), patch.object(hig.asyncio, 'sleep', dormir):
                with self.assertRaises(KeyboardInterrupt):
                    await hig.loop(request)

        import asyncio
        asyncio.run(rodar())
        limites = [c['p_limite'] for r, c in pedidos if r == 'rpc/higienizacao_proximo']
        self.assertEqual(limites, [1, 1, 1])
        self.assertEqual(esperas, [3.0, 3.0])
        self.assertEqual([c['p_id'] for r, c in pedidos if r == 'rpc/higienizacao_registrar'], ['a', 'b'])

    def test_daily_limit_saved_and_counted(self):
        self.assertEqual((hig.publico(None)['limite_dia'], hig.publico(None)['uso']['usadas']), (0, 0))
        self.assertEqual(hig.salvar({'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'limite_dia': ''})['limite_dia'], 0)
        pub = hig.salvar({'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'limite_dia': '3'})
        self.assertEqual((pub['limite_dia'], pub['uso']['limite'], pub['uso']['restantes']), (3, 3, 3))
        config = hig.ler()
        self.assertEqual([hig.reservar(config) for _ in range(3)], [1, 2, 3])
        with self.assertRaises(hig.LimiteDiario):
            hig.reservar(config)
        uso = hig.publico(config)['uso']
        self.assertEqual((uso['usadas'], uso['restantes'], uso['atingido']), (3, 0, True))
        # A consulta não chama a API e volta para a fila.
        with patch.object(hig, '_destino', return_value=('api.exemplo.com', 443, '1.2.3.4', '/x')), patch.object(hig, '_Conexao') as conexao:
            situacao, resultado, erro = hig.consultar(config, CPF)
        conexao.assert_not_called()
        self.assertEqual(situacao, 'fila'); self.assertIn('3 requisições por dia', erro)
        # Virou o dia em Brasília: zera. 02:30 UTC ainda é o dia anterior em Brasília.
        from datetime import datetime, timezone
        self.assertEqual(hig.hoje_brasilia(datetime(2026, 12, 18, 2, 30, tzinfo=timezone.utc)), '2026-12-17')
        with patch.object(hig, 'hoje_brasilia', return_value='2099-01-01'):
            self.assertEqual(hig.uso_hoje(config)['usadas'], 0)
            self.assertEqual(hig.reservar(config), 1)
        # Sem limite: só conta.
        self.assertEqual(hig.reservar({'limite_dia': 0}), 1)  # o arquivo era de outro dia: recomeça

    def test_loop_pauses_at_daily_limit(self):
        hig.salvar({'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'limite_dia': 5})
        config = hig.ler()
        for _ in range(3):
            hig.reservar(config)
        pedidos, esperas = [], []

        def request(rota, corpo):
            pedidos.append((rota, corpo))
            if rota == 'rpc/higienizacao_proximo':
                return [{'id': str(i), 'cpf': CPF} for i in range(corpo['p_limite'])]
            return True

        def consultar(cfg, cpf):
            hig.reservar(cfg)
            return 'sem_dados', None, None

        async def dormir(s):
            esperas.append(s)
            if len(esperas) >= 2:
                raise KeyboardInterrupt

        async def rodar():
            with patch.object(hig, 'consultar', consultar), patch.object(hig.asyncio, 'sleep', dormir):
                with self.assertRaises(KeyboardInterrupt):
                    await hig.loop(request)

        import asyncio
        asyncio.run(rodar())
        limites = [c['p_limite'] for r, c in pedidos if r == 'rpc/higienizacao_proximo']
        self.assertEqual(limites, [2], 'Pega só o que resta do dia e depois para de pegar')
        self.assertEqual(hig.uso_hoje(config)['usadas'], 5)
        self.assertTrue(all(1 <= s <= 300 for s in esperas))

    def test_validation(self):
        casos = [
            {'metodo': 'GET', 'url': 'http://api.exemplo.com/{{cpf}}'},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/sem-cpf'},
            {'metodo': 'DELETE', 'url': 'https://api.exemplo.com/{{cpf}}'},
            {'metodo': 'POST', 'url': 'https://api.exemplo.com/', 'corpo': '{cpf: {{cpf}}'},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'cabecalhos': [{'nome': 'Host', 'valor': 'x'}]},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'cabecalhos': [{'nome': 'X-A', 'valor': 'a\r\nb'}]},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'auth': {'tipo': 'bearer'}},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'intervalo': 301},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'intervalo': -1},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'intervalo': 'x'},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'limite_dia': -5},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'limite_dia': 1.5},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'limite_dia': 'mil'},
            {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'limite_dia': 1_000_001},
        ]
        for caso in casos:
            with self.subTest(caso=caso), self.assertRaises(hig.HigErro):
                hig.validar(caso)

    def test_private_destination_refused(self):
        with patch.object(hig.socket, 'getaddrinfo', return_value=[(0, 0, 0, '', ('10.0.0.5', 443))]):
            with self.assertRaises(hig.HigErro):
                hig._destino('https://interno.exemplo.com/x')


class ConsultarTests(unittest.TestCase):
    CONFIG = {'metodo': 'GET', 'url': 'https://api.exemplo.com/{{cpf}}', 'auth': None, 'cabecalhos': [], 'corpo': None, 'timeout': 30}

    def test_status_mapping(self):
        casos = [((200, resposta()), 'concluido'), ((404, None), 'sem_dados'), ((401, None), 'erro'), ((429, None), 'fila'),
                 ((502, None), 'fila'), ((200, ['x']), 'erro'), ((200, {'dadosPessoais': {}}), 'sem_dados')]
        for retorno, esperado in casos:
            with self.subTest(retorno=retorno[0]), patch.object(hig, 'chamar', return_value=retorno):
                self.assertEqual(hig.consultar(self.CONFIG, CPF)[0], esperado)
        with patch.object(hig, 'chamar', side_effect=hig.HigErro('timeout', 503)):
            self.assertEqual(hig.consultar(self.CONFIG, CPF)[0], 'fila')
        self.assertEqual(hig.consultar(None, CPF)[0], 'erro')


if __name__ == '__main__':
    unittest.main()
