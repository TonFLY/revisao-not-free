# 03 — Modelagem Relacional Normalizada (3FN)

## 1. Princípios de modelagem
- **3ª Forma Normal (3FN):** nenhum dado de conteúdo da questão é repetido por usuário; alternativas não são limitadas a `option_a..d`; filas de estudo normalizadas em tabelas de itens (`study_daily_queue_items`, `study_ai_focus_queue_items`) em vez de listas JSON soltas.
- **`JSONB` apenas onde a estrutura é genuinamente dinâmica:** `question_versions.interaction` (drag-and-drop, hot-area, matriz sim/não), `question_versions.answer_key` (gabarito polimórfico), `case_studies.document` e `audit_logs.details`.
- **Imutabilidade:** `question_versions`, `question_options`, `question_attempts` e `audit_logs` possuem trigger `forbid_change()` impedindo `UPDATE`/`DELETE`.
- **Criação sob demanda em `user_questions`:** conceder acesso a uma certificação via `user_certifications` libera imediatamente todas as questões publicadas daquela certificação sem inserir milhares de linhas de progresso antecipadamente.

## 2. Diagrama Entidade-Relacionamento (núcleo)

```mermaid
erDiagram
  users ||--o{ user_roles : possui
  roles ||--o{ user_roles : define
  users ||--o{ user_certifications : acessa
  certifications ||--o{ user_certifications : libera
  certifications ||--o{ certification_domains : contem
  certifications ||--o{ topics : organiza
  certifications ||--o{ question_certifications : agrupa
  questions ||--o{ question_certifications : pertence
  questions ||--o{ question_versions : versiona
  question_versions ||--o{ question_options : alternativas
  question_versions ||--o{ question_assets : anexos
  case_studies ||--o{ question_versions : contextualiza
  users ||--o{ user_questions : progresso
  questions ||--o{ user_questions : rastreada
  users ||--o{ question_attempts : responde
  question_versions ||--o{ question_attempts : congelada_em
  users ||--o{ exam_sessions : realiza
  exam_sessions ||--o{ exam_session_questions : itens
  users ||--o{ study_plans : planeja
  users ||--o{ flashcards : cria
  flashcards ||--o{ flashcard_progress : revisa
  questions ||--o{ legacy_question_map : origem_legada
```

## 3. Relacionamento entre usuários, certificações e monetização

```mermaid
flowchart LR
  U["users"] --> UC["user_certifications (certification_id NULL = todas)"]
  U --> PO["payment_orders (Mercado Pago)"]
  BP["billing_plans"] --> PO
  PO -->|"webhook aprovado (server-side)"| UC
  UC --> C["certifications"]
  C --> QC["question_certifications"]
  QC --> Q["questions (status = published)"]
  U -.->|"criado sob demanda na 1a interacao"| UQ["user_questions"]
  U -.->|"append-only com correct_snapshot"| QA["question_attempts"]
```

## 4. Justificativa das entidades criadas (e omitidas)

| Tabela | Justificativa |
|---|---|
| `users`, `roles`, `user_roles`, `user_sessions` | Identidade real, RBAC e sessões server-side (substitui `?uid=`). |
| `certifications`, `certification_domains`, `topics` | Taxonomia normalizada de certificações (`DP-300`, `DP-600`, `DP-700`, `DP-800`). |
| `questions`, `question_versions`, `question_options`, `question_assets`, `question_certifications` | Catálogo global deduplicado, versionamento imutável, N alternativas e suporte multi-certificação. |
| `case_studies`, `case_study_attempts` | Estudos de caso globais deduplicados por SHA-256 + tentativas individuais isoladas por RLS. |
| `user_certifications`, `billing_plans`, `payment_orders` | Controle de acesso por certificação ou assinatura global, pronto para Mercado Pago. |
| `user_questions`, `question_attempts`, `exam_sessions`, `exam_session_questions` | Estado sob demanda, histórico imutável de tentativas e simulados. |
| `study_plans`, `study_daily_queues`, `study_daily_queue_items`, `study_daily_topics`, `study_ai_focus_queues`, `study_ai_focus_queue_items`, `study_learning_feedback`, `study_notes`, `study_chat_requests` | Planejamento, filas normalizadas com FK real para `questions(id)`, feedback, notas e cota de chat. |
| `flashcards`, `flashcard_progress`, `lab_progress`, `question_comments` | Módulos existentes preservados com integridade referencial. |
| `courses.*` (7 tabelas) | Módulo de cursos já normalizado no SQL Server, portado para `snake_case` + RLS. |
| `migration_runs`, `legacy_question_map`, `dedup_review_queue`, `audit_logs` | Rastreabilidade do ETL, revisão manual de conflitos e trilha de auditoria append-only. |

**Entidades sugeridas no levantamento inicial mas intencionalmente fundidas/omitidas para evitar fragmentação:**
- `question_explanations`: fundida em `question_versions` (relação 1:1 com cada versão imutável; separar criaria um `JOIN` extra sem ganho de normalização).
- `case_study_questions` e `user_case_studies`: no domínio atual, as perguntas de um estudo de caso vivem dentro do documento estruturado (`case_studies.document`) e o progresso é derivado de `case_study_attempts` + acesso via `user_certifications`. Se uma questão do catálogo global referenciar um estudo de caso, usa `question_versions.case_study_id`.
