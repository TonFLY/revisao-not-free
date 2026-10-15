# Planejamento temático com IA — MVP

## Configuração
1. Executar `sql/ai-study-planner.sql` no SQL Server.
2. Criar `AI_STUDY_PLAN_TOKEN` como variável de ambiente secreta na Vercel (valor longo e aleatório). Nunca colocar o token no Google Sheets, no frontend ou no GitHub.
3. Exportar `SELECT * FROM dbo.vw_study_ai_export` para uma planilha Google Sheets privada. A sincronização automática SQL Server → Google Sheets **ainda não está implementada**; para o MVP, exportar CSV e importar no Sheets.
4. Compartilhar a planilha pelo conector Google Drive para análise nesta conversa. Os dados devem ser acessíveis somente a pessoas autorizadas; minimizar informações pessoais.
5. Depois da análise, publicar o planejamento pelo endpoint autenticado.

## Publicação
`POST https://SEU-DOMINIO.vercel.app/api/ai-study-plan`
Headers: `Authorization: Bearer <TOKEN>` e `Content-Type: application/json`.

```json
{
  "user_id":"usuario",
  "exam":"DP-300",
  "days":[
    {"date":"2026-10-19","topic":"Backup e recuperação","new_ids":[101,102],"review_ids":[103],"rationale":"Reforçar tópicos com erros recorrentes"}
  ]
}
```

Os IDs acima são apenas exemplos e devem pertencer ao usuário/exame informado. A API valida os IDs, aceita até 90 dias por chamada e grava por usuário/exame/data.

## Semântica e limitações
- O planejamento publicado define o tema e as questões do dia **quando a fila diária ainda não tiver sido criada**.
- Uma fila do dia já iniciada não é substituída para preservar o progresso entre dispositivos.
- O histórico de tentativas é a fonte da conclusão; não é necessário reenviar respostas.
- A geração por IA é feita na análise da planilha e não roda automaticamente na Vercel. O replanejamento diário exige nova análise/publicação diária ou uma automação futura.
- Não há sincronização automática com o Google Sheets nesta etapa.
- O token protege a API de escrita, mas não substitui autenticação por usuário no aplicativo.
