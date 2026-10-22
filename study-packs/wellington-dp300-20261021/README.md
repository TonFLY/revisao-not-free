# Decoreba DP300 para Wellington

Conjunto de 243 perguntas originais para memorização ativa de 75 conceitos. Cobre as 101 questões com erros do guia anexado, conferidas contra as 521 questões do export autorizado. Data de referência: 21 de outubro de 2026. Prova configurada: 26 de outubro de 2026.

## Arquivos

- `questions.json`: perguntas de escolha única para a área Decoreba, com resposta, regra de memória, palavra-chave, pegadinha e referência.
- `coverage.json`: mapeamento de cada uma das 101 questões com erros para as novas perguntas.
- `insert-only.sql`: carga transacional, com verificação de perfil, contagem e deduplicação por chave do lote. Executar somente no banco da aplicação após revisar o destino.

O lote está preparado. Sua presença no GitHub não significa que já foi gravado no banco da aplicação.

## Funcionamento na main analisada

`public/index.html` reconhece Decoreba quando o tópico começa com `decoreba` e o tipo é `single_choice`. Não existe geração automática de questões nessa aba. O POST em `api/questions/import.js` aceita `{questions:[...]}` e preserva os campos de memorização. `api/flashcards.js` mantém outro recurso, separado: frente e verso. Este conjunto é de questões Decoreba.

Todos os itens têm `origin=legacy`, `question_type=single_choice`, quatro alternativas, tópico iniciado por `Decoreba` e status inicial `pendente`. Nenhuma tentativa foi simulada. O script SQL faz somente novas inserções, sem alterar respostas, tentativas, classificações, planos ou configurações existentes.

## Como usar na reta final

Faça blocos de 20 a 30 perguntas. Responda antes de olhar. Ao errar, diga o macete em voz alta, avance e retome o assunto ao fim do bloco. Use Só erros e Revisar na aplicação; não memorize a posição da letra.

Dê primeiro atenção a tempdb e DMVs, manutenção sem Agent no PaaS, métricas de uma semana, auditoria, último plano real e ARM versus SSDT. Os itens de outros motores e nomenclatura histórica estão marcados como complementares no metadado do arquivo.

As alternativas das 243 perguntas foram reescritas com distratores tecnicamente próximos. As letras foram equilibradas tanto no conjunto quanto em cada assunto. A ordem de importação não tem três gabaritos consecutivos na mesma letra. Foi conferida a ausência de pistas grosseiras de tamanho da resposta correta.

## Distribuição

| Tema | Perguntas |
| --- | ---: |
| Administração e Automação | 18 |
| Alta Disponibilidade e Recuperação de Desastres | 18 |
| Backup e Recuperação | 15 |
| Desempenho e Otimização | 60 |
| Migração, Implantação e Dimensionamento | 33 |
| Monitoramento e Diagnóstico | 18 |
| Segurança e Acesso | 81 |

Letras corretas distribuídas: A: 61, B: 61, C: 61, D: 60.

## Cuidados com gabaritos anteriores

Não foram copiadas respostas inválidas de Q7133, Q7156, Q7170, Q7219, Q7232, Q7279, Q7320 e Q7388. A regra histórica de upgrade do MySQL em Q7245 foi reformulada considerando a modalidade Flexible Server. Sequências numéricas sem etapas completas foram substituídas por perguntas de dependência e objetivo.

Hipóteses do guia sobre por que você errou não foram tratadas como registro da alternativa escolhida. As novas perguntas exercitam o conteúdo, não a adivinhação de qual distrator foi selecionado.

O campo `verified` identifica revisão com referência técnica nesta preparação; não representa homologação pela Microsoft nem questão oficial da prova. As fontes não confirmadas diretamente permanecem sem esse selo.

## Cobertura das questões com erro

| Questão de origem | Erros registrados | Novas perguntas relacionadas |
| ---: | ---: | ---: |
| 7133 | 1 | 3 |
| 7134 | 3 | 6 |
| 7136 | 1 | 3 |
| 7137 | 1 | 3 |
| 7138 | 1 | 3 |
| 7142 | 1 | 6 |
| 7143 | 2 | 6 |
| 7144 | 1 | 3 |
| 7146 | 1 | 3 |
| 7147 | 5 | 6 |
| 7148 | 1 | 3 |
| 7151 | 4 | 6 |
| 7156 | 2 | 6 |
| 7158 | 1 | 3 |
| 7164 | 1 | 6 |
| 7166 | 1 | 3 |
| 7167 | 1 | 3 |
| 7168 | 1 | 3 |
| 7170 | 1 | 6 |
| 7171 | 1 | 3 |
| 7177 | 1 | 3 |
| 7181 | 1 | 3 |
| 7185 | 1 | 3 |
| 7194 | 1 | 3 |
| 7197 | 1 | 3 |
| 7198 | 1 | 3 |
| 7200 | 1 | 3 |
| 7205 | 1 | 3 |
| 7207 | 1 | 3 |
| 7213 | 1 | 3 |
| 7214 | 1 | 3 |
| 7219 | 1 | 3 |
| 7221 | 1 | 3 |
| 7222 | 1 | 3 |
| 7232 | 1 | 3 |
| 7233 | 1 | 3 |
| 7237 | 1 | 3 |
| 7238 | 1 | 3 |
| 7245 | 1 | 3 |
| 7247 | 2 | 3 |
| 7250 | 1 | 3 |
| 7254 | 1 | 6 |
| 7257 | 1 | 3 |
| 7260 | 1 | 3 |
| 7267 | 1 | 3 |
| 7279 | 1 | 3 |
| 7291 | 1 | 3 |
| 7299 | 1 | 3 |
| 7306 | 1 | 3 |
| 7320 | 5 | 9 |
| 7322 | 1 | 3 |
| 7324 | 1 | 3 |
| 7343 | 1 | 3 |
| 7352 | 1 | 3 |
| 7358 | 1 | 6 |
| 7359 | 1 | 3 |
| 7363 | 1 | 3 |
| 7369 | 1 | 3 |
| 7375 | 1 | 3 |
| 7376 | 1 | 3 |
| 7378 | 1 | 3 |
| 7382 | 1 | 3 |
| 7383 | 1 | 3 |
| 7388 | 1 | 3 |
| 7393 | 1 | 3 |
| 7397 | 1 | 3 |
| 7403 | 1 | 3 |
| 7406 | 1 | 3 |
| 7411 | 2 | 3 |
| 7413 | 1 | 6 |
| 7418 | 1 | 3 |
| 7423 | 1 | 3 |
| 7425 | 1 | 3 |
| 7426 | 1 | 3 |
| 7427 | 1 | 3 |
| 7434 | 1 | 3 |
| 7440 | 2 | 3 |
| 7471 | 1 | 3 |
| 7473 | 1 | 3 |
| 7482 | 1 | 6 |
| 7486 | 1 | 3 |
| 7487 | 1 | 3 |
| 7489 | 1 | 3 |
| 7491 | 1 | 3 |
| 7556 | 2 | 3 |
| 7570 | 1 | 3 |
| 7591 | 1 | 3 |
| 7598 | 1 | 3 |
| 7629 | 2 | 3 |
| 7633 | 1 | 3 |
| 7638 | 2 | 3 |
| 10655 | 1 | 6 |
| 10656 | 1 | 6 |
| 10657 | 1 | 3 |
| 10658 | 1 | 3 |
| 10659 | 1 | 3 |
| 10663 | 1 | 3 |
| 10666 | 1 | 6 |
| 10669 | 1 | 3 |
| 10671 | 1 | 3 |
| 10672 | 1 | 3 |

## Importação

Escolha apenas uma rota: executar `insert-only.sql` no banco correto ou importar `questions.json` na área principal de questões. O importador web atual não deduplica e não deve receber o mesmo arquivo novamente. O SQL é repetível e insere apenas as chaves ausentes. Não importar este arquivo na área Flashcards.

Para revisão de conteúdo, o JSON mantém `reinforcement.source_question_ids`, prioridade e chave estável por pergunta. O importador do aplicativo ignora esse metadado adicional; os campos necessários à experiência de estudo permanecem nos campos normais da questão.
