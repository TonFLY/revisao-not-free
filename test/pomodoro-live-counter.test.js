'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const PM=require('../public/study-pomodoro');

function setup(){
 const store=new Map();
 let tick=()=>{},intervals=0;
 const nodes=new Map();
 for(const id of ['study-counter-label','study-counter-number','study-counter-hint','study-counter-time-label','study-pomodoro-clock','study-counter-progress','study-counter-fill']){
  nodes.set('#'+id,{textContent:'',style:{},setAttribute(k,v){this[k]=v}});
 }
 const banner={hidden:true,querySelector:selector=>nodes.get(selector)||null};
 const dom={getElementById:id=>id==='study-pomodoro-banner'?banner:null,querySelector:()=>null};
 const window={StudyPomodoro:PM,setInterval:fn=>{tick=fn;intervals++;return 42}};
 const ctx={window,document:dom,currentUid:'wellington',currentExam:'DP-300',
  localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)},
  Date,Number,Math,JSON,String,Set};
 vm.createContext(ctx);
 vm.runInContext(fs.readFileSync(path.join(__dirname,'../public/study-timer.js'),'utf8'),ctx);
 return {api:window.StudyTimer,banner,nodes,store,ctx,tick:()=>tick(),intervals:()=>intervals};
}
test('contador aparece imediatamente ao iniciar e não antecipa sucesso',()=>{
 const {api,banner,nodes}=setup();
 api.startBlock([11,12,13]);
 assert.equal(banner.hidden,false);
 assert.equal(nodes.get('#study-counter-number').textContent,'0 / 3');
 api.answerSaved(11);
 assert.equal(nodes.get('#study-counter-number').textContent,'1 / 3');
 assert.equal(nodes.get('#study-counter-hint').textContent,'2 questões para a pausa de 25 min');
 assert.equal(nodes.get('#study-counter-fill').style.width,'33%');
 assert.equal(nodes.get('#study-counter-progress')['aria-valuenow'],'1');
 assert.equal(nodes.get('#study-counter-progress')['aria-valuemax'],'3');
});
test('tentativa repetida ou fora do bloco não infla contador',()=>{
 const {api,nodes}=setup();
 api.startBlock([5,6]);
 api.answerSaved(5);api.answerSaved(5);api.answerSaved(999);
 assert.equal(nodes.get('#study-counter-number').textContent,'1 / 2');
});
test('floating clock starts without opening the mission and clears another profile immediately',()=>{
 const s=setup();s.api.startBlock([5,6]);s.api.answerSaved(5);
 assert.equal(s.intervals(),1);s.api.renderCounter();assert.equal(s.intervals(),1);
 s.ctx.currentUid='outro';s.tick();assert.equal(s.banner.hidden,true);
 s.api.startBlock([7]);assert.equal(s.nodes.get('#study-counter-number').textContent,'0 / 1');
});
test('pausa automática só começa quando todas as questões foram gravadas',()=>{
 const {api,store,banner}=setup();
 api.startBlock([1,2]);api.answerSaved(1);api.blockFinished();
 assert.equal(api.canStudy(),true);
 api.startBlock([1,2]);api.answerSaved(1);api.answerSaved(2);api.blockFinished();
 assert.equal(api.canStudy(),false);
 const saved=JSON.parse(store.get('review-study-timer-v1:wellington:DP-300'));
 assert.equal(saved.timer.phase,'break');
 assert.equal(saved.breakMinutes,25);
 assert.equal(banner.hidden,false);
});
test('HTML integra contador compartilhado e incremento apenas após retorno da API',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
 const mission=fs.readFileSync(path.join(__dirname,'../public/daily-mission.js'),'utf8');
 assert.match(html,/id="study-counter-number"/);
 assert.match(html,/id="study-counter-fill"/);
 assert.match(html,/onSaved:applyConfirmedAttempt/);
 assert.match(html,/StudyTimer\?\.answerSaved\(entry\.body\.question_id\)/);
 assert.match(mission,/StudyTimer\.startBlock\(questions\.map\(q=>q\.id\)\)/);
});
