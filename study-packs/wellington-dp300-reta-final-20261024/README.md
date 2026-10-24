# Revisão final de Wellington para DP300

Seleção de 70 perguntas curtas, preparada em 24 de outubro de 2026 a partir dos erros, dificuldades declaradas e lacunas de prática de Wellington. O bloco principal contém 35 perguntas sobre DMVs, funções de gerenciamento e fontes relacionadas de diagnóstico. As outras 35 cobrem segurança, recuperação, alta disponibilidade, automação e implantação.

## Composição

- 43 perguntas já cadastradas são aproveitadas com seus IDs, respostas, status e tentativas existentes.
- 5 perguntas são selecionadas do complemento de 22 de outubro que ainda não estava cadastrado.
- 22 perguntas novas cobrem reconhecimento de 17 DMVs ou funções, três distinções de automação e dois conceitos de recuperação.
- Apenas as 27 ausentes compõem `questions.json`. As demais são referenciadas por suas chaves estáveis em `selection.json`.

O bloco de diagnóstico inclui views de catálogo e funções, identificadas como tais nos enunciados. Não se trata todo objeto de diagnóstico como DMV. As perguntas novas mantêm uma regra curta, uma confusão frequente e uma referência do Microsoft Learn. As 70 alternativas corretas ficam distribuídas em 17 A, 18 B, 18 C e 17 D. As perguntas são originais de estudo, sem alegação de serem questões reais do exame.

## Uso no aplicativo

No perfil Wellington e exame DP-300, abra Decoreba e selecione **Estudar DMVs** ou **Reta final completa**. Também é possível escolher um assunto e combinar os status Pendentes, Revisar e Só erros. O filtro Todas limpa a seleção de status, preservando o assunto e o bloco escolhidos. O atalho de um bloco limpa o assunto e os status para abrir a seleção completa.

Os filtros operam sobre as questões já carregadas para o perfil. A seleção personalizada não é oferecida em outro perfil ou certificação. Nenhum filtro altera respostas, datas, tentativas ou planejamento.

Faça grupos de cerca de dez perguntas. Responda antes de ler a regra de memória, explique a diferença para a alternativa parecida e retome as dúvidas mais tarde e no dia seguinte.

## Reconstrução e verificação

`build.py` gera o JSON de importação, a seleção e `public/decoreba-collections.js` a partir dos pacotes anteriores e das novas perguntas revisadas. `verify.cjs` confere formato, gabaritos compatíveis com o normalizador real da aplicação, contagens, unicidade e distribuição das letras. `test/decoreba-guide.test.js` verifica a interseção de filtros, isolamento por perfil/exame e preservação dos dados.

## Importação

`import_pack.py` consulta somente o perfil Wellington DP-300. Sem `--apply`, apenas informa quantos itens estão ausentes. Com `--apply`, compara chaves e conteúdo, insere somente ausentes e lê novamente o banco para conferir todas as 70 referências e a preservação dos registros anteriores. Uma chave existente com conteúdo diferente ou duplicado interrompe o processo. O POST não é repetido automaticamente se a resposta se perder.

O script usa a API já existente da aplicação e não altera o esquema, questões antigas, tentativas, respostas, status, plano ou data de prova. A execução verificada fica registrada em `import-result.json`. A interface web de importação geral continua sem deduplicação; não reimporte o mesmo JSON manualmente.
