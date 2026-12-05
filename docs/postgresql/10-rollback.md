# 10 — Backup, Recuperação e Rollback

## 1. Estratégia de backup no PostgreSQL (VPS)
- **Ferramenta:** `pg_dump -Fc` (formato custom compactado) executado diariamente às 03:30 UTC via `/etc/cron.d/revisao-backup`.
- **Criptografia:** AES-256-CBC com PBKDF2 (`200.000` iterações) e chave exclusiva de 256 bits em `/root/.revisao/backup.key` (`chmod 600`, somente root), acompanhado de checksum `.sha256`.
- **Retenção local:** 14 dias em `/var/backups/revisao` (`chmod 700`).
- **Teste de restauração:** `/usr/local/sbin/revisao-restore-test.sh` valida o SHA-256, descriptografa, restaura em banco temporário `revisao_restore_test`, confere a contagem de tabelas e remove o banco temporário.
- **Armazenamento externo (off-site):** pendente de definição de bucket S3 compatível / Backblaze B2 pelo responsável (ver `11-pendencias.md`). O arquivo `.dump.enc` já nasce criptografado e pronto para `rclone copy` ou `aws s3 cp`.

## 2. RPO e RTO realistas
| Cenário | RPO | RTO |
|---|---|---|
| Backup diário (`pg_dump` criptografado) | até 24 h | ~10–15 min |
| Futuro: com `WAL archiving` / `pgBackRest` em S3 | ~5 min (PITR) | ~15–20 min |

## 3. Plano de rollback antes e após o cutover
1. **Antes do cutover:** a produção na Vercel continua apontando para o SQL Server (`NossaRotina`), e a branch `main` permanece intocada. Zero impacto.
2. **Critérios para acionar rollback após o cutover:**
   - Taxa de erro 5xx > 2% por mais de 5 minutos.
   - Falha de autenticação/RLS ou indisponibilidade do PostgreSQL.
3. **Procedimento de rollback:**
   - Reverter as variáveis de ambiente / deploy para a versão anterior apontando para o SQL Server (que permanece preservado em modo standby).
   - **Atenção:** caso o PostgreSQL já tenha recebido novas gravações (novas questões importadas ou novas tentativas), o retorno definitivo ao SQL Server exige exportar o delta do PostgreSQL (`created_at >= <hora_do_cutover>`) antes de religar escritas no legado, para não haver perda de dados.
