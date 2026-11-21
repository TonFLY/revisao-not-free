# Pomodoro por meta — Missão DP-300 até 23/11/2026

## Dois modos

1. **Por meta de questões (padrão):** não impõe tempo curto de foco. Complete um bloco de questões da Missão do Dia; ao clicar em **Voltar à missão do dia** após a última questão, inicia uma pausa de **25 min**. Pausas configuráveis: 20, 25 ou 30 minutos. Durante a pausa a abertura de outro bloco da Missão é bloqueada, mas você pode encerrá-la conscientemente. Ao terminar o tempo o painel mostra pronto para continuar.
2. **Convencional:** 25 minutos de foco, 5 minutos de pausa; a cada quatro ciclos, 15 minutos. Botões iniciar/pausar/avançar; cronômetro é independente da quantidade respondida.

## Meta automática de perguntas antes de cada pausa
Regra: `ceil(ceil(quantidade_do_dia / 6) / 5) * 5`, com limite mínimo 15 e máximo 60. A meta só conta questões ainda pendentes na volta selecionada; não inventa questões novas.

| Respostas programadas no dia | Questões por bloco recomendadas | Quantidade aproximada de blocos |
|---:|---:|---:|
| 70 | 15 | 5 |
| 120 | 20 | 6 |
| 267 | 45 | 6 |
| 400 | 60 | 7 |

O usuário pode substituir por meta manual entre **10 e 100 questões** e restaurar a meta automática. A meta é calculada para cada dia e configuração de 2/3 voltas.

## Persistência e restrições
- Ao terminar naturalmente uma pausa, nos dois modos, toca um aviso de seis notas. O painel oferece **Testar som** e **Aviso sonoro ao fim da pausa**, habilitado por padrão e salvo por perfil/exame. Encerrar manualmente o intervalo não dispara o aviso.
- O áudio é preparado na interação com a página. Se o navegador bloquear a reprodução, um aviso pendente é tentado na próxima interação; o cronômetro continua funcionando. A página precisa permanecer aberta, com som permitido e volume audível. Suspensão do navegador/dispositivo pode atrasar o aviso até a execução ser retomada.
- Resultado de questões continua em `dbo.question_attempts` por `study_mode`, na API já existente.
- Preferências e relógio ficam exclusivamente no `localStorage` do navegador, separados por perfil e exame; não são sincronizados entre dispositivos.
- Contagem regressiva usa prazo absoluto em milissegundos; ao voltar à aba, não recomeça do zero.
- Trocar modo cancela o cronômetro anterior, sem apagar tentativas.
- **A pausa automática começa após a conclusão da fila de questões efetivamente aberta**, não apenas ao trocar abas.
- Não cria rota API nem função na Vercel, preserva o limite Hobby de 12.
- Os tempos são recomendações ergonômicas de estudo, não promessa de completar 800–1200 respostas em três dias.

## Testes
`node --test test/study-pomodoro.test.js test/study-timer-integration.test.js test/daily-mission.test.js test/hobby-function-budget.test.js`

## Janela flutuante

O contador acompanha a navegação entre as abas da aplicação em uma janela não modal. Arraste pelo título, redimensione pelo canto inferior direito ou use os botões de minimizar/restaurar e maximizar/restaurar. Minimizar deixa a contagem e o relógio na barra, sem pausar a sessão ou o aviso sonoro.

O botão **Posição e tamanho** oferece quatro cantos de tela, três tamanhos e **Restaurar janela**, utilizáveis também por toque, sem arrastar. Com foco no título ou no canto de redimensionamento, as setas ajustam a janela em passos de 10 px; Shift usa 40 px. Escape cancela o arraste ou fecha as opções e devolve o foco.

Posição, tamanho e estado visual são salvos localmente por perfil/exame, separados das preferências do relógio. A janela se ajusta à área visível após zoom, rotação ou abertura do teclado. O corpo rola em janelas pequenas; os controles permanecem acessíveis. Falhas de armazenamento não interrompem a operação. Recarregar mantém as preferências visuais e o relógio persistido; o bloco de questões em memória segue a regra existente de reinício da sessão visual.
