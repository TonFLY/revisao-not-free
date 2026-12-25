'use strict';

module.exports = {
  'DP-300': {
    title: 'Restauração e operação do Azure SQL',
    context: 'A equipe da Aurora perdeu registros após uma exclusão às 14h. O ambiente original ainda recebe escritas.',
    diagram: 'Linha do tempo: backup às 12h, ponto de restauração às 13h55 e exclusão às 14h.',
    questions: [
      ['Como recuperar os registros sem sobrescrever a base em uso?', 'Restaurar para um ponto anterior em uma nova base', 'Reduzir o tamanho do log', 'Alterar o nível de serviço', 'A restauração para um ponto no tempo cria outra base da qual a equipe pode recuperar os registros.'],
      ['Qual métrica mede o tempo máximo tolerado de indisponibilidade?', 'RTO', 'RPO', 'DTU', 'RTO limita o tempo de recuperação. RPO limita a perda de dados medida no tempo.'],
      ['Uma consulta filtra um intervalo de datas e lê quase toda a tabela. Qual evidência ajuda a decidir se vale criar um índice?', 'Plano de execução real e leituras lógicas', 'Nome da tabela', 'Idioma da instância', 'O plano e as leituras mostram o custo observado antes da alteração.'],
      ['Como conceder leitura em um esquema sem dar permissão de escrita?', 'Conceder SELECT apenas no esquema ao papel leitor', 'Adicionar a conta a db_owner', 'Conceder CONTROL no banco', 'Um papel leitor no esquema limita a permissão ao conjunto necessário de objetos.'],
      ['A aplicação no Azure precisa autenticar sem guardar uma senha no código. Qual opção atende?', 'Identidade gerenciada com permissões explícitas', 'Senha no arquivo JavaScript', 'Conta de proprietário compartilhada', 'A identidade gerenciada obtém um token e recebe somente os acessos necessários.']
    ],
    lab: 'Crie a tabela Pedidos em uma base de laboratório. Insira três pedidos, consulte o plano de execução e compare as leituras antes e depois de testar um índice na data. Registre os resultados.',
  },
  'DP-600': {
    title: 'Modelo semântico de vendas no Fabric',
    context: 'Uma cooperativa precisa consultar vendas por produto e calendário e manter o filtro regional por usuário.',
    diagram: 'Dimensões Produto e Data se conectam à tabela fato Vendas.',
    questions: [
      ['Qual estrutura simplifica as relações do modelo de vendas?', 'Esquema estrela com dimensões e uma tabela fato', 'Uma tabela por relatório sem relacionamentos', 'Relacionamentos muitos para muitos em todas as colunas', 'O esquema estrela separa atributos de análise dos eventos medidos.'],
      ['Como limitar as vendas exibidas por região para cada leitor?', 'Aplicar RLS no modelo semântico', 'Ocultar a coluna Região', 'Alterar as cores do relatório', 'RLS filtra linhas segundo a identidade. Ocultar uma coluna afeta a interface.'],
      ['Qual opção calcula o total no contexto atual dos filtros?', 'Uma medida DAX', 'Uma coluna de texto fixa', 'Uma tabela desconectada para cada leitor', 'Medidas são avaliadas no contexto de filtro em que aparecem.'],
      ['Qual tabela deve conter datas completas quando há dias sem vendas?', 'A dimensão calendário', 'A tabela de transações', 'A dimensão de produtos', 'A dimensão calendário mantém os dias consecutivos mesmo com lacunas na tabela fato.'],
      ['Qual artefato pode servir vários relatórios com as mesmas definições de indicadores?', 'Um modelo semântico compartilhado', 'Uma página de relatório por indicador', 'Uma captura de tela da tabela fato', 'Relatórios conectados ao mesmo modelo reaproveitam medidas e definições.']
    ],
    lab: 'Modele Produto, Data e Vendas. Crie uma medida de receita e filtre três meses. Confirme que um mês sem transações continua presente na dimensão Data.',
  },
  'DP-700': {
    title: 'Pipeline de pedidos no Fabric',
    context: 'A loja Horizonte recebe lotes diários. Uma falha após a gravação pode fazer o orquestrador repetir um lote.',
    diagram: 'Dados brutos passam por validação e seguem para uma tabela Delta de pedidos.',
    questions: [
      ['Como evitar duplicar pedidos quando o mesmo lote é processado novamente?', 'Usar MERGE com a chave estável do pedido', 'Reiniciar o notebook e repetir somente INSERT', 'Criar um ID aleatório em cada reexecução', 'MERGE usa uma chave estável para atualizar registros existentes e inserir apenas os novos.'],
      ['Qual formato de tabela oferece transações e histórico de versões no lakehouse?', 'Delta Lake', 'CSV sem metadados', 'Arquivo de texto sem esquema', 'O log de transações do Delta registra mudanças e versões da tabela.'],
      ['Como executar a transformação somente depois que a cópia termina com sucesso?', 'Configurar a dependência de sucesso no pipeline', 'Usar o mesmo nome nas duas atividades', 'Configurar dois gatilhos independentes', 'O orquestrador libera a transformação após a atividade anterior terminar com sucesso.'],
      ['O que deve fazer o pipeline com registros de data inválida antes de gravar a tabela final?', 'Separar os inválidos para reprocessamento e registrar o erro', 'Substituir todas as datas por hoje', 'Descartar o lote inteiro sem registro', 'A quarentena protege o conjunto final e preserva as linhas rejeitadas para análise.'],
      ['Qual indicador ajuda a perceber um lote parcial antes de publicar os dados?', 'Comparar a contagem esperada e a contagem gravada', 'Contar os notebooks do workspace', 'Inspecionar o nome do contêiner', 'A comparação de contagens detecta discrepâncias entre a origem e a saída.']
    ],
    lab: 'Crie uma tabela Delta Pedidos e uma origem com dois pedidos. Execute um MERGE pela chave pedido_id duas vezes. Compare as contagens e envie um registro inválido para uma tabela de quarentena.',
  },
};
