# 11 — Pendências para o Cutover de Produção

## Concluído nesta entrega (branch `refactor/postgresql-normalization`)
- Auditoria do repositório, inventário somente leitura do SQL Server (`NossaRotina`) e auditoria da VPS.
- Hardening da VPS (usuário `rvadmin` por chave, root/senha desativados, `ufw`, `fail2ban`, `unattended-upgrades`).
- PostgreSQL 17.12 nativo otimizado para 2 vCPU / 3,9 GB, `revisao_migrator` e `revisao_app` (`NOBYPASSRLS`), porta 5432 restrita a `localhost`.
- Modelagem normalizada 3FN (`001`–`004`), RLS, versionamento imutável, deduplicação SHA-256, preparação Mercado Pago.
- Refatoração completa do backend (`api/*`, `lib/*`, `lib/exam/*`, `lib/mcp-*`, `server.js`) sem nenhuma dependência runtime de `mssql`.
- Testes automatizados (7/7 aprovados) + backup criptografado diário validado com restauração (`49` tabelas).

## Pendências que dependem de decisão / autorização do responsável
| # | Item | Impacto |
|---|---|---|
| 1 | **Autorização explícita para o cutover** (subir `server.js` na VPS com Nginx + HTTPS/domínio ou configurar variáveis de ambiente na Vercel) | Nenhuma produção foi alterada até agora; `main` e SQL Server seguem intactos. |
| 2 | **Trocar senhas expostas no chat** (root da VPS no painel do provedor e `sa` do SQL Server) e colocar passphrase na chave local `id_vps` | Segurança operacional. |
| 3 | **Destino externo (off-site) para backups** (bucket S3 compatível / Backblaze B2) | Backups já são criptografados em `/var/backups/revisao/`; falta apenas sincronização externa (pode gerar custo). |
| 4 | **Tela de login no frontend** (`public/`) | O backend já possui `/api/auth/register`, `/api/auth/login`, `/api/auth/logout` e `/api/auth/me`. Até o frontend ser atualizado, é possível usar `ALLOW_LEGACY_UID=true` apenas em transição controlada (desativado por padrão). |
| 5 | **Definir senha inicial da conta `wellington`** e importar os lotes JSON curados via `POST /api/questions/import` | Inicia o catálogo limpo e livre de risco de propriedade intelectual. |
| 6 | **Integração real Mercado Pago** (credenciais, webhook assinado e ativação de planos em `billing_plans`) | Estrutura pronta; cobranças reais não foram ativadas nesta fase. |
