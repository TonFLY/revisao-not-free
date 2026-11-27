# Bloco de notas temporário

O botão Bloco de notas está disponível em Estudar, Decoreba, Simulado e Estudos de caso. Abre uma janela pequena à esquerda, que pode ser movida, redimensionada, minimizada e ocultada. O texto fica no textarea enquanto a página permanece aberta; trocar de questão e minimizar não apagam o rascunho.

O pedido corrigido determina armazenamento somente na página. Por isso não há chamada de API ou persistência em banco/armazenamento do navegador. O rascunho é limpo em pagehide, restauração via BFCache, saída da sessão ou troca de perfil. O aviso do campo explica que atualizar ou sair da página apaga o texto. A seção Anotações não foi modificada.

A implementação estende a fábrica existente de janelas (`StudyWindow`) com configuração de título, geometria inicial, raiz de montagem e persistência desabilitada. Os testes anteriores do Pomodoro continuam passando. O controlador cuida da visual viewport, teclado, arraste, resize, minimização e menu de posições. A variante de notas não permite maximizar, para manter a janela pequena.

Validação: `node --test test/*.test.js tests/*.test.js` — 192 passaram, 0 falharam, 1 integração SQL Server ignorada por falta de configuração. Os testes novos cobrem preservação ao minimizar/ocultar, limpeza ao sair/atualizar/trocar perfil, ausência de rede/armazenamento, janela sem persistência e integração nas páginas de questões. `node --check` passou nos dois controladores alterados.

A auditoria estática strict continua com os mesmos 38 apontamentos anteriores, nenhum novo; não é uma aprovação global de toda a interface. A prévia local não pôde ser validada em navegador real nesta sessão, pois a infraestrutura de prévia anteriormente retornou HTTP 401. Os testes de geometria, eventos e estado usam execução Node com DOM/viewport simulados.
