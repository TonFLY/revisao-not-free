# Revisão SaaS

- A base comercial é `feat/saas-rls-access`. Preserve o histórico a partir de `8b582839` e use um worktree separado se houver alterações locais.
- Use somente fixtures sintéticas. Rode a integração em PostgreSQL descartável e use `npm run dev:local` para a homologação persistente, conforme `docs/TESTE_LOCAL.md`. Preserve RLS, Google OIDC, Mercado Pago, autorização administrativa, auditoria e a lista explícita de arquivos públicos.
- Execute `npm ci --ignore-scripts`, `npm run build:saas-glass` e os testes de `.github/workflows/saas-rls-tests.yml`. Para a integração, use `node scripts/test-saas-native.mjs`.
- Consulte o grafo com `graphify query`, `graphify def` ou `graphify callers` e confira as relações no código. Execute a extração local com `GRAPHIFY_BACKEND=none`, `GRAPHIFY_QUERY_LOG_DISABLE=1` e `graphify extract . --code-only`. Mantenha `graphify-out/` fora do Git e da publicação.
- Use `rtk git status`, `rtk read` e `rtk gain` com prefixo explícito enquanto o hook aguarda revisão. Leia o diff integral na revisão.
- Revise a entrega com a skill local `ponytail-review`. Consulte `docs/SAAS_CODEX_CONTINUIDADE.md` para ativação, evidências e reversão.

@RTK.md
