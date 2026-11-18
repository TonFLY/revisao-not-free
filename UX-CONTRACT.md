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

## Anotações e materiais

`StudyNotes` controla a visibilidade da aba de Wellington, o rascunho e a versão salva. A área de texto oferece salvar, copiar, colar e limpar. Em cursos, o perfil, a fila de sincronização, o cache offline e as permissões do Google Drive seguem o fluxo descrito em `COURSES.md`.

## Navegação e recuperação

A navegação principal combina botões para painéis e links para outras páginas. O menu mostra a seção atual quando ela foi escolhida em “Mais opções”. Escape fecha o menu e devolve o foco ao controle que o abriu. Decisões usam um diálogo modal com o botão de cancelamento inicialmente focado. Uma importação iniciada preserva o acompanhamento e permite fechar o erro após falha.
