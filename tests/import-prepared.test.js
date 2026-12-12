'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { setPreparationCheckpoint, answersEquivalent } = require('../scripts/import-prepared.cjs');

test('retomada grava o checkpoint no interaction e no JSON serializado usado pelo importador', () => {
  const item = { interaction: { source: { id: 'q-1' } }, interaction_json: '{"source":{"id":"q-1"}}' };
  const sourceQuestion = { id: 'q-1', question: 'Texto de origem' };
  const result = setPreparationCheckpoint(item, sourceQuestion, 'q-1');
  const serialized = JSON.parse(result.interaction_json);
  assert.equal(serialized.source.id, 'q-1');
  assert.equal(serialized.source.preparation_sha256, result.interaction.source.preparation_sha256);
  assert.match(serialized.source.preparation_sha256, /^[a-f0-9]{64}$/);
});

test('respostas verificadas equivalentes sobrevivem a renomeacao de IDs de linha e dropdown', () => {
  const matrix = answersEquivalent(
    { question_type:'yes_no_matrix', answer_key:{r0:'yes',r1:'no'}, interaction:{rows:[{id:'r0',text:'Afirmação A'},{id:'r1',text:'Afirmação B'}]} },
    { question_type:'yes_no_matrix', correct_payload:{row1:'yes',row2:'no'}, interaction:{rows:[{id:'row1',text:'Afirmação A'},{id:'row2',text:'Afirmação B'}]} }
  );
  const dropdown = answersEquivalent(
    { question_type:'hotspot_dropdown', answer_key:{s0:'Política A'}, interaction:{slots:[{id:'s0',label:'Requisito',options:['Política A','Política B']}] } },
    { question_type:'hotspot_dropdown', correct_payload:{row1:'opt0'}, interaction:{slots:[{id:'row1',label:'Requisito',options:[{id:'opt0',text:'Política A'},{id:'opt1',text:'Política B'}]}]} }
  );
  assert.equal(matrix,true);
  assert.equal(dropdown,true);
  assert.equal(answersEquivalent(
    { question_type:'single_choice',answer_key:{selected:'A'} },
    { question_type:'single_choice',correct_payload:{selected:'B'} }
  ),false);
});
