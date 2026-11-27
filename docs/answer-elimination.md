# Tesoura para descartar alternativas

## Experiência

Cada alternativa de escolha única ou múltipla seleção ganha uma tesoura ao lado do controle de resposta. O alvo independente de 44 px evita selecionar acidentalmente ao descartar e permite uso por toque e teclado. Texto riscado, estado pressionado e mensagem acessível indicam o descarte. Clicar novamente restaura a opção, sem marcá-la automaticamente.

Uma alternativa já marcada não é desmarcada pela tesoura. A mensagem orienta desmarcar ou escolher outra resposta primeiro. Essa decisão protege respostas já salvas no Simulado e evita alterações silenciosas da resposta. Após responder no treino, os riscos desaparecem e as tesouras são bloqueadas para a correção ficar legível.

O mesmo controlador funciona em Estudar, Decoreba, Simulado e Estudos de caso. Os descartes são temporários, por questão e contexto; navegar no Simulado preserva esse apoio até recarregar a página. Não há mudança de gabarito, envio de tentativa, exclusão de alternativa, alteração SQL ou persistência no banco.

## Verificação

`node --test test/*.test.js tests/*.test.js`: 198 passaram, 0 falharam, 1 integração SQL Server ignorada por falta de configuração. Os seis novos testes cobrem estrutura com botões irmãos, alternância reversível, preservação de seleção marcada/salva, isolamento por contexto, navegação/rerender, bloqueio de envio, estado de correção, fieldset ocupado e idempotência. `node --check` passou nos controladores novos/alterados.

A auditoria estática strict permanece com 38 apontamentos anteriores e nenhum novo; o projeto completo ainda não tem aprovação global do audit. A prévia local não pôde ser validada em navegador real nesta sessão, pois a infraestrutura anteriormente retornou HTTP 401. Os testes de DOM/estado usam uma árvore simulada em Node; o viewport estreito, foco visível e contraste foram revisados no código, mas ainda exigem homologação visual.
