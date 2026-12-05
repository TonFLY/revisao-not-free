# 11 — Pendências

## Bloqueios que dependem do responsável pelo projeto
| # | Item | Motivo |
|---|---|---|
| 1 | Acesso **somente leitura** ao SQL Server (host, porta, banco, usuário com `db_datareader`/`VIEW DEFINITION`) | Inventário real, medição de duplicidade e ETL. Passar por variáveis de ambiente locais ou gerenciador de segredos. **Nunca no chat, no git ou em logs.** |
| 2 | Acesso SSH à VPS (de preferência chave dedicada, usuário não-root com sudo) | Auditoria e instalação do PostgreSQL. |
| 3 | Decisão de negócio: política de uso de questões de terceiros (simulados comerciais, Microsoft Learn/labs) antes da monetização | Risco de propriedade intelectual. |
| 4 | Decisão: manter a API na Vercel ou levá-la para a VPS | Vantagens e desvantagens serão apresentadas em `02-arquitetura.md`. |
| 5 | Armazenamento externo para backups (S3 compatível, Backblaze, etc.) | Backup fora da VPS. Pode gerar custo. |

## Pendências técnicas
- Inventário real do SQL Server (views, procedures, triggers, índices, contagens).
- Varredura de segredos no histórico git.
- Todas as demais etapas (modelagem, ETL, backend, testes, benchmark, backup).

Nada foi concluído além do diagnóstico estático.
