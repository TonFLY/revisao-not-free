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
