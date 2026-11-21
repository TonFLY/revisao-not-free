# Interação no Certification Review

O perfil e a certificação definem o contexto de estudo. Os formatos de questão, a combinação de filtros, o cálculo de resultados e a persistência seguem o README, os módulos de domínio e as APIs existentes. A interface usa português brasileiro.

| Capability | Canonical owner | Source of truth | Allowed variants | Verification |
|---|---|---|---|---|
| Navegação | `goTab`, links das páginas e `CourseBridge` | `public/index.html` | Painel, página independente e cursos incorporados | Abrir por teclado e voltar a Estudar |
| Select/Listbox | `select` e `datalist` nativos | Valores e handlers do respectivo filtro | Seleção fechada ou código de certificação digitado | Rótulo associado, teclado e opções existentes |
| Date | Campo nativo de data | Plano e recomendações diárias | Data de prova ou data da fila | Seleção e leitura da data local |
| Form | Controles com rótulos e validação do fluxo | Editor, plano, perfil, cursos e importadores | Cadastro, edição e importação | Erros, cancelamento e conteúdo do envio |
| Scrollbar | `public/study-ui.css` | CSS compartilhado | Rolagem do documento, diálogo ou superfície técnica | Largura estreita e navegação por teclado |
| Dialog | `StudyUI` e `dialog.showModal()` | `public/study-ui.js` | Avisos, decisões, importação em andamento e leitura de cursos | Foco, Escape, cancelamento e confirmação |
| Feedback | Estado próximo à ação na página em uso | Resposta da API ou estado local no fluxo offline | Leitura, progresso, erro e resultado | Aguardar resposta, falhar e tentar novamente |
| CRUD | Handlers existentes em cada fluxo | APIs de questões, cursos, flashcards e anotações | Salvar, importar ou excluir com as confirmações existentes | Conferir requisição e destino após a ação |

## Revisão e recomendações

Estudar e Decoreba têm filtros independentes. O treino mostra a correção após responder. O simulado guarda as respostas para a revisão final. No estudo reverso, abrir a explicação mantém a lista de questões expandida. Continuar pendentes e refazer a coleção usam as filas existentes.

As alternativas de múltipla seleção mantêm o checkbox compacto à esquerda e o texto na coluna restante, com quebra de linhas em telas estreitas. O rótulo inteiro permite marcar a alternativa, com seleção e foco visíveis. Estudar e Simulado usam o mesmo layout. As questões não oferecem comentários por alternativa; as explicações e os gabaritos permanecem disponíveis.

## Anotações e materiais

`StudyNotes` controla a visibilidade da aba de Wellington, o rascunho e a versão salva. A área de texto oferece salvar, copiar, colar e limpar. Em cursos, o perfil, a fila de sincronização, o cache offline e as permissões do Google Drive seguem o fluxo descrito em `COURSES.md`.

## Navegação e recuperação

A navegação principal combina botões para painéis e links para outras páginas. O menu mostra a seção atual quando ela foi escolhida em “Mais opções”. Escape fecha o menu e devolve o foco ao controle que o abriu. Decisões usam um diálogo modal com o botão de cancelamento inicialmente focado. Uma importação iniciada preserva o acompanhamento e permite fechar o erro após falha.

## Missão do dia — contador único de questões e tempo

O controlador compartilhado `public/study-timer.js` é o dono do estado e do contador do Pomodoro, tanto na aba **Missão do dia** quanto no painel **Estudar**. A navegação, as tentativas no SQL Server e as configurações continuam com os respectivos controladores existentes.

- Ao iniciar um bloco recomendado, a ficha apresenta `0 / N` questões registradas, barra proporcional e tempo decorrido. A meta `N` é a quantidade **efetivamente aberta**, podendo ser menor que a meta padrão quando restarem poucas questões.
- O contador incrementa **apenas depois da confirmação de `POST /api/attempts`** e uma vez por ID; erro de conexão ou envio não aumenta o número.
- A conclusão de um bloco só inicia a pausa automática se todos os IDs do bloco tiveram gravação confirmada. Mudar de aba não deve contar como conclusão.
- Durante o intervalo, o contador exibe um relógio regressivo baseado em prazo absoluto. O padrão de descanso no modo por questões é 25 minutos, configurável para 20 ou 30.
- A tipografia monoespaçada usa o token de fonte utilitária existente. O estado deve ser interpretável sem depender apenas de cores; barra acessível expõe valor atual e máximo.
- O cronômetro é local por navegador e usuário/exame; as respostas são persistidas na API. Caso o navegador seja recarregado no meio de um bloco, a sessão visual em memória pode ser reiniciada, sem apagar respostas já salvas.
- O painel da questão mantém o foco principal de leitura; o contador é compacto, não sobrepõe as alternativas e respeita navegação por teclado, telas estreitas e preferência por movimento reduzido.

## Responsividade do contador e política de publicação

- O contador da ficha deve permanecer inteiramente visível a 320 px, 360 px, 375 px, 430 px, 480 px e larguras maiores, inclusive ao simular zoom em tela pequena. A largura do próprio painel determina se o layout passa para uma coluna; não aplicar overflow oculto que esconda texto ou controles.
- O tempo, a meta, a quantidade restante, o botão Gerenciar pausas e a barra de progresso devem permanecer legíveis e acessíveis sem rolagem horizontal da página. Em alturas muito pequenas o contador deixa de ser sticky para não encobrir a questão.
- Durante a correção e a homologação, as branches `feat/*` e `fix/*` não acionam deploy automático da Vercel, via `vercel.json` `git.deploymentEnabled`. Publicação somente após validação final e decisão explícita.
