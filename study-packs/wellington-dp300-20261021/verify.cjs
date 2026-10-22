const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {normalizeCapturedQuestion} = require('../../lib/question-format');
const pack = JSON.parse(fs.readFileSync(path.join(__dirname, 'questions.json'), 'utf8'));
const coverage = JSON.parse(fs.readFileSync(path.join(__dirname, 'coverage.json'), 'utf8'));
const questions = pack.questions;
const distribution = {A:0,B:0,C:0,D:0};
const byTopic = {};
const keys = new Set();
const prompts = new Set();
const sourceIds = new Set();
let maxRun=0,run=0,prior='',longAnswerClues=0;
assert.equal(pack.target_user_id, 'wellington');
assert.equal(pack.exam, 'DP-300');
assert.equal(questions.length, 243);
for (const q of questions) {
  assert(!('id' in q), 'O banco deve gerar IDs novos');
  assert.equal(q.exam, 'DP-300');
  assert.equal(q.question_type, 'single_choice');
  assert.equal(q.origin, 'legacy');
  assert.equal(q.status, 'pendente');
  assert(/^Decoreba/.test(q.topic));
  assert(/^[ABCD]$/.test(q.correct));
  const options = 'abcd'.split('').map(l=>q['option_'+l]);
  assert(options.every(x=>typeof x==='string' && x.trim()));
  assert.equal(new Set(options).size, 4);
  assert.equal(q['option_'+q.correct.toLowerCase()], q.reinforcement.correct_text);
  assert.equal(q['why_'+q.correct.toLowerCase()+'_wrong'], '');
  assert(q.why_correct && q.memory_rule && q.trap);
  assert(!keys.has(q.reinforcement.key));
  assert(!prompts.has(q.question));
  keys.add(q.reinforcement.key); prompts.add(q.question);
  q.reinforcement.source_question_ids.forEach(id=>sourceIds.add(id));
  const normalized=normalizeCapturedQuestion(q);
  assert.equal(normalized.correct, q.correct);
  assert.equal(normalized.question_type, 'single_choice');
  assert.equal(normalized.origin, 'legacy');
  assert.equal(JSON.parse(normalized.interaction_json).options.length,4);
  assert.equal(JSON.parse(normalized.correct_json).selected,q.correct);
  distribution[q.correct]++;
  byTopic[q.topic] ||= {A:0,B:0,C:0,D:0};
  byTopic[q.topic][q.correct]++;
  run=q.correct===prior?run+1:1; prior=q.correct; maxRun=Math.max(run,maxRun);
  const good=q.reinforcement.correct_text;
  const wrong=options.filter(x=>x!==good);
  if(good.length>65 && good.length>Math.max(...wrong.map(x=>x.length))*1.5)longAnswerClues++;
}
assert.deepEqual(distribution,{A:61,B:61,C:61,D:60});
for(const values of Object.values(byTopic))assert(Math.max(...Object.values(values))-Math.min(...Object.values(values))<=1);
assert(maxRun<=2);
assert.equal(longAnswerClues,0);
assert.equal(sourceIds.size,101);
assert.equal(coverage.coverage.length,101);
assert.deepEqual([...sourceIds].sort((a,b)=>a-b),coverage.coverage.map(x=>x.source_question_id));
for(const item of coverage.coverage) {
  assert(item.new_keys.length>=3);
  assert(item.new_keys.every(k=>keys.has(k)));
  assert.equal(item.generated_questions,item.new_keys.length);
}
const sql=fs.readFileSync(path.join(__dirname,'insert-only.sql'),'utf8');
const pieces=[...sql.matchAll(/SET @json \+= CAST\(N'((?:''|[^'])*)' AS nvarchar\(max\)\);/g)];
assert(pieces.length>0);
const payload=JSON.parse(pieces.map(m=>m[1].replace(/''/g,"'")).join(''));
assert.equal(payload.length,questions.length);
for(let i=0;i<payload.length;i++)for(const [key,value] of Object.entries(payload[i]))assert.equal(value,questions[i][key]);
const statements=sql.replace(/N?'(?:''|[^'])*'/g,"''").replace(/--[^\n]*/g,'');
assert(!/\b(?:UPDATE|DELETE|MERGE|TRUNCATE)\b/i.test(statements));
assert(/INSERT INTO dbo\.dp300_questions/.test(statements));
assert(/NOT EXISTS/.test(statements));
assert(/BEGIN TRANSACTION/.test(statements));
assert(/ROLLBACK TRANSACTION/.test(statements));
assert(/sp_getapplock/.test(statements));
const result={questions:questions.length,weak_source_questions:sourceIds.size,units:75,
  correct_answer_distribution:distribution,answer_distribution_by_topic:byTopic,
  maximum_same_letter_run:maxRun,large_unique_correct_answer_length_clues:longAnswerClues,
  importer_normalization:'243 itens aprovados pelo normalizador real da main',
  sql_payload:'JSON embutido igual ao banco revisado',
  sql_write_scope:'Somente INSERT em dp300_questions; transação, trava e deduplicação',
  database_execution:'Não executado; depende de autorização para o acesso ao aplicativo',
  distractors:'243 itens com revisão editorial de proximidade técnica e resposta única',
  semantic_limit:'Os testes validam estrutura e integração; a correção técnica e a plausibilidade foram revistas editorialmente.'};
fs.writeFileSync(path.join(__dirname,'quality.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
