# Tutor por questão — Lucoding Responses API

O botão **Tirar dúvida** funciona em Estudar (inclusive as questões REAL na fila de estudo) e nos estudos de caso independentes. Não interfere na avaliação nem fica disponível durante o Simulado REAL cronometrado.

## Configuração na Vercel

| Variável | Valor |
| --- | --- |
| `LUCODING_API_KEY` | A chave recebida do fornecedor. Apenas no servidor. |
| `LUCODING_MODEL` | Opcional. Padrão: `gpt-5.4-mini`. Use o identificador exato liberado pelo fornecedor. |
| `STUDY_CHAT_ACCESS_CODE` | Código privado criado pelo administrador, com 12 a 256 caracteres. Diferente da chave da API. |

Após configurar, um novo deployment precisa receber as variáveis. No primeiro envio, abra **Opções do tutor (⋯) → Acesso e contexto** no tutor e informe o código privado. Ele fica somente na memória da página; atualizar a página exige informá-lo novamente. Não coloque o código no repositório nem em variáveis públicas.

A chave Lucoding nunca é digitada no chat. Não modificar `config.toml` nem configurar credenciais do Codex: a integração é do backend da aplicação.

O endpoint está fixado em `https://api.lucodingapi.store/v1/responses`, usa autenticação Bearer e não segue redirects com a credencial. `requires_openai_auth=false` na configuração de um cliente Codex não significa que o endpoint dispense a chave do vendedor.

## Fluxo e economia

- Só há chamada ao fornecedor em um envio explícito. Abrir, minimizar, digitar, mudar de questão ou restaurar conversa não chama a API.
- O backend lê a questão filtrada por perfil, exame e ID; o navegador envia somente IDs, dúvida, resposta do aluno e histórico recente. O contexto da questão aparece uma vez por requisição.
- Apenas a última troca completa, limitada a 6 KB em UTF-8; conversas parciais não entram no histórico. Não há resumo por IA, chamadas auxiliares ou retry automático.
- Contexto de até 18 KB, preservando código, alternativas e requisitos. Cenários maiores são recusados antes de chamar o fornecedor; não são cortados silenciosamente.
- Gabarito só é enviado no modo pós-correção. A explicação cadastrada exige checkbox explícito e correção exibida. Antes disso, o tutor dá pistas. Isso é uma regra pedagógica, não uma barreira de confidencialidade contra quem já tem acesso à base.
- Padrão: `gpt-5.4-mini`, raciocínio baixo para modelos GPT-5, `max_output_tokens=1400`, `store=false`, sem ferramentas de busca pagas do fornecedor ou WebSockets. O teto inclui raciocínio e pode resultar em resposta parcial. O modelo é uma escolha inicial de custo/qualidade, sem garantia de tarifa: o usuário informou multiplicador 1× para este modelo na tabela do vendedor.
- O histórico selecionado é reenviado em cada pergunta. `previous_response_id` não é utilizado; ele não seria garantia de economia de tokens.
- A interface mostra a contagem de tokens informada pelo fornecedor, sem inventar custo em dinheiro ou equivalência com unidades do pacote. Não há consulta autenticada ao fornecedor em testes automatizados.
- Conversas em `sessionStorage`, isoladas por sessão/perfil/exame/caso/questão. Máximo de 12 conversas com até 40 mensagens e cerca de 60 KB por conversa. Logout apaga as conversas e o código. Sem sincronização entre dispositivos.
- Fechar, parar, trocar de questão ou sair cancela a conexão em andamento. O fornecedor pode cobrar tokens já processados. Não há reenvio automático depois de cancelamento ou erro.

## Limites compartilhados

O código de acesso é uma autorização compartilhada do tutor, não autenticação individual de contas. Não divulgar a pessoas que não devam consumir a chave. O login atual continua sendo identificação local de perfil.

A tabela `dbo.study_chat_requests` guarda apenas ID da chamada, perfil/exame, datas e contagem de tokens. Não registra prompts, respostas ou credenciais. Preparação idempotente no primeiro envio. Se a conta da aplicação não puder criar tabela/índice, execute `sql/study-chat.sql` com uma conta autorizada antes de usar.

Uma reserva em transação com `sp_getapplock` protege contra corridas entre instâncias serverless: até 8 chamadas por minuto, 2 simultâneas e 200.000 tokens em janela móvel de 24 horas, globalmente para a integração. IDs repetidos são recusados. Os limites são da aplicação, não uma estimativa do saldo do vendedor.

Antes da chamada reserva-se conservadoramente o número de bytes UTF-8 do payload mais o limite de saída. Após resposta, a reserva é ajustada pelo `usage.total_tokens` quando válido. Sem usage (falha/cancelamento), a reserva permanece como estimativa conservadora; o horário de encerramento é registrado. O mecanismo falha fechado se o banco não estiver disponível. Registros antigos podem ser arquivados pelo DBA; não há exclusão automática.

## Validação

`node --test tests/study-chat.test.js` cobre contexto, proteção da credencial, isolamento, orçamento de histórico, quota recusada, cancelamento, SSE fragmentado, falhas sem retry e fallback JSON. O teste visual usa respostas simuladas, sem chave ou consumo de pacote.

`node tests/study-chat.dom.cjs` exige jsdom e verifica o fluxo da interface sem renderizador (pode-se definir `CHAT_TEST_NODE_MODULES` para localizar o pacote). `node tests/study-chat.browser.cjs` exige Playwright e um Chromium instalado; `CHROMIUM_EXECUTABLE` permite indicar o executável. O segundo teste valida geometria renderizada e captura desktop/celular em `artifacts/`. Testes de DOM não substituem a inspeção visual em navegador.

A chamada real autenticada e a criação da tabela em produção precisam ser verificadas depois de configurar a Vercel. Não inferir disponibilidade ou identidade real do modelo apenas pela lista do revendedor.

## Explicação guiada e encaixe

Após confirmar a resposta, clique **Explicar alternativas**. O tutor usa um prompt fixo do servidor: o que a questão pede, motivo de cada alternativa/área atender ou não, palavra-chave, analogia curta e pegadinha. A ação não envia histórico de conversas anteriores nem repete os textos das alternativas. Para perguntas livres, só a última troca completa é reenviada, com limite de 6 KB em UTF-8; o restante continua disponível para leitura nesta aba.

A geração de uma análise completa pode usar mais tokens que uma dúvida curta isolada. A economia esperada vem de agrupar várias dúvidas em uma chamada, evitar a repetição do contexto em múltiplos pedidos e reutilizar a explicação local. Não há promessa de percentual de economia nem equivalência monetária: `gpt-5.4-mini` permanece padrão e foi informado pelo usuário como modelo de multiplicador 1× no revendedor.

**Rever alternativas** reabre uma explicação completa já gerada nesta aba sem nova chamada. Conteúdo, resposta e opção de explicação alterados exigem nova análise; respostas parciais não são reutilizadas. **Aprofundar com exemplo** só consulta a IA quando clicado. Nenhuma análise é gerada em segundo plano ao navegar ou responder.

No desktop, a questão e o tutor ficam lado a lado. Em **Opções do tutor**, escolha direita, esquerda ou janela flutuante. Fechar/minimizar libera o espaço da questão; em telas menores o tutor usa a mesma janela não modal com conteúdo rolável. A disposição é compartilhada por Estudar e pelos estudos de caso, sem alterações no simulado cronometrado.

Validação adicional do app real com APIs simuladas: `node tests/study-chat.app.browser.cjs` (Playwright + Chromium; `CHROMIUM_EXECUTABLE` aceita um executável já instalado). Não usa a chave do fornecedor.

## Consulta obrigatória à Microsoft Learn

Em cada envio explícito, o servidor consulta a documentação **antes** de chamar a IA. Ele prioriza links oficiais cadastrados em `source_url` ou nas explicações da questão. Se não houver link, usa a busca pública da Microsoft Learn com termos do assunto e lê até dois artigos; snippets da busca não contam como artigo consultado. Perguntas e gabaritos não são enviados inteiros à busca, nem histórico, perfil ou credenciais. Estudos de caso usam os links presentes na questão ou no documento e a mesma busca quando necessário.

A consulta só aceita HTTPS em `learn.microsoft.com`, com caminhos de documentação, redirects conferidos, prazo total de 12 segundos e limite de tamanho por artigo. Páginas públicas têm cache de 15 minutos, limitado a 32 entradas por instância; não é cache de conversas. O modelo recebe até 7 KB de trechos, priorizando seções relevantes e limitações. Trechos longos são identificados como parciais. Esse conteúdo acrescenta tokens de entrada: a economia vem do recorte, e não de fingir uma consulta. Não há segunda chamada à IA ou ferramenta paga de pesquisa.

Se nenhum artigo puder ser consultado, o servidor responde HTTP 424 e **não chama a Lucoding nem reserva tokens da IA**. A pergunta permanece no campo para nova tentativa. Se os artigos forem insuficientes, o prompt exige declarar a lacuna, diferenciar inferência e regra documentada e citar `[1]`/`[2]`, sem inventar fontes. O gabarito cadastrado não tem prioridade sobre a documentação.

Cada resposta nova traz **Microsoft Learn · fontes consultadas**, com links, horário da consulta e trechos realmente fornecidos ao modelo. Esses dados vêm do servidor, separados do texto gerado. Consultar documentação não equivale a provar que a interpretação do modelo está correta; não há selo automático de resposta verificada. Respostas antigas continuam legíveis, identificadas como sem consulta documental registrada. Explicações antigas sem fontes não são reutilizadas; explicações documentadas podem ser relidas sem nova chamada por até 15 minutos, mantendo o horário original da fonte.

`node --test tests/microsoft-learn.test.js tests/study-chat.test.js` verifica allowlist, redirects, leitura dos artigos, busca, cache, orçamento e falha sem consumo do fornecedor. Os testes de interface usam metadados de fontes simulados e não consomem a chave.

## Base DP-600 salva na aplicação

`knowledge/dp600-corpus.json.gz` contém textos originais da Microsoft Learn, com títulos, autoria disponível, URLs canônicas, aliases de redirects, data de publicação/atualização disponível, data da cópia e hashes de conteúdo. O texto não é resumido pela IA. A seleção usa o guia oficial DP-600, as cinco trilhas atuais, módulos/unidades públicas, referências técnicas explícitas e referências diretas das unidades. O manifesto lista contagens e eventuais páginas não recuperadas; o escopo não equivale a espelhar toda a documentação Microsoft.

Para DP-600, `lib/dp600-knowledge.js` carrega a cópia uma vez por instância e faz busca lexical com frequência de termos, peso de título, prioridades de URL e equivalências PT-BR/inglês. Retorna até duas fontes e 6,8 KB de trechos; somente esses trechos entram no prompt. A base completa não é enviada à Lucoding. Em assuntos cobertos, não há chamada à Microsoft nem dependência de seu site durante a pergunta. Quando nada relevante é encontrado, a consulta online anterior ainda pode tentar localizar uma fonte; se falhar, o tutor não chama a IA.

A interface distingue **Microsoft Learn · documentação salva** de consulta online e mostra **Cópia salva em**, com o horário real do download. O prompt recebe essa procedência e não pode alegar atualização em tempo real. Versões novas invalidam a assinatura das explicações anteriores quando a geração do contrato muda; o cache de explicação continua restrito a 15 minutos. Esta é uma cópia versionada: para atualizar artigos, execute manualmente `python scripts/build-dp600-knowledge.py`, revise o manifesto e publique a nova versão. O script não usa IA, contas ou chaves, mantém cache em `/tmp` por padrão e registra falhas sem fabricar conteúdo.

A cópia é empacotada junto da função compartilhada pelo `includeFiles` em `vercel.json`, mantendo a quantidade de funções. Não exige migração SQL ou nova credencial. Documentação da Microsoft e contribuidores, sob CC-BY-4.0; atribuição e licença em `knowledge/README.md` e `knowledge/LICENSE-CC-BY-4.0.txt`. Imagens permanecem como links; textos de elementos dinâmicos/autenticados não são contornados.

## Interface compacta

O cabeçalho identifica a questão; a conversa ocupa a área restante entre a linha de ações e o campo de pergunta. O botão de envio fica ao lado do campo e é substituído por Parar enquanto o tutor responde. Acesso e contexto, nova conversa, consumo de tokens, prévia da questão e disposição ficam em **Opções do tutor (⋯)**. Sem código ou com código recusado, esse menu abre o campo automaticamente.

As sugestões ficam no estado vazio da conversa. Prompts de ações prontas aparecem com rótulos curtos, sem alterar o histórico enviado. “Fontes · Microsoft Learn” mantém as datas e trechos recolhidos por resposta. A interface anuncia conclusão/cache sem uma faixa fixa; progresso e falhas continuam visíveis. Falha recupera o rascunho. O texto das respostas e a consulta à documentação permanecem integrais.
