const assert = require('node:assert/strict');
const { normalizeCapturedQuestion } = require('../lib/question-format');
const { evaluateQuestion } = require('../lib/evaluator');

function check(raw, expectedType, expectedAnswers) {
  const q = normalizeCapturedQuestion(raw);
  assert.equal(q.question_type, expectedType);
  assert.deepEqual(JSON.parse(q.correct_json).selected, expectedType === 'multi_select' ? expectedAnswers : expectedAnswers[0]);
  const opts = JSON.parse(q.interaction_json).options;
  assert.equal(opts.length, raw.options?.length || 4);
  const correct = evaluateQuestion(q, {selected: expectedType === 'multi_select' ? expectedAnswers : expectedAnswers[0]});
  assert.equal(correct.isCorrect, true);
  const bad = evaluateQuestion(q, {selected: expectedType === 'multi_select' ? [expectedAnswers[0]] : (expectedAnswers[0] === 'A' ? 'B' : 'A')});
  assert.equal(bad.isCorrect, false);
  return q;
}
const legacy = check({question:'Legacy',option_a:'A',option_b:'B',option_c:'C',option_d:'D',correct:'C'},'single_choice',['C']);
assert.equal(legacy.option_c, 'C');
const options = 'ABCDEF'.split('').map(letter=>({letter,text:'Option '+letter}));
const six = check({id:'123',question:'Six',options,correct_answers:['F'],question_html:'<p>Six</p>',reference_links:['https://learn.microsoft.com/']},'single_choice',['F']);
assert.equal(JSON.parse(six.interaction_json).source.id,'123');
assert.equal(JSON.parse(six.interaction_json).source.question_html,'<p>Six</p>');
check({question:'Multiple',options,correct_answers:['B','E']},'multi_select',['B','E']);
check({question:'Two',options:options.slice(0,2),correct_answers:['A']},'single_choice',['A']);
assert.throws(()=>normalizeCapturedQuestion({question:'Bad',options:options.slice(0,2),correct_answers:['F']}),/Gabarito/);
console.log('OK: legacy, A-F, multi-select, 2 options, provenance, invalid answers');
