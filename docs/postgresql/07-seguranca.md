# 07 — Segurança da Aplicação e Banco de Dados

## 1. Controles implementados (OWASP Top 10 / ASVS)

| Risco | Mitigação aplicada |
|---|---|
| **Broken Access Control / IDOR** | Substituição do `?uid=` confiável por sessões server-side (`user_sessions`, token aleatório 256 bits armazenado em SHA-256, cookie `HttpOnly; SameSite=Lax; Secure`). Todas as tabelas individuais protegidas por **Row-Level Security (RLS)** com `SET LOCAL app.user_id` + papel `revisao_app` com `NOBYPASSRLS`. |
| **Escalada de privilégios** | RBAC real (`roles`, `user_roles`). O papel `revisao_app` não pode conceder `user_certifications` nem alterar `user_roles` arbitrariamente. Endpoints de escrita no catálogo exigem `admin` ou `editor`. |
| **Vazamento de gabaritos** | `GET /api/questions`, `GET /api/exam/session` (enquanto `in_progress`) e ferramentas MCP (`get_study_context`, `get_study_ai_export`) **nunca expõem `answer_key` / `correct`** para estudantes antes da resposta. |
| **SQL Injection** | 100% das consultas usam parâmetros posicionais `$1, $2...` via `pg`. Nenhum valor do usuário é concatenado em SQL. |
| **Adulteração de histórico** | Triggers `forbid_change()` impedem `UPDATE`/`DELETE` em `question_versions`, `question_options`, `question_attempts` e `audit_logs`. `revisao_app` possui apenas `INSERT`/`SELECT` em tentativas e auditoria. |
| **Exposição do PostgreSQL** | `listen_addresses = 'localhost'`, porta `5432` fechada no `ufw`, autenticação `scram-sha-256`, senhas geradas na VPS em `/root/.revisao/db-secrets.env` (`chmod 600`). |
| **Hardening da VPS** | Usuário não-root `rvadmin`, `PermitRootLogin no`, `PasswordAuthentication no`, `AuthenticationMethods publickey`, `ufw` negar entrada por padrão (só 22/tcp), `fail2ban` ativo no SSH, `unattended-upgrades` ativo. |
| **Segurança na monetização (Mercado Pago)** | `billing_plans` e `payment_orders` validam preço, moeda (`BRL`), idempotência e status exclusivamente no servidor; frontend nunca define status de pagamento ou validade de assinatura. |

## 2. Modo de transição legado (`ALLOW_LEGACY_UID`)
Por padrão, `ALLOW_LEGACY_UID` fica **desativado** (`false`): toda rota exige sessão autenticada (`401` sem cookie/Bearer válido). Apenas se o administrador ativar explicitamente `ALLOW_LEGACY_UID=true` em ambiente controlado o `?uid=` volta a resolver usuários existentes durante a atualização da tela de login no frontend.

## 3. Ações pendentes de segurança operacional
- Trocar a senha de `root` da VPS no painel do provedor e a senha do `sa` do SQL Server (expostas durante o setup).
- Proteger a chave privada local `id_vps` com passphrase (`ssh-keygen -p -f id_vps`).
- Configurar rate limiting por IP no Nginx ao publicar a API na VPS com HTTPS (Let's Encrypt).
