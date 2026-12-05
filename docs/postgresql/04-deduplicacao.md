# 04 — Deduplicação Inteligente (SHA-256)

## 1. Estratégia
O motor de deduplicação (`lib/dedup.js` e `tools/migration/dedup.js`) aplica normalização Unicode (`NFC`), colapso de espaços em branco irrelevantes e serialização JSON determinística (`stableStringify`) para calcular fingerprints SHA-256 sobre:
- Enunciado (`stem`)
- Alternativas (`question_options`)
- Gabarito (`answer_key`)
- Tipo da questão (`question_type`)
- Estrutura de interação (`interaction`)
- Estudo de caso associado (`case_study_id` / `case_id`)

## 2. Fluxo de importação com deduplicação

```mermaid
flowchart TD
  In["Lote JSON (POST /api/questions/import)"] --> Auth["Valida Sessao + RBAC (admin/editor)"]
  Auth --> Norm["Normalizacao NFC + SHA-256 (exactFp)"]
  Norm --> CheckExact{"exactFp ja existe em question_versions?"}
  CheckExact -->|Sim| Reuse["Reutiliza questao global + vincula certificacao"]
  CheckExact -->|Nao| CheckConflict{"Mesmo enunciado+opcoes com gabarito diferente?"}
  CheckConflict -->|Sim| Review["Insere em dedup_review_queue (status = review)"]
  CheckConflict -->|Nao| Insert["Cria questions + question_versions v1 + question_options + audit_logs"]
```

## 3. Tratamento dos 6 cenários
1. **Exatamente iguais:** mescladas automaticamente em uma única questão global; o vínculo `question_certifications` é preservado.
2. **Pequenas diferenças de formatação (espaços/quebras):** normalizadas antes do SHA-256 e mescladas sem perda de significado.
3. **Alternativas em ordem diferente:** detectadas por `orderInsensitiveFp` e encaminhadas para `dedup_review_queue` (`kind = 'option_order'`).
4. **Explicações diferentes:** a versão mais completa é escolhida na deduplicação em lote; na edição manual, uma nova versão imutável é criada.
5. **Gabaritos conflitantes:** nunca são sobrescritos automaticamente; vão para `dedup_review_queue` (`kind = 'answer_conflict'`) com `status = 'review'`.
6. **Estudos de caso diferentes:** `case_id` entra no hash; enunciados iguais em casos distintos são mantidos separados e sinalizados (`kind = 'case_mismatch'`).

## 4. Medição real no SQL Server legado (`NossaRotina`, 05/12/2026)
| Métrica | Valor medido |
|---|---|
| Linhas originais em `dbo.dp300_questions` | 7.259 |
| Questões únicas por fingerprint exato | 3.905 |
| Duplicidades exatas removíveis | 3.354 (46,2%) |
| Únicas ignorando ordem das alternativas | 3.313 |
| Conflitos de gabarito detectados | 10 grupos |

Com a decisão de iniciar a base PostgreSQL limpa e importar as questões pelo novo endpoint `/api/questions/import`, toda questão já entra deduplicada desde o primeiro lote.
