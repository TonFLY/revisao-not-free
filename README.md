# DP-300 Review System

Sistema de revisão com **flashcards de múltipla escolha** para a certificação **Microsoft DP-300**.

**Stack:** Vercel Serverless Functions (Node.js + mssql) · Frontend HTML/CSS/JS puro

---

## Estrutura de arquivos

```
├── api/
│   ├── questions.js        ← GET (listar) + POST (criar)
│   └── questions/
│       └── [id].js         ← PUT (atualizar) + DELETE (excluir)
├── public/
│   └── index.html          ← frontend (servido como estático)
├── setup.sql               ← criação da tabela no SQL Server
├── package.json
├── vercel.json
└── README.md
```

---

## Deploy na Vercel

### 1. Criar a tabela no SQL Server

Execute [`setup.sql`](setup.sql) no banco `NossaRotina` antes de fazer o deploy:

```bash
sqlcmd -S <servidor>,1433 -U <usuario> -d <banco> -i setup.sql
```

Ou abra no SSMS e execute.

### 2. Subir o projeto no GitHub

```bash
git add .
git commit -m "dp300 review system"
git push
```

### 3. Importar na Vercel

1. Acesse [vercel.com](https://vercel.com) → **Add New Project**
2. Importe o repositório do GitHub
3. Em **Environment Variables**, adicione as 5 variáveis abaixo
4. Clique em **Deploy**

### 4. Variáveis de ambiente (Vercel → Settings → Environment Variables)

Configure os valores **no painel da Vercel**, nunca no repositório:

| Nome | Descrição |
|---|---|
| `DB_HOST` | Host ou endereço privado do SQL Server |
| `DB_PORT` | Porta TCP do SQL Server (geralmente `1433`) |
| `DB_NAME` | Nome do banco de dados |
| `DB_USER` | Usuário de aplicação com permissões mínimas necessárias |
| `DB_PASSWORD` | Senha do usuário de aplicação (segredo) |

As APIs leem essas variáveis via `process.env` em `lib/db.js` e `api/_lib/db.js`. Após configurar ou alterar valores na Vercel, faça um novo deploy para aplicá-los.

**Segurança:** uma senha de banco foi anteriormente publicada neste README. **Troque/revogue essa credencial no SQL Server** e atualize `DB_PASSWORD` na Vercel. Remover o valor do arquivo não o elimina do histórico do Git. Evite usar `sa` na aplicação e restrinja a conectividade do SQL Server por firewall/rede privada ou regras de acesso apropriadas; não exponha a porta 1433 indiscriminadamente.

---

## Rodar localmente (opcional)

```bash
npm install -g vercel
vercel dev
```

Acesse `http://localhost:3000`.

---

## Como funciona

A interface responsiva reúne modos de revisão, listagem e gerenciamento de questões, além de áreas complementares de estudo.

| Área | Descrição |
|---|---|
| **Estudar** | Questões de múltipla escolha com feedback ao responder |
| **Decoreba** | Revisão rápida dos conteúdos com filtros próprios |
| **Questões** | Listagem, consulta e filtros de status |
| **Adicionar / editar** | Cadastro e manutenção de questões |
| **Laboratórios e cursos** | Materiais de apoio disponíveis na aplicação |

### Filtros compostos

Os filtros de status **podem ser combinados**. Por exemplo, selecionar **Pendentes** e **Revisar** exibe questões que tenham **qualquer um desses dois status** (lógica OU).

- **Todos os status** (Estudar) / **Todas** (Decoreba) — remove a seleção de status. Em Estudar, preserva os tópicos e domínios escolhidos.
- **Pendentes** — status `pendente`.
- **Acertos** — status `acertei`.
- **Só erros** — status `errei`.
- **Revisar** — status `revisar`.
- **Embaralhar** — alterna a ordem aleatória de apresentação; não é um status e pode ser usado com outros filtros.

Nos modos **Estudar** e **Decoreba**, clique em vários botões de status para combinar seleções; cada modo mantém sua própria seleção. Na **listagem de questões**, marque várias caixas de status para exibir os registros correspondentes. O status da questão é persistido no banco ao responder.

Em **Estudar**, os filtros **Tópicos** (`topic`) e **Domínios** (`domain_code`) aceitam múltiplas opções. As opções de um mesmo filtro se somam; ao combinar os dois, a questão precisa corresponder a ambos. **Limpar todos os filtros** restaura a fila completa. O total da sessão mostra quantas questões resultaram da seleção.

Os textos de estudo aceitam **negrito**, *itálico*, código entre crases e blocos de código. A formatação é aplicada na exibição e preserva o texto original importado. HTML não é interpretado.

### Interface

O layout inclui melhorias de hierarquia visual, espaçamento, botões, foco de teclado e adaptação a telas menores. As mudanças não exigem novas variáveis de ambiente ou alteração no esquema SQL.

---

## Formato de exportação JSON

```json
{
  "version": "1.0",
  "exportedAt": "2025-01-15T14:30:00.000Z",
  "total": 1,
  "questions": [
    {
      "id": 1,
      "question": "Qual recurso garante alta disponibilidade com failover automático entre réplicas síncronas?",
      "option_a": "Log Shipping",
      "option_b": "Always On Availability Groups",
      "option_c": "Database Mirroring",
      "option_d": "Replication",
      "correct": "B",
      "explanation": "Always On AG suporta failover automático com réplicas síncronas.",
      "topic": "Alta Disponibilidade",
      "difficulty": "medio",
      "status": "acertei",
      "created_at": "2025-01-10T10:00:00.000Z",
      "updated_at": "2025-01-15T14:00:00.000Z",
      "last_reviewed": "2025-01-15T14:00:00.000Z"
    }
  ]
}
```

### Campos da questão

| Campo | Tipo | Descrição |
|---|---|---|
| `id` | `int` | Auto-gerado pelo banco |
| `question` | `string` | Enunciado |
| `option_a` … `option_d` | `string` | Alternativas A, B, C, D |
| `correct` | `"A"` \| `"B"` \| `"C"` \| `"D"` | Gabarito |
| `explanation` | `string` | Explicação (opcional) |
| `topic` | `string` | Tópico DP-300 |
| `difficulty` | `"facil"` \| `"medio"` \| `"dificil"` | Dificuldade |
| `status` | `"pendente"` \| `"acertei"` \| `"errei"` \| `"revisar"` | Status usado nos filtros e na revisão |
| `created_at` / `updated_at` / `last_reviewed` | `ISO 8601` | Datas |



### Sessão do perfil

Depois de entrar, atualizar ou reabrir a página mantém o perfil conectado enquanto não houver 1 hora de inatividade. As interações renovam o prazo; atualizar a página e consultas automáticas não renovam. Sair encerra a sessão também nas demais abas. O último nome digitado fica como atalho, mas não reconecta após sair ou expirar.

É necessário entrar uma vez após instalar esta atualização para criar a sessão persistente. O comportamento mantém a identificação por perfil já existente, sem acrescentar senha ou autenticação de servidor.
