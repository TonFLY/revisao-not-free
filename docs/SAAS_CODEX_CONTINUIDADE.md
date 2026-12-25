# Revisão SaaS no Codex CLI

A base comercial conferida foi `TonFLY/revisao`, branch `feat/saas-rls-access`, na ponta `8b582839`. A entrega está em `feat/saas-codex-liquid-glass`, em worktree separado da cópia de trabalho. O destino confirmado para publicação dessa branch é `TonFLY/revisao-not-free`, público.

## Ambiente e ferramentas

Windows x64, PowerShell 5.1, Codex CLI 0.179.0, Node 24.18.0, npm 12.2.0 e Python 3.12.10. Use `codex.cmd` e `npm.cmd` no Windows quando a política de execução impedir os wrappers PowerShell.

| Ferramenta | Versão | Escopo | Verificação |
| --- | --- | --- | --- |
| Graphify | 0.9.133 | Venv e instalação de projeto para Codex | Extração AST local, 42 arquivos de código no manifesto. Consultas do catálogo, sessão e painel executadas. Hook registrado e aguarda revisão. |
| RTK | 1.4.0 | Projeto, binário Windows isolado | `rtk init --codex` com dry-run antes da instalação. `rtk git status -sb`, `rtk read` e `rtk gain` com prefixo explícito. Duas chamadas rastreadas, 154 tokens de entrada, 153 de saída. Hook aguarda revisão. |
| Ponytail | 5.4.0, commit `c01848810e995f356b91dfcf5d1d24fa8c5dda67` | Skill oficial em `.agents/skills/ponytail-review` | Revisão aplicada nesta entrega. Plugin completo opcional, com ativação a cargo do usuário. |
| Obscura | 0.2.9 | MCP stdio em `.codex/config.toml` e binário isolado | `obscura mcp --help`, handshake e ferramentas MCP verificados. Página inicial, botão Google com POST parado no proxy local e `/admin` com 303 para `/`. `codex mcp list` mostrou o servidor habilitado. |

Os binários, a base de métricas, os logs, o grafo e a prévia ficam fora da distribuição web. A extração começa com uma lista restrita em `.graphifyignore`. O manifesto indexou `server.js`, `api/study-plan.js`, os cinco scripts comerciais relevantes em `public/` e os módulos JavaScript selecionados de `lib/`. SQL, dados, dependências, build e configuração pessoal ficaram fora. O `graphify` distingue relações extraídas e inferidas e alguns arquivos aparecem sem símbolos próprios.

## Caminhos confirmados

- `refresh` consulta `/api/auth/me` e `/api/access`. O servidor encaminha a segunda rota por `api/study-plan.js` a `lib/access-handler.js`, usando `withUserContext` e `app_has_certification_access`. O cabeçalho `X-Revisao-Account` vincula as duas solicitações à mesma identidade. A análise estática não resolveu as rotas por texto nem as chamadas feitas via propriedades de `window`. A leitura do servidor e do frontend confirmou ambas.
- `renderCerts` cria um cartão por certificação e só inclui Estudar para `accessible === true`. O botão chama `SaasStudy.mount`. Esse módulo carrega métricas e conteúdo da área ativa. Um segundo listener de montagem, ou chamar `refresh` ao mudar o filtro, duplicaria requisições. Exibir os cartões de uma sessão antiga entre as respostas de `me` e `access` poderia mostrar acessos de outra conta.
- `server.js` chama `pageAccess` antes de entregar `/admin`. `resolveRequestUser` resolve a sessão pelo cookie e `auth_session_user`. O papel administrativo e o RPC `admin_rpc`, com pool dedicado e auditoria no banco, também participam da decisão. As funções SQL ficaram fora do grafo e foram conferidas nas migrations e nos testes.
- O catálogo preserva os totais completos. Trocar filtro reutiliza os cartões já carregados, sem solicitação. A troca de conta, 401 e logout limpam o catálogo e desmontam a lente. Uma resposta de cobrança durante refresh pode agendar uma atualização posterior. A busca administrativa mantém um único botão submit e um único listener no formulário.

## Build e validação

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run build:saas-glass
node --test test/admin-handler.test.js test/mercado-pago.test.js test/saas-study.test.js test/google-auth.test.js test/strict-grading.test.js test/answer-elimination.test.js test/study-scheduler.test.js test/study-metrics.test.js
```

O adaptador usa GlassTabs e GlassButton oficiais do Liquid Glass UI, commit `38ed8b9b2792e80cc6878230f395318a9c1d4d61`, React 19.2.8, UI SDK 0.1.0-beta.13, Tailwind 4.3.3 e esbuild 0.28.2. O build preserva os fontes do fornecedor e redireciona a emissão do CSS inline para um arquivo local. As utilidades são restritas aos pontos de montagem, sem Preflight. A CSP permaneceu idêntica. A lista estática permite somente os dois arquivos novos e os bundles incluem as licenças. Duas compilações locais produziram hashes iguais.

Instale `embedded-postgres@17.12.0-beta.19` e `playwright@1.66.1` em uma pasta de desenvolvimento isolada com `npm install --prefix <pasta> --no-save --package-lock=false --ignore-scripts`. Defina `SAAS_TEST_PG_MODULE` para o caminho absoluto de `embedded-postgres/dist/index.js`, `SAAS_BROWSER_MODULE` para o módulo Playwright e `SAAS_BROWSER_EXECUTABLE` para o binário Chromium. Então rode

```powershell
$env:RUN_SAAS_BROWSER = '1'
node scripts/test-saas-native.mjs
```

O launcher cria uma instância PostgreSQL 17.12 temporária em `127.0.0.1:55432` e o banco `revisao_saas_ci`. As credenciais de banco do processo pai ficam de fora. A conexão confirma o nome do banco antes das migrations. Use uma execução por vez para evitar disputa por essa porta. Na primeira tentativa, o sandbox impediu `uv_os_get_passwd`; a execução autorizada com o banco descartável passou. Os unitários iniciais falharam por falta de dependências na cópia recém-criada e passaram após `npm ci`.

- Antes e depois, 42/42 testes unitários e 13/13 testes de integração, com Playwright e Chromium 159. O navegador cobriu filtros, estado vazio, revogação, atualização, troca de conta, expiração, logout, teclado, foco, ausência de WebGL2, falha do bundle, movimento reduzido e os fluxos existentes de estudo, correção, materiais, simulado, assinaturas e painel.
- Na carga do catálogo autenticado, 9 → 11 requisições totais. As duas adicionais são os assets locais. Número de requisições da API permaneceu igual e operar filtros acrescentou zero. Houve zero erros de console nessa carga e a integração verificou CSP e negação de acesso a arquivos privados e mapas de código. O clique Google real foi interceptado pelo Playwright antes de sair para o exterior.
- Bundle sob demanda de 421.462 bytes JS e 21.296 bytes CSS, equivalentes em gzip local a 142.646 e 4.300 bytes. JS existente do catálogo cresceu 2.769 bytes e CSS nativo cresceu 799 bytes. Medições em bytes brutos usam LF.
- O HTML `previa-revisao-saas.html` está no diretório local de evidências, com seis PNGs embutidos nas larguras de 360, 390 e 1440 px. Para regenerar os PNGs, defina `SAAS_BROWSER_EVIDENCE_DIR` para um diretório local fora de `public/` e `SAAS_BROWSER_EVIDENCE_PHASE` para `antes` ou `depois`. Rode sobre o commit de referência e a versão final com os mesmos ganchos de captura na suíte.

## Ativação e reversão

- Para repetir a instalação do Graphify, crie um venv local com `python -m venv`, instale `graphifyy==0.9.133` e use `graphify install --project --platform codex`. Rode `graphify extract . --code-only` com `GRAPHIFY_BACKEND=none` e `GRAPHIFY_QUERY_LOG_DISABLE=1` só no processo de extração. A skill instalada e o grafo são locais. Para desfazer, remova a entrada `graphify hook-check`, a seção correspondente em `AGENTS.md`, a skill instalada e os artefatos locais do Graphify.
- Ponha o venv do Graphify e os diretórios dos binários oficiais RTK e Obscura no PATH da sessão que inicia o Codex. Mantenha `RTK_DB_PATH` num diretório local de desenvolvimento. Revise os hooks em `/hooks` se quiser ativá-los. A instalação foi feita sem `-g`. Para remover só a integração do RTK, use `rtk init --codex --uninstall` e confira a entrada do Graphify antes de fechar o diff.
- A skill Ponytail funciona no projeto. Para ativar o plugin completo no seu perfil, execute `codex.cmd plugin marketplace add DietrichGebert/ponytail` e `codex.cmd plugin add ponytail@ponytail`. Abra `/hooks`, revise os hooks exibidos e inicie uma nova sessão. Para desfazer a instalação no perfil, use `codex.cmd plugin remove ponytail`. Para remover somente a skill local, remova `.agents/skills/ponytail-review`.
- Para retirar o Obscura, remova a seção `[mcp_servers.obscura]` de `.codex/config.toml` e reinicie a sessão. O teste de localhost usou um processo com proxy limitado à origem temporária, sem liberar rede privada no MCP do projeto. O conector da sessão ativa não foi recarregado.
- Para remover a entrega do aplicativo, reverta o commit de entrega na branch. O build e o filtro não exigem migration. Preserve uma cópia local da prévia se quiser manter a evidência.

Próximo comando em uma retomada local: `npm.cmd run build:saas-glass`, seguido pela integração descartável acima.

## Homologação local

A nova etapa segue em `feat/saas-codex-liquid-glass`, com a entrega anterior em `51746eb`. O roteiro de Downloads foi lido integralmente. O inicializador `npm run dev:local` usa um cluster PostgreSQL 17 próprio e persistente, valida o diretório reportado pelo servidor e aplica as migrations com o migrador de checksums existente.

A primeira inicialização criou o banco, aplicou 12 migrations e semeou 15 questões originais, imagens privadas, casos, flashcards, laboratórios, materiais, planejamentos e notas. Foram corrigidos dois problemas observados no Windows: a espera por streams herdadas do pg_ctl e a comparação do endereço retornado por inet_server_addr. A aplicação respondeu em http://127.0.0.1:3000/healthz, http://127.0.0.1:3000/perfis e redirecionou visitantes de /admin para o catálogo.

O processo local desativa o Mercado Pago e bloqueia as rotas Google externas. Os quatro perfis sintéticos usam a mesma rotação e revogação de sessões armazenadas no PostgreSQL do SaaS. Os perfis e o endpoint de parada são registrados somente pelo inicializador local. A criação do seed é transacional e registrada uma vez para preservar as edições manuais nos reinícios.

Os 42 testes unitários do workflow e os 13 testes comerciais de integração passaram em PostgreSQL descartável. O roteiro Chromium em 1440 e 390 px verificou os quatro perfis, filtros, imagem privada, correção, retomada e conclusão do simulado, flashcard, caso, materiais, laboratório, notas, planejamento e menus do painel. Também passou por concessão, revogação, suspensão, reativação, logout, auditoria, isolamento e recusa de checkout. O modo de produção recusou o inicializador e o servidor normal devolveu 404 para a entrada local. O Obscura confirmou `/perfis` e o redirecionamento de `/admin` em proxy restrito ao loopback.

Uma cópia sem dependências nem cluster instalou as dependências e subiu em porta alternativa enquanto a demo principal ocupava a 3000. A instância alternativa foi encerrada. No reinício da principal, o migrador registrou zero novas migrations e o teste Chromium confirmou nota, histórico do simulado, conclusão do laboratório e revogação. A instância principal ficou executando em segundo plano. A validação foi feita no Windows x64.

Para repetir o roteiro automatizado, aponte `SAAS_LOCAL_TEST_URL` para a URL local, `SAAS_BROWSER_MODULE` para Playwright e `SAAS_BROWSER_EXECUTABLE` para Chromium. Execute `node --test tests/saas-local.browser.test.cjs`. O modo `SAAS_LOCAL_CHECK=persist` verifica os registros criados pelo roteiro depois de reiniciar. O guia manual e os comandos de início e parada estão em [TESTE_LOCAL.md](TESTE_LOCAL.md).

Próximo comando em retomada: confirme `/healthz` ou execute `npm run dev:local` no worktree se a instância estiver parada.

## Refino visual do SaaS

A folha compartilhada saas-theme.css aplica a paleta verde e o acabamento translúcido à entrada, aos perfis locais, ao catálogo, ao estudo e à administração. O adaptador usa GlassLayer oficial no controle ativo de cada navegação, na entrada e nos perfis. O filtro mantém GlassTabs e o formulário de busca mantém GlassButton. Os controles nativos mantêm foco, eventos e semântica de formulário. A apresentação continua utilizável com WebGL2 indisponível ou em caso de falha do módulo.

O Chromium cobriu seis telas a 360, 390 e 1440 px. Passaram 42 testes unitários e 13 testes de integração, incluindo o fallback, o movimento reduzido, a troca da seção ativa no estudo e no painel e o envio da busca por Enter. As capturas estão reunidas em previa-liquid-glass.html no diretório de evidências fora da publicação.

## Refinamento Impeccable e UI UX Pro Max

A homologação desta rodada roda em http://127.0.0.1:3014/perfis, no worktree feat/saas-impeccable. A ponta comercial consultada foi c509c4ae. O diff local anterior foi copiado antes de editar e a instância original permaneceu na porta 3000. A nova instância usa dados sintéticos próprios.

O diagnóstico inicial mostrou que o enunciado começava a 691 px em 390 × 844 e a 643 px em 1366 × 768. Depois do refinamento, começa a 342 e 251 px, respectivamente. O filtro manteve zero requisições à API. A faixa de leitura reúne certificação, posição e tópico. O Liquid Glass fica restrito ao filtro do catálogo e à busca do painel. O simulado distingue rascunho, envio e resposta salva, preserva seleção parcial entre questões e pede confirmação antes de descartar. Anotações versionadas preservam o rascunho e mostram a versão concorrente. A administração identifica o registro nas ações sensíveis e apresenta os rótulos e ações de cada registro em linhas legíveis no celular.

Usei o contexto e o detector oficiais do Impeccable e a busca Python da UI UX Pro Max para design system educacional, foco, erros de validação e alterações pendentes. A avaliação visual e a auditoria foram feitas contra o Chromium. O detector reportou diferenças de cor e raio em relação ao DESIGN.md do legado e dois alertas de espaçamento nos indicadores do catálogo. O estilo computado desses indicadores remove as bordas e usa uma faixa de texto, preservando a exigência de compactação. Os pares básicos de contraste foram medidos separadamente. Também usei Graphify e RTK locais e a revisão Ponytail. Os hooks permaneceram sem ativação.

Passaram 42 unitários, 13 integrações em PostgreSQL descartável com Chromium e a suíte de homologação local. A suíte local cobriu quatro perfis, DP-300, DP-600 e DP-700, os oito formatos com fixtures de renderização, resposta parcialmente preenchida, falha de gravação, conflito de anotações, isolamento e revogação. A comparação percorreu 360, 390, 683, 768, 1366 e 1440 px, emulou escala de 200% e verificou a árvore de acessibilidade da navegação e a ausência de rolagem horizontal da página. Não foi usado leitor de tela dedicado. A integração financeira usou o provedor simulado existente. A demo manteve pagamentos desativados.

O arquivo ux-revisao-comparativo.html e os JSONs de medição ficam no diretório local de evidências. A sequência do simulado em andamento pode variar entre as rodadas. O resultado foi comparado reabrindo a sessão de referência.
