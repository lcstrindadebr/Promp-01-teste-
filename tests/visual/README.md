# Capturas de tela do painel

Abre o painel num Chromium local com o Supabase simulado (`fixtures.cjs`, dados fictícios) e salva uma captura de cada página.
Serve para comparar o visual antes e depois de mudanças de estilo. Não acessa a rede.

```bash
node tests/visual/snapshots.cjs /caminho/de/saida
W=390 node tests/visual/snapshots.cjs /caminho/de/saida-celular
```
