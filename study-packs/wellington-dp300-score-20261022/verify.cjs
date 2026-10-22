const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const {normalizeCapturedQuestion}=require('../../lib/question-format');
const read=name=>JSON.parse(fs.readFileSync(path.join(__dirname,name),'utf8'));
const added=read('questions.json'),all=read('all-questions.json'),coverage=read('coverage.json');
const originalPath=path.join(__dirname,'../wellington-dp300-20261021/questions.json');
const originalBytes=fs.readFileSync(originalPath);
const original=JSON.parse(originalBytes);
const originalSha=crypto.createHash('sha1').update(Buffer.concat([Buffer.from('blob '+originalBytes.length+'\0'),originalBytes])).digest('hex');
assert.equal(originalSha,'051a64ee73434edba2cc0e279bd2b9eebf7e0275');
assert.equal(added.questions.length,120);assert.equal(all.questions.length,363);
assert.deepEqual(all.questions.slice(0,243),original.questions);
assert.deepEqual(all.questions.slice(243),added.questions);
const dist=qs=>qs.reduce((r,q)=>(r[q.correct]++,r),{A:0,B:0,C:0,D:0});
assert.deepEqual(dist(added.questions),{A:30,B:30,C:30,D:30});
assert.deepEqual(dist(all.questions),{A:91,B:91,C:91,D:90});
const grouped={},topics={},keys=new Set(),prompts=new Set();
let run=0,maxRun=0,last='',lengthClues=0;
for(const q of all.questions){
 assert.equal(q.question_type,'single_choice');assert.equal(q.origin,'legacy');
 assert.equal(q.exam,'DP-300');assert.equal(q.status,'pendente');assert(/^Decoreba/.test(q.topic));
 assert(!('id' in q));assert(/^[ABCD]$/.test(q.correct));
 const options=[q.option_a,q.option_b,q.option_c,q.option_d];
 assert.equal(new Set(options).size,4);assert(options.every(x=>x&&x.trim()));
 assert.equal(q['option_'+q.correct.toLowerCase()],q.reinforcement.correct_text);
 assert.equal(q['why_'+q.correct.toLowerCase()+'_wrong'],'');
 assert(q.why_correct&&q.memory_rule&&q.trap&&q.source_url);
 const captured=normalizeCapturedQuestion(q);
 assert.equal(captured.correct,q.correct);assert.equal(captured.question_type,'single_choice');
 assert.equal(JSON.parse(captured.interaction_json).options.length,4);
 assert(!keys.has(q.source_name));keys.add(q.source_name);
 const normalized=q.question.normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'');
 assert(!prompts.has(normalized),'Enunciado duplicado: '+q.question);prompts.add(normalized);
 run=q.correct===last?run+1:1;last=q.correct;maxRun=Math.max(maxRun,run);
 topics[q.topic]||={A:0,B:0,C:0,D:0};topics[q.topic][q.correct]++;
}
for(const q of added.questions){
 const skill=q.reinforcement.report_skill;
 grouped[skill]||=[];grouped[skill].push(q);
 assert.equal(q.reinforcement.source_report_page,2);
 const g=q.reinforcement.correct_text;
 const w=[q.option_a,q.option_b,q.option_c,q.option_d].filter(v=>v!==g);
 if(g.length>65&&g.length>Math.max(...w.map(v=>v.length))*1.5)lengthClues++;
 assert(!/MS\d{6,}/.test(JSON.stringify(q)),'Identificador pessoal do relatório nos dados');
}
assert.equal(Object.keys(grouped).length,3);
for(const items of Object.values(grouped)){assert.equal(items.length,40);assert.deepEqual(dist(items),{A:10,B:10,C:10,D:10});}
for(const counts of Object.values(topics))assert(Math.max(...Object.values(counts))-Math.min(...Object.values(counts))<=1);
assert.equal(lengthClues,0);assert(maxRun<=2);
assert.equal(coverage.priorities.length,3);
assert.equal(coverage.priorities.flatMap(x=>x.units).length,60);
for(const [name,pack] of [['insert-only.sql',added],['insert-all-only.sql',all]]){
 const sql=fs.readFileSync(path.join(__dirname,name),'utf8');
 const chunks=[...sql.matchAll(/SET @json \+= CAST\(N'((?:''|[^'])*)' AS nvarchar\(max\)\);/g)];
 const payload=JSON.parse(chunks.map(x=>x[1].replace(/''/g,"'")).join(''));
 assert.equal(payload.length,pack.questions.length);
 for(let i=0;i<payload.length;i++)for(const [field,value]of Object.entries(payload[i]))assert.equal(value,pack.questions[i][field]);
 const code=sql.replace(/N?'(?:''|[^'])*'/g,"''").replace(/--[^\n]*/g,'');
 assert(!/\b(?:UPDATE|DELETE|MERGE|TRUNCATE)\b/i.test(code));
 assert(/INSERT INTO dbo\.dp300_questions/.test(code));
 assert(/NOT EXISTS/.test(code));assert(/sp_getapplock/.test(code));
 assert(/BEGIN TRANSACTION/.test(code));assert(/ROLLBACK TRANSACTION/.test(code));
}
const result={new_questions:120,total_questions:363,original_243:'Preservadas com igualdade de conteúdo e blob SHA',
 report_skill_distribution:Object.fromEntries(Object.entries(grouped).map(([k,v])=>[k,{questions:v.length,letters:dist(v)}])),
 new_correct_answer_distribution:dist(added.questions),all_correct_answer_distribution:dist(all.questions),
 maximum_same_letter_run:maxRun,large_correct_answer_length_clues:lengthClues,
 duplicate_prompts:0,importer:'363 itens aprovados no normalizador da main',
 sql:'Payloads de 120 e 363 conferidos; somente INSERT com trava e deduplicação',
 source_privacy:'PDF, foto e identificadores pessoais não incluídos no repositório',
 database_import:'Não executada; os arquivos estão preparados no repositório',
 semantic_review:'Revisão editorial de resposta única, proximidade técnica e macetes; os testes não comprovam sozinhos correção conceitual'};
fs.writeFileSync(path.join(__dirname,'quality.json'),JSON.stringify(result,null,2)+'\n');
console.log(JSON.stringify(result,null,2));
