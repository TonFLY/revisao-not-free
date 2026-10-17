/**
 * Executar UMA VEZ pelo Google Apps Script na conta proprietária dos Docs:
 * contato.jessicastro@gmail.com
 * https://script.google.com/home/projects/create
 *
 * Concede SOMENTE leitura (qualquer pessoa com o link) aos 8 materiais.
 * Não concede edição e não muda perguntas, respostas nem a aplicação.
 */
function liberarMateriaisDeReforco() {
  const documentos = [
    ['ernani | DP-300', '1T5eRgse-iG4f7V9vUFG-frZf3pQrME0ZFCYajVOs0p8'],
    ['priscilla | DP-300', '1K3RKy4WFVkHOD5N78I2VuP8CPZw_muv2hSubvMBBNJ0'],
    ['ruan | DP-800', '1m__Sclvo05b3eyqlG-_KDAF_O26lz88ogYDA8_6ftpw'],
    ['sostenes | DP-300', '1o43pgE_4GVoqmzJZqRHmIxZy75FxaknNNnJhm3EYhHQ'],
    ['stefany | DP-600', '1ECtxHyqaaAu-aygo7bou3guRdTcoOoIUXaEyg7iRe4M'],
    ['thiagobrennerhard | DP-300', '1iUzuacvMQ4yr4QlKAst-_jaFDIe5Ca6M_muKX-ekowA'],
    ['thiagobrenner | DP-300', '17nk4jXT9XakRF7VDFuWUjBp-8NfXSqlUqC6CG7eRri8'],
    ['wellington | DP-300', '1StVrhskUT78TGAblcMYaTeM6HglRxOI2WD2sFlkwFzM']
  ];
  let sucesso=0;
  const erros=[];
  for (const [aluno,id] of documentos) {
    try {
      const arquivo=DriveApp.getFileById(id);
      arquivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK,DriveApp.Permission.VIEW);
      Logger.log('Liberado para leitura: %s',aluno);
      sucesso++;
    } catch(e) {
      erros.push(aluno+': '+String(e));
      Logger.log('ERRO: %s — %s',aluno,String(e));
    }
  }
  Logger.log('Concluído: %s / %s documentos liberados.',sucesso,documentos.length);
  if(erros.length)throw new Error('Falhas de compartilhamento: '+erros.join('; '));
}
