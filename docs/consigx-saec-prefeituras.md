# ConsigX Prefeituras (saec.consigx.com.br)

Portal do ConsigX para convênios municipais. Diferente do portal do Governo da
Bahia (`govbahia.consigx.com.br`), usado hoje pelo robô em `vps/tjba.py`.

## Fluxo de login (mapeado em 08/12/2026 com o login do Robô 3)

1. `https://saec.consigx.com.br/` — aceitar cookies (`#entendi-cookies`),
   preencher `#txtLogin` e clicar `#Entrar` ("Próxima").
2. `/LoginSegundaEtapa.aspx` — preencher `#txtSenha` e clicar `#Entrar`.
3. `/LoginSelecao.aspx` — "Selecione o Convênio": grade `gvOrgao`, um botão
   `#gvOrgao_imgEntrar_N` por convênio (N = linha, começando em 0). A ordem
   pode mudar; escolher pela coluna SIGLA, não pelo índice.
4. `/Inicial/Inicial.aspx` — página inicial do convênio escolhido (cabeçalho
   mostra usuário, consignatária, convênio, tipo de acesso e correspondente).

## Convênios liberados para o login do Robô 3

| Convênio | Sigla | UF |
|---|---|---|
| PREFEITURA CAMAÇARI | BA - CAMACARI | BA |
| PREFEITURA FEIRA DE SANTANA | BA - FEIRA DE SANTANA | BA |
| PREFEITURA SALVADOR | BA - SALVADOR | BA |

Consignatária exibida: BANCO - DAYCOVAL · Tipo de acesso: CORRESPONDENTE.

## Observações

- Manutenção programada informada no portal: 11/12/2026 18:00 até 13/12/2026 23:59.
- Testado em 08/12/2026 com um CPF de Camaçari: 4 matrículas (1 ativa), margem lida corretamente.

## Consulta (igual ao Governo da Bahia)

5. Avisos do convênio abrem ao entrar (`#body_ucModalPopupAvisos1_btnConfirmarPopup`,
   "Confirmar leitura"): o robô confirma e segue.
6. `/Margem/ConsultaMargem.aspx` — CPF em `#body_cpfTextBox`, `#body_pesquisarButton`.
7. Várias matrículas: lista `#body_servidorGridView`; o robô escolhe a única **Ativa**.
8. `/Margem/ConsultaMargemDados.aspx` — dados do servidor e margens. A tabela usa
   `#body_rptMargens_headerservico_0` (empréstimo) e `_1` (cartão); no Governo é
   `rptMargens1_headerservico1_N`.

## Diferenças tratadas no robô (`vps/tjba.py`)

- Login em duas etapas (usuário → "Próxima" → senha).
- "Usuário já logado, deseja desconectar…": aqui o robô **clica** em Confirmar
  (Enter dispara o botão Entrar com a senha vazia).
- Dados coletados: margem bruta (total) e disponível de empréstimo e cartão, tipo de
  servidor (ex.: ESTATUTARIO - SAUDE - GERAL), situação, matrícula, data de
  admissão e lotação.

## Códigos no sistema

`pm_camacari`, `pm_feira_santana`, `pm_salvador` (UF BA, provedor ConsigX) —
migração `supabase/upgrade_consigx_prefeituras.sql`.
