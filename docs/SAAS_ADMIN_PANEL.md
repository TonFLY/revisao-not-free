# Fase 5 — Painel administrativo comercial

Branch de trabalho: `feat/saas-rls-access`. Não aplicar no banco pessoal ou em `main`.

## Habilitação no ambiente comercial isolado

1. Crie o papel de login separado antes da migration 012, usando o mecanismo seguro de provisionamento de segredos do ambiente:

   ```sql
   CREATE ROLE revisao_admin LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
   -- Configure a senha forte fora do código; por exemplo, comando interativo \password no psql.
   ```

2. Aplique as migrations da branch com a conta exclusiva de migrations/owner. Não use o owner para servir requisições. Se o papel foi criado depois da migration, execute com o owner: `GRANT USAGE ON SCHEMA public TO revisao_admin; GRANT EXECUTE ON FUNCTION public.admin_rpc(text,text,jsonb) TO revisao_admin;`.
3. Configure `ADMIN_PGPASSWORD` como segredo, mantendo as configurações do PostgreSQL comercial e as credenciais separadas de app, autenticação e billing. `ADMIN_ENABLED=true` habilita a rota. O padrão é desabilitado. A inicialização valida as permissões mínimas e ausência de acesso direto às tabelas.
4. Entre pelo Google com a conta real que deverá ser administradora. Confirme a identidade com o titular, usando o ID público e o identificador estável do Google. Com o owner, confira a conta antes da promoção:

   ```sql
   SELECT u.public_id, u.display_name, u.email, u.status, i.subject
   FROM users u JOIN user_identities i ON i.user_id = u.id
   WHERE i.provider = 'google' AND u.public_id = :verified_public_id;
   ```

   Somente após verificação explícita, use parâmetros vinculados ao executar via cliente SQL (no psql defina as variáveis e utilize a sintaxe `:'verified_public_id'` e `:'verified_google_subject'`):

   ```sql
   INSERT INTO user_roles(user_id, role_id)
   SELECT u.id, r.id
   FROM users u
   JOIN user_identities i ON i.user_id = u.id
   CROSS JOIN roles r
   WHERE u.public_id = :verified_public_id
     AND i.provider = 'google' AND i.subject = :verified_google_subject
     AND u.status = 'active' AND r.code = 'admin'
   ON CONFLICT DO NOTHING;
   ```

   Não promova por e-mail automaticamente. Não existe ação de promoção ou edição de papéis no painel. O provisionamento de admins pelo DBA deve seguir controle de mudanças separado. Para retirada, remova o papel admin e revogue sessões da conta na mesma transação controlada.
5. Abra `/admin` com a sessão Google autorizada; o link também aparece na área de estudo para essa conta.

## Operações disponíveis

- Visão geral: alunos, certificações, materiais, fila editorial, assinaturas e cobranças confirmadas dos últimos 30 dias (teste separado de produção; valores brutos, não receita líquida).
- Alunos e acessos: busca por nome, e-mail ou ID público; concessão manual de 1 a 365 dias, individual ou global. Revogação apenas de concessões manuais, não de pagamentos. Suspender revoga sessões e bloqueia o estudo, mas **não cancela a cobrança**. Reativar exige nova sessão. Administradores, editores e contas excluídas não podem ser alterados.
- Certificações: criar, renomear e mudar disponibilidade. Alterações que comprometam contrato individual vigente ou acesso individual pago são recusadas. Um catálogo global segue a disponibilidade das certificações.
- Materiais: criar e editar rascunhos, publicar com comprovação declarada dos direitos e retirar. Texto ou PDF até 3 MiB; compartilhado por certificação ou destinado a um aluno. O aluno ainda precisa de acesso válido à certificação. PDF é validado por tamanho, cabeçalho e formato de transporte; **não há scanner de malware**. Antes do lançamento, adicionar validação/sanitização e política de uploads confiáveis. Material publicado não pode ser editado diretamente; crie uma nova versão/rascunho para substituição.
- Questões: revisão de enunciado, alternativas, gabarito, explicação e evidências de direitos comerciais. Publicação apenas de escolha única/múltipla textual, com versão atual e validação do gabarito; questões com anexos, casos vinculados e tipos complexos ficam fora do fluxo de publicação nesta fase. Pode restringir ou retirar questões existentes. Case studies têm contagem de pendências; workflow editorial próprio ainda não implementado. A publicação comercial por rotas legadas não é permitida.
- Planos: novos preços em novos códigos, inativos por padrão. Ativar/desativar a oferta não modifica contratos ou cobranças existentes. Não há edição retroativa de preços. Alteração de preço exige novo plano e política de migração comercial.
- Assinaturas: consulta somente leitura de contratos e pagamentos verificados. Nem marcar como pago, nem alterar/gravar/reembolsar cobrança via painel. O fluxo de Mercado Pago continua exclusivo do serviço de billing.
- Auditoria: ator, ação, entidade, motivo e dados resumidos. Sem conteúdo integral de materiais, tokens ou payloads do provedor. Atualização/exclusão impedidas por trigger; proprietário privilegiado do banco continua responsável pela integridade operacional.

## Segurança e limites

Rota e API protegidas, sem cache, mesma origem, vínculo da conta com as mutações, autorização de cada RPC por sessão Google válida e papel admin ativo. A role `revisao_admin` recebe apenas EXECUTE da RPC e não recebe acesso direto a dados. Função SECURITY DEFINER com caminho fixo, ações explícitas e validação. RLS permanece ativa na role do aluno; admin não recebe concessão automática para estudar. Concessões, publicação e mudanças de estado são transacionais com auditoria e verificações de concorrência. Não registrar segredos nos motivos/evidências. Revogação da role admin impede novas operações; mudanças já confirmadas permanecem registradas.

Nenhuma credencial, preço comercial real, conta admin real, migração de produção ou cobrança real é criada por esta entrega. Para desligar, defina `ADMIN_ENABLED=false` e reinicie; não remova tabelas de auditoria nem reverta migrations destrutivamente.

## Testes

```bash
node --test test/admin-handler.test.js
SAAS_TEST_PG_MODULE=/caminho/embedded-postgres/dist/index.js node scripts/test-saas-native.mjs
# Opcional: Chromium real no banco descartável
RUN_SAAS_BROWSER=1 SAAS_BROWSER_EXECUTABLE=/caminho/chromium SAAS_BROWSER_MODULE=/caminho/playwright \
  SAAS_TEST_PG_MODULE=/caminho/embedded-postgres/dist/index.js node scripts/test-saas-native.mjs
```

A suíte utiliza apenas dados sintéticos e PostgreSQL descartável. Sem chamadas reais ao Mercado Pago ou Google.
