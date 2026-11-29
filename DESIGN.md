---
version: alpha
name: Certification Review
description: Espaço de revisão de certificações de dados em português brasileiro.
colors:
  background: "#0b1423"
  surface: "#111f32"
  raised: "#192d46"
  text: "#f2f7ff"
  muted: "#b8cbe0"
  primary: "#215fc5"
  accent: "#96caff"
  focus: "#ffd88a"
typography:
  sans:
    fontFamily: '"Segoe UI", system-ui, sans-serif'
  mono:
    fontFamily: 'ui-monospace, "Cascadia Mono", Consolas, monospace'
rounded:
  panel: "14px"
  control: "8px"
spacing:
  reading: "52rem"
  page: "72rem"
---

# Certification Review

## Overview

As fichas de estudo dão forma à interface. A marca representa duas fichas sobrepostas. No treino, a pergunta e as alternativas ocupam a primeira área de leitura. A agenda de revisão e as ações de manutenção ficam próximas da questão a que pertencem.

## Colors

A fonte de verdade é `public/study-ui.css`. Fundo, superfície, elevação, texto, texto secundário, ação, destaque e foco correspondem respectivamente a `--bg`, `--surface`, `--surface-raised`, `--ink`, `--muted`, `--brand`, `--accent` e `--focus`. Os tons de sucesso, atenção e erro aparecem junto a rótulos, sinais ou mensagens. O PDF tem uma paleta própria para impressão.

## Typography

A interface utiliza a fonte de sistema do dispositivo. O texto das questões tem entrelinha de 1,55. Posição na fila, código da prova e tempo restante usam a família monoespaçada. Os nomes de produtos e a sintaxe de código seguem o material de estudo.

## Layout

A área de trabalho mede até 72 rem e a leitura de questões, até 52 rem. Campos e colunas se empilham em telas estreitas. A navegação libera espaço vertical no celular. Blocos de código e tabelas técnicas podem rolar dentro da área de leitura.

## Elevation & Depth

Bordas distinguem a ficha, as alternativas e os campos. Menus flutuantes e diálogos têm sombra. O fundo do diálogo escurece a página durante a escolha.

## Shapes

Painéis têm raio de 14 px. Controles têm cantos mais discretos. A letra da alternativa ocupa uma posição fixa que facilita percorrer as respostas com os olhos.

## Components

A base compartilhada define marca, cabeçalho, foco, barras de rolagem, mensagens e botões de diálogo. `review.css`, `exam.css`, `flashcards.css` e `courses/style.css` definem a composição de cada área. Campos longos permitem redimensionamento vertical. Os componentes respeitam a preferência de movimento reduzido.

O contador do Pomodoro usa uma janela não modal com barra de título na superfície elevada, controles discretos de janela e relógio monoespaçado. A aparência segue os tokens compartilhados; `daily-mission.css` define a composição e `StudyTimerWindow` controla sua geometria, separada do relógio.

## Do's and Don'ts

Use títulos de tarefa e rótulos de ação em português. Mantenha o contexto da certificação visível e permita a quebra de textos técnicos longos. Use a ação principal para avançar no estudo. Ações de exclusão têm texto explícito e confirmação.


### Estudos de caso

O módulo independente `public/cases.html` usa `case-studies.css` para uma composição de caderno: índice persistente à esquerda e ficha de leitura à direita. Reutiliza os tokens de `study-ui.css`, sua tipografia de sistema, ações, foco e diálogos; não copia o gradiente da referência para alterar a identidade do Revisão. A linha lateral da seção ativa funciona como marcador de página. Abaixo de 760 px, o índice se transforma em controles que quebram linha, mantendo todas as seções acessíveis. Texto do cenário preserva parágrafos e nomes técnicos; o módulo não interpreta HTML importado.


### Tutor ao lado da questão

A revisão usa uma composição de duas áreas quando o aluno abre o tutor: a ficha da questão preserva a leitura principal à esquerda e o tutor ocupa uma coluna fixa à direita. O aluno pode inverter os lados ou escolher a janela flutuante existente. `StudyChat` é o dono dessa variante; `StudyWindow` continua controlando a janela flutuante, as opções e minimizar. As margens do conteúdo reservam o espaço do tutor apenas em Estudar e no leitor de casos enquanto ele está aberto, em larguras a partir de 1180 px. Fechar/minimizar restaura a largura; outros painéis mantêm a rolagem natural do documento.

A geometria do encaixe pertence a `public/study-chat.css` (`--study-tutor-width`, de 360 a 480 px); cores, fonte, foco, bordas e scrollbars continuam vindo de `public/study-ui.css`, a fonte canônica dos tokens. Não há tema próprio para o chat. Abaixo de 1180 px a mesma conversa usa uma janela não modal na área visível, com fechar, minimizar, mensagens com rolagem e composição sempre acessível. O campo da dúvida cresce de 44 até 112 px, sem redimensionamento manual, com envio ao lado.

“Explicar alternativas” é a ação principal do tutor após a correção. A resposta tem blocos legíveis por alternativa: motivo, palavra-chave, analogia e pegadinha, sem repetir o enunciado. A ação muda para “Rever alternativas” quando há explicação completa reutilizável nesta aba; isso explicita a diferença entre gerar e reler.

As evidências ficam abaixo de cada resposta em “Fontes · Microsoft Learn”, recolhidas por padrão para preservar a leitura. Ao expandir, aparecem links, horário e trechos com rolagem. O componente usa os tokens do tutor e elementos nativos, sem nova janela ou modal. Respostas sem registro documental recebem rótulo explícito.

No modo DP-600 com base local, o bloco de fontes expandido informa “Cópia salva em”. O título do controle distingue documentação salva de consulta online, sem adicionar selo de verificação.

### Tutor com prioridade de leitura

A simplificação solicitada em 29/11/2026 elimina faixas fixas repetidas. O cabeçalho reúne Tutor e a identificação da questão; uma linha discreta oferece explicar/rever alternativas e exemplo. Contexto detalhado, nova conversa, acesso e consumo de tokens ficam no menu “Opções do tutor”, controlado pelo `StudyWindow` existente. As sugestões pertencem à conversa vazia e rolam com ela.

A composição tem um textarea de uma linha com nome acessível e um botão de envio por ícone, de 40 × 44 px; durante a resposta, o mesmo espaço oferece Parar. O rascunho enviado deixa de se repetir no campo e volta em caso de falha. Mensagens de progresso, erro e interrupção continuam visíveis; conclusão e reutilização do cache são anunciadas sem reservar uma faixa na tela. Prompts de ações prontas aparecem como rótulos curtos na conversa, preservando o texto original no histórico. Corpo do texto, código, fontes e contraste seguem os tokens existentes; não se reduz a legibilidade para acomodar controles.


### Imagens no conteúdo de estudo

`StudyText` é o dono das imagens embutidas em Markdown e no marcador importado `[Imagem: URL]`. A classe compartilhada `.study-text-image`, em `public/study-ui.css`, limita a largura ao conteúdo e mantém a proporção, com espaçamento de 10 px e cantos de 6 px. Alternativas continuam usando seus controles atuais; a imagem não cria uma ação de seleção diferente. Gabarito e explicação reutilizam a mesma apresentação, preservando texto alternativo e o contraste da imagem original. A paleta e a tipografia não mudam.
