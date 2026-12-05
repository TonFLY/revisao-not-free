# 02 — Arquitetura da Nova Plataforma

## 1. Visão geral e decisões arquiteturais

A reestruturação separa completamente o **catálogo global de conteúdo** (questões, alternativas, explicações, estudos de caso, cursos) do **progresso e estado individual de cada usuário**, eliminando a duplicação de `dbo.dp300_questions` por usuário e preparando a plataforma para monetização via Mercado Pago.

### Decisões-chave
1. **PostgreSQL 17.12 nativo na VPS (Ubuntu 24.04 LTS, 2 vCPU, 3,9 GB RAM):** escolhido sobre Docker para evitar overhead de daemon/rede em 4 GB de RAM, com `shared_buffers = 512MB`, `max_connections = 40`, SCRAM-SHA-256 e `listen_addresses = 'localhost'`.
2. **Driver `pg` com camada de repositórios (sem ORM pesado):** a aplicação não usa ORM hoje; uma camada enxuta de repositórios SQL parametrizados (`lib/pg-db.js` + `lib/repositories/*`) dá controle total de planos de execução, `JSONB`, `ON CONFLICT` e `SET LOCAL app.user_id` para Row-Level Security (RLS).
3. **Isolamento por Row-Level Security (RLS):** todas as tabelas individuais exigem `user_id = app_user_id()`. O papel `revisao_app` tem `NOBYPASSRLS`, impedindo vazamento entre usuários mesmo em caso de bug na camada de aplicação.
4. **Versionamento imutável de questões:** `question_versions` e `question_options` bloqueiam `UPDATE`/`DELETE` por trigger. Corrigir um enunciado ou gabarito cria uma nova versão (`version_no + 1`), preservando integralmente o resultado histórico em `question_attempts`.
5. **Hospedagem da API (Vercel vs. VPS):**
   - **Recomendação: API na VPS atrás de Nginx + HTTPS (Let's Encrypt)**, com o frontend estático opcionalmente na Vercel ou no mesmo Nginx. Reduz latência (acesso local `127.0.0.1:5432`), elimina a exposição da porta 5432 na internet, remove o limite de 12 Vercel Functions do plano Hobby e permite pooling persistente.
   - **Alternativa (manter API na Vercel):** exigiria expor 5432 ou túnel privado com TLS verificado (CA própria/Let's Encrypt), já que IPs de saída da Vercel variam, aumentando superfície de ataque e latência.
   - A refatoração do backend mantém compatibilidade com ambos os modos (handlers Node.js padrão + servidor HTTP opcional para VPS).

## 2. Arquitetura da aplicação

```mermaid
flowchart LR
  User["Navegador / App Web"] -->|HTTPS| Edge["Nginx (VPS) ou Vercel"]
  MCPClient["Cliente MCP / ChatGPT"] -->|HTTPS + OAuth2 Bearer| Edge
  Edge --> API["API Node.js (Express/HTTP ou Functions)"]
  API --> Auth["Autenticação + RBAC + Validação"]
  Auth --> Repo["Camada de Repositórios (pg Pool)"]
  Repo -->|"127.0.0.1:5432 (SCRAM + SET LOCAL app.user_id)"| PG["PostgreSQL 17.12 (revisao)"]
  MP["Mercado Pago (futuro)"] -->|Webhook HTTPS assinado| API
  PG -->|pg_dump criptografado| BKP["Backup local + destino externo"]
```

## 3. Fluxo de autenticação e autorização

```mermaid
sequenceDiagram
  participant C as Cliente
  participant A as API Backend
  participant DB as PostgreSQL (revisao_app)

  C->>A: POST /api/auth/login (handle/email, senha)
  A->>DB: SELECT id, password_hash FROM users WHERE handle=$1
  DB-->>A: registro do usuário
  A->>A: Verifica scrypt/argon2 (timingSafeEqual)
  A->>DB: INSERT INTO user_sessions (user_id, token_hash, expires_at)
  A-->>C: Set-Cookie HttpOnly Secure SameSite=Lax (token)

  C->>A: GET /api/questions?exam=DP-600 (Cookie)
  A->>DB: Valida SHA-256(token) em user_sessions
  A->>DB: Verifica acesso em user_certifications (server-side)
  A->>DB: BEGIN; SET LOCAL app.user_id = '<id>';
  A->>DB: SELECT catálogo publicado (sem answer_key) + progresso RLS
  DB-->>A: Questões + status individual
  A-->>C: 200 OK (sem gabarito antes da tentativa)
```

## 4. Separação de papéis no banco

| Papel PostgreSQL | Uso | Privilégios |
|---|---|---|
| `postgres` | Administração do cluster (somente local/root) | Superusuário |
| `revisao_migrator` | Migrations e ETL | Dono do banco `revisao` e schemas `public`/`courses`; sem superusuário |
| `revisao_app` | Runtime da API e MCP | Privilégio mínimo (`SELECT` no catálogo, `INSERT`/`UPDATE` no progresso, `INSERT`-only em tentativas e `audit_logs`, `NOBYPASSRLS`) |
