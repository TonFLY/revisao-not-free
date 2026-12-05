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


## 8. Inventário real do SQL Server (somente leitura, `NossaRotina`, 05/12/2026)

Banco de 336 MB, dois bancos de usuário no servidor. `SwapCoreLicensing` não pertence ao projeto e não foi acessado.
Acesso por consultas `SELECT` apenas, com guarda no código (`tools/migration/mssql-ro.js`). Nenhuma escrita foi feita na origem.

### Tabelas (linhas)
`dp300_questions` 7.259 · `question_attempts` 3.573 · `udemy_clean_questions` 521 · `dp300_flashcards` 342 · `exam_session_questions` 208 · `dp600_classification_backup` 156 · `study_learning_feedback` 58 · `study_daily_queues` 49 · `case_study_attempts` 39 · `study_daily_topics` 30 · `study_chat_requests` 25 · `exam_sessions` 18 · `dp300_lab_progress` 13 · `mcp_oauth_codes` 12 · `case_studies` 6 · `study_plans` 5 · `mcp_oauth_refresh` 4 · `study_ai_focus_queues` 2 · `question_option_comments` 2 · `study_notes` 1 · `mcp_user_map` 1 · `dp300_flashcard_progress` 1 · módulo `courses.*` (Course 1, Track 9, Module 43, Lesson 345, Material 382, LessonProgress 19).
Tabelas vazias e sem relação com o app de estudos (provável app anterior): `usuarios`, `familias`, `membros_familia`, `tarefas`, `conclusoes`, `inscricoes_push`.
Objetos: views `v_question_performance`, `vw_study_ai_export`, `vw_study_ai_feedback_export`; procedures `ImportDpQuestions` e `sp_limpa_tudo` (**destrutiva**, não será migrada nem executada); trigger `trg_dp300_questions_status`.

### Duplicidade em `dp300_questions`
| Métrica | Valor |
|---|---|
| Linhas originais | 7.259 |
| Fingerprints exatos únicos (enunciado, alternativas, gabarito, tipo, interação, caso) | **3.905** |
| Linhas redundantes por duplicidade exata | 3.354 (46,2%) |
| Únicos ignorando a ordem das alternativas | 3.313 |
| Enunciados únicos | 3.287 |
| Grupos com mesmo enunciado e conteúdo diferente | 586 |
| Grupos com mesmo enunciado e **gabaritos conflitantes** (revisão manual) | 10 |
| Tentativas órfãs | 0 |
| Tentativas cujo usuário/exame difere da cópia da questão | 0 |

Observações:
- `user_id` é texto livre. Há contas de teste e variações do mesmo usuário (`Thiago Brenner Hard` e `thiagobrennerhard`, ambas com 507 questões, além de `thiagobrenner`, `thiagobrennerdp600` e outras). A consolidação de identidades depende de decisão de negócio e **não será automática**.
- Como as tentativas nunca apontam para a cópia de outro usuário, a regra de remapeamento é segura: tentativa → id antigo → questão global.
- Questões `real` (≈3.747) têm formatos `single_choice`, `multi_select`, `hotspot_dropdown`, `build_list`, `drag_drop`, `yes_no_matrix` e `hot_area`. Todos precisam ser suportados.
- Procedência: 994 sem fonte e 507 com fonte vazia. Há fontes citando ExamTopics e CertiAce, o que é **risco de propriedade intelectual** para monetização. O campo `origin_license_status` do novo modelo começará como `unreviewed`.
- A tabela `udemy_clean_questions` (521) tem origem comercial. Será importada para staging, mas **não será publicada** até haver decisão.
