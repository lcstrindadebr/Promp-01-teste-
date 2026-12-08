# Estilo visual do painel

## Estilo escolhido: Swiss design (Estilo Tipográfico Internacional)

Usamos o Swiss design, num acabamento minimalista: grade rígida, tipografia forte e cor só quando ela tem significado. A marca continua em preto e verde.

Por que este estilo combina com o correspondente bancário:

- **Ele usa o sistema o dia inteiro e precisa achar as coisas rápido.** O Swiss design organiza tudo por grade e alinhamento, então cada informação mora sempre no mesmo lugar.
- **O público confia em quem parece banco.** Bancos, sinalização e documentos oficiais seguem essa linha: sóbria, clara e sem enfeite.
- **Muitos usam monitor simples, notebook antigo ou celular.** Sem transparência, sem desfoque e com contraste alto, a tela fica legível em qualquer aparelho.
- **Ele envelhece bem.** Novos módulos entram na mesma grade sem redesenhar tudo.

Estilos descartados:

- Glassmorphism, neumorfismo e claymorfismo: baixo contraste e desfoque pesado em máquinas simples.
- Brutalismo e neobrutalismo: passam a impressão de improviso, o oposto da confiança que um sistema financeiro precisa.
- Y2K, cyberpunk, synthwave e afins: chamam atenção para o visual e não para o dado.
- Modo escuro não é um estilo, é um tema. Por decisão, o painel usa **só o tema claro** por enquanto. O preto fica no menu lateral.

## Regra 1: hierarquia visual

Toda tela responde nesta ordem: **onde estou → o que exige ação → os números → os detalhes.**

1. **Uma ação principal por tela.** Ela é o único botão verde cheio. As demais ações são contornadas ou em texto.
2. **Quatro níveis de texto, e só quatro:**
   - título da página: 28px, peso 700;
   - título de seção: 18px, peso 600;
   - texto: 15 a 16px, peso 400;
   - legenda e rótulo: 13px, peso 500.
   Hierarquia vem de tamanho e peso, nunca de cores diferentes no texto.
3. **O número importante é o maior elemento do seu bloco.** Usa algarismos tabulares e o rótulo fica pequeno, acima dele.
4. **Cor só com significado:**
   - verde: ação principal e resultado positivo;
   - âmbar: atenção;
   - vermelho: erro ou bloqueio;
   - o resto em tons de cinza.
5. **Espaço agrupa.** Grade de 8px. O espaço entre grupos é sempre maior que o espaço dentro de um grupo.
6. **No máximo quatro indicadores por linha.** Mais que isso, ninguém lê.
7. **O que pede ação vem primeiro**, no alto e à esquerda. Histórico e detalhes ficam abaixo ou recolhidos.

## Regra 2: ancoragens visuais

Âncoras são elementos que estão sempre no mesmo lugar e com a mesma cara, para o usuário se orientar sem pensar.

1. **Menu lateral fixo**, sempre na mesma ordem. O item ativo tem barra verde à esquerda e fundo destacado.
2. **Cabeçalho de página idêntico em todas as telas:**
   - título à esquerda;
   - ação principal sempre no canto superior direito;
   - busca por CPF sempre no topo.
3. **Cada módulo tem um ícone próprio**, repetido no menu, no título da página e nos cartões que levam a ele.
4. **Um único dicionário de status.** Cliente, Saldo indisponível, Inadimplência, Erro, Na fila: cada status tem o mesmo nome, ícone e cor em todo o sistema. O texto vem sempre junto, nunca só a cor.
5. **Pessoa sempre no mesmo formato:** nome e CPF mascarado na primeira coluna de qualquer tabela.
6. **A campanha em andamento aparece sempre no mesmo lugar**, com o mesmo indicador "ao vivo".
7. **Formatos fixos:**
   - R$ 1.234,56 para dinheiro;
   - 08/12/2026 14:30 para data e hora;
   - 123.456 para quantidades.
8. **Carregando, vazio e erro aparecem no lugar do conteúdo**, com o mesmo desenho em todas as telas. Nada de aviso solto no rodapé.
