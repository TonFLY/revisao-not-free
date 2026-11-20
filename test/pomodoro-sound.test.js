'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const PM=require('../public/study-pomodoro');
const source=fs.readFileSync(require('node:path').join(__dirname,'../public/study-timer.js'),'utf8');
const storageKey='review-study-timer-v1:wellington:DP-300';
const flush=()=>new Promise(resolve=>setImmediate(resolve));

function setup({saved,supported=true,blocked=false}={}){
 let now=1000,tick=()=>{},audioBlocked=blocked;
 const notes=[],contexts=[],events={},messages=[],markup=[];
 const store=new Map(saved?[[storageKey,JSON.stringify(saved)]]:[]);
 class AudioContext{
  constructor(){this.state='suspended';this.currentTime=5;this.destination={};contexts.push(this)}
  resume(){if(audioBlocked)return Promise.reject(new Error('blocked'));this.state='running';return Promise.resolve()}
  createOscillator(){const note={frequency:{setValueAtTime(v){note.frequencyHz=v}},connect(){},disconnect(){},start(t){note.start=t;notes.push(note)},stop(t){note.stop=t}};return note}
  createGain(){return {gain:{setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}},connect(){},disconnect(){}}}
 }
 const pm={...PM};
 for(const name of ['timerState','classicNext','remaining','begin','pause']){
  pm[name]=(...args)=>PM[name](...args,now);
 }
 const panel={querySelector:()=>({insertAdjacentHTML:(_,html)=>markup.push(html)}),querySelectorAll:()=>[]};
 const window={StudyPomodoro:pm,setInterval:fn=>{tick=fn;return 42},StudyUI:{message:m=>messages.push(m)}};
 if(supported)window.AudioContext=AudioContext;
 const ctx={window,document:{addEventListener:(type,fn)=>{events[type]=fn},getElementById:()=>null,querySelector:()=>panel},
  currentUid:'wellington',currentExam:'DP-300',localStorage:{getItem:k=>store.get(k)||null,setItem:(k,v)=>store.set(k,v)},
  Date:class extends Date{static now(){return now}}};
 vm.createContext(ctx);vm.runInContext(source,ctx);
 const api=window.StudyTimer;
 return {api,notes,contexts,events,messages,markup,store,ctx,
  step:ms=>{now+=ms;tick()},allowAudio:()=>{audioBlocked=false},
  mount:()=>api.mount({total:120}),
  finishBlock:()=>{api.startBlock([1]);api.answerSaved(1);api.blockFinished()},
  saved:()=>JSON.parse(store.get(storageKey))};
}

test('pausa por meta toca uma vez ao terminar, mesmo após novas renderizações',async()=>{
 const s=setup();s.mount();s.finishBlock();await flush();
 assert.equal(s.notes.length,0);
 s.step(25*60000-1);await flush();assert.equal(s.notes.length,0);
 s.step(1);await flush();
 assert.equal(s.notes.length,6);assert.equal(s.saved().timer.phase,'ready');
 s.step(1000);s.mount();await flush();assert.equal(s.notes.length,6);
 assert.equal(s.contexts.length,1);
 assert.ok(s.notes.every(n=>n.stop>n.start));
});
test('convencional avisa no fim da pausa, sem tocar no fim do foco',async()=>{
 const s=setup();s.mount();s.api.changeMode('classic');s.api.toggle();
 s.step(25*60000);await flush();assert.equal(s.notes.length,0);
 assert.equal(s.saved().timer.phase,'break');
 s.step(5*60000);await flush();assert.equal(s.notes.length,6);
 assert.equal(s.saved().timer.phase,'focus');assert.equal(s.saved().timer.running,true);
});
test('pausa longa convencional também emite aviso',async()=>{
 const timer={...PM.timerState('break',15,1000),cycles:4,running:true,deadline:1000+15*60000};
 const s=setup({saved:{mode:'classic',breakMinutes:25,timer}});s.mount();
 s.step(15*60000);await flush();assert.equal(s.notes.length,6);
});
test('relógio pausado e encerramento manual não emitem aviso',async()=>{
 const s=setup();s.mount();s.finishBlock();s.api.toggle();
 s.step(30*60000);await flush();assert.equal(s.notes.length,0);
 s.api.toggle();s.api.advance();s.step(30*60000);await flush();assert.equal(s.notes.length,0);
});
test('preferência desligada persiste por perfil e não impede fim da pausa',async()=>{
 const s=setup();s.mount();s.api.changeSound(false);s.finishBlock();s.step(25*60000);await flush();
 assert.equal(s.notes.length,0);assert.equal(s.saved().soundEnabled,false);assert.equal(s.saved().timer.phase,'ready');
 const restored=setup({saved:s.saved()});restored.mount();
 assert.doesNotMatch(restored.markup.at(-1),/type="checkbox" checked/);
});
test('testar som reproduz o alerta e controles oferecem teste e preferência',async()=>{
 const s=setup();s.mount();assert.equal(await s.api.testSound(),true);assert.equal(s.notes.length,6);
 assert.match(s.markup[0],/Aviso sonoro ao fim da pausa/);assert.match(s.markup[0],/Testar som/);
});
test('navegador sem áudio ou com bloqueio mantém timer e informa falha no teste',async()=>{
 for(const options of [{supported:false},{blocked:true}]){
  const s=setup(options);s.mount();s.finishBlock();s.step(25*60000);await flush();
  assert.equal(s.saved().timer.phase,'ready');assert.equal(s.notes.length,0);
  assert.equal(await s.api.testSound(),false);assert.equal(s.messages.length,1);
 }
});
test('restauração de pausa vencida aguarda gesto quando áudio está bloqueado',async()=>{
 const s=setup({blocked:true,saved:{mode:'goal',breakMinutes:25,timer:{...PM.timerState('break',25),running:true,deadline:900}}});
 s.mount();await flush();assert.equal(s.notes.length,0);assert.equal(s.saved().timer.phase,'ready');
 s.allowAudio();s.events.pointerdown();s.events.keydown();await flush();assert.equal(s.notes.length,6);
 s.events.pointerdown();await flush();assert.equal(s.notes.length,6);
});
test('desligar som ou trocar perfil descarta alerta pendente',async()=>{
 for(const action of ['disable','profile']){
  const s=setup({blocked:true});s.mount();s.finishBlock();s.step(25*60000);await flush();
  if(action==='disable')s.api.changeSound(false);
  else{s.ctx.currentUid='outro';s.mount()}
  s.allowAudio();s.events.pointerdown();await flush();assert.equal(s.notes.length,0);
 }
});
test('atraso de execução em aba oculta respeita prazo absoluto',async()=>{
 const s=setup();s.mount();s.finishBlock();s.step(31*60000);await flush();
 assert.equal(s.notes.length,6);assert.equal(s.saved().timer.phase,'ready');
});
