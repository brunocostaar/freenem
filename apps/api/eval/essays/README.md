# Avaliação do corretor de redação

O conjunto AES-ENEM é uma entrada adicional do `essay:bench`. Ele mede a concordância das **notas** com referências humanas; não avalia a qualidade do feedback escrito. O Essay-BR continua disponível com `--csv` e `--prompts`.

```sh
pnpm --filter @freenem/api essay:bench:fetch
pnpm --filter @freenem/api essay:bench --jsonl eval/essays/.cache/sample.jsonl --label aes-enem
pnpm --filter @freenem/api essay:bench --jsonl eval/essays/.cache/full.jsonl --n 10 --seed 42 --out aes-enem-report.json
```

O `essay:bench` requer `DEEPSEEK_API_KEY` em `apps/api/.env` ou no ambiente. Revise a política do provedor antes de enviar os textos. A execução usa o pipeline real, pode gerar custos e não usa banco, contas ou a cota diária do produto.

`--jsonl` substitui `--csv` e `--prompts`; cada linha traz ID, texto, título do tema e as seis notas humanas ([C1–C5, total]). Não há inferência do tema via modelo. Os caminhos relativos são resolvidos a partir de `apps/api`. Use `--n` e `--seed` para selecionar uma subamostra estratificada pelo próprio `essay:bench`; sem `--n`, todas as 60 redações da amostra fixa entram na execução.

## Fonte e amostra

Fonte: [AES ENEM Dataset](https://huggingface.co/datasets/kamel-usp/aes_enem_dataset), revisão de referência [`8df4b70`](https://huggingface.co/datasets/kamel-usp/aes_enem_dataset/tree/8df4b700221dc20410e1e28900bbf215da545347). Cite: Igor Cataneo Silveira, André Barbosa e Denis Deratani Mauá (2024), [_A New Benchmark for Automatic Essay Scoring in Portuguese_](https://aclanthology.org/2024.propor-1.23/), PROPOR, pp. 228–237.

**Licença:** o cabeçalho do card no Hugging Face informa Apache-2.0, mas o corpo informa MIT. Até que a licença aplicável aos textos coletados de terceiros esteja clara, o repositório versiona apenas `sample-index.jsonl` (IDs da fonte, notas e hashes), não o texto das redações. O comando de download materializa a amostra e o corpus completo elegível em `.cache/` (fora do Git). Ele usa a API de linhas da revisão publicada e falha se a amostra divergir do índice; use `pnpm --filter @freenem/api essay:bench:fetch --refresh-sample` apenas para uma atualização deliberada e revisada da amostra.

- Apenas o split `test` das configurações `sourceAWithGraders` e `gradesThousand`. Para `sourceAWithGraders`, usamos a nota humana publicada originalmente (`crawled_from_web`), não as notas adicionais de `grader_a` e `grader_b`. Assim cada redação tem uma referência e é corrigida uma vez. O tema vem de `id_prompt` (com espaços no lugar dos hífens nos slugs da primeira fonte); `prompt` é o enunciado, não apenas o título.
- Só entram notas de competência em `{0, 40, 80, 120, 160, 200}` com total igual à soma de C1–C5. Notas inválidas são descartadas e contabilizadas, nunca arredondadas. Na revisão de referência, das 236 linhas, 0 tinham notas inválidas e 138 eram avaliações alternativas; sobraram 98 textos únicos.
- A amostra fixa tem 60 redações. Dentro de cada faixa, a ordem é determinada pelo SHA-256 do ID com uma semente fixa; as faixas são intercaladas no arquivo. É uma amostra estratificada, **não** uma estimativa da distribuição de notas dos alunos do freenem.

| Nota total | Textos |
| ---------- | ------ |
| 0–199      | 10     |
| 200–399    | 5      |
| 400–599    | 16     |
| 600–799    | 14     |
| 800–999    | 4      |
| 1000       | 11     |

## Como ler o relatório

- O `essay:bench` calcula QWK (kappa com ponderação quadrática), erro absoluto médio e viés (IA menos referência humana) por competência e na nota total. Para a nota total, também informa a proporção a até 40/80 pontos da referência e a matriz de confusão por faixa.
- Confira a cobertura (`evaluated`/`n`) no JSON. O benchmark calcula as métricas só sobre as correções com status `ok`. O relatório contém os resultados individuais, sem os textos, além do consumo e do custo estimado.
- Ao comparar modelos ou prompts, use a mesma entrada e a mesma seleção. Dados públicos podem ter aparecido no treino dos modelos.
