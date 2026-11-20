'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {evaluateQuestion}=require('../lib/evaluator');
const deployedEvaluator=require('../api/_lib/evaluator');

for(const [source,evaluate] of [['lib/evaluator',evaluateQuestion],['api/_lib/evaluator',deployedEvaluator.evaluateQuestion]]){
  test(source+' single choice: binary right/wrong',()=>{
    const q={question_type:'single_choice',correct:'B',points:2};
    const right=evaluate(q,{selected:'B'});
    const wrong=evaluate(q,{selected:'A'});
    assert.equal(right.isCorrect,true);
    assert.equal(right.pointsEarned,2);
    assert.equal(wrong.isCorrect,false);
    assert.equal(wrong.pointsEarned,0);
  });
  test(source+' multi-select: one wrong answer zeros points',()=>{
    const q={question_type:'multi_select',correct_json:JSON.stringify({selected:['A','C']}),points:5};
    const exact=evaluate(q,{selected:['C','A']});
    const almost=evaluate(q,{selected:['A']});
    assert.equal(exact.isCorrect,true);
    assert.equal(exact.pointsEarned,5);
    assert.equal(almost.isCorrect,false);
    assert.equal(almost.pointsEarned,0);
    assert.equal(almost.pointsMax,5);
  });
  test(source+' matrix: one wrong item means no partial credit',()=>{
    const q={question_type:'yes_no_matrix',correct_json:JSON.stringify({a:'yes',b:'no',c:'yes'}),points:3};
    const almost=evaluate(q,{a:'yes',b:'yes',c:'yes'});
    assert.equal(almost.isCorrect,false);
    assert.equal(almost.pointsEarned,0);
  });
  test(source+' build list: wrong order is wrong',()=>{
    const q={question_type:'build_list',correct_json:JSON.stringify({order:['A','B','C']}),points:3};
    const almost=evaluate(q,{order:['A','C','B']});
    assert.equal(almost.isCorrect,false);
    assert.equal(almost.pointsEarned,0);
  });
}
