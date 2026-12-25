# Teste local do Revisão SaaS

No worktree da branch `feat/saas-codex-liquid-glass`, execute `npm run dev:local`. Use Node.js 22 ou superior. O primeiro uso instala as dependências necessárias, compila o Liquid Glass e cria um PostgreSQL 17 dedicado. Os próximos usos mantêm o banco, os perfis, as notas, os acessos e o progresso em `.revisao-local/`, fora da publicação.

No Windows, use `npm.cmd run dev:local` se o PowerShell bloquear o wrapper `npm.ps1`. O terminal informa a URL efetiva. A preferência é [aplicação](http://127.0.0.1:3000) e [painel](http://127.0.0.1:3000/admin). Se a 3000 estiver ocupada, siga o endereço mostrado no terminal.

## Roteiro de cinco minutos

1. Abra [Escolher perfil](http://127.0.0.1:3000/perfis) e entre como **Aluno DP-700**. Use **Liberadas** para ver a DP-700. Abra **Estudar DP-700**, avance pelas questões e confira o diagrama e a explicação que aparece após responder.
2. Na DP-700, revele um flashcard, abra o estudo de caso e o laboratório. Salve uma nota. Em **Simulados**, inicie um teste curto, salve uma resposta, volte, retome e finalize. Consulte o resultado no histórico.
3. Use **Trocar perfil** e entre como **Aluno com acesso global**. Abra também DP-300 e DP-600. Confira que o guia individual do Aluno DP-700 e suas anotações não aparecem nessa conta.
4. Abra outra janela de navegador com sessão isolada e selecione **Administrador**. Em **Alunos e acessos**, busque **Aluno sem acesso**, abra **Detalhes** e conceda DP-700 com um motivo. Na primeira janela, selecione **Aluno sem acesso** e atualize seus acessos. Revogue a concessão no painel e confira o bloqueio após atualizar. O motivo e a operação aparecem em **Auditoria**.
5. Encerre a sessão com **Sair da conta**. Um visitante que abre o painel volta à área de estudo. A conta de aluno recebe recusa de acesso ao painel.

A base contém quinze questões originais e materiais para DP-300, DP-600 e DP-700. O acesso global inclui também outras certificações ativas do catálogo, cujos conteúdos podem estar vazios nesta demonstração. Os quatro perfis são sintéticos e usam sessões reais do banco local. A área financeira mostra pagamentos desativados. As concessões de teste são manuais.

## Parar e reiniciar

Pressione Ctrl+C no terminal que iniciou a aplicação ou execute o comando abaixo em outro terminal do mesmo worktree.

```sh
npm run dev:local -- --stop
npm run dev:local
```

O comando de parada aguarda o PostgreSQL encerrar. Preserve a pasta `.revisao-local/` entre reinícios.

## Produção

Google OAuth real, HTTPS, cookies seguros, PostgreSQL comercial provisionado e operação conforme os runbooks continuam sendo etapas de produção. A demonstração recusa `NODE_ENV=production`. As ações financeiras dependem de configuração e homologação próprias quando forem autorizadas. [Google OIDC](SAAS_GOOGLE_AUTH.md) · [Mercado Pago](SAAS_MERCADO_PAGO.md) · [Continuidade](SAAS_CODEX_CONTINUIDADE.md)
