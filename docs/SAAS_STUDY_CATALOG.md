# Fase 3 — catálogo comercial e workspace individual

Branch: `feat/saas-rls-access`. Continuar nesta branch, sem merge em main e sem
aplicar migrations no DB pessoal. A fase entrega o fluxo funcional de estudo da
edição comercial. PostgreSQL permanece como fonte central. OAuth e pagamentos reais
não foram ativados; fase 4 implementará Mercado Pago.

## Modelo (migration 010)

- `study_materials`: título, resumo, tipo (guide/reference/lesson/lab), certificação,
  aluno destinatário opcional, status, licença e justificativa da autorização.
- `study_material_contents`: texto de até 200 mil caracteres OU PDF até 10 MiB
  (armazenamento privado no PostgreSQL, sem link externo). A API não aceita upload
  de alunos. Responsável editorial importa e revisa arquivos com o migrator em staging.
- `study_material_progress`: conclusão e anotação por aluno/material.
- `certification_notes`: anotações pessoais por aluno/certificação, controle de
  versão otimista (evita sobrescrever alterações feitas em outro dispositivo).
- `certification_question_progress`: PK (user_id,certification_id,question_id),
  FK para question_certifications. Reaproveita a mesma questão normalizada sem
  compartilhar favorito, status e descartes entre certificações. A migration
  reconstrói o status por certificação a partir da última tentativa real. O antigo
  user_questions fica intacto no banco para referência do migrator, sem acesso
  da role app; favoritos e descartes antigos não são replicados a todas as certificações
  porque sua origem individual não pode ser inferida.

Todas as novas tabelas têm RLS, incluindo a tabela que guarda o conteúdo binário.
A role revisao_app pode ler apenas material publicado/licenciado da certificação
liberada, de uso comum ou atribuído ao próprio aluno, e gravar somente seu progresso.
Nem o papel admin da plataforma lê material particular de outro aluno por essa API.
A consulta de curso/Drive legado tem RLS por mapeamento real de certificação e
privilégios de coluna que bloqueiam identificadores Drive e caminhos originais.
Catálogo de importação e mídia de staging também ganhou RLS.

## Interface e fluxos

A entrada autorizada tem o botão Estudar na certificação liberada. O workspace
comercial usa JS/CSS próprios, sem expor public/index.html ou catálogos pessoais.

- Questões paginadas, imagem privada, resposta, explicação pós-tentativa, favorito
  e indicadores a partir de tentativas persistidas.
- Sete tipos de questão: escolha única, múltipla, matriz, dropdown, sequência,
  associação com selects acessíveis e regiões de imagem (hot_area). Domínio
  reusa o avaliador existente; interação só projeta atributos explicitamente
  permitidos (não copia o objeto armazenado com metadados/gabaritos).
  Áreas de imagem exigem regiões identificadas no JSON; os formatos antigos
  incompletos precisam de revisão editorial. Markdown é mostrado de forma
  conservadora como texto, com blocos de código e as imagens privadas aprovadas.
- Simulados com histórico, retomada, marcação, salvar resposta, relógio, conclusão e
  abandono (sem gabarito). Prazo validado no backend; respostas atrasadas rejeitadas.
  Um simulado em andamento por aluno/certificação. Caso a versão publicada tenha
  mudado, a sessão pode ficar indisponível e deve ser abandonada/reiniciada,
  preservando registros. O usuário deve salvar cada resposta antes de avançar.
  Não se trata de ambiente à prova de consulta aos próprios materiais baixados.
- Flashcards pessoais, criação, revelação, revisão espaçada, exclusão,
  geração de questões já respondidas e fora do simulado ativo.
- Estudos de caso com seções, 5 formatos suportados pelo motor de caso anterior,
  respostas e feedback individuais. Questões que dependem de contexto externo ou
  de imagens históricas exigem adaptação editorial; sem links de imagens externas.
- Materiais e labs; leitura de texto, PDF como attachment, notas e conclusão;
  laboratório é material prático privado, não execução de código remoto.
- Planejamento com data de prova/dias, estimativa existente e fila de hoje;
  anotações por certificação com versão.
- Workspace não usa uid do cliente, localStorage de perfis, tokens ou conteúdo
  offline. O identificador público enviado no cabeçalho X-Revisao-Account é apenas
  uma proteção contra abas de outra conta, nunca credencial. Toda requisição
  resolve sessão e autorização; ao sair ou trocar de certificação o DOM é limpo.
  Revogação bloqueia novas leituras/escritas; não é DRM sobre arquivo já baixado
  ou texto anteriormente visto. A interface revalida na próxima requisição/retorno
  à aba, não usa consulta automática para prolongar indefinidamente a sessão.

## Conteúdo autorizado — gate editorial

A 010 coloca aprovações herdadas de questões/casos em unreviewed (questão
publicada volta para review); o conteúdo e histórico são preservados. A classificação
anterior de texto do campo source_name não comprovava direito de comercialização.
Novas importações entram em review, nova versão volta para review/unreviewed,
duplicata não republica automaticamente. Responsável editorial/migrator deve validar
proveniência, licença comercial aplicável, gabarito, relevância da certificação,
texto e ativos. Conteúdo restrito, dumps, cópias sem autorização e perfis pessoais
não devem ser importados para o novo produto. Não foi inserido conteúdo comercial
ou licenciado de terceiros nesta entrega.

Exemplo de inserir guia **original** de revisão em staging (parâmetros ilustrativos,
usar IDs reais validados, sem copiar a edição pessoal):

```sql
BEGIN;
WITH m AS (
 INSERT INTO study_materials(certification_id,title,summary,kind,status,license_status,license_note)
 SELECT id,'Guia de revisão autoral','Checklist de preparação','guide',
        'published','authorized','Material original do titular; revisão editorial registrada'
 FROM certifications WHERE code='DP-700' AND status='active'
 RETURNING id
)
INSERT INTO study_material_contents(material_id,body_text)
SELECT id,'Escreva aqui o conteúdo original, após revisão.' FROM m;
COMMIT;
```

Para material individual, preencher assigned_user_id (ID interno criado após login).
Para PDF, use a tabela de conteúdo, MIME application/pdf, verificação de origem/arquivo
e bytes reais parametrizados. Nunca coloque identificadores de Drive público, anexos
ou arquivos privados em public/. Faça análise de arquivos e segurança antes de publicar
PDFs. Assets de questão usam question_assets.data e endpoint autenticado: raster
PNG/JPEG/WebP/GIF, tamanho e assinatura básica verificados; HTML/SVG e URLs externas
não são aceitos como mídia. Para hotspot, associar a imagem ao version_id, inserir
storage_uri usado no interaction.image_url ou vincular uma única imagem.
O download PDF deliberadamente não abre conteúdo ativo no domínio da plataforma.

A aprovação de uma questão/caso deve ser explícita pelo migrator autorizado
(após a revisão manual de versão atual, opções, fontes e assets), por exemplo:
`UPDATE questions SET status='published',license_status='authorized' WHERE id=:qid;`.
Não autorize em massa; painel editorial será fase 5. A 010 não foi aplicada em produção.

## Endpoints principais

- GET /api/access — catálogo e direito de acesso.
- GET /api/study-summary?exam=DP-700 — progresso calculado por certificação.
- GET /api/questions?exam=DP-700&origin=all&limit=1&offset=0
- POST /api/attempts?exam=DP-700 — question_id, question_version_id e resposta.
- GET /api/question-assets?id=...&exam=DP-700 — raster privado.
- GET /api/study-material?exam=DP-700 — lista sem bytes.
- GET /api/study-material?exam=DP-700&id=... — texto/detalhe.
- GET /api/study-material?exam=DP-700&id=...&download=1 — PDF privado.
- PUT /api/study-material?exam=DP-700&id=... — progresso do titular.
- GET/PUT /api/notes?exam=DP-700 — notas por certificação.
- GET /api/exam/history?exam=DP-700 e POST /api/exam/abandon.

## Validações e continuidade

Validação local: PostgreSQL 17.12 nativo descartável, migrations 001–010, roles
reais separados, materiais compartilhados/individuais, draft, PDF, notas, cross-cert,
imagem, tentativas, simulado, sessão, revogação e browser Chromium em desktop/mobile.
Testes unitários selecionados de interação, segurança de apresentação,
correção estrita, auth e regressão. Suíte antiga `test/case-studies.test.js` usa
fixture JSON não baixado nesta cópia parcial e harness SQL Server/UID/Vercel
descontinuado na edição comercial. O caso comercial foi validado por suíte nativa
independente. Sem login Google vivo, assinatura real, carga ou deploy realizados.

Próximas fases: Mercado Pago + webhook idempotente, renovação, cancelamento e
reconciliação; painel de clientes/editoria, upload privado com análise de malware,
revisão de todos os formatos/conteúdos legados, restauração do render rico/recursos
especializados, revisão segurança antes de disponibilizar a terceiros. Tutor IA,
MCP, Google Docs pessoal, sincronização Gemini, acervo Drive pessoal e cache offline
continuam desabilitados. Não anunciar acesso a materiais ainda não cadastrados.

> Fase 4: consulte [SAAS_MERCADO_PAGO.md](SAAS_MERCADO_PAGO.md) para a integração de assinaturas e migration 011 (desativada por padrão).
