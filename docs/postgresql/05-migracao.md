# 05 — Estratégia de Migração e Carga

## 1. Decisão de negócio (05/12/2026)
Após o diagnóstico e inventário somente leitura do SQL Server (`NossaRotina`), o responsável pelo projeto decidiu **não migrar os dados legados** do SQL Server para o PostgreSQL, optando por iniciar com o catálogo normalizado limpo e subir as questões autorizadas diretamente via `/api/questions/import` (com deduplicação SHA-256 embutida).

O banco SQL Server de origem permanece **100% intacto**, sem nenhuma operação de escrita, `DELETE` ou alteração estrutural.

## 2. Ferramental ETL preservado (caso seja necessário no futuro)
Mesmo sem executar a carga legada em produção, todo o pipeline idempotente foi implementado e versionado em `tools/migration/`:
- `mssql-ro.js`: cliente somente leitura com guarda em código rejeitando qualquer comando fora de `SELECT`/`WITH`.
- `inventory.js` e `measure-duplicates.js`: inventário e medição de duplicidade.
- `etl.js`: extração, deduplicação, carga transacional idempotente e registro em `migration_runs` + `legacy_question_map`.
- `reconcile.js`: reconciliação independente origem vs. destino.

## 3. Fluxo de migração / carga

```mermaid
flowchart LR
  SQL["SQL Server (somente leitura)"] -.->|"Opcional / nao executado por decisao"| ETL["tools/migration/etl.js"]
  JSON["Lotes JSON curados"] --> API["POST /api/questions/import"]
  API --> Dedup["lib/dedup.js (SHA-256)"]
  Dedup --> PG["PostgreSQL 17.12 (revisao)"]
  PG --> Rec["Validacao / Testes Automatizados"]
```

## 4. Migrations aplicadas na VPS (`revisao`)
Todas aplicadas pelo papel `revisao_migrator` (sem superusuário) e rastreadas em `public.schema_migrations` com checksum SHA-256:
1. `001_core.sql`: identidade, RBAC, certificações, catálogo global, versionamento imutável, progresso sob demanda, tentativas append-only, RLS e auditoria.
2. `002_courses_and_chat.sql`: schema `courses.*` (7 tabelas) e `study_chat_requests` com RLS.
3. `003_views_auth_monetization.sql`: `user_sessions`, `billing_plans`, `payment_orders` (Mercado Pago) e views `v_question_performance`, `vw_study_ai_export`, `vw_study_ai_feedback_export`.
4. `004_app_catalog_grants.sql`: seed das certificações (`DP-300`, `DP-600`, `DP-700`, `DP-800`), administrador `wellington` e privilégios mínimos de importação para `revisao_app`.
