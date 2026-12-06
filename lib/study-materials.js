'use strict';
// Um Google Docs por perfil lógico e certificação. IDs são links públicos após
// configuração manual "Qualquer pessoa com o link — Leitor" no Google Drive.
// IMPORTANTE: uma URL compartilhável não é um mecanismo de autenticação.
const DOCUMENTS=Object.freeze({
  'ernani|DP-300':'1T5eRgse-iG4f7V9vUFG-frZf3pQrME0ZFCYajVOs0p8',
  'priscilla|DP-300':'1K3RKy4WFVkHOD5N78I2VuP8CPZw_muv2hSubvMBBNJ0',
  'ruan|DP-800':'1m__Sclvo05b3eyqlG-_KDAF_O26lz88ogYDA8_6ftpw',
  'sostenes|DP-300':'1o43pgE_4GVoqmzJZqRHmIxZy75FxaknNNnJhm3EYhHQ',
  'stefany|DP-600':'1ECtxHyqaaAu-aygo7bou3guRdTcoOoIUXaEyg7iRe4M',
  'thiagobrennerhard|DP-300':'1iUzuacvMQ4yr4QlKAst-_jaFDIe5Ca6M_muKX-ekowA',
  'thiagobrenner|DP-300':'17nk4jXT9XakRF7VDFuWUjBp-8NfXSqlUqC6CG7eRri8',
  'wellington|DP-300':'1StVrhskUT78TGAblcMYaTeM6HglRxOI2WD2sFlkwFzM'
});
function normalizeUid(value){
  if(typeof value!=='string')return null;
  const clean=value.trim().toLowerCase().replace(/[^a-z0-9_-]/g,'').slice(0,50);
  return clean||null;
}
function normalizeExam(value){
  const clean=String(value||'').trim().toUpperCase();
  return /^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(clean)?clean:null;
}
function resolveStudyMaterial(userId,exam){
  const uid=normalizeUid(userId),code=normalizeExam(exam);
  if(!uid||!code)return null;
  const id=DOCUMENTS[uid+'|'+code];
  if(!id)return null;
  return {
    user_id:uid,
    exam:code,
    title:'Seu material de reforço personalizado',
    description:'Guia direcionado aos assuntos em que suas questões indicam erros recorrentes ou dificuldades. Inclui explicações e exercícios para estudar com foco.',
    url:'https://docs.google.com/document/d/'+id+'/edit'
  };
}
module.exports={resolveStudyMaterial,normalizeUid,normalizeExam};
