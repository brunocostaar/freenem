# Avaliação do corretor de redação

Este benchmark mede a concordância das **notas** com referências humanas; não avalia a qualidade do feedback escrito.

```sh
pnpm eval:essays:fetch
pnpm eval:essays --limit 10
pnpm eval:essays --concurrency 3 --out report.json
pnpm eval:essays --file apps/api/eval/essays/.cache/full.jsonl --out full-report.json
```

Sem uma chave em `apps/api/.env` ou no ambiente, o comando usa o `MockCorrector`: **os números são apenas de demonstração**. Com `DEEPSEEK_API_KEY` ou `ANTHROPIC_API_KEY`, usa o corretor ativo da API. Revise a política do provedor antes de enviar os textos. A execução chama o pipeline real (incluindo a tentativa adicional para saída inválida), pode gerar custos e não usa banco, contas ou a cota diária do produto.

`--limit` seleciona os primeiros N registros; `--concurrency` limita o número de correções simultâneas (padrão: 3). `--file` e `--out` aceitam caminhos relativos ao diretório de onde o comando foi invocado. Por padrão, o relatório é gravado em `essay-eval-report.json`.

## Fonte e amostra

Fonte: [AES ENEM Dataset](https://huggingface.co/datasets/kamel-usp/aes_enem_dataset), revisão de referência [`8df4b70`](https://huggingface.co/datasets/kamel-usp/aes_enem_dataset/tree/8df4b700221dc20410e1e28900bbf215da545347). Cite: Igor Cataneo Silveira, André Barbosa e Denis Deratani Mauá (2024), [_A New Benchmark for Automatic Essay Scoring in Portuguese_](https://aclanthology.org/2024.propor-1.23/), PROPOR, pp. 228–237.

**Licença:** o cabeçalho do card no Hugging Face informa Apache-2.0, mas o corpo informa MIT. Até que a licença aplicável aos textos coletados de terceiros esteja clara, o repositório versiona apenas `sample-index.jsonl` (IDs da fonte, notas e hashes), não o texto das redações. O comando de download materializa a amostra e o corpus completo elegível em `.cache/` (fora do Git). Ele usa a API de linhas da revisão publicada e falha se a amostra divergir do índice; use `pnpm eval:essays:fetch --refresh-sample` apenas para uma atualização deliberada e revisada da amostra.

- Apenas o split `test` das configurações `sourceAWithGraders` e `gradesThousand`. Para `sourceAWithGraders`, usamos a nota humana publicada originalmente (`crawled_from_web`), não as notas adicionais de `grader_a` e `grader_b`. Assim cada redação tem uma referência e é corrigida uma vez. O tema vem de `id_prompt` (com espaços no lugar dos hífens nos slugs da primeira fonte); `prompt` é o enunciado, não apenas o título.
- Só entram notas de competência em `{0, 40, 80, 120, 160, 200}` com total igual à soma de C1–C5. Notas inválidas são descartadas e contabilizadas, nunca arredondadas. Na revisão de referência, das 236 linhas, 0 tinham notas inválidas e 138 eram avaliações alternativas; sobraram 98 textos únicos.
- A amostra fixa tem 60 redações. Dentro de cada faixa, a ordem é determinada pelo SHA-256 do ID com uma semente fixa; as faixas são intercaladas para que limites pequenos também percorram notas diferentes. É uma amostra estratificada, **não** uma estimativa da distribuição de notas dos alunos do freenem.

| Nota total | Textos |
| ---------- | ------ |
| 0–199      | 10     |
| 200–399    | 5      |
| 400–599    | 16     |
| 600–799    | 14     |
| 800–999    | 4      |
| 1000       | 11     |

## Como ler o relatório

- C1–C5: kappa com ponderação quadrática (QWK), acordo exato, acordo a até 40 pontos, viés médio (IA menos referência humana) e erro absoluto médio (MAE).
- Total: MAE, viés, correlação de Pearson e fração dos totais a até 100 pontos da nota humana. Métricas indefinidas (por exemplo, correlação sem variância) ficam como `null`; a tabela exibe um travessão.
- As métricas incluem apenas correções concluídas. Erros de sanitização, sinalizações da heurística ou do modelo, saídas inválidas, recusas e outros erros são contabilizados separadamente. Veja também a cobertura (`evaluated`/`attempted`): diferenças de cobertura podem distorcer a comparação. Notas zero atribuídas pela rubrica sem sinalização de manipulação são correções concluídas.
- O JSON registra os modelos configurado e retornados, o hash da entrada e os resultados individuais, sem os textos ou feedback. Ao comparar modelos ou prompts, use a mesma entrada, confira a cobertura e analise os maiores erros antes de interpretar uma mudança como melhoria. Dados públicos podem ter aparecido no treino dos modelos.
