# 09 — Performance e Benchmark

## 1. Comparativo estrutural (SQL Server legado vs. PostgreSQL 17.12 normalizado)

| Indicador | SQL Server legado (`NossaRotina`) | PostgreSQL 17.12 (`revisao`) |
|---|---|---|
| Armazenamento de questões | 7.259 linhas (46,2% duplicadas por usuário) | 1 cópia global por questão única (0% duplicação entre usuários) |
| Crescimento para 10.000 usuários × 500 questões | até 5.000.000 linhas completas | 500 questões globais + linhas leves em `user_questions` apenas sob demanda |
| Tamanho do banco (base limpa + 100 questões de teste) | 336 MB (legado acumulado) | 11 MB |
| Consumo de RAM na VPS (2 vCPU, 3,9 GB) | — | ~447 MB usados, ~3,47 GB livres, 0 MB swap |
| Latência interna da consulta principal (`EXPLAIN ANALYZE`) | — | **1,15 ms** (50 questões DP-600 + progresso RLS, `shared hit=25`, 0 leituras em disco) |

## 2. Evidência `EXPLAIN (ANALYZE, BUFFERS)` (PostgreSQL 17.12 na VPS)
Consulta avaliada: listagem de 50 questões publicadas da `DP-600` com `LEFT JOIN user_questions` (RLS ativo):
- `InitPlan`: `Index Scan using certifications_code_key` (`0.078 ms`, `shared hit=2`)
- `user_questions`: `Bitmap Index Scan on user_questions_status_ix` (`0.090 ms`, `shared hit=4`)
- `Limit` (50 linhas): `actual time=1.136..1.151 ms`, `shared hit=25` (100% em cache de buffers)
- `Planning Time`: `6.917 ms` (primeira compilação; cai para < 1 ms com prepared statements/plan cache)

## 3. Latência percebida vs. execução no banco
Durante os testes executados a partir da estação local via túnel SSH remoto (Brasil → VPS), cada round-trip TCP/SSH acrescentou ~120–160 ms. Isso confirma a recomendação arquitetural de **hospedar a API Node.js (`server.js`) na própria VPS atrás do Nginx**, onde o RTT até `127.0.0.1:5432` é < 0,5 ms e a resposta total da API fica em poucos milissegundos.
