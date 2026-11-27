# Revisão dos filtros e da formatação de questões

## Comportamento entregue

- Tópicos (`topic`) e domínios (`domain_code`) têm seleção múltipla independente: OU dentro de cada dimensão e E entre dimensões/status.
- Dois seletores nativos compactos, opções com quantidade, resumo de seleção, limpeza individual e limpeza geral. O layout empilha os controles abaixo de 601 px e mantém rolagem no grupo de opções.
- O total real da sessão é anunciado em região de status. O aviso explica que alterar filtros reinicia a fila; respostas já gravadas não são excluídas.
- Uma única implementação controla as duas dimensões. Valores ausentes e mudança de perfil/certificação continuam cobertos.
- `study-text.js` aplica negrito, itálico, código e quebras de linha ao conteúdo de estudo. O mesmo renderizador é usado nas questões, alternativas e explicações das áreas alteradas. HTML importado continua escapado; o arquivo original e os gabaritos não são modificados.

## Decisões e consistência

Mantida a identidade documentada em `DESIGN.md`: tokens de `study-ui.css`, cores e fontes existentes, fichas com borda e controles nativos. Nenhum token global mudou. Os detalhes e checkboxes nativos mantêm a interação de teclado do navegador; as regras de apresentação ficam em `review.css` e a formatação compartilhada em `study-ui.css`. O fluxo Decoreba foi usado como referência de independência de filtros; o Simulado e os Estudos de caso compartilham a formatação de conteúdo.

## Verificação

- `node --test test/*.test.js tests/*.test.js`: **172 passaram, 0 falharam, 1 integração com SQL Server ignorada** por não haver a configuração exigida para executá-la.
- `node --check public/study-text.js`, `node --check public/case-studies.js`, `node --check public/ai-focus.js`: passaram. O teste compila também o script principal embutido em `index.html`.
- Testes novos verificam combinações topic/domain/status, limpeza completa, resumo compacto, contagem da sessão, exemplo Warehouse, listas numeradas, SQL entre crases, negrito/itálico e conteúdo malicioso escapado.
- O comando unit acima é o comando declarado em `premium-ui.json`. Não há script de build, formatter ou typecheck declarado em `package.json`.
- Auditoria estática em modo strict executada antes/depois sobre as mesmas fontes: **38 apontamentos anteriores em ambos, nenhum novo apontamento**. O audit não está aprovado globalmente: permanecem apontamentos fora do fluxo alterado, principalmente redimensionamento de textareas e botões com handlers ligados por JavaScript que o detector não reconhece. O contrato existente permite redimensionamento vertical; essa revisão preserva esse comportamento.

## Limite da validação

A tentativa de abrir a prévia local no navegador disponibilizado retornou HTTP 401, “Missing or invalid bearer token.” A inspeção visual, o teclado no navegador, o viewport estreito, o zoom e a preferência de movimento reduzido não foram validados em execução. CSS responsivo, semântica nativa e cobertura de estado foram revisados estaticamente; isso não substitui homologação visual. Nenhuma resposta de demonstração foi gravada no banco real.

A alteração permanece no PR para revisão; não foi publicada em produção.
