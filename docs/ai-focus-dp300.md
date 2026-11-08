# 🎯 Recomendações da IA — SQLSERVER_1 + Revisão

A aba usa **IDs reais** da tabela dbo.dp300_questions, reaproveitando a interface de estudo, formatos interativos e gravação de tentativas de /api/attempts. Não duplica conteúdo nem armazena gabaritos no arquivo de recomendação.

## Seleção para 08/11/2026
- Perfil: wellington · DP-300.
- Origem: levantamento completo das 786 questões via get_study_context, get_learning_feedback e get_topic_performance, cruzado com os erros das baterias B01–B10 e o Score Report de 683 pontos.
- 60 IDs de revisão (30 originais + 30 extras), classificados por área. Os novos IDs foram verificados contra a exportação completa do SQL Server: sem repetição e todos avaliáveis. A composição adicional inclui 8 diagnósticos/DMVs, 7 segurança/redes, 6 automação, 4 migração, 3 backup e 2 performance. O arquivo de origem é public/ai-recommendations/2026-11-08-wellington-DP-300.json.
- A fila da aba é independente da antiga data de prova em study_plans (2026-10-26). A data da prova não precisa ser alterada apenas para visualizar as recomendações.
- O arquivo é uma seleção curada: ele não garante que todo assunto possua questões equivalentes no banco. O sistema não cria novas questões automaticamente.

## Gestão futura pelo MCP SQLSERVER_1
O endpoint MCP passa a expor get_focus_recommendations e save_focus_recommendations. A segunda recebe user_id, exam, date, title, rationale e question_ids. Valida usuário/exame, IDs existentes e avaliáveis e a data; grava dbo.study_ai_focus_queues (separada da fila automática).

Execute sql/ai-focus-queues.sql previamente caso a conta do MCP não tenha permissão de CREATE TABLE. Faça o deploy da branch no Vercel, e então atualize/reconecte o catálogo de ferramentas SQLSERVER_1 no ChatGPT para descobrir os novos nomes. Até lá, a seleção de 08/11 funciona via JSON curado.

## Teste manual
1. Entre no aplicativo com o usuário wellington e escolha DP-300.
2. Abra 🎯 Recomendações da IA e selecione 08/11/2026.
3. Confirme que aparecem os 60 IDs em grupos e sem mostrar gabaritos.
4. Use **Começar questões restantes** e responda normalmente. Verifique que /api/attempts gravou o resultado.
5. Reabra a aba no dia 08/11 para ver o progresso persistido.
6. Mude de perfil ou certificação: a lista do Wellington não deve aparecer para outro usuário.
7. Salve uma fila pelo MCP e confirme source=sql-server na resposta GET /api/ai-focus.
