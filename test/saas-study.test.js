'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {publicInteraction,validateAnswer,assetsForApi}=require('../lib/public-interaction');
const {evaluateQuestion}=require('../lib/evaluator');
const {classifyLicense}=require('../lib/dedup');
const cases=[
 ['single_choice',{options:[{id:'A',text:'One'},{id:'B',text:'Two',correct:true}]},{selected:'B'},{selected:'A'},{selected:'B'}],
 ['multi_select',{options:[{id:'A',text:'One'},{id:'B',text:'Two'},{id:'C',text:'Three'}]},{selected:['A','C']},{selected:['B']},{selected:['A','C']}],
 ['yes_no_matrix',{rows:[{id:'r1',text:'Statement',answer:'yes'}],columns:[{id:'yes',label:'Yes'},{id:'no',label:'No'}]},{r1:'yes'},{r1:'no'},{r1:'yes'}],
 ['hotspot_dropdown',{code:'SELECT {{s1}}',slots:[{id:'s1',options:['COUNT(*)','SUM(id)'],correct:'COUNT(*)'}]},{s1:'COUNT(*)'},{s1:'SUM(id)'},{s1:'COUNT(*)'}],
 ['build_list',{items:[{id:'a',text:'First'},{id:'b',text:'Second'}]},{order:['a','b']},{order:['b','a']},{order:['a','b']}],
 ['drag_drop',{items:[{id:'a',text:'One'},{id:'b',text:'Two'}],targets:[{id:'target',label:'Target'}]},{target:'a'},{target:'b'},{target:'a'}],
 ['hot_area',{hotspots:[{id:'left',label:'Left',x:0,y:0,w:.4,h:.4,correct:true},{id:'right',label:'Right',x:.5,y:0,w:.4,h:.4}],multi:false},{selected:['left']},{selected:['right']},{selected:['left']}]
];
for(const [type,raw,correct,wrong,key] of cases)test(type+' public schema + strict grading',()=>{
 const inter=publicInteraction({...raw,answer_key:'DO_NOT_LEAK',correct:'DO_NOT_LEAK',metadata:{answer:'DO_NOT_LEAK'}});
 assert.ok(!JSON.stringify(inter).includes('DO_NOT_LEAK'));
 assert.doesNotMatch(JSON.stringify(inter),/"correct"|"answer"/);
 const safe=validateAnswer(type,correct,inter);
 assert.deepEqual(safe,correct);
 assert.equal(evaluateQuestion({question_type:type,correct_json:key},safe).isCorrect,true);
 assert.equal(evaluateQuestion({question_type:type,correct_json:key},validateAnswer(type,wrong,inter)).isCorrect,false);
 assert.throws(()=>validateAnswer(type,{},inter),/inválida/);
});
test('asset allowlist strips original storage URLs and restricts file type',()=>{
 const assets=assetsForApi([{id:1,mime_type:'image/png',byte_size:99,storage_uri:'https://private.test/file',alt_text:'Test'},{id:2,mime_type:'image/svg+xml',byte_size:100,storage_uri:'https://evil.test'}],'DP-700');
 const result=publicInteraction({image_url:'https://private.test/file',hotspots:[{id:'one',label:'One'}],images:[{url:'https://evil.test'}]},[],assets);
 assert.equal(result.images.length,1);assert.equal(result.image_url,'/api/question-assets?id=1&exam=DP-700');
 assert.doesNotMatch(JSON.stringify(result),/private\.test|evil\.test|storageUri/);
});
test('license classification never auto-authorizes a source label',()=>{
 assert.equal(classifyLicense('Microsoft Learn'),'unreviewed');
 assert.equal(classifyLicense('ExamTopics'),'restricted');
 assert.equal(classifyLicense('Independent guide'),'unreviewed');
});
