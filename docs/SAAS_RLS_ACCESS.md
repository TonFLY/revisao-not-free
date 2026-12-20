# SaaS — fundação de autorização e Row-Level Security

> Registro da fase 1. A fase 2 acrescentou migration 009, login Google e role dedicada.
> Para configurar o ambiente atual, use [SAAS_GOOGLE_AUTH.md](SAAS_GOOGLE_AUTH.md);
> login por senha e interface pessoal não são mais servidos na edição comercial.

Branch isolada: `feat/saas-rls-access`. Base: main 7d5f83b. Não fazer merge na edição pessoal.
Esta entrega NÃO cria repo novo, não habilita cobrança, não cria OAuth Google, não modifica
a instância PostgreSQL/VPS original e não é uma versão comercial pronta para produção.

## Decisões implementadas

- Migration aditiva `008_saas_rls_access.sql`, preservando checksums das 001–007.
- Um grant válido em `user_certifications`: conta ativa, certificação ativa, origem diferente
  de legacy, starts_at <= now(), ends_at nulo ou futuro, revoked_at nulo. NULL certification_id
  significa todas as certificações ativas. Admin tem acesso às certificações ativas.
  Editor administra catálogo, mas não recebe automaticamente os direitos de aluno.
- Identidade vem exclusivamente da sessão validada no servidor. `uid`, body e o env antigo
  ALLOW_LEGACY_UID nunca concedem acesso. `lookupCertificationId` não cria certificação.
- `withUserContext` usa transação e GUC local: o cliente não recebe credenciais de DB.
  Políticas restritivas somam validade a ownership. Políticas no catálogo limitam os objetos
  compartilhados por associação à certificação; publicação requer status e license_status.
  Conteúdos sem aprovação não são publicados aos alunos, mesmo se importados anteriormente.
- Role revisao_app é não-owner, sem BYPASSRLS e sem poder conceder papéis, grants ou pagamentos.
  Cadastro usa função SECURITY DEFINER restrita a student. Views usam security_invoker
  e agregam sem multiplicar tentativas por grants sobrepostos.
- Proteção adicional das referências (versões/tentativas, questões do simulado, flashcards).
  Após revogação, progresso pago fica oculto e preservado; não ocorre exclusão.
- Acesso a favoritos/status verifica a questão e certificação. Gabarito comum só após
  tentativa persistida naquela versão e certificação, não pelo status editável.
  Simulado ativo também impede uso do endpoint de tentativa comum para as mesmas questões.
- Endpoints de cursos verificam o curso real: mapeamento curso → certificação inicialmente
  vazio (preencher com conteúdos aprovados); não confiam em exam ou catálogo local.
- `GET /api/access` disponibiliza {certifications:[{code,name,accessible}]} para o frontend.
- As integrações pessoais Tutor/MCP/Gemini e links Google Docs ficam indisponíveis.
  GET de imagem do importador requer sessão e autorização; assets sem vínculo publicado/
  licenciado não são servidos ao aluno. URLs externas já públicas não são revogadas por código.
- Server HTTP serve apenas shell JS/CSS/HTML de raiz; cursos, cache offline e arquivos
  privados de subpastas não são servidos. Vercel desabilitado nesta branch e sem proxy para VPS pessoal.
- Login de senha já existente permanece apenas para validação da fundação. Frontend antigo
  escolhe perfil lógico sem autenticar; Google OAuth/adequação da interface serão próximo PR.
  Não abrir este backend ao público ainda.

## Operação futura — somente staging independente

Crie banco vazio e papéis de migrator (owner) e revisao_app sem superuser, BYPASSRLS,
CREATEROLE ou associação ao owner. Rode migrations 001–008 usando o migrator e banco
comercial explicitamente identificado. NÃO execute em revisao pessoal. A migration 004
histórica possui uma conta administrativa seed: no bootstrap comercial, revise e suspenda
a conta seed antes de qualquer publicação; não importe perfis/históricos pessoais.
A 008 não remove dados intencionalmente. Para qualquer concessão, use role administrativo
confiável, nunca a API pública. Exemplo em staging, com IDs validados:

```sql
INSERT INTO user_certifications(user_id, certification_id, source, starts_at, ends_at)
SELECT u.id,c.id,'manual',now(),now()+interval '30 days'
FROM users u CROSS JOIN certifications c
WHERE u.handle='aluno_teste' AND c.code='DP-700' AND u.status='active' AND c.status='active';
-- Revogue somente o grant selecionado, preservando dados e outros grants.
UPDATE user_certifications SET revoked_at=now(),revoked_reason='teste'
WHERE id = :grant_id AND revoked_at IS NULL;
```

Configuração do runtime: PGHOST, PGPORT, PGDATABASE, PGUSER=revisao_app, PGPASSWORD
via secret; `REVISAO_SAAS_DB_CONFIRMED=true`, `ALLOW_LEGACY_UID=false`, `APP_ORIGIN`
origem exata HTTPS em staging, `ALLOWED_ORIGINS` allowlist explícita se necessária.
Startup valida role, não-owner das tabelas protegidas e presença da migration.
Nginx deve encaminhar API e shell para Node, sem servir public diretamente.
Não executar migration automaticamente no startup. Snapshot/backup e restore testado antes de upgrade.
Role migrator deliberadamente owner e capaz de manutenção; runtime não. RLS não protege
contra comprometimento de uma credencial privilegiada nem assume que um DB client malicioso
com acesso direto ao GUC é um aluno. Nunca disponibilizar segredo do runtime ao usuário.

## Testes
`tests/saas-rls.integration.test.js`: dados sintéticos, migration limpa, role não-owner,
ausência/contexto inválido, grants individual/global/futuro/expirado/revogado/legado,
suspensão, isolamento de duas pessoas, permissão/catálogo/filho e tentativa forjada,
cursos, flashcards, labs, assets, sessão e revogação sem apagar histórico.

- Embedded PostgreSQL (PGlite, apenas dev local): instalar separadamente sem persistir
  no lockfile; `RUN_SAAS_PGLITE=1 node --test tests/saas-rls.integration.test.js`.
- Native PostgreSQL 17: workflow saas-rls-tests.yml usa Postgres descartável. Só rodar
  localmente com RUN_SAAS_PG=1, PGDATABASE=revisao_saas_ci, PG_ADMIN_USER/PG_ADMIN_PASSWORD
  para instância descartável. Suite cria role de teste e schema do zero.
- Testes legados pessoais que pressupõem uid, Docs públicos, MCP ou conteúdo sem licença
  não definem o contrato SaaS e serão reclassificados no novo repo; não executar contra banco real.

## Continuidade / gates de lançamento

1. Adaptar login Google + sessão e frontend (sem credenciais próprias públicas, CSRF completo,
   rate limiting e políticas de expiração). Tratar logout/storage, sessões, auth DB role dedicada.
2. Separar dados/editorial e billing em papéis de serviço; revisar grants residuais (incluindo
   sessões, usuários e tabelas administrativas), caches, conteúdo estático e JSON de interação
   em todos os sete formatos de questão; confirmar política de licenças por conteúdo.
3. Implementar materiais privados por certificação e aluno; reativar IA apenas com autorização,
   orçamento e consentimento próprios; revisar os arquivos e histórico antes de copiar novo repo.
4. Integrar Mercado Pago e aplicar migrations futuras; webhook idempotente e reconciliação.
5. Testar carga, navegador, segurança ofensiva autorizada, backup/restauração, termos e LGPD.
   Não considerar esta fundação autorização para ativar cobranças ou deploy.

Rollback desta branch: descartar ambiente de staging ou restaurar snapshot anterior;
não reverter migration no DB pessoal, pois ela nunca deve ser aplicada nele.

### Resultado local desta entrega

- PostgreSQL 17.12 nativo descartável: 7/7 testes (suite e seis subtestes).
- PGlite descartável: 7/7 testes.
- Regressões selecionadas (strict-grading, answer-elimination, study-scheduler,
  study-metrics): 23/23. Os testes pessoais review-session e study-text apresentam
  falhas pré-existentes no frontend (loadCertifications/optionsOf ausentes no harness);
  foram mantidos intactos e não são incluídos no workflow de segurança SaaS.
