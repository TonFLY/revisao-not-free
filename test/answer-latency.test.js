'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const {performance}=require('node:perf_hooks');
const AttemptSaves=require('../public/attempt-saves');
const html=fs.readFileSync(require('node:path').join(__dirname,'../public/index.html'),'utf8');
const start=html.indexOf('  // A fila persiste respostas'),end=html.indexOf('  async function pick(qid',start);
const decStart=html.indexOf('  function showDecorebaFeedback'),decEnd=html.indexOf('  function nextDecorebaCard',decStart);
const flush=()=>new Promise(r=>setImmediate(r));
function setup(){
 const elements=new Map();
 for(const id of ['fc-result','fc-key','fc-next','fc-exp','dc-result','dc-exp','dc-next'])elements.set(id,{style:{},innerHTML:'Explanation',textContent:''});
 const store=new Map(),writes=[],saved=[],timers=[];
 const q={id:1,correct:'A',question_type:'single_choice',status:'pendente'},q2={...q,id:2};
 const ctx={window:{AttemptSaves,addEventListener(){},StudyTimer:{answerSaved:id=>saved.push(id)}},
  localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)},
  document:{getElementById:id=>elements.get(id)||null,querySelector:()=>null,querySelectorAll:()=>[]},
  currentUid:'wellington',currentExam:'DP-300',studyAttemptMode:'daily23-p1',answered:false,questionStartedAt:Date.now(),
  qs:[q,q2],sQueue:[q,q2],sIdx:0,studyPlan:null,answeredToday:new Set(),
  dQueue:[q,q2],dIdx:0,dAnswered:false,decorebaStartedAt:Date.now(),
  setTimeout:fn=>{timers.push(fn);return timers.length},clearTimeout(){},AbortController,
  apiFetch:(url,opts)=>new Promise((resolve,reject)=>writes.push({url,body:JSON.parse(opts.body),resolve,reject})),
  revealStudyVisual(){},answerKeyHTML:()=>'',optionsOf:()=>[],renderStats(){},renderStudyPlanPanel(){},scheduleGeminiSync(){}};
 const tutorStart=html.indexOf('  function syncStudyTutor()'),tutorEnd=html.indexOf('  function renderCard()',tutorStart);
 vm.createContext(ctx);vm.runInContext(html.slice(tutorStart,tutorEnd)+'\n'+html.slice(start,end)+'\n'+html.slice(decStart,decEnd),ctx);
 return {ctx,elements,writes,saved,q,q2,run:code=>vm.runInContext(code,ctx)};
}
const result={correct_payload:{selected:'A'},correct_answer:'A',is_correct:true,status:'acertei',history:{attempts:1,correct:1,wrong:0,accuracy_pct:100}};
test('Próxima is available synchronously while the server request remains unresolved',async t=>{
 const s=setup(),before=performance.now();
 s.run('submitStudyAttempt(qs[0],{selected:"A"})');
 const elapsed=performance.now()-before;
 assert.equal(s.elements.get('fc-next').style.display,'block');assert.equal(s.writes.length,0);
 assert.equal(s.q.status,'pendente');assert.equal(s.saved.length,0);
 t.diagnostic('Correction and Next DOM updates: '+elapsed.toFixed(3)+' ms in Node VM (excludes browser paint and production network).');
 await flush();assert.equal(s.writes.length,1);
 s.writes[0].resolve(result);await flush();assert.equal(s.q.status,'acertei');assert.deepEqual(s.saved,[1]);
});
test('late success updates the original result without overwriting the next card',async()=>{
 const s=setup();s.run('submitStudyAttempt(qs[0],{selected:"A"})');await flush();
 s.run('studyCardVersion++;sIdx=1;answered=false');s.elements.get('fc-result').textContent='Question 2';
 s.writes[0].resolve(result);await flush();assert.equal(s.elements.get('fc-result').textContent,'Question 2');assert.equal(s.q.status,'acertei');assert.equal(s.q2.status,'pendente');
});
test('late failure does not re-enable answers or replace another card',async()=>{
 const s=setup();s.run('submitStudyAttempt(qs[0],{selected:"A"})');await flush();
 s.run('studyCardVersion++;sIdx=1;answered=false');s.elements.get('fc-result').textContent='Question 2';
 s.writes[0].reject(Error('offline'));await flush();assert.equal(s.elements.get('fc-result').textContent,'Question 2');assert.equal(s.ctx.answered,false);assert.deepEqual(s.saved,[]);
 assert.equal(s.run('attemptSaves.snapshot(currentUid,currentExam)[0].status'),'failed');
});
test('a late response from the previous profile cannot alter the active profile',async()=>{
 const s=setup();s.run('submitStudyAttempt(qs[0],{selected:"A"})');await flush();
 s.ctx.currentUid='outro';s.elements.get('fc-result').textContent='Other profile';
 s.writes[0].resolve(result);await flush();assert.equal(s.elements.get('fc-result').textContent,'Other profile');assert.equal(s.q.status,'pendente');assert.deepEqual(s.saved,[]);
});
test('double click creates only one attempt',async()=>{
 const s=setup();s.run('submitStudyAttempt(qs[0],{selected:"A"});submitStudyAttempt(qs[0],{selected:"B"})');await flush();assert.equal(s.writes.length,1);s.writes[0].resolve(result);await flush();
});
test('decoreba also shows correction and Next without waiting for SQL',async()=>{
 const s=setup();s.run('pickDecoreba(1,"A")');assert.equal(s.elements.get('dc-next').style.display,'block');await flush();
 s.run('decorebaCardVersion++;dIdx=1;dAnswered=false');s.elements.get('dc-result').textContent='Question 2';
 s.writes[0].resolve(result);await flush();assert.equal(s.elements.get('dc-result').textContent,'Question 2');
});
test('questions without a local answer key wait for authoritative correction',async()=>{
 const s=setup();delete s.q.correct;s.run('submitStudyAttempt(qs[0],{selected:"A"})');assert.notEqual(s.elements.get('fc-next').style.display,'block');await flush();
 s.writes[0].resolve(result);await flush();assert.equal(s.elements.get('fc-next').style.display,'block');
});
test('re-opening a pending card restores its answer and never submits it twice',async()=>{
 const s=setup();s.run('submitStudyAttempt(qs[0],{selected:"A"})');await flush();
 s.run('studyCardVersion++;answered=false;restorePendingStudyAttempt(qs[0]);submitStudyAttempt(qs[0],{selected:"B"})');
 await flush();assert.equal(s.ctx.answered,true);assert.equal(s.writes.length,1);
 s.writes[0].resolve(result);await flush();assert.match(s.elements.get('fc-result').textContent,/CERTO/);
});
test('re-opening pending decoreba preserves the answer until confirmation',async()=>{
 const s=setup();s.run('pickDecoreba(1,"A")');await flush();
 s.run('decorebaCardVersion++;dAnswered=false;restorePendingDecorebaAttempt(qs[0]);pickDecoreba(1,"B")');
 await flush();assert.equal(s.writes.length,1);s.writes[0].resolve(result);await flush();assert.match(s.elements.get('dc-result').textContent,/CERTO/);
});

test('decoreba feedback reveals explanation and never displays returned historical score',async()=>{
 const s=setup();s.run('pickDecoreba(1,"B")');await flush();
 s.writes[0].resolve({...result,is_correct:false,status:'errei'});await flush();
 assert.equal(s.elements.get('dc-exp').style.display,'block');
 const message=s.elements.get('dc-result').textContent;
 assert.match(message,/explicação/);assert.doesNotMatch(message,/%|Histórico:|Acertos:|Erros:/);
});

