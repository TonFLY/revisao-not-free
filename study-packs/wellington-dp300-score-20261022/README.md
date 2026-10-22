# Reforço DP300 a partir do relatório de prova

Foram acrescentadas 120 perguntas originais às 243 anteriores, formando um conjunto de 363. O relatório da prova de 2 de setembro de 2026 declara três habilidades prioritárias na página 2. Cada uma recebeu 40 novas perguntas.

| Prioridade declarada no relatório | Novas perguntas | Desdobramentos praticados |
| --- | ---: | --- |
| Configurar recursos para fins de escala e desempenho | 40 | Elastic pools, cotas por banco, serverless, camadas, computação, memória, IOPS, throughput, cache, tempdb, Resource Governor, log e compressão |
| Monitorar e otimizar o desempenho de consultas | 40 | DMVs, waits, bloqueio, deadlock, Query Store, regressão, estatísticas, cardinalidade, grants, spills, leituras e parâmetros |
| Planejar e implantar soluções de Banco de Dados SQL do Azure | 40 | Escolha de produto, modelos, compatibilidade, SqlPackage, BACPAC, DACPAC, assessment, cutover, ARM, rede, identidade e validação |

Esses subtemas são desdobramentos pedagógicos escolhidos para exercitar as habilidades do relatório. O PDF não revela quais questões da prova foram erradas. As barras não foram convertidas em percentuais de acertos.

## Arquivos

- `questions.json`: somente as 120 novas perguntas.
- `all-questions.json`: as 363 perguntas, preservando os 243 itens anteriores sem alterações.
- `coverage.json`: relação das três prioridades com os 60 subtemas e as novas chaves.
- `insert-only.sql`: carga repetível somente das 120 novas perguntas.
- `insert-all-only.sql`: carga repetível das 363, inserindo apenas chaves ausentes.
- `verify.cjs`: verificação de estrutura, normalização pelo código real da aplicação, cobertura e distribuição.
- `quality.json`: resultado das verificações.

## Qualidade das alternativas

As novas respostas corretas estão distribuídas em 30 A, 30 B, 30 C e 30 D. Cada habilidade tem dez de cada letra. No conjunto consolidado, há 91 A, 91 B, 91 C e 90 D. Os distratores foram revistos para comparar decisões e recursos tecnicamente próximos. A conferência de tamanho não substitui a revisão de significado.

As perguntas são de escolha única, com quatro alternativas, regra de memória, pegadinha e referência Microsoft Learn. Nenhuma pergunta foi apresentada como item real da prova.

## Importação

Os arquivos estão preparados para a área Decoreba: `question_type=single_choice`, `origin=legacy` e tópico iniciado por `Decoreba`. O material foi salvo no repositório; isso não significa que já foi importado na aplicação.

Escolha apenas uma rota de carga. Na interface web, não reimporte perguntas já cadastradas, pois o importador atual não deduplica. Os scripts SQL verificam o perfil Wellington DP-300, usam transação e trava de importação e ignoram chaves existentes com o mesmo conteúdo. Uma chave existente com conteúdo diferente interrompe a carga. Não há atualização de respostas antigas, tentativas, status, plano ou data de prova.

O PDF, a foto e os identificadores pessoais do relatório não foram adicionados ao repositório. Apenas as três prioridades e o contexto necessário ao reforço foram usados.
