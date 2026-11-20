# Missão diária DP-300 — 20–22 de novembro de 2026

## Escopo
Uma seção independente **Missão do dia** constrói filas a partir dos IDs reais e avaliáveis de `dbo.dp300_questions` e acompanha o progresso por tentativa de `dbo.question_attempts`.

## Matemática da meta
Para 400 perguntas: 2 voltas = 800 respostas (média 267/dia); 3 voltas = 1200 respostas (400/dia). O sistema mostra a carga verdadeira; não garante que seja viável em horas disponíveis. Em 23/11, dia da prova, não agenda novas questões.

## Algoritmo
- Usa identificador da questão para atribuir um dos três pares de dias para 2 voltas: 20/21, 20/22 ou 21/22; a 1ª volta é sempre antes da 2ª.
- Para 3 voltas, cada questão aparece em 20, 21 e 22, respectivamente.
- A atribuição **não depende da ordem da consulta**; novas perguntas não deslocam as existentes.
- Mescla categorias de segurança, automação, desempenho, plataforma e HA/DR nas filas, promovendo variedade. Questões sem mapeamento ficam no grupo Outros.
- Prioridade dentro da categoria: `errei` > `revisar` > `pendente` > `acertei`. A classificação vem do status mais recente da questão.
- Blocos de até 25; opção de estudar um domínio específico.
- Armazena resultado via **mesmo endpoint de tentativas**, com `study_mode=daily23-p1/p2/p3`. A consulta da missão é somente leitura. Contabiliza 1 conclusão por (questão, volta), não por clique.
- Filtra tentativas do intervalo 20–22/11 no fuso fornecido pelo navegador. Não reclassifica nem apaga histórico anterior.

## Limitações honestas
- A sessão é controlada pelo mesmo identificador de usuário do app atual; a proteção de identidade pré-existente não foi modificada.
- Por padrão são 2 voltas. A opção de 3 aumenta drasticamente o volume.
- Se for iniciada depois do dia 20, pode-se selecionar datas anteriores para recuperar pendências; o painel não torna o volume fisicamente viável.
- Alterar o conjunto de questões (remover/arquivar) altera o total exibido, mas não desloca outras questões.
- Só conta tentativas feitas na Missão, não no Estudar/Decoreba/simulado padrão.
- O aplicativo deve ser implantado antes da prova para o plano ter valor prático.
- Não consulta nem altera dados de prova oficiais; a contagem vem do SQL Server local do aplicativo.

## Validação
`node --test test/daily-mission.test.js test/reta-final-23nov.test.js test/strict-grading.test.js`
