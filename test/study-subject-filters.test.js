'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(require('node:path').join(__dirname, '../public/index.html'), 'utf8');
const code = html.slice(html.indexOf('  const startStudyFilters ='), html.indexOf('  let studyDragSelected'));
function app() {
  const elements = {};
  for (const name of ['Domain', 'Topic']) {
    elements['study' + name + 'Options'] = {innerHTML:''};
    elements['study' + name + 'Summary'] = {textContent:''};
  }
  const ctx = {
    currentUid:'wellington', currentExam:'DP-600',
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
  const ctx={studyCardVersion:0,document:{getElementById:id=>elements[id]},sQueue:[],sIdx:0,studyTodayMode:false,
    window:{hasPendingAttemptSaves:()=>false},studyAttemptMode:'study'};
  vm.createContext(ctx);vm.runInContext(html.slice(start,end)+'}',ctx);
  ctx.renderCard(); assert.equal(elements.studyFilterResult.textContent,'0 questões nesta sessão');
  ctx.sQueue=[{id:1}];ctx.sIdx=1;ctx.renderCard();
  assert.equal(elements.studyFilterResult.textContent,'1 questão nesta sessão');
});
