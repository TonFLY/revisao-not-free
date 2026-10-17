# Materiais de reforço personalizados — Google Docs

A aplicação mostra um cartão **Seu material de reforço personalizado** ao entrar no perfil e certificação correspondentes. O link é resolvido pelo endpoint `GET /api/study-material?uid=<id>&exam=DP-300`, com tabela individual em `lib/study-materials.js`. Perfis sem material recebem HTTP 404 e não mostram cartão. Nenhum texto de questões nem gabarito foi copiado para o frontend.

## Antes de publicar a alteração na Vercel

**Obrigatório:** configurar os 8 Google Docs como **"Qualquer pessoa com o link" → "Leitor"**. A conexão Google Drive usada para criar os materiais pertence a `contato.jessicastro@gmail.com` e a ferramenta de compartilhamento conectada ao ChatGPT **não** implementa a opção "anyone" — somente e-mail individual ou domínio.

Uma execução para liberar tudo:
1. Entre com a conta que possui os arquivos no [Google Apps Script](https://script.google.com/home/projects/create).
2. Cole o conteúdo de `scripts/liberar-materiais-google-docs.gs`.
3. Selecione a função `liberarMateriaisDeReforco`, clique **Executar** e autorize o acesso ao Drive.
4. Confira no registro que os **8/8** documentos receberam permissão de **leitor**; alternativamente, abra cada documento e use **Compartilhar → Acesso geral → Qualquer pessoa com o link → Leitor**.
5. Verifique no Drive que cada documento tem permissão do tipo `anyone` com papel `reader`. Faça o deploy somente após confirmar esse acesso (para evitar links negados).

### Perfis contemplados

- ernani — DP-300
- priscilla — DP-300
- ruan — DP-800
- sostenes — DP-300
- stefany — DP-600
- thiagobrennerhard — DP-300
- thiagobrenner — DP-300
- wellington — DP-300

**Alias:** o login "Thiago Brenner Hard" é normalizado pela interface para `thiagobrennerhard`; esse material usa apenas o histórico do identificador sem espaços e não mescla a linha independente do banco de dados.

## Segurança e limites

"Qualquer pessoa com o link" significa que **qualquer pessoa que obtiver a URL consegue ler o conteúdo**. Links não constituem autenticação, e a aplicação atual também permite entrar com nomes de perfil sem senha. Não coloque dados pessoais sensíveis, senhas, tokens ou chaves nos documentos. Os materiais contêm somente orientações de estudo e resumos de dificuldades.

Os Docs são cópias de uma análise do momento, **não se atualizam sozinhos** com esta mudança da interface. Se forem atualizados no futuro, mantenha os mesmos IDs para preservar os links do aplicativo.

A criação dos oito documentos foi executada pela integração do Google Drive. O script .gs é de uso manual e não é executado no Vercel ou pelo app. Os testes do projeto verificam isolamento por perfil/certificação, troca de login e validação de URL.
