# MCP de leitura do SQL Server (DEV)

Endpoint: `https://<dominio-da-implantacao-dev>/api/mcp` (POST, JSON-RPC 2.0; protocolo MCP Streamable HTTP sem sessão).

## Implantação
1. Implantar **somente a branch Dev-integracao-ia** em um ambiente de prévia isolado.
2. Configurar no ambiente DEV as variáveis `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` e **`MCP_STUDY_TOKEN`** (token aleatório forte). Nunca colocar tokens em GitHub, frontend ou conversas.
3. Executar `sql/study-plans.sql` e `sql/ai-learning-feedback.sql` no SQL Server, se ainda não existirem as tabelas. Usar conta SQL com SELECT nas tabelas `dp300_questions`, `study_plans`, `question_attempts`, `study_learning_feedback`; **sem permissão de escrita**.
4. Conectar o endpoint a um cliente MCP que aceite **Bearer estático**. Atenção: o conector personalizado do ChatGPT pode exigir OAuth e fluxo de descoberta/registro; nesse caso, este endpoint ainda **não é diretamente compatível**. Será preciso acrescentar um gateway OAuth compatível, sem remover o token interno.

## Ferramentas
- `list_study_users`: agregados por usuário e certificação, até 200 pares.
- `get_study_context`: metadados, enunciados truncados e contagens de tentativas, paginados em lotes de até 100. Sem gabaritos.
- `get_learning_feedback`: feedbacks ativos do usuário.

Não executa SQL arbitrário. Não modifica dados. A autenticação do MCP é **global para administradores**: quem tiver o token pode ler dados de todos os usuários; não compartilhar o token com estudantes. Para multiusuário público, acrescentar OAuth, escopos e autorização por usuário.

## Teste HTTP (sem expor token no histórico)
```bash
curl -X POST "https://<dominio-dev>/api/mcp" \
 -H "Authorization: Bearer $MCP_STUDY_TOKEN" \
 -H "Content-Type: application/json" \
 -H "Accept: application/json, text/event-stream" \
 -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
```

Esta integração não é um agendador de IA e não publica planos. O passo seguinte, após autenticação e testes, é uma ferramenta de publicação com validação e auditoria.

## Exportação de estudos para IA
A ferramenta `get_study_ai_export` consulta `dbo.vw_study_ai_export` em modo somente leitura, com parâmetros `user_id`, `exam`, `offset` (0–100000) e `limit` (1–100, padrão 50). Exige escopo OAuth `study:read`. A view precisa existir e expor as colunas `user_id` e `exam`, e a conta SQL do MCP precisa ter permissão SELECT nela. O retorno inclui `rows` com as colunas da view. O catálogo de ferramentas do ChatGPT pode precisar ser atualizado/reconectado após o deploy.
