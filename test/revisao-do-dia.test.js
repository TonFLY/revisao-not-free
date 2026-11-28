'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');

const html=fs.readFileSync(path.resolve(__dirname,'../public/index.html'),'utf8');
const slice=(start,end)=>{
 const a=html.indexOf(start),b=html.indexOf(end,a);
 assert.ok(a>=0&&b>a,'trecho do aplicativo não encontrado: '+start);
 return html.slice(a,b);
};
const scheduleCode=slice('  function reviewSchedule(q) {','  function reviewDate(date)');
const panelCode=slice('  function startTodayReview() {','  function reviewInfoHTML(q)');
const studyCode=slice('  function syncStudyDifficultyButton() {','  async function toggleStudyDifficulty() {')
 +'\n'+slice('  function startStudy(mode) {','  let studyDragSelected');
const dayAgo=(days)=>{
 const d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()-days);
 return d.toISOString();
};
const rows=[
 ...Array.from({length:4},(_,i)=>({id:i+1,status:'revisar',correct:'A',last_reviewed:dayAgo(3)})),
 ...Array.from({length:2},(_,i)=>({id:i+5,status:'errei',correct:'B',last_reviewed:dayAgo(1)})),
 {id:7,status:'acertei',correct:'C',last_reviewed:dayAgo(7)},
 {id:8,status:'revisar',correct:'A',last_reviewed:dayAgo(1)},
 {id:9,status:'pendente',correct:'A',last_reviewed:null},
 {id:10,status:'errei',correct:null,last_reviewed:dayAgo(1)}
];
function appContext(){
 const controls={};
 const elements={
  reviewPanel:{innerHTML:''},
  ...Object.fromEntries(['all','pend','err','rev','ok','shuf','today'].map(k=>{
   const data={active:false,pressed:null,classList:{toggle(_,value){data.active=value}},setAttribute(_,value){data.pressed=value}};
   controls[k]=data;
   return ['f-'+k,data];
  }))
 };
 const context={
  qs:structuredClone(rows),
  isGradableQuestion:q=>Boolean(q.correct),
  document:{getElementById:id=>elements[id]||null},
  startStudyFilters:new Set(),
  studyDifficultyOnly:false,learningDifficultyQuestionIds:new Set(),
  studyDomains:new Set(),studyTopics:new Set(),refreshStudyDomains(){},refreshStudyTopics(){},
  studyTodayMode:false,startStudyShuffle:false,sQueue:[],sIdx:99,answered:true,
  renderCard(){context.renderCount=(context.renderCount||0)+1},
  goTab(tab){context.tab=tab},renderCount:0
 };
 vm.createContext(context);
 vm.runInContext(scheduleCode+'\n'+panelCode+'\n'+studyCode,context);
 return {context,controls,elements};
}
test('agenda shows seven review questions due today and the study button opens exactly those seven',()=>{
 const {context,controls,elements}=appContext();
 context.renderReviewPanel();
 assert.match(elements.reviewPanel.innerHTML,/7 para revisar agora/);
 assert.match(elements.reviewPanel.innerHTML,/Vencem hoje: <strong>7<\/strong>/);
 context.startTodayReview();
 assert.equal(context.tab,'study');
 assert.equal(context.sQueue.length,7);
 assert.deepEqual([...context.sQueue].map(q=>q.id),[1,2,3,4,5,6,7]);
 assert.equal(context.startStudyFilters.size,0);
 assert.equal(context.studyTodayMode,true);
 assert.equal(controls.today.active,true);
 assert.equal(controls.today.pressed,'true');
 assert.equal(context.renderCount,1);
});
test('the Revisão do dia filter clears a previously enabled status filter instead of adding "today" as a status',()=>{
 const {context}=appContext();
 context.startStudy('pendente');
 assert.equal(context.sQueue.length,1);
 context.startStudy('today');
 assert.equal(context.sQueue.length,7);
 assert.equal(context.startStudyFilters.has('today'),false);
 assert.equal(context.startStudyFilters.size,0);
});
test('other study status filters still behave correctly when leaving the today mode',()=>{
 const {context,controls}=appContext();
 context.startStudy('today');
 context.startStudy('errei');
 assert.equal(context.studyTodayMode,false);
 assert.equal(context.sQueue.length,2);
 assert.equal(controls.today.active,false);
 assert.equal(controls.err.active,true);
 context.startStudy('all');
 assert.equal(context.sQueue.length,9);
 assert.equal(context.startStudyFilters.size,0);
});
test('no overdue questions yields no misleading seven-review UI',()=>{
 const {context,elements}=appContext();
 context.qs=context.qs.filter(q=>q.id===8||q.id===9);
 context.renderReviewPanel();
 assert.match(elements.reviewPanel.innerHTML,/0 para revisar agora/);
 context.startStudy('today');
 assert.equal(context.sQueue.length,0);
});
test('today review intersects marked difficulties and status reset preserves the difficulty filter',()=>{
 const {context}=appContext();
 context.studyDifficultyOnly=true;
 context.learningDifficultyQuestionIds=new Set([1,5,9]);
 context.startStudy('today');
 assert.deepEqual([...context.sQueue].map(q=>q.id),[1,5]);
 context.startStudy('all');
 assert.deepEqual([...context.sQueue].map(q=>q.id),[1,5,9]);
 assert.equal(context.studyDifficultyOnly,true);
});
test('the complete embedded script still parses with the new filters',()=>{
 const main=html.match(/<script>\n([\s\S]*?)<\/script>\n<script src="\/courses\/bridge.js"><\/script>/)?.[1];
 assert.ok(main,'main script not found');
 assert.doesNotThrow(()=>new vm.Script(main));
});
