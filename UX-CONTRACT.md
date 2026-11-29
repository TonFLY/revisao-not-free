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
| Sessão de perfil | `ReviewSession` | `public/review-session.js` | Restauração, inatividade e saída voluntária | Refresh, prazo absoluto e sincronização entre abas |
| Descarte de alternativas | `AnswerElimination` | `public/answer-elimination.js` | Escolha única e múltipla seleção | Descartar/restaurar, teclado, resposta marcada e envio |
| Feedback | Estado próximo à ação na página em uso | Resposta da API ou estado local no fluxo offline | Leitura, progresso, erro e resultado | Aguardar resposta, falhar e tentar novamente |
| Janela flutuante | `StudyWindow` / `StudyTimerWindow` | `public/study-timer-window.js` | Normal, minimizada, maximizada | Arrastar, redimensionar, presets, teclado e restauração por perfil |
| CRUD | Handlers existentes em cada fluxo | APIs de questões, cursos, flashcards e anotações | Salvar, importar ou excluir com as confirmações existentes | Conferir requisição e destino após a ação |

## Revisão e recomendações

Estudar e Decoreba têm filtros independentes. O treino mostra a correção após responder. O simulado guarda as respostas para a revisão final. No estudo reverso, abrir a explicação mantém a lista de questões expandida. Continuar pendentes e refazer a coleção usam as filas existentes.

As alternativas de múltipla seleção mantêm o checkbox compacto à esquerda e o texto na coluna restante, com quebra de linhas em telas estreitas. O rótulo inteiro permite marcar a alternativa, com seleção e foco visíveis. Estudar e Simulado usam o mesmo layout. As questões não oferecem comentários por alternativa; as explicações e os gabaritos permanecem disponíveis.

## Tutor por questão

`StudyChat` controla a conversa em Estudar e nos estudos de caso independentes, com geometria de `StudyWindow`. O botão “Tirar dúvida” abre o tutor encaixado à direita no desktop, com opção de inverter para a esquerda ou usar a janela flutuante não modal, com contexto identificado no cabeçalho, mensagens com código, campo de pergunta, sugestões fixas, minimizar, maximizar, fechar e parar. Não aparece durante o Simulado REAL cronometrado.

Abrir, navegar, restaurar ou digitar não consulta a IA. Apenas envio explícito chama `/api/study-chat`, encaminhado à função compartilhada `api/study-plan.js`, sem nova função serverless. A Lucoding recebe o contexto de uma questão por chamada, apenas a última troca completa em orçamento de 6 KB, com trechos oficiais recuperados pelo servidor, sem imagens, resumos automáticos ou tentativas automáticas. A explicação cadastrada é opt-in após correção; antes de responder, o tutor dá pistas. As limitações e a configuração estão em `docs/study-chat.md`.

Conversas ficam em `sessionStorage`, isoladas por sessão/perfil/exame/caso/questão; logout limpa a conversa e o código de acesso. A chave da API existe apenas no servidor. `STUDY_CHAT_ACCESS_CODE` autoriza o tutor no backend, pois `ReviewSession` é identificação local, não autenticação. Limites e deduplicação em `dbo.study_chat_requests` são compartilhados entre instâncias. Falha preserva a pergunta; cancelamento e troca de questão interrompem o upstream. Texto parcial é identificado e não é reenviado como histórico completo. Respostas atrasadas nunca são associadas à próxima questão. O uso de tokens exibido vem do fornecedor.

A solicitação de 28/11/2026 define o modo “Explicar alternativas”: após confirmar a resposta, um clique envia a ação tipada `explain_options`, sem histórico anterior, e o backend fornece um prompt fixo com análise de todas as alternativas/áreas, palavras-chave, analogia curta e pegadinha. A ação não é executada automaticamente ao abrir, corrigir, mudar de questão ou atualizar. “Rever alternativas” reutiliza a resposta completa desta aba quando o conteúdo, resposta do aluno e opção de incluir explicação continuam iguais; falhas e respostas parciais nunca entram nesse cache. Mudar o conteúdo ou as opções invalida a reutilização. “Aprofundar com exemplo” é outra ação explícita.

`StudyChat` resolve a disposição do tutor nas duas páginas; o encaixe reserva margem apenas no conteúdo proprietário (`#workspace` e `.cases-page`) a partir de 1180 px. Minimizar/fechar ou sair do contexto libera essa margem sem alterar altura/overflow de painéis irmãos. Rolagem das mensagens é interna e respeita a leitura manual. Reabrir uma explicação salva posiciona o início da resposta sem deslocar o documento. A escolha de lado é uma preferência local desta sessão, sem segredo e sem chamadas à API.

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
- O painel da questão mantém o foco principal de leitura. O contador fica em uma janela flutuante não modal, que pode ser movida ou minimizada para liberar a área de leitura.

## Responsividade do contador e política de publicação

- O contador deve permanecer inteiramente alcançável a 320 px, 360 px, 375 px, 430 px, 480 px e larguras maiores. A largura da própria janela determina se o layout passa para uma coluna. Em alturas pequenas, o corpo da janela rola internamente e mantém o título e os controles acessíveis.
- `StudyTimerWindow` controla somente a apresentação: arrastar pelo título, redimensionar pelo canto, minimizar/restaurar, maximizar/restaurar e escolher posição/tamanho pelos botões de opções. As setas movem ou redimensionam o controle focado, Shift aumenta o passo e Escape cancela um arraste ou fecha as opções. Minimizar mantém o tempo e a contagem visíveis, sem pausar o Pomodoro.
- Posição, tamanho e estado da janela são preferências locais por usuário/exame, independentes do relógio. Mudanças de viewport, orientação e teclado virtual mantêm a janela dentro da área visível. Trocar perfil limpa a exibição anterior; sem suporte ao armazenamento a janela continua operável.
- A janela fica fora dos painéis, dentro de `reviewApp`, para acompanhar a navegação e desaparecer no logout. Não bloqueia o restante da aplicação, não prende foco e fica abaixo dos diálogos modais. A camada é `--z-study-timer`, definida no arquivo canônico de tokens `public/study-ui.css`.
- Durante a correção e a homologação, as branches `feat/*` e `fix/*` não acionam deploy automático da Vercel, via `vercel.json` `git.deploymentEnabled`. Publicação somente após validação final e decisão explícita.


## Decoreba para fixação

Decorebas são reconhecidos pelo tópico começando com `Decoreba`, sem diferenciar maiúsculas e com espaços iniciais ignorados. Eles mantêm resposta, data da revisão e estado para repetição, mas não entram nos totais de avaliação nem no denominador ou numerador dos percentuais. A API usa o tópico persistido para definir o modo de revisão e não permite que uma questão comum se exclua da avaliação por um modo enviado pelo cliente.

A área Decoreba mostra a explicação depois da resposta, com alternativas comentadas quando disponíveis, regra de memória e cuidado conceitual. Os filtros usam “Fixados” e “Fixar novamente”; o feedback não apresenta histórico percentual nem pontuação. Os relatórios de desempenho e a exportação para IA excluem os decorebas; os relatórios históricos também desconsideram tentativas registradas no modo `decoreba`, sem apagar o histórico.


## Módulo independente de estudos de caso

Fonte do requisito: solicitação de 26/11/2026 e referência de navegação por cenário, requisitos e questões. `public/cases.html` é uma página própria, ligada na navegação principal. `case-studies.js` controla catálogo, índice do cenário, avaliação e resultado; não usa a fila de Estudar. Os dados e tentativas ficam exclusivamente em `dbo.case_studies` e `dbo.case_study_attempts`, separados por perfil/certificação. Não alimentam percentuais, Pomodoro ou filas das questões comuns.

O transporte reutiliza a função `api/study-plan.js` pelo rewrite `/api/case-studies`, com implementação em `lib/case-studies-handler.js`: nenhum arquivo de função é acrescentado em `api/`. O esquema idempotente está em `sql/case-studies.sql`; o handler tenta prepará-lo no primeiro acesso. Se a conta não puder criar objetos, o DBA executa o script antes do uso. A identificação segue o mecanismo de perfis já existente (não constitui autenticação nova).

A importação própria aceita o envelope de `public/case-study-example.json` e valida o lote inteiro antes de gravar. Casos existentes com conteúdo diferente resultam em conflito, sem sobrescrever dados. Repetir a mesma importação é seguro. A avaliação aceita escolha única e múltipla seleção, com correção integral no servidor e confirmação explícita. O progresso só avança após gravação confirmada. Falhas preservam a seleção e reutilizam o identificador da tentativa no reenvio. Consultar seções preserva a resposta em edição. Trocar de questão ou sair pede confirmação somente quando descarta uma seleção ainda não enviada.

O catálogo oferece carregamento, vazio e erro com nova tentativa. O módulo usa `StudyUI` para confirmação; a página recarrega ao mudar o perfil/exame em outra aba. As opções são radio/checkbox nativos e preservam o teclado padrão. As seções são botões de navegação com `aria-current`; não simulam tabs. O formulário usa validação própria e `novalidate`. O resumo permite abrir questões pendentes, corretas e incorretas. O histórico fica no banco; a posição de leitura é somente da sessão local.


## Filtros de tópicos e domínios em Estudar

A tela Estudar oferece seleção múltipla independente por `topic` e `domain_code`, usando os valores das questões carregadas do perfil/certificação atual. Dentro de cada filtro, as opções se somam; entre tópicos, domínios e status, os critérios se intersectam. Nenhuma opção marcada significa todos os valores daquela dimensão. Campos vazios aparecem como “Sem tópico definido” ou “Sem domínio definido”. A contagem por opção corresponde às questões com gabarito disponíveis antes dos demais filtros.

Alterar tópicos ou domínios reinicia a fila e preserva os filtros de status, revisão do dia e embaralhamento. “Todos os status” limpa apenas os filtros de status; “Limpar tópicos” e “Limpar domínios” limpam sua própria dimensão. “Limpar todos os filtros” limpa tópicos, domínios, status, revisão do dia e embaralhamento em uma ação. Trocar de perfil ou certificação limpa ambas as seleções. Banco de questões, Decoreba e filas específicas do planejamento mantêm seus próprios controles.

Os seletores usam `details` e checkboxes nativos, com a mesma renderização para as duas dimensões. Ficam em duas colunas a partir de 601 px e empilhados abaixo disso; as opções têm rolagem limitada ao próprio grupo. O resumo mostra o valor selecionado ou a quantidade selecionada, sem expor listas longas no controle fechado. O resultado da sessão é anunciado em `role="status"`. Esses filtros são transitórios da sessão de estudo, não alteram a classificação persistida das questões.

## Filtro de dificuldades em Estudar

“Tenho dificuldade”, ao lado de “Pendentes”, é um botão de alternância com `aria-pressed`. Ele filtra pelas marcações individuais de nível `difficulty` ainda não resolvidas, sem incluir outras questões do mesmo tópico. Combina com domínio, tópico, status, revisão do dia e embaralhamento; “Todos os status” preserva essa dimensão. Limpar todos os filtros ou trocar de perfil/certificação desativa o filtro. As marcações são persistidas no servidor; a seleção do filtro é transitória, como os demais filtros de Estudar.

A API retorna os IDs de todas as marcações ativas separadamente da lista de 100 feedbacks recentes. Duplicatas de marcação não duplicam a questão na fila; enquanto houver uma marcação ativa da questão, ela continua elegível. “Superei” e exclusão atualizam os IDs consultados. O botão de marcação rápida sempre registra o nível `difficulty`.

O botão reutiliza os controles e tokens de Estudar, mantém o texto e a largura durante a consulta, informa carregamento com `aria-busy` e bloqueia cliques duplicados. O indicador quadrado permanece visível em repouso e recebe um visto na seleção, além da cor. Falha mantém a lista anterior e apresenta nova tentativa no mesmo botão, sem depender de um diálogo. Respostas de outro perfil/exame são ignoradas. A fila vazia orienta a marcar questões ou limpar outros filtros.

A contagem, o carregamento e o erro compartilham a mesma área de feedback abaixo dos filtros, sem uma linha vazia adicional antes da questão. Durante uma mensagem, a contagem fica visualmente oculta; ao concluir a consulta, volta a aparecer. “Limpar todos os filtros” permanece ao lado como ação secundária discreta, com quebra natural em telas estreitas. As regras visuais pertencem a `review.css`, enquanto `study-ui.css` mantém apenas a fundação compartilhada entre páginas.

## Formatação de conteúdo de estudo

`public/study-text.js` é o dono da formatação de enunciados, alternativas e explicações. Oferece um subconjunto explícito de Markdown: negrito (`**`/`__`), itálico (`*`/`_`), código entre crases, blocos delimitados por crases e quebras de linha. Identificadores com sublinhado no meio da palavra permanecem literais. HTML importado é escapado e links comuns em Markdown permanecem texto. Imagens aceitam `![descrição](URL)` (com título opcional) e o marcador importado `[Imagem: URL]`; imagens dentro de código ou escapadas continuam literais. `StudyText.safeImageURL` é a política compartilhada para imagens de texto e para os campos de imagem existentes: URLs HTTPS sem credenciais e data URLs raster PNG/JPEG/WebP/GIF limitadas a 600 KB. Protocolos executáveis e SVG em data URL não são aceitos. Valores de atributos, URLs e metadados seguem os escapadores anteriores.

Estudar, Decoreba, Banco de questões, recomendações, Simulado, Estudos de caso e exportação usam esse mesmo renderizador onde exibem conteúdo de questão. A mudança afeta somente a apresentação; não regrava enunciados, gabaritos ou permissões. A composição numérica do enunciado permanece em `formatQuestionStem`; blocos de código são preservados inteiros.


## Persistência da sessão de perfil

Fonte: solicitação de 27/11/2026 — manter o perfil após atualizar o navegador e sair somente por ação explícita ou após 1 hora sem atividade. O mecanismo de identificação por nome continua sendo o existente; esta sessão no navegador não substitui autenticação e autorização no servidor.

`public/review-session.js` controla a sessão compartilhada por origem em `review_session_v1`, com identificador de sessão, nome, perfil normalizado e horário da última interação. `review_lastUser` continua sendo somente histórico/preenchimento, e nunca autoriza uma restauração. Entrar cria uma sessão; recarregar/restaurar a página preserva o prazo já existente. Na primeira entrada após a atualização, é necessário escolher o perfil uma vez para criar a sessão nova.

O prazo é absoluto: 3.600.000 ms após a última atividade. Teclado, digitação, ponteiro, roda e toque confiáveis renovam esse horário. Chamadas de API, timers, foco e carregamentos automáticos não renovam a sessão. A escrita das interações é agrupada em até um segundo; ocultar/fechar a página grava a última interação pendente. Timers e retorno de foco/visibilidade consultam o prazo novamente para tratar abas suspensas. A primeira interação após a expiração encerra a sessão, sem reativá-la.

Atividade em qualquer aba mantém a sessão compartilhada; Sair remove a sessão e encerra as demais abas. Escritas pendentes de uma aba antiga não podem recriar uma sessão encerrada. Mudança de perfil limpa o contexto de estudo anterior antes de carregar o perfil novo. A restauração automática ocorre após os controladores da página carregarem, sem repetir o convite Pix.

A página principal retorna ao formulário ao sair e apresenta aviso inline na expiração. Flashcards, Simulado e Estudos de caso consultam a sessão ativa e voltam à página principal ao encerrar ou trocar a sessão. Cursos compartilham a atividade e preservam o fluxo offline: a entrada explícita por nome cria uma sessão; o último nome usado apenas preenche o campo. A sessão e a cópia local de progresso são dados separados. O Service Worker inclui o controlador compartilhado entre os arquivos preparados para uso offline.

A persistência depende do armazenamento do navegador. Se ele estiver indisponível, o controlador tolera a falha e opera em memória; a restauração entre carregamentos não é possível nessa condição. Não são armazenadas senhas nem tokens de autorização.


## Bloco de notas temporário durante as questões

Fonte: solicitação de 27/11/2026 e correção de escopo no mesmo pedido: o bloco deve usar somente a memória da página, sem aproveitar a coluna da seção Anotações e sem persistir no banco.

`public/study-scratchpad.js` oferece um bloco não modal em Estudar, Decoreba, Simulado e Estudos de caso. O botão “Bloco de notas” abre a janela com foco no campo; a janela permite mover pelo título, redimensionar, escolher um canto pelo menu, minimizar e ocultar. As mesmas operações por teclado do Pomodoro são reutilizadas; a janela não prende foco nem bloqueia o restante da página. O posicionamento inicial é à esquerda, separado do contador. O rascunho permanece ao minimizar, ocultar e trocar de questão na mesma página.

A fonte de verdade do texto é o próprio textarea da página. Não há API de salvamento, localStorage, sessionStorage, IndexedDB ou ligação com `StudyNotes`. Atualizar, deixar a página, restaurá-la via BFCache, sair da sessão ou trocar de perfil limpa o texto. O aviso junto ao campo informa essa natureza temporária. Não é mostrada mensagem de “salvo”.

A geometria e o teclado são controlados pela fábrica compartilhada `StudyWindow`, em `public/study-timer-window.js`, com a variante `persist:false`, tamanho inicial pequeno e maximização desabilitada. O Pomodoro continua usando o comportamento anterior de geometria persistente. As notas usam o estilo existente da janela, com composição específica em `study-scratchpad.css`, texto a 16 px e controles acessíveis. A janela acompanha a visual viewport; minimizar libera a área de leitura. Sua camada é derivada da camada existente do contador e permanece abaixo dos diálogos nativos.

A seção Anotações, suas permissões, o texto já salvo e os endpoints existentes permanecem independentes.


## Descarte de alternativas com tesoura

Fonte: solicitação de 27/11/2026, referência visual de alternativas riscadas e revisão de usabilidade solicitada. `AnswerElimination` é o controlador único do descarte em Estudar, Decoreba, Simulado e Estudos de caso, para questões de escolha única ou múltipla seleção.

A tesoura é um botão nativo separado da alternativa: fica ao lado do botão de escolha ou do label do checkbox/radio, nunca dentro deles. Descartar risca o texto e desabilita a seleção da opção; clicar na mesma tesoura restaura a possibilidade de selecioná-la. O botão permanece no mesmo lugar, com alvo de 44 px, foco visível, rótulo acessível por letra, aria-pressed e tooltip de ação. Uma região de status informa descarte, restauração e impedimentos. Risco e estado pressionado não dependem só de cor.

Decisão de usabilidade: descartar não desmarca nem troca uma resposta existente. Se a opção já estiver marcada, uma mensagem orienta a desmarcá-la ou escolher outra antes de descartar. Isso preserva também respostas já salvas do Simulado, sem criar divergência entre resposta local e servidor. A tesoura não envia tentativas nem modifica gabarito, opções, notas ou pontuação.

No treino e nos Estudos de caso, o envio bloqueia as tesouras e remove os riscos para a correção ficar legível. Durante gravação de Estudos de caso, o fieldset desabilitado também impede descarte; falhas mantêm a seleção. O Simulado continua permitindo editar respostas antes do envio final, e preserva os descartes em memória ao navegar entre questões ou renderizar uma seleção. Não há persistência dos descartes no banco ou armazenamento do navegador. Recarregar, sair ou trocar de perfil encerra esse estado temporário. Os escopos de perfil, exame, sessão e questão permanecem separados.

O controlador decora os controles já existentes e mantém sua semântica nativa, incluindo o legend como primeiro elemento do fieldset e os handlers existentes de seleção/correção. Tipos como associação, ordenar etapas e matriz continuam usando seus controles específicos.


## Evidências do tutor

A solicitação de 28/11/2026 exige consulta à documentação Microsoft antes das explicações. `lib/microsoft-learn.js` resolve links oficiais e busca pública, limita leitura, trechos, tempo e cache. `StudyChat` mostra a procedência por resposta em um `details` nativo, com links oficiais e trechos em texto escapado. O modelo cita os IDs dessas fontes. Falha de documentação preserva a pergunta, sem chamada à IA. Fontes consultadas não são apresentadas como selo de correção. A reutilização local exige fontes registradas com menos de 15 minutos; conversas antigas permanecem legíveis com aviso de ausência de consulta.


## Documentação DP-600 disponível sem Microsoft Learn

A solicitação de 28/11/2026 autoriza salvar a documentação e usá-la no tutor diante das falhas de acesso externo. A DP-600 passa a buscar primeiro em uma base versionada empacotada no servidor, sem download durante a pergunta para assuntos cobertos. O mesmo componente de fontes mostra “documentação salva” e a data da cópia, mantendo links oficiais e trechos escapados. A interface não apresenta uma cópia como consulta em tempo real. A base inteira nunca é enviada ao modelo. Perguntas, pontuação, progresso, quota e autenticação mantêm seus donos atuais. O manifesto explicita o escopo e falhas da coleta; uma cópia nova exige publicação da aplicação.


## Tutor minimalista para leitura

Fonte: solicitação de 29/11/2026 para reduzir a poluição visual do chat. `StudyChat` é o dono do novo arranjo nas páginas Estudar e Estudos de caso: cabeçalho com a identificação da questão, uma linha de ações e composição em uma linha. O menu existente de `StudyWindow`, “Opções do tutor”, reúne nova conversa, acesso/contexto, consumo, prévia da questão e posição. Abrir ou fechar esse menu não consulta a IA.

Falta de código ou HTTP 401 abre acesso e contexto no menu para correção, com foco no campo. O envio fecha o menu. Nova conversa mantém a confirmação do aplicativo e preserva a conversa quando cancelada. Escape no menu segue o controlador compartilhado, fecha apenas o menu e devolve foco ao acionador. Fora do menu, Escape fecha o tutor. Minimizar, encaixar, trocar perfil/questão, parar e preservar rascunho mantêm os contratos anteriores.

O textarea de uma linha cresce até 112 px e oferece label acessível. Enter envia, Shift+Enter insere linha e composição IME não envia. Durante a geração, o campo fica compacto e o rascunho continua em memória para recuperação; Parar substitui o botão de envio. Sugestões aparecem somente no estado vazio, dentro da área rolável das mensagens. Progresso, falhas e texto parcial continuam explícitos. Mensagens de conclusão/cache são anunciadas pelo status acessível sem ocupar uma faixa fixa.

“Fontes · Microsoft Learn” expande os mesmos links, datas, procedência e trechos oficiais. Respostas sem fonte continuam identificadas; conteúdo gerado e regras de consulta documental não mudam. Prompts de ações tipadas aparecem na conversa como “Explicar alternativas” ou “Aprofundar com exemplo”; seu texto completo continua no histórico enviado. A revisão em navegador mede o espaço de leitura no desktop/celular e verifica fontes, erro, menu, teclado e envio.


## Imagens em enunciados, alternativas e explicações

Fonte: solicitação de 29/11/2026 e prints de alternativas A–D com `[Imagem: URL]`. `StudyText` renderiza imagens nos consumidores existentes, incluindo enunciados, alternativas, gabarito e explicações em Estudar/Decoreba, leitores de casos, Simulado e chat. Gabaritos de escolha simples/múltipla usam o mesmo renderizador das alternativas. A mudança é de apresentação: registros já salvos com esses formatos passam a mostrar imagens sem reimportação ou alteração de gabaritos.

O texto alternativo é preservado e escapado; o marcador legado usa “Imagem da questão”. As imagens respeitam a largura do conteúdo e mantêm a proporção, com carregamento lazy e referrerpolicy no-referrer. URLs inválidas e marcação incompleta permanecem texto. HTML importado nunca se torna executável. Imagens dentro das alternativas são conteúdo do controle de resposta, sem botões/links interativos aninhados; clicar na imagem continua selecionando a alternativa. O suporte visual não adiciona leitura de imagem pelo modelo de IA.
