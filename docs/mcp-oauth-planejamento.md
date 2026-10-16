# SQLSERVER MCP — planejamento por assunto (implementado na branch)

## Arquitetura
- O mesmo plugin ChatGPT `SQLSERVER` usa `https://revisao-umqs.vercel.app/api/mcp`.
- OAuth 2.1 com Authorization Code + PKCE S256, DCR e tokens renováveis.
- O backend compartilha `api/study-plan.js`, sem aumentar o número de funções serverless.
- `/api/mcp-public` permanece como teste isolado, sem acesso ao SQL.
- Banco SQL Server existente; perguntas e respostas permanecem em suas tabelas originais.

## Como instalar, depois do deploy Ready
1. Confirmar `MCP_STUDY_TOKEN` definido em **Production** na Vercel com **32 caracteres aleatórios ou mais**. Não envie o valor por mensagem.
2. Se você não souber o valor desse token, pode definir `MCP_OAUTH_ADMIN_PASSWORD` na Vercel com uma senha administrativa forte. Depois de alterar variáveis, fazer redeploy.
3. Verificar: `https://revisao-umqs.vercel.app/.well-known/oauth-authorization-server` deve responder JSON com endpoint authorize/token e PKCE S256.
4. ChatGPT: criar/reconfigurar o **mesmo plugin SQLSERVER**, URL `https://revisao-umqs.vercel.app/api/mcp`, autenticação **OAuth**, método de registro **Registro dinâmico de clientes (DCR)**. Nenhum ID ou segredo de cliente precisa ser digitado.
5. Quando o ChatGPT abrir a autorização no domínio `revisao-umqs.vercel.app`, digitar a senha administrativa (a variável `MCP_OAUTH_ADMIN_PASSWORD`, se definida; senão, o `MCP_STUDY_TOKEN`).
6. Conferir as ferramentas `list_study_users`, `get_study_context`, `get_topic_performance`, `get_learning_feedback`, `classify_question_topics`, `save_study_schedule`, `get_study_schedule`.

**Atenção:** a autorização concede acesso administrativo aos dados de todos os alunos que esse banco expõe. Não compartilhe a credencial. Os alunos não precisam conectar o ChatGPT.

## Operação do planejamento
1. `list_study_users`: buscar usuários e certificações.
2. `get_study_context`: paginar para ler enunciados e histórico de desempenho.
3. `get_learning_feedback` e `get_topic_performance`: identificar assuntos prioritários.
4. `classify_question_topics`: registrar temas/subtemas inferidos dos enunciados; por padrão, não sobrescreve tópicos já informados.
5. `get_study_schedule`: consultar data da prova, dias disponíveis e metas existentes.
6. Montar calendário com um assunto principal por dia, questões inéditas e revisões, sem repetir IDs de questões novas em vários dias.
7. `save_study_schedule`: gravar somente datas futuras, com validação da propriedade das questões e dos dias configurados.
8. `get_study_schedule`: confirmar o resultado. A página do aluno mostra assunto e quantidades no calendário.

## Banco e contingência
O backend tenta criar `dbo.mcp_oauth_codes`, `dbo.mcp_oauth_refresh` e `dbo.study_daily_topics` automaticamente. Se a conta SQL não tiver permissão de CREATE TABLE, executar **uma vez** `sql/mcp-oauth-topics.sql` em SSMS; nenhuma outra configuração SQL é necessária.

OAuth exige uma conexão real ao banco para guardar códigos de autorização de uso único e refresh tokens rotativos. Os tokens de acesso são limitados à URL do MCP e duram 1 hora; os tokens de renovação expiram em 30 dias.

## Checklist para publicação
- GitHub Actions: testes `tests/mcp-planning.test.js` devem passar.
- Vercel Preview/Production: exigir status **Ready**, sem erro de limite de build Hobby.
- Metadados OAuth devem retornar 200.
- Testar login OAuth, `list_study_users` e `get_study_context` com dados reais.
- Testar gravação de um plano futuro e exibição no site, verificando que o dia atual não foi sobrescrito.
- Não expor dados individuais pelo endpoint `/api/mcp-public`.

## Limitações operacionais
O ChatGPT não faz monitoramento contínuo apenas por estar conectado; atualizações dos planos precisam ser solicitadas em conversa ou disparadas por uma tarefa agendada. A classificação dos assuntos só é produzida quando a IA é invocada para analisar os enunciados. OAuth auto-hospedado é destinado ao administrador único: para múltiplos administradores, avaliar um provedor de identidade gerenciado.
