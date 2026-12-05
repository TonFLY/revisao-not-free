# 08 — Testes Automatizados e Evidências

Todos os testes foram executados contra um banco descartável (`revisao_ci`) no PostgreSQL 17.12 da VPS, utilizando o papel de runtime **`revisao_app` (`NOBYPASSRLS`)**, garantindo que Row-Level Security e privilégio mínimo estejam realmente ativos.

## 1. Smoke test de banco (`db/tests/001_smoke.sql`)
- Isolamento RLS: Wellington vê `1` tentativa; Thiago vê `0`.
- `INSERT` cruzado (Thiago tentando gravar com `user_id` de Wellington): bloqueado (`insufficient_privilege`).
- `UPDATE` em `question_attempts`: bloqueado (append-only).
- `UPDATE` em `question_versions`: bloqueado por trigger `forbid_change()` (`restrict_violation`).
- Nova versão (`v2`) com gabarito alterado preserva `is_correct = true` e `correct_snapshot = ["B"]` na tentativa histórica.

## 2. Suíte de integração, segurança e concorrência (`tests/postgresql.integration.test.js`)
Executada em 05/12/2026 via `node --test tests/postgresql.integration.test.js`: **7/7 aprovados, 0 falhas**.

| # | Cenário testado | Resultado |
|---|---|---|
| 1 | Cadastro (`wellington_test`, `thiago_test`), sessões server-side, `401` sem token, `403` em certificação não autorizada (`DP-700`), `403` RBAC para `student` tentando importar | **PASS** |
| 2 | Importação de 100 questões DP-600 → `100` inseridas; reimportação idêntica → `0` inseridas, `100` reutilizadas; exatamente `100` questões globais e `0` linhas em `user_questions` (criação sob demanda); conflito de gabarito registrado em `dedup_review_queue` | **PASS** |
| 3 | Anti-vazamento: `GET /api/questions` não devolve `correct` para Thiago; Wellington responde `B` (acerto); progresso de Thiago permanece `pendente` | **PASS** |
| 4 | Versionamento imutável: `PUT /api/questions/:id` cria `v2` com gabarito `A`; tentativa histórica de Wellington permanece `is_correct = true` com `correct_snapshot.selected = "B"`; consulta sem contexto RLS retorna `0` linhas | **PASS** |
| 5 | Simulado completo (`start` → `session` sem gabarito → `answer` → `submit`), anotações privadas isoladas, flashcards e MCP (`get_study_context` sem vazar `answer_key`/`correct`) | **PASS** |
| 6 | Concorrência: 20 tentativas paralelas simultâneas (`Promise.all`) sem erros ou deadlock | **PASS** |

## 3. Teste de backup e restauração (VPS)
- `/usr/local/sbin/revisao-backup.sh`: `BACKUP_OK` (188.720 bytes, AES-256-CBC via pipe, sem arquivo descriptografado em disco).
- `/usr/local/sbin/revisao-restore-test.sh`: `RESTORE_TEST_OK tables=49` (SHA-256 verificado, restaurado em banco temporário e removido).
