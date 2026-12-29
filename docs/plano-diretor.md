# ApoiarCred — Plano diretor v2: plataforma modular

Versão 2.11 · 10/12/2026 (MVP de cobrança: sem assinatura, só o boleto é cobrado — Digi+ R$ 50 e Master R$ 350 —, carteiras de créditos separadas por banco, empresas cobradas escolhidas pela equipe, bônus para parceiros e compra por Pix no Asaas).
Versão 2.9 · 09/12/2026 (usuários da empresa: acesso por módulo, com o resumo do menu; o Saque só aparece com a consulta Amigoz ou um simulador).
Versão 2.8 · 09/12/2026 (menu "Solicitação de boleto"; revisão pelo usuário no Atendimento: etiqueta nos cards, aviso ao entrar e correção dos dados).
Versão 2.7 · 09/12/2026 (fase 1b concluída: convênios do Saque por promotora, endereço da ficha e do lote, Voltar fecha janelas; Integrações com todos os bancos e teste de conexão).
Versão 2.6 · 09/12/2026 (credencial Amigoz própria por promotora e aba Integrações; API e webhook separados; limite de usuários por promotora; cadastro de parceiros em etapas; histórico do Saque complementar individual; página Boleto de quitação, sem consultar o saldo antes; seções 10, 12 e 16).
Versão 2.5 · 08/12/2026 (formulários do boleto Digi+ e Master, um cliente por vez; margem liberada por estado e convênio, por promotora; consulta em lote por módulo, lote do Master com 100 por lote e por dia, AKI Capital como API ainda indisponível, endereço por página; seções 16.1 e 16.7).
Versão 2.2 · 08/12/2026 (campos do pedido de boleto Digi+ e Master, seção 3.2; estudo do boleto automático, seção 16.5).
Versão 2.1 · 08/12/2026 (revisão: liberação por promotora, navegação e o que falta — seção 16).
Versão 2.0 · 08/12/2026. Substitui o plano de CRM de novembro, que foi guardado em
[`plano-diretor-v1-crm.md`](plano-diretor-v1-crm.md). Continuam valendo dele:
- as regras de importação e de dados do cliente (seções 5 e 6);
- a orquestração da fila (seção 8);
- a migração na VPS (seção 16).

O visual segue [`diretrizes/estilo-visual.md`](diretrizes/estilo-visual.md): Swiss design, só tema claro, hierarquia e ancoragens.

---

## 1. O que muda

O sistema deixa de ser "a central de consultas da ApoiarCred" e passa a ser **uma plataforma para várias promotoras**. Cada função vira um **módulo**, e cada banco ou portal vira um **provedor** dentro do módulo.

Isso muda três coisas:

1. **O que é de um módulo fica no módulo.** "Saldo indisponível" é resultado da Consulta de saldo. "Saque disponível" é resultado do Saque complementar. Nenhum dos dois aparece nos números gerais do Início.
2. **Banco novo não é tela nova.** O Master entra como mais um provedor dentro da Consulta de saldo: mesma página, mesmos números, uma opção a mais no seletor de banco.
3. **A promotora só vê o que contratou.** O menu é montado com os módulos e bancos ativos para a empresa e para o usuário.

## 2. Conceitos

| Termo | O que é | Exemplo |
|---|---|---|
| **Promotora** | A empresa cliente da plataforma. Já existe no banco como `tenant`. | ApoiarCred, Promotora X |
| **Módulo** | Uma função do sistema, com tela, resultados e números próprios. | Consulta de saldo |
| **Provedor** | O banco ou portal que executa a função. Tem integração, credenciais, horário e limite próprios. | Digi+, Master, ConsigX, Amigoz |
| **Convênio** | O órgão do cliente, quando o provedor precisa dele. | TJBA, SEC-BA |
| **Consulta** | Um pedido para um cliente em um provedor. | CPF 123… no Digi+ |
| **Lote** | Várias consultas do mesmo módulo, vindas de uma lista. É o que hoje se chama "campanha". | "Base TJBA dezembro" |
| **Resultado** | A resposta do provedor, já traduzida para os resultados do módulo. | "Saldo indisponível" |
| **Estado comum** | Um de seis estados que todo resultado tem. É o único idioma que o Início e o CRM usam. | Positivo, Bloqueio |
| **Oportunidade** | Um cliente com chance de negócio, nascida de um resultado positivo. | Saldo de R$ 4.200 no Digi+ |

## 3. Os módulos

| Módulo | Provedores hoje | Depois | Modos |
|---|---|---|---|
| **Consulta de saldo** | Digi+ (API e robô) | Master (manual, por atendente) | Individual e em lote |
| **Solicitação de boleto** | — | Digi+, Master | Individual. Lote: pendente (pergunta 3) |
| **Consulta de margem** | ConsigX (convênios da Bahia) | outros portais e convênios | Individual e em lote |
| **Saque complementar** | Amigoz (API) · AKI Capital (só simulador por tabela, sem API) | outros | Individual e em lote |

### 3.1 Consulta de saldo
- **Entrada:** CPF. Convênio opcional, quando o provedor pede.
- **Resultados:** Cliente com saldo · Saldo indisponível · Não é cliente · Já vendeu · Inadimplência administrativa · Inadimplência jurídica · Erro · Interrompida · Revisão.
- **Números do módulo:** clientes com saldo · saldo indisponível · já vendeu · inadimplência.
- **Ações no resultado:** criar oportunidade · solicitar boleto no mesmo banco (quando o módulo de boleto estiver ativo) · refazer.
- **Exportação:** as colunas de hoje (saldo, parcela, contratos), mais a coluna Banco.
- **Digi+ continua como está:** API com o robô de reserva, individual e em lote.
- **Master é manual.** O usuário faz o pedido como em qualquer consulta, e o pedido vai para a **fila de atendimento**. Um atendente consulta no Master e lança o resultado com os mesmos resultados do módulo (saldo, parcela, "Saldo indisponível" etc.).
  - O pedido aparece como *Na fila* → *Em atendimento* → resultado, com o nome de quem atendeu e o horário.
  - **Tela em Kanban (08/12):** três colunas (Na fila · Em atendimento · Respondidos), números no topo (fila, espera mais longa, em atendimento, respondidos hoje), filtro por tipo e busca. O primeiro da fila fica em destaque como "Próximo da fila", e o tempo de espera muda de cor conforme a urgência. Assumir ou abrir um pedido abre o painel lateral com os dados e a resposta.
  - O usuário é avisado no painel quando o resultado sai. Pedidos parados há muito tempo aparecem em 01 · Exige sua atenção.
  - Pedido em lote do Master vira vários pedidos na mesma fila.

### 3.2 Solicitação de boleto
- **Entrada:** um cliente com saldo encontrado no mesmo banco. Também aceita CPF e contrato, se o provedor permitir.
- **Primeira pergunta, nos dois bancos:** o produto é **Cartão consignado** ou **Cartão benefício**? Os campos abrem depois dessa escolha.
- **Campos do pedido Digi+** (todos obrigatórios):
  - Dados do cliente: nome completo · CPF · convênio · data de nascimento · telefone.
  - Bloco **"Dados do contrato Digi+"**, com o aviso *"Devem ser iguais aos do contrato no Digi+. Confira no extrato de consignação ou no contracheque do cliente."*:
    - e-mail usado no contrato;
    - endereço completo com CEP;
    - valor da parcela do cartão.
- **Campos do pedido Master** (todos obrigatórios): nome · CPF · convênio. Além deles:
  - **Número do protocolo do 0800 Master (0800 88 10011)**, obrigatório quando a fatura do cliente está **enquadrada**. O campo só aparece nesse caso.
- **Antes do boleto Master, no resultado do saldo:** quem informa o saldo Master no Atendimento marca duas caixas: **Fatura enquadrada** (sim/não) e **Saldo credor** (sim/não). As duas aparecem no resultado do saldo e no pedido de boleto.
- **Resultados:** Solicitado · Emitido · Recusado · Vencido · Erro.
- **Números do módulo:** boletos emitidos · aguardando emissão · recusados · valor total emitido.
- **Ações:** Digi+: o boleto vai sempre para o e-mail do contrato do cliente · Master: baixar o PDF anexado pelo atendente · mover a oportunidade para "Boleto emitido".
- **Pendente:** o formato da resposta e o tempo de emissão (perguntas 2 e 3).
- **Entregue (08/12):** pedido de boleto um cliente por vez (pergunta 3 respondida: sem lote), com a escolha do produto (cartão consignado ou cartão benefício) nos dois bancos; os campos do Digi+ com o bloco "Dados do contrato Digi+"; o Master com nome, CPF e convênio e o protocolo do 0800 obrigatório quando a fatura está enquadrada; as caixas "Fatura enquadrada" e "Saldo credor" obrigatórias na resposta do saldo Master no Atendimento, que aparecem no resultado e no pedido. O banco confere todos os campos (`supabase/upgrade_boleto_campos.sql`). Falta definir os números do módulo.
- **Entregue (08/12, entrega):** pergunta 2 respondida. No Digi+, o próprio Digi+ envia o boleto ao e-mail do contrato; o atendente só responde "Enviado ao e-mail" (valor e vencimento opcionais) e a linha mostra para qual e-mail foi. No Master, o atendente anexa o PDF (1 a 5 arquivos de até 10 MB) no lugar da linha digitável; os arquivos ficam no bucket privado `boletos` do Supabase Storage e quem pediu baixa pelo botão "Baixar boleto (PDF)" (`supabase/upgrade_boleto_entrega.sql`).
- **Entregue (09/12, revisão pelo usuário):** o menu e a página passam a se chamar **Solicitação de boleto**. No Atendimento, o atendente pode **Pedir revisão** de um pedido aberto, com o motivo (endereço incorreto, dados do contrato, telefone, dados do cliente, falta o protocolo do 0800, documento, outro) e o que o usuário precisa fazer; o pedido fica com ele. Os cards ganham a etiqueta "Aguardando o usuário · motivo" ou "Usuário respondeu", e o número "Em atendimento" conta os dois. O usuário recebe um aviso que desce no topo ao entrar (some em 9 s), vê o número no menu e a seção "Precisam da sua ação", e pode alterar qualquer dado da proposta, menos o CPF (os campos do motivo vêm primeiro), ou só escrever uma resposta. O banco aceita só os campos do formulário e confere CEP, UF, e-mail, telefone e valor (`supabase/upgrade_atendimento_revisao.sql`).
- **Entregue (11/12, Atendimento em Kanban):** os cards abertos podem ser arrastados entre as colunas. De "Na fila" para "Em atendimento" o atendente assume o pedido; de "Em atendimento" para "Na fila" o pedido volta para a fila sem atendente (também pelo botão **Devolver à fila** no detalhe); arrastado para "Respondidos", abre o formulário de resposta. Respondidos não saem da coluna. Não devolve enquanto a IA do boleto conversa no pedido (`supabase/upgrade_atendimento_devolver.sql`).
- **Entregue (14/12, Respondidos voltam para a fila):** no Atendimento, um pedido respondido pode ser arrastado de "Respondidos" para "Na fila" (ou pelo botão "Voltar para a fila" no detalhe) para tentar a consulta de novo. Volta sem atendente; a nova resposta substitui a anterior; a cobrança do boleto se reconcilia sozinha (`upgrade_atendimento_reabrir.sql`).
- **Entregue (14/12, Higienização de dados):** novo módulo. Informa um CPF (ou um lote de até 10.000 por planilha, lista colada ou clientes do CRM) e recebe os telefones com nota de 0 a 100 e selo (Ótimo, Bom, Duvidoso, Descartar) com os motivos, além de endereços e e-mails. Só ficam os dados do titular (LGPD): pessoas ligadas aos telefones, vizinhos, familiares e veículos são descartados na VPS e aparecem só como contagem. O melhor telefone Ótimo ou Bom vai sozinho para a ficha do cliente no CRM (e daí para a IA do boleto). A ApoiarCred configura a API na VPS (Administração › Higienização: método e endereço com `{{cpf}}`; autorização, cabeçalhos e corpo opcionais; segredos mascarados) e o preço em Cobrança; carteira própria com compra por Pix, bônus e extrato. Cobra só quando há resultado; CPF já consultado no prazo de guarda (90 dias) é reaproveitado sem custo; o lote mostra o custo antes de enviar e pode ser pausado (`supabase/upgrade_higienizacao.sql`, `vps/higienizacao.py`).
- **Entregue (14/12, dados adicionais do cliente):** no detalhe do pedido (saldo ou boleto, aberto), o botão **Acrescentar dados do cliente**, ao lado de "Assumir pedido" (em atendimento, no bloco "Dados adicionais"), abre os campos nome da mãe, nome do pai, segundo e-mail, segundo telefone, segundo endereço e outras informações, para o que o banco pedir além do padrão. Os dados aparecem no detalhe e entram na IA do boleto pelas variáveis {{nome_mae}}, {{nome_pai}}, {{email_2}}, {{telefone_2}}, {{endereco_2}} e {{informacoes_adicionais}}, inclusive com a conversa em andamento (`supabase/upgrade_atendimento_adicionais.sql`).

### 3.3 Consulta de margem
- **Entrada:** CPF e convênio.
- **Resultados:** Margem disponível · Sem margem · Não localizado · Erro · Revisão.
- **Números do módulo:** com margem · margem bruta somada · sem margem · não localizados.
- **Ações:** criar oportunidade · ver o histórico de margens do cliente.
- **Vai para dentro do módulo:** o histórico ConsigX e o horário de funcionamento do portal.
- **Robô por login (08/12):** a promotora contrata **robôs**. Cada robô é direcionado a uma consignatária (por enquanto só a ConsigX), com o login e a senha da promotora e os convênios que esse login consulta. Um mesmo usuário do ConsigX pode atender vários convênios do mesmo estado (ex.: Governo da Bahia, TJBA, Embasa, SAEB, Suprev), e outro usuário atende outros (ex.: prefeituras). O admin define quantos robôs a promotora tem (Administração › Promotora, 0 a 20). A promotora configura cada robô em **Configurações › Meus robôs**: 1. consignatária, 2. login e senha, 3. estado e convênios. Cada robô roda uma consulta por vez; convênio sem robô espera na fila e o painel avisa. O acesso antigo virou o Robô 1 ("Login principal") (`supabase/upgrade_consigx_logins.sql`, `upgrade_consigx_logins_uf.sql`). Prefeituras entram quando o robô passar a atendê-las; quando houver outra consignatária, o banco ganha o campo da consignatária do robô.
- **Configurações (08/12):** menu da página em grupos: **Módulos** (Meus robôs, Tabelas dos simuladores), **Empresa** (Integrações e API) e **Conta** (Minha conta). Cada seção abre com categoria, título e uma frase do que se faz ali.

### 3.4 Saque complementar
- **Entrada:** CPF. Convênio quando necessário.
- **Resultados:** Saque disponível · Sem saque · Não encontrado · Erro.
- **Números do módulo:** com saque disponível · valor liberado somado · sem saque.
- **Ferramentas do módulo:** o simulador e as tabelas por banco e convênio. Comissão saiu do sistema (decisão de 08/12).
- **Dois tipos de provedor:** *API* (Amigoz: consulta de verdade, exige credenciais da promotora) e *simulador por tabela* (AKI Capital: só calcula com as tabelas cadastradas, não tem integração nem credencial). O tipo aparece no módulo e define o que a promotora precisa configurar.
- **Ações:** simular · criar oportunidade com a simulação escolhida.
- **Exportação:** continua saindo com a simulação.

## 4. Os seis estados comuns

Cada resultado pertence a um módulo e se encaixa em **um** estado comum. Os nomes detalhados aparecem só na página do módulo e na ficha do cliente. O Início, a busca e o CRM usam apenas o estado comum.

| Estado comum | Cor | Significa | Saldo | Boleto | Margem | Saque |
|---|---|---|---|---|---|---|
| **Fila** | cinza | Ainda não começou | Na fila | Na fila | Na fila | Na fila |
| **Andamento** | azul-escuro | Sendo feito agora | Consultando | Solicitado | Consultando | Consultando |
| **Positivo** | verde | Gerou negócio | Cliente com saldo | Emitido | Margem disponível | Saque disponível |
| **Neutro** | cinza | Respondeu, sem negócio | Saldo indisponível, Não é cliente, Já vendeu | Vencido | Sem margem, Não localizado | Sem saque, Não encontrado |
| **Atenção** | âmbar | Alguém precisa agir | Erro, Interrompida, Revisão | Erro | Erro, Revisão | Erro |
| **Bloqueio** | vermelho | Não pode vender | Inadimplência adm./jurídica | Recusado | — | — |

Regras:
- Cor nunca vem sozinha: sempre com ícone e texto (ancoragem A4).
- O dicionário de status (`dist/status.js`) passa a ser **por módulo**. A mesma palavra pode existir em dois módulos sem conflito.
- Um resultado novo de um provedor só entra no sistema depois de ser ligado a um resultado do módulo. Se chegar uma resposta desconhecida, ela vira "Revisão" (atenção), nunca some.

## 5. Como os módulos se ligam

```
Consulta de saldo ──positivo──▶ Oportunidade ──▶ Solicitação de boleto (mesmo banco) ──emitido──▶ Negociação
Consulta de margem ─positivo──▶ Oportunidade ──▶ Negociação
Saque complementar ─positivo──▶ Simulação ──▶ Oportunidade ──▶ Negociação
```

- A **oportunidade** guarda de onde veio: módulo, banco, resultado e valor.
- A **ficha do cliente** junta tudo: o último resultado de cada módulo e uma linha do tempo com todas as consultas, boletos e mudanças de etapa.
- Uma **importação de base** pode disparar vários módulos de uma vez. Ela cria um lote por módulo, todos ligados à mesma importação.

## 6. Mapa de páginas

### 6.1 Menu novo

```
APOIARCRED (logo)
  Início
COMERCIAL
  Clientes
  Oportunidades
  Importações
MÓDULOS                    ← só os contratados e liberados para o usuário
  Consulta de saldo
  Solicitação de boleto
  Consulta de margem
  Saque complementar
SISTEMA
  Configurações
  Administração            ← só equipe ApoiarCred
```

### 6.2 De onde vem cada coisa

| Hoje | Depois |
|---|---|
| Início | **Início** novo (seção 8) |
| Clientes | **Clientes**, com resultados por módulo na lista |
| Oportunidades | **Oportunidades**, com a origem (módulo e banco) em cada cartão |
| Consulta individual (seletor de serviço) | Desaparece. Cada módulo tem o seu botão **Nova consulta** |
| Campanhas (todas misturadas) | **Lotes** dentro de cada módulo. A criação a partir de base vai para **Importações** |
| Painel Amigoz e Simuladores | **Saque complementar** › Simulador / Tabelas |
| Histórico ConsigX, Horários ConsigX | **Consulta de margem** › Histórico / Horários |
| Configurações › Operação, Tabelas | Viram configuração do módulo correspondente |
| Configurações › Integrações | **Configurações › Integrações** (API e webhooks) |
| Configurações › Conta, Usuários da empresa | **Configurações › Empresa e usuários** |
| Acessos ConsigX, escolha API/robô do Digi+ | **Configurações › Bancos e acessos**: um bloco por provedor |
| Robôs e monitoramento, Log da API Digi+, Parceiros, API Amigoz, MinIO | **Administração** (só ApoiarCred) |

Endereços antigos continuam funcionando e levam à página nova (por exemplo, `#campaigns` abre os lotes do módulo da campanha).

## 7. Página de módulo (modelo único)

Todos os módulos usam o **mesmo modelo de página**. O que muda vem da configuração do módulo: resultados, números, colunas, formulário e ações. Isso garante que quem aprendeu um módulo já sabe usar os outros.

```
Módulos / Consulta de saldo                                   (onde estou)
[ícone] Consulta de saldo           [Todos | Digi+ | Master]   [Novo lote] [Nova consulta]
Saldo devedor e parcela dos contratos do cliente.

━━ 01  Exige sua atenção ── só do módulo: erros, revisões, interrompidas, banco fora do ar
━━ 02  Números do módulo ── até 4: os do módulo (ex.: com saldo, indisponível, já vendeu, inadimplência)
━━ 03  Lotes ─────────────── em andamento no topo (barra, previsão, pausar); depois os concluídos
━━ 04  Resultados recentes ─ Cliente (CPF mascarado) · Banco · Resultado · Data · Ação
       [Abas extras quando o módulo tem ferramentas: Simulador · Tabelas · Histórico · Horários]
```

Regras do modelo:
- **Seletor de banco** no cabeçalho filtra a página inteira. "Todos" soma os bancos. Com um banco só, o seletor some.
- **Nova consulta** (único botão verde) abre um painel lateral com CPF e os bancos do módulo marcados. Quando há mais de um banco, os resultados aparecem **lado a lado**, um cartão por banco.
- **Novo lote** abre o mesmo assistente de Importações, já com o módulo escolhido.
- **Detalhe do lote:** a tela de campanha de hoje (seções 02 a 04 já no novo design), com a coluna Banco.
- **Banco fora do horário ou sem acesso:** aparece em 01, com o que fazer ("Cadastre o acesso em Configurações › Bancos e acessos").

## 8. Início novo

O Início responde a uma pergunta: **"o que está acontecendo na minha empresa agora?"** Os detalhes de cada módulo ficam na página dele.

| Seção | Conteúdo | O que sai dele |
|---|---|---|
| **01 Exige sua atenção** | Soma do estado *atenção* de todos os módulos, um cartão por tipo (erros, revisões, banco sem acesso). Cada cartão leva ao módulo certo. | — |
| **02 Sua carteira** | Números do CRM: clientes na base · oportunidades abertas · novas nos últimos 7 dias · negócios ganhos. | Números de operação de um módulo ("Saldo indisponível", "Inadimplência") vão para os módulos |
| **03 Em andamento** | Lotes rodando em qualquer módulo, com barra e previsão. | — |
| **04 Desempenho** | Gráficos: consultas terminadas por dia (14 dias) pelos estados comuns, e funil de oportunidades por etapa. Fonte: `painel_inicio`. | A lista "Precisam de atenção" (repetia o 01) |

O botão verde do Início passa a ser **Nova consulta**, com escolha do módulo. Quando só há um módulo, vai direto para ele.

## 9. CRM (Comercial)

### 9.1 Clientes
- **Lista:** Cliente + CPF mascarado (primeira coluna) · convênios · uma etiqueta por módulo com o último estado comum · responsável · etapa do funil.
- **Filtros:** por módulo e estado ("Saldo: positivo"), banco, convênio, responsável, etapa, data do último resultado.
- **Ação em massa:** rodar um módulo para os selecionados (cria um lote), exportar, mudar responsável ou etapa.

### 9.2 Ficha do cliente
- **Cabeçalho:** nome, CPF, contatos, convênios, responsável, etapa.
- **01 Resumo por módulo:** um cartão por módulo ativo com o último resultado, o banco, a data e a ação principal (ex.: "Solicitar boleto").
- **02 Oportunidades** do cliente.
- **03 Linha do tempo:** consultas, boletos, simulações, mudanças de etapa, importações.
- **04 Dados cadastrais e vínculos:** regras da v1 (seção 6).

### 9.3 Oportunidades
- O funil continua.
- Cada cartão mostra a origem (ícone do módulo + banco) e o valor.
- O filtro por módulo de origem é novo.
- Etapas sugeridas para saldo: Nova → Em contato → Boleto solicitado → Boleto emitido → Pago/Fechada. Cada promotora pode editar as etapas (permissão `funil.configurar`, já existente).

### 9.4 Importações
O assistente da v1 com um passo a mais:
1. Arquivo e modelo
2. Convênio
3. **Quais módulos rodar** (só os contratados; para cada um, os bancos)
4. Prévia e confirmação

Cria um lote por módulo, todos ligados à importação. A lista de importações mostra o andamento somado.

### 9.5 Quem vê o quê
Isso já existe no banco: a permissão `dados.ver_empresa` define se o usuário vê os clientes, consultas e lotes de todos os colegas ou só os dele.

Proposta padrão, que a promotora pode ajustar:
- Administrador e Gestor veem a empresa toda.
- Operador vê só o que é dele.

A confirmação final está na pergunta 6.

## 10. Configurações e Administração

**Configurações** (cada promotora, conforme permissão):

| Aba | Conteúdo |
|---|---|
| Empresa e usuários | Dados da empresa, usuários, papéis, exceções e auditoria. Usa as tabelas que já existem. |
| Integrações (bancos e acessos) | Um bloco por provedor contratado: modo (API/robô), credenciais da promotora, teste de acesso, status. Senha em branco preserva a atual. Só o administrador da promotora. |
| Módulos | Por módulo: regras e tabelas (ex.: tabelas por banco e convênio do Saque complementar). |
| API e webhook | Tokens da API do próprio sistema e webhooks (antiga aba Integrações). |

**Administração** (só ApoiarCred):
- promotoras e o que cada uma contratou (módulos, bancos, modos, cota, teste);
- robôs e monitoramento;
- logs das APIs;
- armazenamento;
- catálogo de módulos e provedores.

**Quem liga os módulos:** hoje a ApoiarCred libera, e o administrador da promotora distribui aos usuários pelos papéis. Isso já funciona assim (`tenant_grants` → papéis → exceções). A contratação pela própria promotora fica para a fase de Comercialização (pergunta 5).

## 11. Modelo técnico

### 11.1 Banco de dados (aditivo, sem quebrar nada)

| Novo | Para quê |
|---|---|
| `modulos` | id, nome, descrição, ícone, ordem, ativo |
| `provedores` | id, módulo, nome, tipo (api/robô), ativo, horário, limite por minuto |
| `modulo_resultados` | módulo, código, rótulo, tom, ícone, **estado comum**, significado |
| `provedor_resultados` | provedor, resposta original → código do módulo |
| `provedor_acessos` | promotora, provedor, slot, credencial no cofre (nunca em texto aberto), status do último teste |
| `execucoes` | Tabela genérica para os **novos** provedores e módulos (Master, boleto): promotora, módulo, provedor, lote, cliente, CPF, status, estado comum, resposta bruta, detalhes |
| visão `resultados` | Leitura única sobre `consulta_jobs`, `tjba_jobs`, `amigoz_jobs` e `execucoes`, já com módulo, provedor e estado comum |
| `painel_resumo` v2 | Devolve contagens por módulo **e** por estado comum, para o Início e para as páginas de módulo |

Permissões:
- As chaves atuais (`consulta.digimais.individual` etc.) **continuam**. Elas ganham as colunas módulo e provedor.
- Chaves novas: `consulta.master.individual|campanha` e `boleto.digimais.solicitar|lote`, `boleto.master.solicitar|lote`.

As tabelas antigas não são migradas. Elas continuam recebendo os resultados de Digi+, ConsigX e Amigoz e são lidas pela visão. Só os provedores novos escrevem em `execucoes`.

### 11.2 Painel
- `my_access` passa a devolver `modulos: [{id, nome, icone, provedores:[...], modos}]`. Hoje devolve só `services`; esse campo fica até o fim da fase 4.
- `dist/modules.js` (novo) guarda o registro dos módulos. Ele monta o menu, os ícones, o dicionário de resultados por módulo e os estados comuns.
- `dist/module-page.js` (novo) é o modelo único da seção 7.
- Um adaptador por módulo define formulário, colunas, ações e abas extras:
  - `mod-saldo.js`
  - `mod-margem.js`
  - `mod-saque.js`
  - `mod-boleto.js`
  
  O código atual de Digi+, ConsigX e Amigoz é reaproveitado dentro deles.
- Testes jsdom por módulo e capturas visuais (`tests/visual/snapshots.cjs`) de cada página nova.

### 11.3 Robôs e APIs (VPS)
Todo provedor segue o mesmo contrato:
1. pega a próxima tarefa da fila;
2. executa;
3. grava a resposta bruta;
4. traduz para o código do módulo;
5. libera.

No Master, quem executa é uma pessoa: a tela **Fila de atendimento** (permissão nova `atendimento.master`) pega o próximo pedido, mostra os dados do cliente e grava o resultado pela mesma tradução. Os workers de hoje ganham só a tradução, sem mudar o fluxo.

### 11.4 Compatibilidade
- A API externa e os webhooks mantêm os ids de serviço atuais (`digimais_saldo_parcela`, `tjba_margem`). Os módulos são um campo a mais na resposta.
- Exportações mantêm as colunas atuais e ganham "Banco" no fim.
- Migrações SQL ficam aditivas e com versão. Nada é removido antes do fim da fase 4.

## 12. Fases

Cada fase vai para produção sozinha. Depois de cada uma: `sudo bash /opt/apoiarcred-src/atualizar.sh` na VPS e Ctrl+F5.
A lista detalhada do que falta, em ordem, está na seção 16.

| Fase | Situação | O que falta |
|---|---|---|
| **1 · Fundação** | ✅ entregue | — |
| **1b · Liberação por promotora, ficha e navegação** (nova, 08/12) | ✅ entregue (09/12) | — |
| **2 · Página de módulo** (modelo único, visão `resultados`, `painel_resumo` v2) | ⏳ parcial: saldo com "Solicitar saldo" e lista única Digi+/Master | Modelo único da seção 7, números e lotes por módulo |
| **3 · Master no saldo (manual)** | ✅ entregue | Pergunta 1: quem atende e em quanto tempo |
| **4 · Início novo** | ⏳ quase: seções 01–04 no ar | 01 e 03 somarem todos os módulos e os pedidos Master |
| **5 · Margem e Saque complementar** | ⏳ parcial: banco no Saque, tabelas por convênio, histórico das consultas individuais de saque e margem Amigoz (09/12) | Simulador, Histórico e Horários dentro dos módulos; Campanhas antiga vira atalho |
| **6 · CRM** | ⏳ | Seção 16.3 |
| **7 · Configurações e Administração** | ⏳ quase: Integrações com um bloco por banco contratado e teste de conexão, API e webhook separados, limite de usuários e cadastro de parceiros em etapas (09/12) | Empresa e usuários numa aba só; catálogo de módulos e provedores na Administração |
| **8 · Solicitação de boleto** | ⏳ partes 1, 2 e 3 entregues (pedido manual Digi+ e Master; formulários da seção 3.2 e caixas do saldo Master; página Boleto de quitação com pedido direto, 09/12) | Parte 4 (10/12): boleto Digi+ pela IA, entregue e desligado até a equipe escrever o prompt e configurar a chave. Falta validar com um CPF autorizado (seção 16.5) |
| **9 · Comercialização** | 🟡 MVP | MVP de cobrança do boleto entregue (16.8); assinatura e módulos depois. Perguntas 5 e 7 |

## 13. Riscos e cuidados

- **Duas telas para a mesma coisa durante a transição.** Até a fase 4, a tela antiga e a nova convivem. Cada fase deixa um link "usar a versão nova" e remove o caminho antigo assim que a nova cobre tudo.
- **Números diferentes entre telas.** O Início e os módulos leem da mesma fonte (`painel_resumo` v2). Há um teste que compara as somas.
- **Resposta nova de banco sem tradução.** Vira "Revisão" e aparece em 01 do módulo, nunca some.
- **Credenciais entre promotoras.** Acesso por provedor sempre preso à promotora, no cofre, com teste de isolamento na fase 6.
- **Desempenho da visão unificada.** Índices por promotora, módulo e data. O Início continua lendo o resumo, não a visão inteira.

## 14. Perguntas pendentes

| # | Pergunta | Trava |
|---|---|---|
| 1 | ~~Master: robô ou API?~~ Respondida: **manual**, por atendente. Falta: quem atende (equipe ApoiarCred ou cada promotora) e em quanto tempo | Fase 3 |
| 2 | Boleto: o que volta (PDF, linha digitável, valor, validade)? Na hora ou depois? **Respondida (08/12):** Digi+ envia ao e-mail do cliente; Master, PDF anexado. | Fase 8 |
| 3 | Boleto em lote ou só um cliente por vez? **Respondida (08/12): um cliente por vez.** | Fase 8 |
| 4 | Marca: as promotoras usam ApoiarCred ou a própria? **Respondida (10/12):** ApoiarCred por padrão; a promotora que quiser pode usar a própria marca (logo e nome no painel). | Fase 9 |
| 5 | A promotora contrata módulos sozinha pelo sistema, ou sempre via ApoiarCred? | Fase 9 |
| 6 | Confirmar a visibilidade padrão do CRM (seção 9.5) | Fase 5 |
| 7 | Cobrança: por consulta, por módulo ou mensalidade? | Fase 9 |

## 15. Testes de aceite

- Usuário sem um módulo não vê o módulo no menu, no Início, nos filtros nem na API.
- Promotora A não vê clientes, lotes, acessos nem números da promotora B.
- O total do Início (estado *positivo*) é igual à soma dos números positivos de cada módulo.
- Uma resposta desconhecida de qualquer banco vira "Revisão".
- Um lote pausado, retomado e refeito mantém os resultados certos por banco.
- Exportação e API antigas continuam iguais, com a coluna/campo novo no fim.
- Cada página nova: uma só ação verde, seções numeradas, CPF mascarado na primeira coluna, estados vazios no lugar do conteúdo, legível a 360px.

## 16. O que falta (revisão de 08/12/2026)

Ordem combinada: primeiro a **ficha do cliente e a liberação por promotora**, junto com a **navegação**, porque são erros que a promotora vê hoje. Depois o modelo único de módulo.

### 16.1 Fase 1b · Liberação por promotora, ficha e navegação

**a) Saque complementar só para quem contratou**
- O item **Saque complementar** aparece no menu só se o módulo estiver liberado para a promotora **e** para o usuário (`tenant_grants` → papéis → exceções).
- Dentro do módulo, cada banco aparece só se estiver liberado para a promotora:
  - **Amigoz (API):** liberado e com credenciais da API cadastradas **naquela promotora** e com o último teste de conexão aprovado. Hoje a credencial é uma só para o sistema inteiro; passa a ser por promotora (cofre, seção 11.1 `provedor_acessos`).
  - **AKI Capital (API):** não é simulador. É a consulta pela API da AKI Capital, que a ApoiarCred ainda não tem. Até lá aparece no módulo como "Consulta pela API · API ainda não configurada", sem poder ser escolhida, e o simulador por tabela da AKI fica desligado. Quando a API existir, segue a mesma regra do Amigoz (liberada e com credencial testada na promotora).
- Sem nenhum banco pronto, o módulo mostra o que falta ("Cadastre a API Amigoz em Configurações › Bancos e acessos") em vez de botões que falham.
- O banco recusa no servidor simulação e consulta de provedor não liberado para a promotora (não basta esconder o botão).

**b) Ficha do cliente**
- Os botões **Simular Amigoz** / **Simular AKI Capital** aparecem só quando: o Saque complementar está liberado para o usuário, o banco está liberado e pronto para a promotora (regra acima) e o cliente tem um convênio atendido por aquele banco.
- Sem nenhum simulador possível, a seção de simulação não aparece.
- Mesmo critério na coluna Ação das consultas individuais e das campanhas.

**c) Consulta de margem por estado e convênio**
- O administrador libera, **por promotora**, os **estados** e, dentro de cada estado, os **convênios** da Consulta de margem (ex.: BA › TJBA, SAEB).
- O seletor de Estado e Convênio mostra só o que foi liberado; um estado sem convênio liberado não aparece.
- Lotes, consulta individual e API externa recusam convênio não liberado, com mensagem clara.
- A mesma liberação por convênio vale para os simuladores do Saque complementar (já existe por banco; passa a ser também por promotora).
- Tela: **Administração › Promotoras › [promotora] › Módulos**, com bancos, estados e convênios marcados.
- **Entregue (08/12):** tabela `tenant_margem_convenios` e bloco **Consulta de margem** em Administração › Parceiros, com os convênios agrupados por estado (marcar o estado marca todos). O seletor da margem, a importação de lote e a ficha mostram só os liberados; sem nenhum, a promotora vê o aviso no lugar do formulário. O banco recusa, em qualquer caminho (individual, lote ou API externa), a criação de consulta de margem em convênio não liberado. As promotoras atuais ficaram com todos os convênios dos bancos que já consultavam; as novas começam sem nenhum. A liberação por convênio dos simuladores do Saque foi entregue em 09/12 (abaixo).
- **Entregue (09/12):** tabela `tenant_saque_convenios` e bloco **Saque complementar: convênios** na etapa 3 do cadastro do parceiro. O botão Simular, as tabelas e os convênios do simulador aparecem só nos convênios liberados; o banco recusa a simulação nos outros (`simulador_liberado`). As promotoras atuais ficaram com todos os convênios dos simuladores que já tinham; as novas começam sem nenhum.

**d) Navegação entre páginas**
- Pedido da operação (08/12): cada página com o seu endereço na barra do navegador, em vez de um endereço único para o sistema inteiro; recarregar continua na mesma página, sem pedir login de novo (com "Manter conectado").
- Problema de hoje: o painel não tem endereço por página. A função `navigate` é embrulhada por 12 arquivos e não grava histórico, então o botão Voltar do navegador sai do painel ou leva à página errada, recarregar volta ao Início, e algumas trocas de página "voltam sozinhas" para a anterior.
- Solução: um roteador único (`dist/router.js`).
  - Cada página tem endereço: `#/inicio`, `#/clientes`, `#/clientes/<id>` (ficha), `#/oportunidades`, `#/modulos/saldo`, `#/modulos/saldo/lotes/<id>`, `#/modulos/margem`, `#/modulos/saque`, `#/configuracoes/<aba>`, `#/atendimento`, `#/administracao`.
  - Voltar e Avançar do navegador funcionam; recarregar mantém a página; um link copiado abre a mesma página.
  - Os 12 embrulhos de `navigate` viram ganchos registrados no roteador (`onEnter`/`onLeave` por página), executados uma vez e em ordem.
  - Ficha, simulador e outras janelas fecham com Voltar e com Esc.
  - Endereços antigos (`#campaigns` etc.) redirecionam para os novos.
- Teste: um roteiro em jsdom e um em Playwright que navega por todas as páginas, usa Voltar/Avançar e recarrega, conferindo a página certa a cada passo.
- **Entregue (08/12), primeira etapa:** `dist/router.js` dá endereço a cada página (`#/inicio`, `#/clientes`, `#/oportunidades`, `#/atendimento`, `#/modulos/<módulo>`, `#/modulos/<módulo>/lotes`, `#/consultas`, `#/lotes`, `#/configuracoes/<aba>`, `#/administracao/<aba>`), com o título da aba do navegador. Recarregar restaura a sessão salva e volta à mesma página. Voltar e Avançar funcionam, e um endereço sem permissão cai no Início. Os embrulhos de `navigate` continuam (funcionam; trocá-los por ganchos é limpeza, sem efeito para quem usa).
- **Entregue (09/12), segunda etapa:** a ficha do cliente tem endereço (`#/clientes/<id>`) e o lote aberto também (`#/modulos/<módulo>/lotes/<id>`); recarregar ou abrir um link copiado reabre a ficha ou o lote. Ficha, simulador e as outras janelas fecham com o Voltar do navegador (ficando na mesma página) e com Esc.

**Pronto quando:** uma promotora sem Saque complementar não vê o módulo nem os botões de simular; com Amigoz liberado mas sem API configurada, vê o aviso de configuração e nenhum botão de simular Amigoz; a margem mostra só os estados e convênios liberados; Voltar/Avançar/recarregar funcionam em todas as páginas.

### 16.7 Consulta em lote por módulo (pedido de 08/12)
- "Campanhas" passa a se chamar **Consulta em lote** e fica dentro de cada módulo: o módulo lista e cria só os lotes dele.
  - **Consulta de saldo:** lote **Digi+** (automático) ou **Master** (atendente).
  - **Consulta de margem:** lote ConsigX ou Amigoz (margem).
  - **Saque complementar:** lote Amigoz (saque).
- **Lote do Master:** planilha com nome, CPF, convênio e valor da parcela (telefone opcional). Cada cliente vira um pedido ao atendente.
  - Até **100 clientes por lote** e **100 pedidos ao Master por dia** na promotora, somando lote e individual (horário de Brasília).
  - O banco recusa acima do limite (`pedido_lote_master`), com a linha do problema; o painel confere antes de enviar.
  - O lote tem tela própria: andamento, resultado de cada cliente (saldo encontrado, sem saldo, não foi possível consultar) e exportação.
  - Os pedidos do lote não entram na lista da consulta individual.
- Vindo do Início (sem módulo escolhido), a lista mostra todos os lotes.

### 16.2 Fase 2 · Página de módulo
- Modelo único da seção 7 para saldo, margem e saque: seletor de banco, 01 atenção, 02 números do módulo, 03 lotes, 04 resultados.
- Visão `resultados` e `painel_resumo` v2 (números por módulo e por estado comum).
- Dicionário de status por módulo e os seis estados comuns na tela.

### 16.3 Fase 6 · CRM
- Clientes com etiqueta por módulo e filtros por módulo/estado/banco/convênio.
- Ficha com resumo por módulo e linha do tempo (consultas, pedidos Master, boletos, simulações, etapas).
- Origem (módulo + banco) nas oportunidades.
- Página **Importações** com o passo "quais módulos rodar".

### 16.4 Fase 7 · Configurações e Administração
- **Entregue (09/12), Bancos e acessos:** Configurações › Integrações mostra um bloco por banco contratado, com o modo (API, robô ou atendimento) e a situação: Digi+ e Master pelo acesso da ApoiarCred; ConsigX com os robôs contratados e os logins cadastrados (atalho para Meus robôs); Amigoz com a credencial própria ou a da ApoiarCred e o botão **Testar conexão** (sem pedir a senha; um teste que falha fica registrado e tira a API do ar até passar); AKI "Em breve". Os bancos não contratados aparecem numa linha no fim.
- **Entregue (09/12):**
  - Configurações › **Integrações** (só o administrador da promotora): credencial Amigoz própria, testada antes de gravar; AKI "Em breve". A antiga aba virou **API e webhook**.
  - A credencial vale por promotora em todas as consultas Amigoz (individual, lote e Simular). Promotora marcada como "credencial própria" e ainda sem credencial: as consultas esperam, com o aviso na fila.
  - **Limite de usuários por promotora** (`tenants.max_usuarios`), definido no cadastro do parceiro. O banco recusa criar ou reativar usuário acima do limite; quem já está ativo não é desativado.
  - Administração › Parceiros em 4 etapas (Empresa e acesso; Usuários, validade e cota; Módulos e consultas; Integrações), com o resumo "O que este parceiro terá" e cartões com usuários ativos e módulos.
- **Bancos e acessos**: um bloco por provedor contratado (API: credenciais e teste; simulador: tabelas).
- Configurações em Empresa e usuários · Bancos e acessos · Módulos · Integrações.
- Administração › Promotoras: módulos, bancos, estados e convênios liberados (a parte da 1b), cotas e teste.

### 16.5 Fases 4, 5, 8 e 9
- Início: 01 e 03 somando todos os módulos e pedidos Master.
- Margem: Histórico e Horários ConsigX dentro do módulo. Saque: Simulador dentro do módulo.
- Boleto:
  - formulários novos da seção 3.2: cartão consignado ou benefício, os campos de cada banco e o bloco de dados do contrato Digi+;
  - no saldo Master, as caixas "Fatura enquadrada" e "Saldo credor"; com fatura enquadrada, o protocolo do 0800 é obrigatório;
  - página do módulo.
- Boleto Digi+ pela IA (decisão de 10/12/2026; substitui o estudo de 08/12):
  - O **menu automático não emite o boleto**. Quem emite é o atendente humano do Digi+, das 8h às 18h.
  - **O caminho:** o robô (Chromium) abre o chat, informa nome, telefone e CPF e, no lugar de Saldo ou Parcela, escolhe a opção que chama o atendente. A partir daí uma **IA (Claude)** conversa com o atendente para pedir o boleto.
  - **Tudo pela tela Administração › IA do boleto:** fornecedor da IA (Claude, GPT, Gemini ou Grok), modelo (com a lista carregada do fornecedor) e chave da API, salvos só na VPS; o prompt, o texto do botão que chama o atendente, o limite de mensagens, o liga/desliga, um **chat de teste** (a equipe faz o papel do atendente) e as últimas conversas reais.
  - **O prompt é 100% da equipe:** o sistema não acrescenta regra nem texto. Os dados do cliente entram pelas variáveis {{nome}}, {{cpf}}, {{telefone}}, {{email}}, {{produto}}, {{convenio}}, {{valor_parcela}} (em reais, ex.: R$ 350,00), {{data_nascimento}} (DD/MM/AAAA), {{endereco}} (endereço completo numa linha, com CEP) e {{cep}} (00000-000), do formulário do pedido Digi+, inseridas por botões, com prévia. A resposta volta pelo formato estruturado de cada fornecedor (mensagem, situação, observação), fora do prompt.
  - **Desfecho:** "Boleto enviado" deixa o pedido como emitido (enviado ao e-mail do cliente). "Equipe assume", "Encerrado" ou falha devolvem o pedido para a fila do Atendimento, com a observação da IA. Cada pedido passa pela IA uma vez só. Ela atende de segunda a sexta, das 8h às 18h, uma conversa por vez.
  - No Claude, fallback automático do servidor quando o modelo recusa.
  - **Operação (11/12):** até 9 conversas simultâneas (cada uma com o seu Chromium, ajustável de 1 a 9) e espera pelo atendente de até 90 minutos (ajustável de 5 a 180). O robô renova a conversa no banco a cada minuto (sinal interno, nada vai ao chat); sem sinal por 10 minutos, a conversa falha e o pedido volta para a equipe. Enquanto os atendentes estão ocupados, envia "Oi?" no chat a cada 10-15 minutos (aleatório) para manter o chat aberto.
  - **Conversa com jeito de pessoa (no código, não no prompt):** espera o atendente parar de escrever (6-12 s, aleatório); quebra a resposta da IA em até 3 mensagens curtas (pelas linhas em branco; texto único e longo vira 2, cortado no fim de frase); antes de cada uma, uma pausa aleatória de leitura e digitação (até ~25 s). Se o atendente escrever no meio, a IA lê antes de continuar.
  - **Caminho até o atendente (corrigido em 11/12, depois do primeiro teste real):** o mesmo do robô de saldo: nome e telefone, **Central de cobrança** (ou Empréstimo consignado › Boleto, se não houver), CPF. A opção do atendente é escolhida só entre os botões que surgiram depois do CPF, no menu mais recente (antes, um botão do primeiro menu podia ser clicado). Se vier outro menu, o robô escolhe de novo; sem a opção, para e mostra as opções do Digi+ no acompanhamento. Menus e avisos automáticos ("Digite a opção desejada", "Opção inválida", "Aguarde…") nunca vão para a IA; ela só responde ao atendente humano.
  - **Revisão automática:** a IA tem a situação "revisao" com o motivo (e-mail incorreto, endereço incorreto, dados do contrato, telefone, dados do cliente, documento, outro). O pedido fica esperando a correção do cliente, como na revisão do Atendimento (o cliente é avisado ao entrar e corrige a proposta). Corrigido, a IA tenta de novo sozinha. O motivo "E-mail incorreto" também passou a existir para o atendente.
  - **Validação com caso real:** a equipe escolhe um pedido de boleto Digi+ do Atendimento, escreve um prompt só para o teste (com as variáveis e a prévia) e acompanha a conversa real em tempo real, com opção de cancelar. O teste passa na frente da fila, mesmo com a IA desligada ou fora do horário, usa o mesmo fornecedor e modelo, e o desfecho vale para o pedido.
  - **Equipe assume a conversa (14/12):** com o chat aberto (teste ou conversa da fila, pelo histórico em "Acompanhar ao vivo e assumir"), alguém da equipe clica em **Assumir conversa**: a IA para de responder, o robô envia ao atendente do Digi+ o que a pessoa escreve no painel (em poucos segundos) e as mensagens aparecem como "Equipe · nome". **Devolver para a IA** volta ao normal (a IA responde ao que ficou sem resposta). **Boleto confirmado** emite o pedido; **Encerrar e devolver à equipe** volta o pedido para a fila do Atendimento. Com a equipe no comando, o prazo de espera e o "Oi?" automático ficam desligados (`supabase/upgrade_ia_boleto_equipe.sql`).
  - **IA no limite do fornecedor (14/12):** com "limite atingido" (HTTP 429) ou fornecedor fora do ar, o robô espera 10, 20, 40 e 60 s e tenta de novo. Se ainda falhar, a conversa **não é apagada**: fica aberta, com a nota no histórico, para a equipe assumir pelo painel; sem ninguém em 15 minutos, o pedido volta para o Atendimento (encaminhar à equipe). O "Falhou" passa a mostrar a mensagem do fornecedor, e qualquer falha do robô grava a conversa até ali.
  - **Valor e vencimento do boleto pela IA (14/12):** com vencimento à frente o Digi+ cobra um valor diferente do saldo de referência. A resposta estruturada da IA ganhou `valor_boleto` e `vencimento_boleto` (o que o atendente disse); o robô guarda o último valor anotado e, no desfecho "boleto enviado", grava `resultado.valor` e `resultado.vencimento` no pedido (`upgrade_ia_boleto_valor.sql`), como no atendimento manual. A definição de "boleto enviado" ficou explícita: o atendente disse que o boleto foi gerado, emitido ou enviado; a IA agradece e a conversa acaba, sem depender do prompt da equipe.
  - **Campanhas Amigoz ao vivo (14/12):** como nas outras consultas em lote, o cartão da campanha mostra "Consultando agora" (ponto pulsando), "Na fila · Nª" ou "Pausada", e o detalhe mostra "Consultando agora: nome · CPF" ou quantas consultas vêm antes dela. A fila da Amigoz é única para todas as empresas, então a posição conta as campanhas pendentes de todas, sem mostrar nada delas (`upgrade_amigoz_campanha_ao_vivo.sql`). A lista se atualiza a cada 15 s enquanto houver campanha em andamento.
  - **Higienização por parceiro (14/12):** na tela de Parceiros, o bloco "Higienização de dados" libera ou bloqueia o módulo para a promotora inteira (permissão da empresa `higienizacao.consultar`). Bloqueada, o módulo some e o banco recusa as consultas dela. Salva junto com o Saque complementar (`upgrade_higienizacao_parceiro.sql`); sem a chave no pedido, a liberação fica como está.
  - **Cobrança da higienização por parceiro (14/12):** o bloco fica na etapa 3 (Módulos) e a equipe escolhe, por promotora, cobrar ou não (ou seguir o "Cobrar" da empresa em Cobrança) e o preço por CPF (vazio usa o padrão de Cobrança). Colunas `cobranca_tenants.hig_cobrar`/`hig_preco`; o preço vale na prévia, no módulo, em Créditos e no Pix (`supabase/upgrade_higienizacao_preco_parceiro.sql`).
  - **Máximo de requisições por dia (17/12):** em Administração › Higienização (API · fica só na VPS), além do tempo limite e do intervalo, a equipe define o máximo de requisições à API por dia (ex.: 1.000; vazio = sem limite). A VPS conta cada chamada (robô e testes) em `higienizacao-uso.json`, ao lado da configuração; ao atingir, o robô para de pegar CPFs e as consultas esperam na fila até a meia-noite de Brasília, quando recomeçam sozinhas. O painel mostra "Hoje: X de N requisições". Sem mudança no banco (`vps/higienizacao.py`).
  - **Telefone da higienização nas campanhas (22/12):** ao exportar qualquer campanha de consulta (ConsigX, saldo Digi+, Amigoz, lote do Master), a linha sem telefone recebe o melhor telefone encontrado na higienização daquele CPF, com a coluna "Selo do telefone" (Ótimo, Bom, Duvidoso, Descartar) logo depois. Respeita quem pode ver (o próprio usuário ou quem vê a empresa toda). RPC `higienizacao_telefones` (`supabase/upgrade_higienizacao_telefones_export.sql`, `dist/higienizacao-export.js`). O CRM já recebia sozinho o telefone Ótimo ou Bom.
  - **IA do boleto sem menu depois do CPF (22/12):** quando o Digi+ não mostra menu depois do CPF (demora ou já manda para a fila do atendente), o pedido não falha mais: a conversa segue aguardando o atendente (até 1h30, com "Oi?" para manter o chat aberto) e, se um menu aparecer depois, escolhe a opção do atendente. Aviso de transferência depois do CPF também conta como pedido aceito. Menu sem a opção do atendente continua dando falha, com as opções no acompanhamento (`vps/ia_boleto.py`).
  - **IA do boleto: "Encerrar" não é menu; falha de proxy explicada (23/12):** depois do CPF, quando o Digi+ põe o cliente na fila do especialista, o chat mostra só o botão "Encerrar". Isso dava "menu sem a opção do atendente"; agora o robô ignora esse botão e aguarda o atendente. Erro de rede/proxy ao abrir o chat aparece com o código (ex.: `[proxy / ERR_TUNNEL_CONNECTION_FAILED]`) em vez de "Falha do robô (Error)".
  - **Higienização automática nos pedidos de boleto Digi+ (23/12):** ao entrar um pedido de boleto do Digi+, o sistema pede a higienização do CPF, paga pela ApoiarCred (sem cobrar a promotora; CPF já higienizado no prazo de guarda é reaproveitado sem chamar a API; conta no máximo diário da API). O resultado completa só os dados adicionais vazios: nome da mãe, nome do pai (se a API trouxer), segundo telefone, segundo e-mail, segundo endereço e, em "Outras informações", o resumo do que veio (nascimento, outros telefones com selo, e-mails e endereços). O atendente corrige em "Editar dados adicionais"; a IA do boleto usa na próxima resposta. Essas consultas não aparecem para a promotora, não vão para o CRM dela nem servem de reaproveitamento para ela (`supabase/upgrade_higienizacao_pedido_auto.sql`).
  - **PDF do boleto Master: até 20 arquivos de 20 MB, soltos ou em ZIP (29/12):** o ZIP é aberto no navegador do atendente (`dist/boleto-arquivos.js`) e nunca é enviado; só sobem PDFs conferidos (cabeçalho %PDF- e CRC), gravados com nome aleatório. São recusados: ZIP com senha, ZIP64 ou dividido, ZIP dentro de ZIP, qualquer arquivo que não seja PDF, ZIP acima de 50 MB, mais de 200 itens ou 200 MB descompactados, e o "ZIP bomba" (a descompressão para ao passar do tamanho declarado). No servidor, o bucket só aceita PDF de até 20 MB e a resposta confere de novo tipo e tamanho de cada arquivo (`supabase/upgrade_boleto_arquivos_20.sql`).
  - **Margem ConsigX pela matrícula (15/12):** na consulta individual e em lote, cada cliente vai pelo CPF ou, sem ele, pela matrícula (com os dois, vale o CPF). O robô pesquisa a matrícula no portal, confere a matrícula devolvida e grava o CPF e o nome mostrados; só então o cliente entra no CRM. Coluna `tjba_jobs.matricula_busca`, CPF vazio permitido só com ela, índices únicos separados por CPF e por matrícula (`supabase/upgrade_consigx_matricula.sql`). SAEB migrado segue no SUPREV pelo CPF encontrado.
  - **Robô ConsigX sem refazer login à toa (15/12):** pesquisa lenta ou aviso do portal depois do login não fecham mais o navegador; a próxima consulta só volta ao formulário (Voltar) e pesquisa. Login que apenas "voltou ao formulário" pausa o robô por 3 minutos e tenta de novo (antes ficava pausado até salvarem o acesso, recusando cada consulta em 4 s e pausando a campanha). Avisos em janela do portal viram motivo legível; "não localizado" conta como não encontrado.
  - **Nome de banco próprio (15/12):** o parceiro pode criar um banco com o mesmo nome de um banco da ApoiarCred que ele não vê (ex.: Amigoz não liberado). Se o banco da ApoiarCred já aparece para ele, o aviso pede para escolhê-lo na lista (`supabase/upgrade_banco_nome_parceiro.sql`).
  - **Falta:** escrever o prompt, testar no chat de teste e validar uma conversa real com um CPF autorizado (confirmar o texto do botão do atendente).
- Comercialização: marca própria opcional (pergunta 4), contratação e cobrança (módulos de comercialização com API Pix e preço de cada item, depois do plano diretor).

### 16.8 MVP de cobrança (Fase 9, 10/12)

- **Sem assinatura nem plano.** Só o boleto é cobrado: Digi+ R$ 50 e Master R$ 350 por boleto (preços editáveis em Administração › Cobrança).
- **Carteiras separadas por empresa:** créditos Digi+ e créditos Master, contados em boletos (1 crédito = 1 boleto). Mudança de preço não altera créditos já comprados.
- **Quem é cobrado:** a equipe marca empresa por empresa (padrão: não cobrada). Empresa não cobrada pede boleto sem usar crédito.
- **Bônus:** a equipe lança créditos (ou retira, com número negativo) com motivo, que aparece no extrato da empresa. Uso: parceiros que produzem com a ApoiarCred.
- **Reserva e devolução:** ao pedir o boleto, 1 crédito sai da carteira; sem crédito, o pedido não é aceito. Volta sozinho se o boleto for recusado, der erro ou o pedido for cancelado na fila; boleto emitido ou vencido não devolve.
- **Compra por Pix (Asaas):** em Configurações › Créditos, o administrador da empresa escolhe a carteira e a quantidade, informa CPF/CNPJ de quem paga (uma vez) e recebe QR Code e Pix copia e cola. O crédito entra pelo webhook do Asaas (a VPS confere o token e consulta a cobrança no Asaas antes de creditar) ou pelo botão "Já paguei". Estorno do Pix retira os créditos.
- **Segurança:** chave do Asaas e token do webhook ficam só na VPS (arquivo 600); o navegador vê só os 4 últimos caracteres. Ambiente (Produção/Sandbox) vem do prefixo da chave.

### 16.6 Já entregue desde a v2.0
- 10/12:
  - **Boleto Digi+ pela IA** (seção 16.5): Administração › IA do boleto, robô que pede o atendente e a IA que conversa (`supabase/upgrade_ia_boleto.sql`, `vps/ia_boleto.py`).
  - **Bancos e tabelas por empresa:** o parceiro cadastra os próprios bancos e tabelas em Configurações › Tabelas; outra empresa não vê, e a ApoiarCred não altera (`supabase/upgrade_bancos_tenant.sql`).
  - **Exportar lote de saldo com tabelas (16/12):** no lote Digi+ (Saldo e parcela) e no lote do Master, o botão Exportar abre a escolha de estados, convênios e tabelas (vários de cada, filtro por produto). Cada tabela vira uma coluna com o valor liberado do cliente (parcela ÷ coeficiente − saldo devedor), mais a melhor tabela e o maior valor. Empresa sem tabelas baixa direto; "Exportar sem tabelas" mantém a planilha de antes (`dist/export-tabelas.js`).
  - **Ver as tabelas já cadastradas (16/12):** Configurações › Tabelas abre no primeiro banco com tabelas, mostra a contagem em cada banco e estado e lista os convênios com tabelas do banco, com atalho para abrir cada um. Trocar de banco abre um convênio em que ele tem tabelas.
  - **Um só botão Simular:** o banco se escolhe na janela, entre os que têm tabela no convênio do cliente; simular não depende do Saque nem da API Amigoz liberada (`supabase/upgrade_simular_unico.sql`).
- 09/12:
  - Menu **Solicitação de boleto** e revisão pelo usuário no Atendimento (seção 3.2).
  - **Atendimento pela equipe ApoiarCred:** a permissão "Atendimento" (`atendimento.atender`) libera a fila de pedidos dos parceiros para usuários da empresa ApoiarCred; só essa empresa pode dar a permissão, e o papel Administrador já vem com ela (`supabase/upgrade_atendimento_equipe.sql`).
  - **Consulta de saldo:** a lista de resultados tem o filtro Todos · Digi+ · Master, com a contagem de cada um; escolher o banco em "Solicitar saldo" mostra só os resultados dele.
  - **Usuários da empresa por módulo:** em Configurações › Usuários, o acesso de cada usuário é marcado por módulo (Consulta de saldo, Consulta de margem, Saque complementar, Solicitação de boleto, Clientes e oportunidades, Configurações da empresa), dentro do que a empresa contratou. O papel é o ponto de partida; só as diferenças viram ajustes. A tela mostra o que vai aparecer no menu do usuário. A consulta Amigoz vale para a margem e o saque. O Saque complementar aparece só com a consulta Amigoz (API pronta) ou um simulador liberado (`supabase/upgrade_permissoes_modulos.sql`).
  - Saque complementar e margem Amigoz individuais com a lista das consultas e o resultado de cada uma.
  - Página **Boleto de quitação** (menu próprio, permissão `boleto.solicitar`): pede o boleto Digi+ ou Master direto, sem consultar o saldo antes; um pedido aberto por CPF e banco; lista de todos os pedidos com Cancelar.
  - Credencial Amigoz por promotora, Integrações, limite de usuários e parceiros em etapas (seção 16.4).
- Saldo: Digi+ e Master, botão "Solicitar saldo", lista única por ordem de solicitação.
- Master manual com Atendimento; pedido de boleto Digi+ e Master.
- Coluna Ação padronizada (ação principal + menu ⋯).
- Saque complementar com escolha de banco; tabelas por banco e convênio (adicionar, editar, excluir, importar, copiar); comissão removida.
- Simular só aparece com convênio do cliente conhecido.
- Login novo (manter conectado, recuperar senha).
- Fase 1b, itens a e b:
  - Saque complementar e cada simulador liberados por promotora, na tela de Parceiros (permissões `modulo.saque` e `simulador.<codigo>`, que seguem papéis e exceções);
  - API Amigoz por promotora: o Amigoz só aparece (consulta e Simular) quando a promotora usa a credencial da ApoiarCred; a credencial própria da promotora vem a seguir;
  - ficha, coluna Ação e página do Saque mostram só os bancos prontos, e o módulo sem banco pronto diz o que falta;
  - o servidor recusa simulação e consulta não liberadas;
  - promotora nova não recebe o Saque sozinha. As que já tinham Amigoz mantiveram o Saque, os dois simuladores e a credencial ApoiarCred.
