# @freenem/ingest

Importadores de provas. Rodam localmente (ou em CI) contra o banco apontado por `DATABASE_URL`
(lido de `apps/api/.env`; padrão: Postgres de desenvolvimento em `127.0.0.1:5442`). Antes de
importar, rode `pnpm db:migrate && pnpm db:seed` (instituições, matérias e assuntos).

## ENEM — questões (2009–2023)

```bash
pnpm ingest:enem                                  # todos os anos
pnpm --filter @freenem/ingest run import:enem --years 2022,2023
```

- **Fonte:** dataset aberto [yunger7/enem-api](https://github.com/yunger7/enem-api) (GPL-2.0). O script
  faz um clone raso/sparse de `public/` em `.cache/enem-api` (ignorado pelo git).
- Cria uma `exam` por ano/dia (caderno azul como referência) e uma `question` por item, com
  `external_id` (`enem-2023-1-ingles`) — reexecutar é idempotente e **não sobrescreve** questões já
  revisadas por humanos (`reviewed_by` preenchido).
- **Área e dia** vêm da posição da questão (os rótulos do dataset erram nas bordas).
- **Imagens:** sobem para o storage (`STORAGE_DRIVER=local` grava em `apps/api/storage/`, servido em `/files/*`;
  `r2` usa o bucket R2\_\*). O banco guarda `storage://<chave>`, convertido em URL pública pela API. Arquivos
  `.latex` viram fórmulas `$...$` (alguns são imagens com extensão errada e sobem como imagem).
  Imagens quebradas (`broken-image.svg`) são removidas e a questão fica em `draft`.
- **Classificação** (`src/classify.ts`): matéria (restrita à área do ENEM; inglês/espanhol vêm do dataset) e
  1–2 assuntos da taxonomia por palavras-chave (`src/keywords.ts`). Questões com evidência fraca, imagem
  quebrada, alternativas incompletas ou sem gabarito ficam `draft` (fila de revisão em `/admin/revisao`).
- `classify:llm` fica desativado sem `ANTHROPIC_API_KEY`. Antes de usar em lote, rode em um banco
  local `pnpm --filter @freenem/ingest run classify:llm --measure ~/llm-agreement.json`. Esse modo não
  grava no banco: mede concordância da matéria em 100 questões publicadas com matéria conhecida e sem
  imagens, incluindo a concordância entre as respostas que passaram pelos filtros. Inspecione o
  relatório antes de autorizar o lote com `pnpm --filter @freenem/ingest run classify:llm --apply
~/llm-agreement.json --limit 200`. O lote só remove avisos de classificação de rascunhos sem outro
  bloqueio, com matéria e assuntos válidos, confiança ≥ 0,9 e todos os critérios de integridade
  satisfeitos. Não publica: valide com `pnpm ingest:review --dry-run`.
- Para aplicar decisões revisadas sem um provedor de IA, use
  `pnpm --filter @freenem/ingest run classify:reviewed --apply <arquivo.json> --dry-run`.
  O arquivo tem a forma `{ "version": 1, "entries": { "<external_id>": { ... } } }`.
  Cada decisão contém `sha256` (enunciado e alternativas, calculado por `reviewedContentHash`),
  `subject` e `topics` (slugs da taxonomia), `confidence` e os cinco critérios de `integrity`.
  Remova `--dry-run` para gravar: só rascunhos sem revisão humana são alterados, e a aplicação
  não publica. Rode `pnpm ingest:review --dry-run` depois para medir a elegibilidade.

## ENEM — parâmetros TRI

```bash
pnpm ingest:tri                                   # todos os anos
pnpm --filter @freenem/ingest run import:tri --years 2022,2023
```

Lê `ITENS_PROVA_<ano>.csv` dos microdados do INEP **direto de dentro do ZIP remoto** (HTTP Range: só o
diretório central e o CSV, alguns KB em vez de centenas de MB; cache em `.cache/tri/`). O servidor do INEP
não envia o certificado intermediário: o script busca o intermediário (RNP/GlobalSign) pela URL AIA e o
adiciona às CAs confiáveis — a verificação TLS **não** é desligada (use `INEP_CA_FILE` para apontar outro PEM).

Mapeamento: caderno AZUL, área (`SG_AREA`), posição (`CO_POSICAO`, com a numeração testada entre 3
variantes por ano) e língua (`TP_LINGUA`). Só gravamos `irt_a/b/c` quando `TX_GABARITO` coincide com o
gabarito da nossa questão; itens abandonados (sem parâmetros) ficam em branco.

## ENEM — PDFs oficiais do INEP

```bash
pnpm ingest:inep --dry-run                                       # todas as edições do manifesto
pnpm ingest:ppl                                                 # apenas PPL
pnpm --filter @freenem/ingest run import:enem-inep --application regular --years 2024,2025 --dry-run
```

- **Fonte:** manifesto em `src/sources/inep-editions.ts`, por aplicação, ano e dia. Requer Poppler (`sudo apt-get install -y poppler-utils`).
  O parser em `src/sources/enem-ppl.ts` separa as questões e as duas opções de língua estrangeira, extrai as alternativas e cruza o gabarito oficial.
  IDs antigos como `enem-ppl-2022-50` e `enem-ppl-2022-1-ingles` são preservados.
- A simulação consulta o banco sem gravar no banco ou no storage. Contabiliza questões extraídas, com gabarito, anuladas, já existentes pelo ID,
  duplicadas por hash do enunciado e alternativas ou código do item (quando os microdados identificam o caderno), e novas.
  O relatório por questão nova fica em `.cache/enem-inep-report.csv`.
- Cadernos incompletos, questões anuladas ou sem as cinco alternativas identificadas não entram. Questões com avisos de qualidade
  que impedem publicação ficam em `draft`. Por padrão, questões já existentes não são alteradas. A importação não grava parâmetros TRI.
- Para substituir recortes legados, execute `pnpm ingest:ppl --years 2020,2022,2023,2024 --refresh-drafts`
  (adicione `--dry-run` para simular). Esse modo não insere questões novas nem altera as publicadas ou revisadas;
  os registros atualizados continuam em rascunho. O auto-review bloqueia referências a recortes antigos
  (`legacy_inep_image`), mesmo quando o arquivo existe no storage.
- Figuras do INEP são recortadas pelas coordenadas das imagens no PDF, sem usar páginas, colunas ou enunciados como substitutos.
  Figuras sem limites confiáveis (incluindo vetores não identificados) e fórmulas possivelmente incompletas exigem revisão manual.
- Fora do manifesto: PPL 2010 e 2021 (extração incompleta ou texto ilegível), terceira aplicação de 2014 (texto corrompido),
  segunda aplicação de 2016, dia 1 (questão não extraída) e digital 2020 (extração incompleta).

## Vestibulares (FUVEST, UERJ, UFMG, UFPR, UFRGS, UNICAMP, UNESP) — sempre rascunho

```bash
pnpm ingest:vestibulares                                        # todos os anos cadastrados
pnpm ingest:vestibulares --archive --dry-run                    # edições novas, sem recontar as já publicadas
pnpm ingest:vestibulares --archive                              # grava somente questões inéditas como rascunho
pnpm --filter @freenem/ingest run import:fuvest  -- --year 2025 # 1ª fase, 90 questões (A–E)
pnpm --filter @freenem/ingest run import:ufrgs   -- --year 2025 # dias 1 e 2 (A–E)
pnpm --filter @freenem/ingest run import:ufrgs --archive         # quatro dias (2016–2019); dois dias (2022, 2023 e 2027)
pnpm --filter @freenem/ingest run import:unicamp -- --year 2025 # 1ª fase, 72 questões (a–d)
pnpm --filter @freenem/ingest run import:uerj --archive        # exames objetivos de qualificação (A–D)
pnpm --filter @freenem/ingest run import:uece --archive        # 1ª fase: caderno 1 e três idiomas (A–D)
pnpm --filter @freenem/ingest run import:ufmg --archive        # Seriado UFMG, etapa objetiva (A–D)
pnpm --filter @freenem/ingest run import:ufpr --archive        # 2023–2027, gabarito definitivo (2027: A–D)
pnpm --filter @freenem/ingest run import:ufjf --archive        # PISM 2026, objetiva dos três módulos
pnpm --filter @freenem/ingest run import:ufg --archive         # 2026–2027, tipo A, os dois turnos (Inglês e Espanhol)
pnpm --filter @freenem/ingest run import:unesp --archive       # VUNESP, caderno de Biológicas (A–E)
pnpm --filter @freenem/ingest run import:upe --archive         # SSA3 2019, 2022 (dia 1), 2023–2027 (exceto 2025, dia 1) e cadernos SSA1/SSA2 2024–2026
pnpm --filter @freenem/ingest run import:uel --archive         # Conhecimentos Gerais 2026–2027; inglês e espanhol
pnpm --filter @freenem/ingest run import:ufsm --archive        # Vestibular 2025, provas 1, 2 e 3
pnpm --filter @freenem/ingest run import:ufu --archive         # Vestibular 2026-2, caderno tipo 1 e francês
# arquivos manuais (site bloqueou o download etc.):
pnpm --filter @freenem/ingest run import:fuvest  -- --year 2026 --pdf prova.pdf --gabarito gab.pdf --version V1
pnpm --filter @freenem/ingest run import:ufrgs   -- --year 2027 --pdf dia1.pdf --pdf2 dia2-ingles.pdf --gabarito gabaritos.html
pnpm --filter @freenem/ingest run import:unicamp -- --year 2026 --pdf prova-Q.pdf --gabarito gab.pdf
```

Flags: `--dry-run` (extrai e gera o relatório sem gravar no banco/storage), `--years 2023,2024`.
Para compartilhar PDFs/relatório e imagens entre worktrees: `INGEST_CACHE_DIR=<.../packages/ingest/.cache>`
e `STORAGE_DIR=<.../apps/api/storage>`.

- **Fontes** (`src/sources/`): FUVEST — `fuvest.br/wp-content/uploads/fuvest<ano>_primeira_fase_prova_V*.pdf` +
  `fuvest<ano>_gabarito_primeira_fase.pdf` (2023–2025); UFRGS — cadernos de prova em
  `ufrgs.br/coperse/wp-content/uploads/…` + gabarito (HTML, por matéria) em `vestibular.ufrgs.br/cv<ano>/gabaritos/`
  (2024–2027); UNICAMP — `comvest.unicamp.br/vest<ano>/F1/f1<ano>Q_*.pdf` (caderno Q) + gabarito Q/Z em
  `comvest.unicamp.br/wp-content/uploads/…` (2024–2025). O "ano" é o do vestibular (FUVEST 2025 = prova de nov/2024).
- **Parser** (`src/pdf/`): `pdftohtml -xml` devolve cada linha com posição, fonte e negrito (e as imagens
  embutidas). `flow.ts` descobre as colunas (a esquerda e a direita, com linhas de largura total e tabelas
  de alternativas), lê na ordem certa, e separa questões pelos marcadores de cada prova (FUVEST: número em
  negrito; UNICAMP: `QUESTÃO N`; UFRGS: `NN.` em negrito). Textos-base compartilhados ("TEXTO PARA AS
  QUESTÕES 04 E 05", "Instrução: as questões de 01 a 08…") entram no enunciado de todas as questões do intervalo.
  Cabeçalhos/rodapés, marcadores brancos (`{ 02}`, `#####`) e a numeração de linhas do UFRGS são descartados.
- **Gabarito oficial** é lido do PDF/HTML (FUVEST por versão do caderno; UNICAMP `*` = anulada; UFRGS
  `ANULADA`) e marca a alternativa correta. **Questões anuladas não são importadas.**
- **Figuras**: os recortes PNG usam os limites das imagens embutidas. Recortes com texto da questão,
  fora da página, estreitos ou quase vazios são descartados. Figuras e fórmulas sem representação
  confiável ficam sinalizadas no relatório; não se anexa a questão inteira. Os PNG vão para o storage
  (`vestibulares/<inst>/<ano>/<hash>.png`, deduplicados) e para
  `questions.image_urls`.
- **Matéria/assunto** (`classify-vestibular.ts`): UFRGS usa a posição (banner de cada matéria no caderno);
  as demais usam palavras-chave entre todas as matérias (`classify.ts` aceita `subjects` no lugar das áreas
  do ENEM) e detecção de inglês/espanhol; evidência fraca deixa a matéria em branco.
- **Idempotência**: `external_id` = `fuvest-2025-1f-12`, `unicamp-2025-1f-12`, `ufrgs-2025-d1-01`,
  `ufrgs-2025-d2-ingles-01`. Reimportar atualiza texto/alternativas/imagens, **nunca muda `status`** e pula
  questões já revisadas (`reviewed_by`).
  Com `--archive`, também ignora questões com enunciado e alternativas equivalentes no banco ou no
  mesmo lote. O resumo distingue inéditas, duplicadas e inéditas sem avisos.
- **Atribuição**: `source_name` = "FUVEST 2025 · 1ª fase — prova oficial (fuvest.br)", `source_url` = PDF da prova,
  `source_license` = direitos da instituição, uso educacional, remoção a pedido.
- **Qualidade**: `quality.ts` com nº de alternativas por instituição (`EXPECTED_ALTERNATIVES`: UNICAMP = 4).
  Problemas e avisos do parser (figura incerta, fórmula, alternativa vazia, sem gabarito…) vão para
  `.cache/vestibulares-report.csv` (coluna `motivos`); como tudo é `draft`, a revisão em `/admin/revisao` decide.
- **Limitações conhecidas**: fórmulas e quadros vetoriais podem exigir transcrição manual;
  alternativas em tabela cruzando colunas (UFRGS) dependem de heurística; só
  Inglês/Espanhol do UFRGS são importados (Francês/Italiano/Alemão não têm matéria na taxonomia); o caderno
  importado é o V1/V (FUVEST) e Q (UNICAMP).
- Testes: `src/vestibulares.test.ts` (fixtures XML mínimas, sem PDFs reais).

Direitos das provas pertencem às instituições: sempre citamos a fonte e atendemos pedidos de remoção.

## Qualidade dos dados

```bash
pnpm --filter @freenem/ingest run quality:report            # relata e rebaixa suspeitas para draft
pnpm --filter @freenem/ingest run quality:report --dry-run  # só relata
```

`src/quality.ts` (função pura, também usada pelo importador) sinaliza: enunciado curto (< 60 caracteres
sem imagem), alternativas vazias/duplicadas/em número errado, gabarito ausente ou múltiplo, imagens
quebradas ou ausentes no storage (use `STORAGE_DIR` absoluto se não for o padrão), `$` de LaTeX
desbalanceado e artefatos de Markdown/HTML. Questões **publicadas e ainda não revisadas** com problemas
vão para `draft`; o motivo fica em `.cache/quality-report.csv` (não há coluna de motivo no banco).
O importador escapa `$` de moeda (`R$`, `US$`) para o KaTeX não tratá-los como fórmula.

## Auto-revisão (publicação em lote, sem LLM)

```bash
pnpm ingest:review -- --dry-run                  # só conta (também grava .cache/auto-review-report.csv)
pnpm ingest:review                               # publica
pnpm ingest:review -- --institution unicamp      # enem|fuvest|ufrgs|unicamp
```

`src/auto-review.ts` publica rascunhos **sem `reviewed_by`** que passam em regras determinísticas:
enunciado não vazio, matéria definida, nº de alternativas da instituição (5; UNICAMP 4) com exatamente
uma correta, nenhuma vazia, sem imagem quebrada/ausente e `checkQuality` sem problemas. Não preenche
`reviewed_by` (continua distinguível de revisão humana). Relatório por questão em
`.cache/auto-review-report.csv`. O importador do ENEM não rebaixa mais por baixa confiança de
classificação, então reimportar não desfaz a publicação; os vestibulares seguem entrando como `draft`.

## Relatório

`pnpm --filter @freenem/ingest run classify:report` — contagens por ano, status, matéria e cobertura TRI.
