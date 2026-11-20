# Respostas sem espera pela rede

## Diagnóstico

Na captura de rede fornecida pelo usuário, POST `/api/attempts` levou 1,71 s, comentários 1,85 s e Gemini 4,50 s. O botão Próxima era exibido somente depois do POST de tentativas. Os comentários e o Gemini não eram aguardados para liberar o botão, mas adicionavam tráfego e consultas durante o estudo.

O endpoint de tentativas já reutilizava um pool de conexões. O custo evitável encontrado foi a sequência de cinco chamadas SQL: consulta da questão, INSERT, últimas duas tentativas (resultado sem uso), UPDATE e agregação do histórico, além do início e commit da transação.

## Mudanças

- Estudar e Decoreba exibem a correção disponível localmente e liberam Próxima antes da requisição. Questões sem gabarito local aguardam a correção do servidor.
- `attempt-saves.js` guarda envios pendentes no navegador e envia um por vez. Falhas permanecem visíveis e exigem nova tentativa explícita. Após recarregar, envios sem confirmação são restaurados como pendentes de revisão, sem repetir POST automaticamente.
- Cada envio captura usuário, certificação, resposta e modo. Os callbacks verificam a versão da ficha para que respostas atrasadas não alterem outra questão. Reabrir uma ficha pendente restaura a resposta e não cria outro envio.
- Status, histórico, progresso diário e contador da missão só mudam após confirmação da API. Finalizar uma missão e iniciar outro bloco aguardam as confirmações. Fechar a página com envios pendentes solicita o aviso padrão do navegador.
- Comentários são carregados ao abrir uma discussão; o carregamento também abrange os grupos movidos para baixo das alternativas, dentro da ficha correta.
- Gemini agrupa alterações, não permite requisições sobrepostas e espera pelo menos 30 segundos entre o fim de uma sincronização e o início da próxima.
- Tentativas fazem duas chamadas SQL: leitura da questão e um lote com INSERT, UPDATE e histórico. A mesma transação e correção estrita são preservadas. Nenhuma alteração de esquema, índice, rota, dependência ou infraestrutura.

## Validação e limites

64 testes passaram, incluindo correção estrita, transação/rollback, fila ordenada, falhas, recuperação de pendências, perfis, resposta atrasada, dupla seleção, reabertura de ficha, ambos os modos de estudo, missão/Pomodoro, comentários sob demanda e agrupamento do Gemini. A sintaxe completa do JavaScript embutido foi validada.

O teste isolado executa a correção e libera Próxima antes de resolver uma promessa que representa o servidor. A duração medida em Node VM foi inferior a 1 ms, com DOM simulado; isso não mede pintura do navegador nem latência do SQL Server e não comprova 10 ms em produção. O lote SQL foi validado com testes do handler, sem executar gravações no banco de produção.

Após o deploy autorizado, medir no navegador a interação e o `Server-Timing` de `/api/attempts` (`pool`, `begin`, `question`, `write_history`, `commit`). Navegar deve deixar de depender da duração do POST; a persistência não tem promessa de 10 ms.

Se uma conexão cair depois de o banco confirmar o commit, o cliente pode não receber a confirmação. Sem uma chave de idempotência no banco, uma nova tentativa manual pode repetir esse registro; por isso não existe retry automático e o aviso recomenda conferir o histórico nessa situação. Respostas confirmadas saem da fila antes dos callbacks de interface, para que falhas de renderização não repitam a gravação.

Nenhum deploy executado. As branches `fix/*` continuam com deploy automático desativado pela configuração existente.
