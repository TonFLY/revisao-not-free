'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const Guide=require('../public/study-topic-guide.js');
const questions=[
 {id:7132,topic:'Desempenho e Otimização'},
 {id:7133,topic:'Segurança e Acesso'},
 {id:7134,topic:'Segurança e Acesso'},
 {id:7135,topic:'Backup e Recuperação'},
 {id:7136,topic:'Backup e Recuperação'},
 {id:7137,topic:'Administração e Automação'}
];
const today={date:'2026-10-16',new:[7132,7133,7134,7135],reviews:[7136,7137]};
const upcoming={date:'2026-10-17',topic:'Segurança e Acesso',new:[7133,7134,7135],reviews:[7136]};

test('breakdown shows today with all topic counts, separate new/review and correct pending/done',()=>{
 const stored=JSON.stringify(today),data=Guide.breakdown(today,questions,new Set([7133,7136]),true);
 assert.equal(data.date,'2026-10-16');
 assert.deepEqual([data.newCount,data.reviewCount,data.total,data.completed,data.pending],[4,2,6,2,4]);
 assert.equal(data.subjects.length,4);
 assert.deepEqual(data.subjects.find(x=>x.topic==='Segurança e Acesso'),{
  topic:'Segurança e Acesso',newCount:2,reviewCount:0,total:2,completed:1,pending:1
 });
 assert.deepEqual(data.subjects.find(x=>x.topic==='Backup e Recuperação'),{
  topic:'Backup e Recuperação',newCount:1,reviewCount:1,total:2,completed:1,pending:1
 });
 assert.equal(JSON.stringify(today),stored,'reading the plan must not mutate today’s saved queue');
});

test('calendar counts progress on today only, keeping the future schedule intact',()=>{
 const stored=JSON.stringify(upcoming);
 const rows=Guide.roadmap([today,upcoming],questions,'2026-10-16',new Set([7133,7136]));
 assert.equal(rows[0].completed,2);
 assert.equal(rows[1].completed,0);
 assert.equal(rows[1].pending,4);
 assert.equal(rows[1].focus,'Segurança e Acesso');
 assert.equal(rows[1].subjects[0].topic,'Segurança e Acesso');
 assert.equal(rows[1].focusCount,2);
 assert.equal(JSON.stringify(upcoming),stored);
});

test('overlapping/duplicate IDs are counted once and reviews take precedence',()=>{
 const d={date:'2026-10-16',new:[7132,7132,7133],reviews:[7133,7133,7136]};
 const row=Guide.breakdown(d,questions,[7133],true);
 assert.deepEqual([row.total,row.newCount,row.reviewCount,row.completed,row.pending],[3,1,2,1,2]);
 assert.equal(row.subjects.find(x=>x.topic==='Segurança e Acesso').reviewCount,1);
});

test('missing topics and unknown IDs are handled without disclosing other students',()=>{
 const row=Guide.breakdown({date:'2026-10-16',new:[9999,7132],reviews:[]},questions,[],true);
 assert.equal(row.subjects.find(g=>g.topic==='Sem assunto definido').total,1);
 assert.equal(Guide.topicOf({topic:'   '}),'Sem assunto definido');
 assert.equal(Guide.topicOf(null),'Sem assunto definido');
});

test('index binds the new guide before inline JS, shows an expanded 8-day schedule and subject actions',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../public/index.html'),'utf8');
 assert.match(source,/<script src="\/study-topic-guide\.js"><\/script>[\s\S]*?<script>\s*const API/);
 assert.match(source,/function renderTodayTopics\(\)/);
 assert.match(source,/class="plan-calendar" open/);
 assert.match(source,/onclick="startPlannedTopicFrom\(this\)"/);
 assert.match(source,/function startPlannedStudy\(topic\)/);
 assert.match(source,/p\.queue\.filter\(q=>window\.StudyTopicGuide\?\.topicOf\(q\)===topic\)/);
 const script=source.match(/<script>\s*(const API[\s\S]*?)<\/script>\s*<script src="\/courses\/bridge\.js"/)?.[1];
 assert.ok(script);
 assert.doesNotThrow(()=>new vm.Script(script));
});

test('real render functions disclose topic splits, highlight 16/10 and escape untrusted topic names',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../public/index.html'),'utf8');
 const from=source.indexOf('  // O roteiro é renderizado');
 const to=source.indexOf('  let learningFeedback=[];',from);
 assert.ok(from>=0&&to>from);
 const snippet=source.slice(from,to);
 const context={
  window:{StudyTopicGuide:Guide},
  studySchedule:{days:[today,{...upcoming,topic:'Segurança e Acesso'}]},
  qs:questions,
  persistedDailyQueue:{new:today.new,reviews:today.reviews},
  answeredToday:new Set([7133,7136]),
  dailyPlanQueue:()=>({queue:[7132,7134,7135,7137].map(id=>questions.find(q=>q.id===id))}),
  localDay:()=> '2026-10-16',
  dateLabel:day=>day.slice(8,10)+'/'+day.slice(5,7)+'/'+day.slice(0,4),
  h:x=>String(x||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'),
  ha:x=>String(x||'').replace(/&/g,'&amp;').replace(/"/g,'&quot;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
 };
 vm.createContext(context);
 vm.runInContext(snippet,context);
 const todayMarkup=context.renderTodayTopics();
 assert.match(todayMarkup,/O que estudar hoje · 16\/10\/2026/);
 assert.match(todayMarkup,/2 novas · 0 revisões · 1 concluídas/);
 assert.match(todayMarkup,/data-study-topic="Segurança e Acesso"/);
 assert.match(todayMarkup,/Estudar 1 pendente/);
 const calendar=context.renderStudyCalendar();
 assert.match(calendar,/Roteiro por assunto · 16\/10\/2026 a 17\/10\/2026/);
 assert.match(calendar,/Início do roteiro · assuntos mistos/);
 assert.match(calendar,/Foco: Segurança e Acesso/);
 assert.match(calendar,/Assunto principal e complementares/);
 assert.match(calendar,/Como o sistema distribuiu as questões/);
 context.qs=[...questions,{id:8000,topic:'<script>alert(1)</script>'}];
 context.persistedDailyQueue={new:[8000],reviews:[]};
 const escaped=context.renderTodayTopics();
 assert.ok(!escaped.includes('<script>'));
 assert.match(escaped,/&lt;script&gt;/);
});

test('study panel advertises today, preserved progress, and expanded roadmap without SQL mutations',()=>{
 const source=fs.readFileSync(path.resolve(__dirname,'../public/index.html'),'utf8');
 const start=source.indexOf('  function renderStudyPlanPanel(){');
 const end=source.indexOf('  function openStudyPlanSetup(){',start);
 assert.ok(start>=0&&end>start);
 const root={innerHTML:''};
 const context={
  document:{getElementById:id=>id==='studyPlanPanel'?root:null},
  studyPlan:{exam_date:'2026-10-24',study_days:'0,1,2,3,4,5,6'},
  studySchedule:{days:[today,{...upcoming,topic:'Segurança e Acesso'}]},
  currentExam:'DP-300',
  localDay:()=> '2026-10-16',
  dateLabel:s=>s.slice(8,10)+'/'+s.slice(5,7)+'/'+s.slice(0,4),
  dailyPlanQueue:()=>({queue:[questions[0]],newCount:3,reviewCount:1,done:2,total:6,days:2,warning:''}),
  renderTodayTopics:()=>'<section>ASSUNTOS_DE_HOJE</section>',
  renderStudyCalendar:()=>'<section>CALENDARIO_DE_16_A_23</section>',
  renderLearningFeedback:()=>{},
  h:x=>String(x||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;')
 };
 vm.createContext(context);
 vm.runInContext(source.slice(start,end),context);
 context.renderStudyPlanPanel();
 assert.match(root.innerHTML,/Seu roteiro por assunto/);
 assert.match(root.innerHTML,/Ativo hoje · 16\/10\/2026/);
 assert.match(root.innerHTML,/2 de 6 concluídas/);
 assert.match(root.innerHTML,/ASSUNTOS_DE_HOJE/);
 assert.match(root.innerHTML,/CALENDARIO_DE_16_A_23/);
 assert.match(root.innerHTML,/Começar estudo de hoje/);
});
