# Fase 2 — autenticação Google e sessão PostgreSQL

> Registro da fase 2. A fase 3 acrescentou migration 010 e workspace comercial.
> Consulte [SAAS_STUDY_CATALOG.md](SAAS_STUDY_CATALOG.md) para o catálogo atual.

Implementação comercial em `feat/saas-rls-access`. Não aplicar no banco pessoal, não fazer
merge em main, não reutilizar o proxy Vercel/VPS anterior. A migration 009 é aditiva
salvo revogação intencional das sessões antigas. O backend continua Node.js CommonJS e
PostgreSQL; Google OpenID Connect (OAuth 2.0 Authorization Code + PKCE) substitui o login
local nesta edição. Sem Firebase, sem Firestore, sem armazenamento de senha ou tokens Google.

## Fluxo e garantias

1. POST /api/auth/google/start (origem exata) gera state, nonce, verifier e cookie
   aleatório de correlação. O PostgreSQL guarda os hashes do state e browser,
   nonce/verifier e prazo de 10 minutos; o endpoint fornece apenas a URL Google.
2. GET /api/auth/google/callback consome o state uma vez, vinculado ao cookie. O servidor
   troca o code com Google, verifica assinatura do ID token com google-auth-library,
   emissor, destinatário, expiração, nonce, e-mail verificado e sub.
3. `user_identities(provider,subject)` vincula o sub estável a users.id. Novos usuários
   recebem exclusivamente student e nenhum grant de certificação. Não associamos
   contas legadas por e-mail, mesmo que verificado. Colisões exigem revisão administrativa.
   E-mail/nome iniciais são guardados; mudança de e-mail no Google não altera a chave
   e não transfere papéis nem assinatura. Não importar identidades pessoais.
4. O token opaco local fica em cookie __Host-revisao_sid, HttpOnly, Secure,
   SameSite=Lax, Path=/ e sem Domain; no banco só SHA-256. A sessão nasce com sete dias
   absolutos, expira por uma hora de inatividade (last_seen gravado no máximo a cada
   cinco minutos), é rotacionada no login e revogada no logout. Contas suspensas não
   autenticam. APIs não aceitam uid, senha, Bearer ou token vindo do frontend.
5. `revisao_auth` é um papel separado: executa apenas funções SECURITY DEFINER
   específicas; não consulta/escreve diretamente tabelas de identidade/sessão nem
   conteúdo. `revisao_app` não executa funções de autenticação, não lê hashes de senha,
   nem concede roles, planos ou acessos. A aplicação é o limite confiável da verificação
   do ID token: nunca exponha as credenciais de qualquer papel ao cliente.
6. Mutações HTTP exigem Origin exatamente igual a APP_ORIGIN; CORS com credenciais
   desabilitado. CSP estrita, no-store, no-referrer, proteção contra framing e limitador
   local de tentativas. O limitador por socket é por instância; atrás de proxy, o socket
   pode representar vários alunos. Configure rate limiting no proxy antes do lançamento.

A nova entrada comercial (`public/saas.html`, CSS, JS) verifica /api/auth/me e /api/access,
exibe as certificações liberadas/bloqueadas, atualiza permissões e encerra a sessão.
Nenhuma identidade/tokens/grants são armazenados em localStorage. A interface de estudo
pessoal continua versionada, mas não é servida nesta edição: contém configurações,
integrações, conteúdo pessoal e pressupostos de autenticação antiga. A fase 3 adapta
progressivamente os fluxos de estudo, simulados, flashcards e materiais sob a nova identidade.
Isto é uma entrega de autenticação e conta, não uma edição pronta para cobrar ou estudar em produção.

## Provisionamento — ambiente isolado

1. Em um PostgreSQL vazio ou snapshot descartável da edição comercial, crie antes de
   migrar `revisao_migrator` (owner), `revisao_app` e `revisao_auth`. Os últimos dois
   são LOGIN, NOSUPERUSER, NOCREATEROLE, NOCREATEDB, NOBYPASSRLS, sem memberships
   entre eles ou no owner. Use senhas únicas do gerenciador de segredos e CONNECT ao
   banco comercial apenas. Não conceda SELECT/INSERT/UPDATE de tabelas ao auth role.
   Exemplo de estrutura (configure senhas separadamente por canal seguro):

   ```sql
   CREATE ROLE revisao_auth LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
   -- O papel revisao_app já deve existir na edição comercial.
   ```

   Rode migrations 001–009 como migrator (`npm run migrate`); a 009 aplica os grants
   somente se roles já existirem. Não carregue sessões ou perfis pessoais. Revise a
   conta seed da migration 004 antes de publicar, conforme SAAS_RLS_ACCESS.md.
2. No [Google Cloud Console](https://console.cloud.google.com/apis/credentials), configure
   a tela de consentimento e um OAuth Client ID do tipo **Web application**, inicialmente
   em Testing com seus usuários de teste. Cadastre a URI exata (substitua o domínio):

   ```
   https://staging.seu-dominio.com/api/auth/google/callback
   ```

   Autorize os escopos openid, email, profile; não é necessário acesso a Drive/Gmail.
   Guarde client ID e client secret no servidor. Consulte a documentação do Google
   (https://developers.google.com/identity/openid-connect/openid-connect).
3. Variáveis de ambiente (nomes, sem valores secretos reais):

   ```dotenv
   NODE_ENV=production
   APP_ORIGIN=https://staging.seu-dominio.com
   GOOGLE_CLIENT_ID=<OAuth client ID>
   GOOGLE_CLIENT_SECRET=<secret em cofre>
   REVISAO_SAAS_DB_CONFIRMED=true
   ALLOW_LEGACY_UID=false
   PGHOST=<host comercial>
   PGPORT=5432
   PGDATABASE=<banco comercial>
   PGUSER=revisao_app
   PGPASSWORD=<senha app>
   AUTH_PGPASSWORD=<senha revisao_auth>
   PGSSLMODE=verify-full
   HOST=127.0.0.1
   PORT=3000
   ```

   Os pools compartilham host/banco e TLS, mas usam credenciais distintas. Se usar
   DATABASE_URL, o pool auth substitui usuário/senha pelo role revisao_auth e AUTH_PGPASSWORD.
   Start: `npm ci --ignore-scripts`, `npm start` (env já carregado pelo service manager);
   a aplicação falha se oauth estiver sem configuração, migrations/roles estiverem
   incorretas ou DB comercial não tiver sido confirmado.
   Para HTTP localhost exclusivamente de dev, use NODE_ENV=development,
   AUTH_ALLOW_INSECURE_LOCALHOST=true e APP_ORIGIN=http://127.0.0.1:3000
   com URI correspondente no Google. Nunca habilite essa exceção em staging público.
4. Nginx/reverse proxy entrega HTTPS e encaminha todas as rotas a Node; não sirva
   pasta public diretamente. Restrinja acesso ao DB, não registre query strings
   do callback OAuth/cookies, use HSTS na borda e limites de requisição.
   Não configure ALLOWED_ORIGINS para adicionar origens externas.
   Limpe registros antigos de auth_oauth_states/user_sessions por job do migrator.
5. Valide login real em staging com o Client ID cadastrado. Critérios: entrar com conta
   de teste, ver student sem assinatura; conceder grant manual por SQL no banco
   isolado; atualizar dashboard; revogar; sair; reabrir browser; verificar que outro
   usuário não acessa o grant. Nenhum segredo nem token no console/network do frontend
   exceto os cookies protegidos do navegador e state público e efêmero.
   Não autorizar cobrança ou deploy comercial nesta fase.

## Testes

- `node --test test/google-auth.test.js` (claims e PKCE/config).
- `tests/saas-rls.integration.test.js`: migrations 001–009 no PostgreSQL nativo 17,
  papéis separados, persistência por subject, conflito de email, estado inválido/
  expirado/reutilizado, sessão rotacionada, expiração/suspensão/logout, origem CSRF,
  shell/rotas e regressões RLS. Troca Google simulada por injeção de dependência
  somente no handler criado pelo teste, nunca exposta como modo do runtime.
- `scripts/test-saas-native.mjs` inicia PostgreSQL 17 descartável, sem Docker,
  somente TCP loopback. Workflow instala pacote de teste fixado em 17.12.0-beta.19
  fora do projeto; não é dependência de produção. Suíte nunca usa o banco pessoal.
- Teste opcional Chromium: RUN_SAAS_BROWSER=1, playwright local e
  SAAS_BROWSER_EXECUTABLE apontando para Chromium instalado. Se playwright não
  estiver no node_modules use SAAS_BROWSER_MODULE com o caminho do módulo.
- Suite legada `tests/postgresql.integration.test.js` exige login por senha/UID antigo,
  portanto não representa o contrato desta branch comercial; mantida para referência
  da aplicação pessoal. Usar o workflow SaaS.

## Próximas ações

Fase 3: migrar interface de estudo adaptando os recursos existentes à sessão real,
revisar JSON de interação, licenciamento, materiais individuais e assets privados.
Fase 4: integração Mercado Pago, entitlements sem confiar em parâmetros do cliente.
Antes de abrir ao público: revisão de segurança, Google OAuth consentimento e
verificação aplicável, testes de carga, LGPD, backup/restore e observabilidade.

### Resultado local

- PostgreSQL 17.12 nativo: 9/9 (suíte e oito subtestes), migrations 001–009.
- 26/26 testes unitários e regressões selecionadas.
- Chromium headless: entrada, sessão sintética via API e DB reais, catálogo correto,
  viewport móvel e logout aprovados.
- `npm ci --ignore-scripts` validado. A troca real de code com Google depende
  de credenciais e domínio de staging; teste de provedor usa identidade sintética.
- A pipeline anterior falhou durante a inicialização de contêineres (antes dos testes);
  a nova execução usa o mesmo PostgreSQL nativo descartável validado localmente.
