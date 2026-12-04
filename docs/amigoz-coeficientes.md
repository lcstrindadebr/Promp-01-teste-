# Coeficientes Amigoz usados no sistema

Atualizado em 02/12/2026, a partir da versão em uso na produção (`amigoz_model_versions` id 6, salva em 16/11/2026).

## 1. Tabelas em uso (prazo de 96 parcelas)

Os quatro convênios configurados usam **os mesmos coeficientes**:

- `amigoz_23`, que é o convênio de referência
- `amigoz_33` · Polícia Militar - São Paulo
- `amigoz_26` · Governo de São Paulo - Secr. da Educação
- `amigoz_31` · SPPREV - São Paulo - SP

Produtos elegíveis: benefício e consignado. Instituição: Amigoz.

| Tabela | Taxa a.m. | CET a.m. | Multiplicador | IOF de referência (R$) |
|---|---:|---:|---:|---:|
| Tabela 3,00% | 3,00% | 3,63% | 29,99 | 139,30 |
| Tabela 3,25% | 3,25% | 3,88% | 28,02 | 130,30 |
| Tabela 3,50% | 3,50% | 4,13% | 26,26 | 122,23 |
| Tabela 3,75% | 3,75% | 4,38% | 24,67 | 114,91 |
| Tabela 3,98% | 3,98% | 4,61% | 23,36 | 108,87 |
| Tabela 4,50% | 4,50% | 5,13% | 20,82 | 97,11 |

A configuração também guarda `parcela_quitacao` e `parcela_saque` (6,55 / 133,00 … 9,37 / 131,94). **Nenhum cálculo usa esses dois campos hoje**: a simulação devolve os dois como vazios.

## 2. Como o sistema calcula (regra `limite_residual_v1`)

Entradas:

- **Base** (parcela usada na simulação). Escolhida no simulador: parcela atual, parcela atual + margem consultada, só a margem consultada, ou uma parcela total informada.
- **Quitação**: a dívida atual do cliente.

Para cada tabela:

```
limite          = arredonda(base × multiplicador, 2)
limite_restante = máximo(limite − quitação, 0)
saque_bruto     = arredonda(limite_restante × 0,70, 2)            ← libera 70% do que sobra
IOF             = arredonda(saque_bruto × IOF_referência ÷ (multiplicador × 200 × 0,70), 2)
troco           = saque_bruto − IOF
```

- O **IOF de referência** é o IOF observado numa operação de parcela R$ 200 com saque de 70%. Na prática, o IOF fica em **≈ 3,32% do saque bruto** em todas as tabelas, porque IOF_ref ÷ multiplicador ≈ 4,65.
- Quando o banco informa o IOF real da tabela, o sistema usa esse valor no lugar da estimativa.
- **Comissão** = % da tabela (cadastrado por usuário, convênio e tabela) × (quitação + troco). Só é calculada quando a proposta é pré-aprovada.

Situação de cada tabela:

| Situação | Quando |
|---|---|
| Quitação pendente | Não foi informada a dívida |
| Limite insuficiente | limite < quitação |
| Pré-aprovada sem troco | saque bruto < **R$ 315,00** ou troco ≤ 0 |
| Pré-aprovada com troco | demais casos |

### Exemplo

Parcela R$ 200,00, dívida R$ 3.000,00, Tabela 3,00% (96x):

| Etapa | Valor |
|---|---:|
| Limite = 200 × 29,99 | R$ 5.998,00 |
| Limite restante = 5.998 − 3.000 | R$ 2.998,00 |
| Saque bruto = 2.998 × 70% | R$ 2.098,60 |
| IOF = 2.098,60 × 139,30 ÷ (29,99 × 140) | R$ 69,63 |
| **Troco** | **R$ 2.028,97** |

## 3. De onde vem o multiplicador

O multiplicador é o **valor presente de 96 parcelas de R$ 1**, ou seja, quanto de limite cada R$ 1 de parcela gera. Ele reproduz a Tabela Price com duas diferenças:

1. **1º vencimento em ~45 dias** depois da liberação, e não em 30.
2. **IOF de crédito descontado**: 0,38% fixo + 0,0082% ao dia sobre cada parcela, limitado a 365 dias.

```
VP(n, i) = Σ (k = 1 … n)  1 ÷ (1 + i)^((45,5 + 30 × (k − 1)) ÷ 30)
IOF(n, i) = 0,38% × VP + Σ  VP_k × 0,0082% × mínimo(dias_k, 365)
multiplicador(n, i) ≈ VP − IOF
```

Comparação com os valores da tabela (96x):

| Taxa | Price puro (30 dias, sem IOF) | Modelo acima | Tabela Amigoz | Diferença |
|---|---:|---:|---:|---:|
| 3,00% | 31,38 | 30,02 | 29,99 | +0,10% |
| 3,25% | 29,34 | 28,04 | 28,02 | +0,08% |
| 3,50% | 27,52 | 26,28 | 26,26 | +0,06% |
| 3,75% | 25,89 | 24,70 | 24,67 | +0,10% |
| 3,98% | 24,53 | 23,38 | 23,36 | +0,09% |
| 4,50% | 21,90 | 20,83 | 20,82 | +0,04% |

> **Atenção:** esse modelo foi deduzido dos números, não informado pela Amigoz. Ele acerta o multiplicador com erro de até 0,1% nas seis tabelas, mas com dados de um único prazo não dá para separar com certeza o efeito do vencimento em ~45 dias do efeito do IOF.

## 4. Como ficaria em outra quantidade de parcelas

Para outro prazo, troque o multiplicador e o IOF de referência da tabela. **O resto da fórmula não muda**: os 70%, o saque mínimo de R$ 315 e o IOF calculado sobre o saque.

Como os valores abaixo foram obtidos:

- O multiplicador vem do modelo da seção 3, calibrado para bater exatamente com 96x.
- O IOF de referência foi ajustado pela curva do IOF: em prazos curtos, uma parte menor das parcelas chega ao teto de 365 dias.

### Multiplicador projetado

| Taxa | 48x | 60x | 72x | 84x | **96x (atual)** | 108x | 120x |
|---|---:|---:|---:|---:|---:|---:|---:|
| 3,00% | 24,18 | 26,47 | 28,07 | 29,20 | **29,99** | 30,54 | 30,93 |
| 3,25% | 23,08 | 25,09 | 26,45 | 27,39 | **28,02** | 28,45 | 28,75 |
| 3,50% | 22,06 | 23,82 | 24,98 | 25,75 | **26,26** | 26,60 | 26,82 |
| 3,75% | 21,09 | 22,63 | 23,62 | 24,26 | **24,67** | 24,93 | 25,10 |
| 3,98% | 20,27 | 21,63 | 22,49 | 23,02 | **23,36** | 23,57 | 23,70 |
| 4,50% | 18,59 | 19,63 | 20,24 | 20,61 | **20,82** | 20,95 | 21,02 |

### IOF de referência projetado (R$, operação de parcela R$ 200 com saque de 70%)

| Taxa | 48x | 60x | 72x | 84x | **96x (atual)** | 108x | 120x |
|---|---:|---:|---:|---:|---:|---:|---:|
| 3,00% | 107,50 | 120,04 | 128,80 | 134,98 | **139,30** | 142,31 | 144,45 |
| 3,25% | 102,95 | 114,08 | 121,61 | 126,81 | **130,30** | 132,68 | 134,34 |
| 3,50% | 98,70 | 108,56 | 115,06 | 119,37 | **122,23** | 124,13 | 125,37 |
| 3,75% | 94,63 | 103,36 | 108,97 | 112,59 | **114,91** | 116,39 | 117,35 |
| 3,98% | 91,18 | 98,97 | 103,89 | 106,93 | **108,87** | 110,07 | 110,82 |
| 4,50% | 84,04 | 90,14 | 93,72 | 95,88 | **97,11** | 97,87 | 98,28 |

### O mesmo exemplo em 60x e 120x

Parcela R$ 200,00, dívida R$ 3.000,00, Tabela 3,00%:

| | 60x | 96x (atual) | 120x |
|---|---:|---:|---:|
| Multiplicador | 26,47 | 29,99 | 30,93 |
| Limite | R$ 5.294,00 | R$ 5.998,00 | R$ 6.186,00 |
| Limite restante | R$ 2.294,00 | R$ 2.998,00 | R$ 3.186,00 |
| Saque bruto (70%) | R$ 1.605,80 | R$ 2.098,60 | R$ 2.230,20 |
| IOF | R$ 52,02 | R$ 69,63 | R$ 74,40 |
| **Troco** | **R$ 1.553,78** | **R$ 2.028,97** | **R$ 2.155,80** |

Leitura rápida:

- Acima de 96x o ganho é pequeno: +3% de limite em 120x.
- Abaixo de 96x o limite cai rápido: −12% em 60x e −19% em 48x.
- Quanto maior a taxa, menos o prazo importa.

> Estes números são **projeções**. Antes de usar em proposta, confirme com 1 ou 2 simulações reais da Amigoz no prazo desejado e, se preciso, ajuste o "45,5 dias" do modelo.

## 5. O que muda no sistema para aceitar outro prazo

Hoje o prazo de 96 está fixo em quatro pontos:

| Onde | O que está fixo |
|---|---|
| `amigoz_save_tables` (banco) | Só aceita configuração com `prazo = 96` |
| `amigoz_coefficient_calculate` (banco) | Devolve `prazo: 96` em cada tabela |
| `dist/amigoz-coefficients.js` (painel) | Botão "Simular em 96 parcelas", texto "96 parcelas" e `prazo:96` no envio |
| Configuração das tabelas | Um único multiplicador e um único IOF de referência por tabela |

Caminho sugerido:

1. Cada tabela passa a ter coeficientes por prazo. Por exemplo, `prazos: {"60": {multiplicador, iof_referencia}, "96": {…}}`.
2. O simulador ganha um seletor de prazo.
3. O cálculo usa o multiplicador e o IOF do prazo escolhido.
4. A tela Tabelas permite cadastrar os prazos. Eles podem ser preenchidos pela projeção acima e depois corrigidos pelos valores reais da Amigoz.
