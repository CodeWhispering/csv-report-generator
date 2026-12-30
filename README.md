![Relata — relatórios a partir de CSV](.github/banner.png)

# Relata — relatórios a partir de CSV

[![Testes](https://github.com/CodeWhispering/csv-report-generator/actions/workflows/testes.yml/badge.svg)](https://github.com/CodeWhispering/csv-report-generator/actions/workflows/testes.yml)

Transforma um CSV em relatório pronto para imprimir em PDF. Você agrupa por mês, por cliente ou por categoria; soma, conta, tira média, mínimo e máximo; filtra e fica só com os N maiores. O resultado sai com indicadores, gráfico de barras, tabela com subtotais e total.

Monte o relatório no painel, exporte o **modelo** e gere de novo todo mês pela **linha de comando**, inclusive para uma pasta inteira de CSVs. Dá para agendar no Agendador de Tarefas do Windows ou no cron.

No painel, **o arquivo não sai do computador**: tudo é lido e calculado no navegador. A linha de comando é Node.js puro. Não há dependências de produção além das fontes.

![Relata — vendas do semestre por mês e categoria, com indicadores, gráfico e tabela](screenshots/desktop.png)

## O problema

Todo mês alguém exporta um CSV do sistema, abre no Excel, monta uma tabela dinâmica, formata, faz um gráfico, exporta em PDF… e no mês seguinte faz tudo de novo. Além disso, os CSVs do Brasil têm armadilhas que quebram as ferramentas genéricas:

| CSV de verdade | Como o Relata lida |
|---|---|
| Excel em português: `;`, vírgula decimal, `R$ 1.234,56`, `31/12/2026` | Detecta o separador e o estilo do número por coluna. `1.234` vira mil no Brasil e um vírgula dois nos EUA, decidido pelos valores que não são ambíguos e, empatando, pelo separador do arquivo |
| Arquivo salvo como "CSV" pelo Excel (Windows-1252) | Tenta UTF-8. Se não for válido, lê como Windows-1252, e os acentos não quebram |
| Sistemas e bancos: `,`, ponto decimal, tabulação, UTF-8 com BOM | Detectado automaticamente |
| `(1.500,00)` de contador, `-R$ 10,00`, `12,5%` | Negativos e percentuais entendidos |
| CEP, CPF e códigos com zero à esquerda | Continuam texto (não viram número e perdem o zero) |
| Aspas, `;` dentro de aspas, quebra de linha dentro do campo | RFC 4180 completo |
| Linha com campos a mais ou a menos | Ajustada e avisada com o número da linha |
| Cabeçalho repetido ou vazio | Vira `Valor (2)` e `Coluna 3` |
| "Piracicaba" e "piracicaba" | Mesmo grupo (sem diferenciar maiúsculas e acentos) |
| Somar 0,1 + 0,2 | Soma compensada: os totais fecham no centavo |

## Funcionalidades

- **Linhas do relatório**: até dois níveis (por exemplo, mês e, dentro dele, categoria). Datas podem ser agrupadas por dia, semana, mês, trimestre ou ano. Valores vazios viram "(vazio)", sempre no fim.
- **Medidas**: soma, média, contagem (de linhas ou de valores preenchidos), mínimo, máximo (de números ou datas) e valores distintos, cada uma com nome e formato próprios (automático, inteiro, número, moeda, percentual).
- **Filtros**:
  - operadores: igual, diferente, maior, menor, contém, vazio e preenchido;
  - números no formato brasileiro (`1.000,50`) e datas em `31/12/2026`;
  - texto sem diferenciar maiúsculas e acentos.
- **Ordem** pelo grupo ou por qualquer medida. **Mostrar só os N maiores**, com o resto somado em "Outros".
- **Relatório**: indicadores (total de cada medida), gráfico de barras da primeira medida e tabela com subtotais e total. Também mostra a fonte, as linhas usadas, os filtros e a data em que foi gerado.
- **Saídas**:
  - **Imprimir/PDF**;
  - **HTML** independente (abre em qualquer navegador);
  - **CSV para o Excel** em português (`;`, vírgula decimal, BOM);
  - **Markdown** para e-mail e wiki.
- **Modelos**: salvar no navegador, exportar e importar `.json`. Um modelo aplicado a um arquivo que não tem alguma coluna mostra o erro no campo, em vez de quebrar.
- **Erros explicados no campo**, por exemplo: `Filtro 1: "mil" não é um número.` ou `Medida 1: "Soma" precisa de uma coluna de números, e "Cidade" é de texto.` A última prévia boa fica visível (apagada) e a exportação é bloqueada até corrigir.
- **Primeiro relatório automático**: por mês, se houver uma coluna de data; senão, pela categoria com menos valores. A soma vai na coluna de dinheiro de maior total (o "Total" do pedido, não o "Valor unitário").

## Linha de comando

```bash
npm run relata -- colunas vendas.csv
npm run relata -- gerar vendas.csv --modelo examples/vendas-por-mes.json --saida vendas.html
npm run relata -- gerar vendas.csv --modelo examples/top-produtos.json --filtro "UF=SP" --filtro "Data>=01/04/2026"
npm run relata -- gerar ./exportacoes --modelo meu-modelo.json --saida ./relatorios     # um relatório por CSV
```

Com `npm link`, o comando vira `relata …`.

| Comando | O que faz |
|---|---|
| `colunas <arquivo>` | Colunas, tipo detectado, vazios, separador e codificação |
| `gerar <arquivo \| pasta> --modelo <json>` | Gera o relatório (sem `--saida`, mostra em Markdown na tela) |

Opções de `gerar`:

- `--saida <arquivo | pasta>`;
- `--formato html|csv|md` (padrão: pela extensão);
- `--titulo`;
- `--filtro "Coluna<op>valor"` (`= != > >= < <=` e `~` para "contém"; pode repetir).

Numa pasta, um arquivo com problema não impede os outros: o comando avisa qual falhou e termina com código 3.

**Agendar (Windows):** no Agendador de Tarefas, crie uma tarefa semanal que rode `node C:\caminho\csv-report-generator\bin\relata.js gerar C:\exportacoes --modelo C:\modelos\vendas.json --saida C:\relatorios`.

## Como rodar o painel

> **No Windows:** dois cliques em `iniciar.bat` instalam as dependências (só na primeira vez) e abrem o projeto.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # gera dist/, um site estático (pode ir para qualquer hospedagem)
```

O exemplo `public/exemplos/vendas.csv` tem 746 vendas **fictícias** de uma papelaria, no formato que o Excel exporta. Ele é gerado por `npm run exemplo` (determinístico).

## Tecnologias

- **JavaScript** puro, igual no navegador e no Node:
  - `shared/csv.js`: leitura, codificação, tipos, números e datas;
  - `shared/report.js`: filtros, grupos, medidas, top N e validação do modelo;
  - `shared/render.js`: HTML com gráfico em SVG, CSV e Markdown.
- **Painel**: Vite, sem framework. O relatório aparece num `iframe` com o mesmo HTML que é baixado e impresso. Fontes Public Sans e IBM Plex Mono (Fontsource).
- **CLI**: Node.js 20+, sem dependências.
- **Vitest** + **jsdom** nos testes.

## Estrutura

```
csv-report-generator/
├── shared/           # csv.js · report.js · render.js (usados pelo painel e pela CLI)
├── bin/relata.js     # Linha de comando
├── src/              # Painel: main.js, dom.js, style.css
├── examples/         # Modelos prontos para a CLI
├── public/exemplos/  # CSV de exemplo (fictício)
├── scripts/          # Gerador do exemplo
└── tests/
```

## Testes

```bash
npm test
```

33 testes:

- **Leitura**:
  - separadores;
  - aspas e quebras de linha;
  - linhas com campos a mais ou a menos;
  - cabeçalhos repetidos;
  - **UTF-8 e Windows-1252**;
  - números brasileiros e americanos (R$, %, negativos de contador);
  - estilo ambíguo;
  - datas válidas e impossíveis;
  - tipos das colunas (moeda, percentual, zero à esquerda).
- **Relatório**:
  - por mês com soma exata;
  - grupos sem diferenciar maiúsculas;
  - vazio no fim;
  - dois níveis;
  - top N com "Outros";
  - distintos;
  - filtros de texto, número, data, contém e vazio;
  - mínimo e máximo de datas;
  - semana ISO e trimestre;
  - **erros do modelo apontando o campo**;
  - HTML escapado com indicadores, gráfico e total;
  - CSV do Excel e Markdown;
  - o exemplo de 746 linhas com os modelos de `examples/` (as linhas fecham com o total).
- **Linha de comando**:
  - opções e filtros;
  - `colunas`;
  - Markdown, HTML e CSV;
  - **pasta inteira com CSVs de formatos diferentes**;
  - erros (e um arquivo com problema não impede os outros);
  - o comando de verdade em processo separado.
- **Painel (jsdom)**:
  - arquivo inválido;
  - exemplo com relatório automático;
  - medidas, segundo nível e formatos;
  - filtro, ordem e top N;
  - **erro no campo com a prévia anterior mantida**;
  - exportar CSV e HTML;
  - salvar, carregar, exportar e importar modelos;
  - trocar para um CSV em Windows-1252 com vírgula.

## Capturas de tela

| Início | Os 8 produtos mais vendidos em SP | Erro explicado no campo | Celular |
|---|---|---|---|
| ![Arrastar o CSV](screenshots/start.png) | ![Top 8 com Outros](screenshots/top.png) | ![Filtro inválido](screenshots/error.png) | ![Relatório no celular](screenshots/mobile.png) |

## Licença

MIT
