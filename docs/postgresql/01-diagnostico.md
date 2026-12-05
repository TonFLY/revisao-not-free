# 01 — Diagnóstico (fase 1: auditoria do repositório)

Status: **parcial**. Baseado somente na análise estática do repositório (branch `refactor/postgresql-normalization`, idêntica à `main` no momento da auditoria).
O inventário real do SQL Server (contagens, índices, views, dados duplicados) e a auditoria da VPS **ainda não foram feitos**: faltam acessos (ver `11-pendencias.md`).

## 1. Estrutura
- Aplicação sem framework: front estático em `public/`, API em Vercel Functions (`api/*.js`) e lógica em `lib/*.js`.
- Única dependência de runtime: `mssql@^10`. Sem ORM, sem suíte de testes unificada (`tests/`, `test/`, workflows `mcp-checks` e `study-planner-tests`).
- `vercel.json` consolida muitos recursos em `api/study-plan.js` via `rewrites` (`?mode=...`) para respeitar o limite de funções do plano Hobby. Isso acopla notas, OAuth, MCP, feedback, missão diária, estudos de caso e chat em uma única função.
- `lib/db.js` e `api/_lib/db.js` duplicam a configuração de conexão. `openPool()` usa o pool global do `mssql` e os endpoints o fecham, o que é frágil. Há um pool separado só para tentativas.

## 2. Tabelas do SQL Server identificadas nos scripts `setup.sql` e `sql/*.sql`
| Tabela | Chave | Observações |
|---|---|---|
| `dbo.dp300_questions` | `id` identity | Mistura catálogo e posse: `user_id` + `exam` por linha. Alternativas fixas `option_a..d`, `why_*_wrong` por alternativa, `interaction_json`, `correct_json`, `case_json`, `case_id`, `question_type`, `origin`, `domain_code`, `points`, `realism_level`, `status`, `last_reviewed`. Datas `DATETIME` sem fuso. |
| `dbo.question_attempts` | `attempt_id` bigint | FK para a questão com `ON DELETE CASCADE`. Apagar a cópia da questão apaga o histórico. Guarda `correct_answer` no momento da tentativa (bom). `session_id` guid. |
| `dbo.exam_sessions`, `dbo.exam_session_questions` | — | Simulados. Referenciam o id antigo da questão. |
| `dbo.case_studies`, `dbo.case_study_attempts` | `(user_id, exam, case_id)` | Documento JSON completo duplicado por usuário. `question_id` é texto, sem FK para a questão. |
| `dbo.study_plans`, `study_daily_queues`, `study_daily_topics`, `study_ai_focus_queues`, `study_learning_feedback`, `study_notes`, `study_chat_requests` | `(user_id, exam[, date])` | Dados individuais. Filas e foco guardam ids de questão, provavelmente dentro de JSON. |
| `dbo.dp300_flashcards`, `dp300_flashcard_progress` | id / `(user_id, exam, card_id)` | Cartões por usuário, com FK opcional lógica `source_question_id`. |
| `dbo.dp300_lab_progress` | `(user_id, exam, lab_id)` | Progresso dos labs. |
| `dbo.question_option_comments` | `id` bigint | Comentários anônimos por alternativa (`author_name` livre, `delete_token_hash`). `ON DELETE CASCADE`. Não há conta de autor. |
| `dbo.mcp_oauth_codes`, `mcp_oauth_refresh` | hash | Tokens guardados como hash (bom). |
| `courses.*` (Course, Track, Module, Lesson, Material, LessonProgress, ModuleProgress) | FKs reais | Único módulo já relacional e sem duplicação de conteúdo. |
| `dbo.vw_study_ai_export` | view | Consumida pelo MCP. A definição está em `sql/` e deve ser inventariada no servidor. |

Uso nas consultas do backend (contagem de ocorrências de `dbo.*`): `dp300_questions` 37, `question_attempts` 20, `study_daily_queues` 14.

## 3. Achados críticos de segurança
1. **Não existe autenticação de usuário.** O `uid` vem de `req.query.uid` (`cleanUid`), e `cleanUid` só higieniza caracteres. Qualquer pessoa que souber ou adivinhar um `uid` lê e grava os dados dele. Isso é IDOR por desenho e **bloqueia a monetização**.
2. `Access-Control-Allow-Origin: *` em endpoints que gravam dados.
3. `GET /api/questions` devolve `SELECT *`, o que inclui `correct`, `explanation` e `correct_json`. Os gabaritos vazam para qualquer chamador.
4. `encrypt: false` e `trustServerCertificate: true` em `lib/db.js`: tráfego com o SQL Server sem TLS validado.
5. O MCP usa um token estático global (`MCP_STUDY_TOKEN`), que lê dados de todos os usuários. Existe também um OAuth próprio, protegido por `MCP_OAUTH_ADMIN_PASSWORD` (senha única). Isso precisa de revisão antes de reuso.
6. O `ON DELETE CASCADE` em tentativas e comentários contradiz a regra de preservar o histórico.
7. A senha administrativa e os segredos estão em variáveis de ambiente. Isso é aceitável, desde que nunca sejam versionados. A varredura do histórico git por segredos **ainda não foi feita**.

## 4. Redundância (hipótese a medir no banco)
- `dp300_questions` guarda uma cópia completa por `(user_id, exam)`. O tamanho real da duplicação será medido por fingerprint SHA-256 no inventário somente leitura.
- `case_studies.document` repete o documento do estudo de caso por usuário.
- Os pacotes `study-packs/*/insert-only.sql` e `public/ai-recommendations/*.json` fazem inserção por usuário específico, o que reforça a cópia por usuário.
- Conteúdo de terceiros: `public/labs/*` (Microsoft Learning, com licença própria em `LICENSE-MicrosoftLearning.txt`), `knowledge/*` (CC-BY-4.0) e questões importadas de simulados comerciais (por exemplo, Udemy/TestPrep). **Risco de propriedade intelectual** antes da monetização. É necessário classificar a procedência das questões; a coluna `origin` e `source_name` ajudam, mas não bastam.

## 5. Gargalos e problemas estruturais
- Cada requisição serverless abre ou fecha pool para o SQL Server. Latência de conexão e conexões esgotadas sob carga.
- `SELECT *` com colunas `NVARCHAR(MAX)` em toda a listagem, sem paginação.
- Alternativas fixas A–D (a migração para `ALTER COLUMN ... NULL` mostra que o modelo já foi remendado para outros formatos).
- Datas misturadas: `DATETIME` (local) e `DATETIME2` (UTC). Na migração, é preciso tratar cada coluna como UTC ou local de forma explícita.
- JSON em `NVARCHAR(MAX)` com `ISJSON`. Vai para `JSONB` com validação.

## 6. Dependências do `mssql` a substituir
`sql.NVarChar`, `sql.Char`, `sql.Bit`, `sql.UniqueIdentifier`, `request.input().query()`, `OUTPUT INSERTED`, `ISNULL`, `TOP`, `OFFSET/FETCH`, `SYSUTCDATETIME()`, `sp_getapplock`, `ISJSON`. Todos têm equivalente direto em PostgreSQL com `pg`. Não se justifica um ORM; será uma camada de repositórios com SQL parametrizado.

## 7. Próximos passos
1. Receber credenciais **somente leitura** do SQL Server para o inventário real (ver `11-pendencias.md`).
2. Auditar a VPS por SSH.
3. Modelagem (`02-arquitetura.md` e `03-modelagem.md`) com base em dados medidos.

Nenhum dado de produção foi acessado e nenhum código foi alterado nesta fase.
