# Tutor por questão — Lucoding Responses API

O botão **Tirar dúvida** funciona em Estudar (inclusive as questões REAL na fila de estudo) e nos estudos de caso independentes. Não interfere na avaliação nem fica disponível durante o Simulado REAL cronometrado.

## Configuração na Vercel

| Variável | Valor |
| --- | --- |
| `LUCODING_API_KEY` | A chave recebida do fornecedor. Apenas no servidor. |
| `LUCODING_MODEL` | Opcional. Padrão: `gpt-5.4-mini`. Use o identificador exato liberado pelo fornecedor. |
| `STUDY_CHAT_ACCESS_CODE` | Código privado criado pelo administrador, com 12 a 256 caracteres. Diferente da chave da API. |

Após configurar, um novo deployment precisa receber as variáveis. No primeiro envio, abra **Acesso e contexto** no tutor e informe o código privado. Ele fica somente na memória da página; atualizar a página exige informá-lo novamente. Não coloque o código no repositório nem em variáveis públicas.

A chave Lucoding nunca é digitada no chat. Não modificar `config.toml` nem configurar credenciais do Codex: a integração é do backend da aplicação.

O endpoint está fixado em `https://api.lucodingapi.store/v1/responses`, usa autenticação Bearer e não segue redirects com a credencial. `requires_openai_auth=false` na configuração de um cliente Codex não significa que o endpoint dispense a chave do vendedor.

## Fluxo e economia

- Só há chamada ao fornecedor em um envio explícito. Abrir, minimizar, digitar, mudar de questão ou restaurar conversa não chama a API.
- O backend lê a questão filtrada por perfil, exame e ID; o navegador envia somente IDs, dúvida, resposta do aluno e histórico recente. O contexto da questão aparece uma vez por requisição.
- Até três trocas completas, limitadas a 8 KB em UTF-8; conversas parciais não entram no histórico. Não há resumo por IA, chamadas auxiliares ou retry automático.
- Contexto de até 18 KB, preservando código, alternativas e requisitos. Cenários maiores são recusados antes de chamar o fornecedor; não são cortados silenciosamente.
- Gabarito só é enviado no modo pós-correção. A explicação cadastrada exige checkbox explícito e correção exibida. Antes disso, o tutor dá pistas. Isso é uma regra pedagógica, não uma barreira de confidencialidade contra quem já tem acesso à base.
- Padrão: `gpt-5.4-mini`, raciocínio baixo para modelos GPT-5, `max_output_tokens=1400`, `store=false`, sem ferramentas/web ou WebSockets. O teto inclui raciocínio e pode resultar em resposta parcial. O modelo é uma escolha inicial de custo/qualidade, sem garantia de tarifa: os multiplicadores do vendedor não foram fornecidos.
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
