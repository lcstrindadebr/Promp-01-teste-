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
- Próximo passo: mapear a consulta de margem dentro do convênio (começando por Camaçari).
