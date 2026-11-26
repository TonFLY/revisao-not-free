# Estudos de caso

Novo módulo em `/cases.html`, acessível por **Estudos de caso**. Não lê nem altera `dbo.dp300_questions`, `dbo.question_attempts` ou as filas do modo Estudar.

- Catálogo do perfil e certificação ativos, importação JSON própria e modelo para baixar.
- Índice de seções com conteúdo livre: ambiente atual, requisitos de negócio, requisitos técnicos, problemas e outras seções do arquivo.
- Questões com duas a doze alternativas, escolha única ou múltipla seleção. Confirmação, correção integral no servidor, explicação e resultado do caso.
- Consulta ao cenário sem perder a seleção; progresso confirmado no SQL Server; retomada de respostas; reenvio com identificador idempotente.

## Instalação

`sql/case-studies.sql` cria duas tabelas novas de forma idempotente. O handler o executa no primeiro acesso; em contas sem permissão de DDL, execute-o com uma conta administrativa antes de testar. Não há migração das questões antigas nem conteúdo da CertiAce pré-carregado. O modelo é um exemplo didático identificado como tal.

`/api/case-studies` é um rewrite para `/api/study-plan?mode=cases`, que despacha para `lib/case-studies-handler.js`. O includeFiles da função inclui `sql/*.sql`, preservando a carga do script de anotações. A contagem de funções continua em 11 (excluindo helpers em `api/_lib`).

## Importação

Use `public/case-study-example.json`. Envelope `version: "1.0"`, `cases: []`; cada caso tem `id`, `title`, `sections` e `questions`. Cada seção tem `id`, `title`, `content` em texto puro. Questão: `id`, `question`, `type` (`single_choice` ou `multi_select`), `options` com `id` e `text`, `correct` como lista de IDs e `explanation`. Máximo: 20 casos por lote, 200 questões por caso, 20 seções por caso e arquivo de 2 MB. IDs não podem se repetir dentro do mesmo nível. O caso pertence ao perfil/exame ativo, sem aceitar proprietário informado no arquivo.

Importar novamente conteúdo idêntico não duplica o caso. O mesmo ID com conteúdo diferente gera conflito; use outro ID. Formatos interativos diferentes são recusados explicitamente. Questões comuns importadas pela plataforma continuam no módulo atual.

## Validação e publicação

`node --test test/case-studies.test.js test/hobby-function-budget.test.js` valida domínio, isolamento e orçamento. Testes de interface em fixture controlada não substituem teste com SQL Server. A configuração existente bloqueia deploy automático de `feat/*` e `fix/*`; a implementação deve ser revisada na PR antes de publicar.
