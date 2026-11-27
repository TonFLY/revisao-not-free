'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');
const code = html.slice(html.indexOf('  const startStudyFilters ='), html.indexOf('  let studyDragSelected'));
function app() {
  const elements = {};
  elements['f-difficulty']={disabled:false,attrs:{},classList:{toggle(){}},setAttribute(key,value){this.attrs[key]=value;}};
  elements.studyDifficultyStatus={textContent:''};
  for (const name of ['Domain', 'Topic']) {
    elements['study' + name + 'Options'] = {innerHTML:''};
    elements['study' + name + 'Summary'] = {textContent:''};
  }
  const ctx = {
    currentUid:'wellington', currentExam:'DP-600',
    learningDifficultyQuestionIds:new Set(),
    loadLearningFeedback:async()=>true, StudyUI:{message(){}},
    qs:[
      {id:1,domain_code:'model',topic:'DAX',status:'errei',correct:'A'},
      {id:2,domain_code:'model',topic:'Security',status:'pendente',correct:'A'},
      {id:3,domain_code:'govern',topic:'Security',status:'errei',correct:'A'},
      {id:4,domain_code:null,topic:' ',status:'pendente',correct:'A'},
      {id:5,domain_code:'model',topic:'DAX',status:'pendente',correct:null}
    ],
    document:{getElementById:id=>elements[id] || null},
    h:s=>String(s).replaceAll('<','&lt;').replaceAll('>','&gt;'),
    ha:s=>String(s).replaceAll('"','&quot;').replaceAll('<','&lt;').replaceAll('>','&gt;'),
    isGradableQuestion:q=>Boolean(q.correct),
    reviewSchedule:q=>({kind:q.id===3?'today':'new',due:0}),
    renderCard(){}, sQueue:[], sIdx:0, answered:false
  };
  vm.createContext(ctx); vm.runInContext(code,ctx); ctx.startStudy('all');
  ctx.learningDifficultyQuestionIds=new Set([1,2]);
  const ids=()=>Array.from(ctx.sQueue,q=>q.id);
  return {ctx,elements,ids};
}
test('topic and domain work alone, OR within a filter, AND between filters',()=>{
  const {ctx,ids}=app();
  ctx.changeStudyTopic('Security',true); assert.deepEqual(ids(),[2,3]);
  ctx.changeStudyDomain('model',true); assert.deepEqual(ids(),[2]);
  ctx.changeStudyTopic('DAX',true); assert.deepEqual(ids(),[1,2]);
  ctx.changeStudyDomain('govern',true); assert.deepEqual(ids(),[1,2,3]);
  ctx.clearStudyTopics(); assert.deepEqual(ids(),[1,2,3]);
  ctx.clearStudyDomains(); assert.deepEqual(ids(),[1,2,3,4]);
});
test('status, today and shuffle keep selected subjects without treating keep as status',()=>{
  const {ctx,ids}=app();
  ctx.startStudy('errei'); ctx.changeStudyTopic('Security',true); assert.deepEqual(ids(),[3]);
  ctx.startStudy('today'); ctx.changeStudyDomain('govern',true); assert.deepEqual(ids(),[3]);
  assert.equal(vm.runInContext('studyTodayMode && !startStudyFilters.has("keep")',ctx),true);
  ctx.startStudy('shuffle'); assert.deepEqual(ids(),[3]);
  ctx.startStudy('all'); assert.deepEqual(ids(),[3]);
});
test('missing metadata is selectable and disjoint selections yield an empty queue',()=>{
  const {ctx,ids}=app();
  ctx.changeStudyDomain('',true); assert.deepEqual(ids(),[4]);
  ctx.changeStudyTopic('',true); assert.deepEqual(ids(),[4]);
  ctx.changeStudyTopic('DAX',true); ctx.changeStudyTopic('',false); assert.deepEqual(ids(),[]);
});
test('profile and exam changes clear both filters; deleted values are pruned',()=>{
  const {ctx,ids}=app();
  ctx.changeStudyTopic('DAX',true); ctx.changeStudyDomain('model',true);
  ctx.currentExam='DP-300'; ctx.startStudy('all'); assert.deepEqual(ids(),[1,2,3,4]);
  ctx.changeStudyTopic('DAX',true); ctx.currentUid='other'; ctx.startStudy('all');
  assert.deepEqual(ids(),[1,2,3,4]);
  ctx.changeStudyTopic('DAX',true); ctx.qs=ctx.qs.filter(q=>q.topic!=='DAX'); ctx.startStudy('all');
  assert.deepEqual(ids(),[2,3,4]);
});
test('options count gradable questions and escape metadata',()=>{
  const {ctx,elements}=app();
  assert.match(elements.studyTopicOptions.innerHTML,/DAX<\/span><small>1/);
  ctx.qs.push({id:6,domain_code:'<script>"',topic:'<script>"',correct:'A'});
  ctx.startStudy('all');
  for(const name of ['Domain','Topic']) {
    const markup=elements['study'+name+'Options'].innerHTML;
    assert.ok(!markup.includes('<script>')); assert.match(markup,/&quot;/);
  }
});
test('complete application script parses',()=>{
  const script=html.match(/<script>\s*(const API[\s\S]*?)<\/script>\s*<script src="\/courses\/bridge\.js"/)[1];
  assert.doesNotThrow(()=>new vm.Script(script));
});

test('difficulty button exposes pending state, prevents repeated loads and offers inline retry',async()=>{
  const {ctx,elements,ids}=app();
  let finish, calls=0;
  ctx.loadLearningFeedback=()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
  const pending=ctx.toggleStudyDifficulty();
  assert.equal(elements['f-difficulty'].disabled,true);
  assert.equal(elements['f-difficulty'].attrs['aria-busy'],'true');
  assert.match(elements.studyDifficultyStatus.textContent,/Carregando/);
  await ctx.toggleStudyDifficulty();assert.equal(calls,1);
  finish(false);await pending;
  assert.deepEqual(ids(),[1,2,3,4]);
  assert.equal(elements['f-difficulty'].disabled,false);
  assert.equal(elements['f-difficulty'].attrs['aria-busy'],'false');
  assert.match(elements.studyDifficultyStatus.textContent,/tentar novamente/);
  ctx.loadLearningFeedback=async()=>true;await ctx.toggleStudyDifficulty();
  assert.deepEqual(ids(),[1,2]);
  assert.equal(elements['f-difficulty'].attrs['aria-pressed'],'true');
  assert.equal(elements.studyDifficultyStatus.textContent,'');
  ctx.resetStudyFilters();
  assert.equal(elements['f-difficulty'].attrs['aria-pressed'],'false');
});

test('reset clears both dimensions, status and shuffle in one action',()=>{
  const {ctx,ids,elements}=app();
  ctx.changeStudyTopic('DAX',true); ctx.changeStudyDomain('model',true);
  ctx.startStudy('errei'); ctx.startStudy('shuffle'); ctx.resetStudyFilters();
  assert.deepEqual(ids(),[1,2,3,4]);
  assert.equal(elements.studyTopicSummary.textContent,'Todos os tópicos');
  assert.equal(elements.studyDomainSummary.textContent,'Todos os domínios');
  assert.equal(vm.runInContext('startStudyFilters.size===0 && !startStudyShuffle && !studyTodayMode',ctx),true);
});
test('summaries remain compact with multiple selections and expose empty metadata',()=>{
  const {ctx,elements}=app();
  ctx.changeStudyTopic('DAX',true); ctx.changeStudyTopic('Security',true);
  assert.equal(elements.studyTopicSummary.textContent,'2 tópicos selecionados');
  ctx.clearStudyTopics(); ctx.changeStudyTopic('',true);
  assert.equal(elements.studyTopicSummary.textContent,'Sem tópico definido');
});
test('the actual card renderer announces empty and single-question session counts',()=>{
  const start=html.indexOf('  function renderCard() {');
  const end=html.indexOf('    answered = false;',start);
  const elements={fc:{innerHTML:''},studyFilterResult:{textContent:''}};
  const ctx={studyCardVersion:0,document:{getElementById:id=>elements[id]},sQueue:[],sIdx:0,studyTodayMode:false,studyDifficultyOnly:false,
    window:{hasPendingAttemptSaves:()=>false},studyAttemptMode:'study'};
  vm.createContext(ctx);vm.runInContext(html.slice(start,end)+'}',ctx);
  ctx.renderCard(); assert.equal(elements.studyFilterResult.textContent,'0 questões nesta sessão');
  ctx.sQueue=[{id:1}];ctx.sIdx=1;ctx.renderCard();
  assert.equal(elements.studyFilterResult.textContent,'1 questão nesta sessão');
});



test('difficulty selects individual marked questions and combines with subjects and status',async()=>{
  const {ctx,ids}=app();
  await ctx.toggleStudyDifficulty(); assert.deepEqual(ids(),[1,2]);
  ctx.changeStudyTopic('DAX',true); assert.deepEqual(ids(),[1]);
  ctx.startStudy('pendente'); assert.deepEqual(ids(),[]);
  ctx.startStudy('all'); assert.deepEqual(ids(),[1]);
  ctx.clearStudyTopics(); assert.deepEqual(ids(),[1,2]);
  await ctx.toggleStudyDifficulty(); assert.deepEqual(ids(),[1,2,3,4]);
});
test('reset and profile changes clear difficulty; resolved questions leave the filtered queue',async()=>{
  const {ctx,ids}=app();
  await ctx.toggleStudyDifficulty();
  ctx.learningDifficultyQuestionIds.delete(1); ctx.startStudy('keep'); assert.deepEqual(ids(),[2]);
  ctx.resetStudyFilters(); assert.deepEqual(ids(),[1,2,3,4]);
  await ctx.toggleStudyDifficulty(); ctx.currentExam='DP-300';ctx.startStudy('all');
  assert.deepEqual(ids(),[1,2,3,4]);
  assert.equal(vm.runInContext('studyDifficultyOnly',ctx),false);
  assert.equal(ctx.learningDifficultyQuestionIds.size,0);
});
test('failed or stale feedback requests do not enable the difficulty filter',async()=>{
  const {ctx,ids}=app();
  ctx.loadLearningFeedback=async()=>false;
  await ctx.toggleStudyDifficulty(); assert.deepEqual(ids(),[1,2,3,4]);
  assert.equal(vm.runInContext('studyDifficultyOnly',ctx),false);
  ctx.loadLearningFeedback=async()=>{ctx.currentUid='other';return true;};
  await ctx.toggleStudyDifficulty();
  assert.equal(vm.runInContext('studyDifficultyOnly',ctx),false);
});
test('feedback loader uses all question IDs and ignores stale profile responses',async()=>{
  const block=html.slice(html.indexOf('  let learningFeedback=[];'),html.indexOf('  function renderLearningFeedback()'));
  const ids=Array.from({length:125},(_,i)=>i+1);
  let response={feedback:[{question_id:1}],difficulty_question_ids:ids};
  const ctx={currentUid:'wellington',currentExam:'DP-600',apiFetch:async()=>response,
    studyDifficultyOnly:false,renderLearningFeedback(){},syncStudyDifficultyButton(){},console};
  vm.createContext(ctx);vm.runInContext(block,ctx);
  assert.equal(await ctx.loadLearningFeedback(),true);
  assert.equal(vm.runInContext('learningDifficultyQuestionIds.size',ctx),125);
  ctx.apiFetch=async()=>{ctx.currentExam='DP-300';return {feedback:[],difficulty_question_ids:[999]};};
  assert.equal(await ctx.loadLearningFeedback(),false);
  assert.equal(vm.runInContext('learningDifficultyQuestionIds.has(999)',ctx),false);
});
