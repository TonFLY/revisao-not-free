(function(){
 'use strict';
 const PM=window.StudyPomodoro;
 const profile=()=>String(currentUid||'')+'|'+String(currentExam||'');
 const key=()=>['review-study-timer-v1',currentUid,currentExam].join(':');
 const state={mode:'goal',breakMinutes:25,customGoal:null,timer:null,loadedProfile:''};
 let clockInterval=null;
 const save=()=>{try{localStorage.setItem(key(),JSON.stringify({
  mode:state.mode,breakMinutes:state.breakMinutes,customGoal:state.customGoal,timer:state.timer
 }))}catch(_){}};
 function load(){
  if(state.loadedProfile===profile())return;
  state.loadedProfile=profile();
  state.mode='goal';state.breakMinutes=25;state.customGoal=null;state.timer=null;
  const saved=PM.safeLoad(localStorage,key());
  if(saved){
   state.mode=saved.mode;state.breakMinutes=saved.breakMinutes;
   if(Number.isInteger(saved.customGoal)&&saved.customGoal>=10&&saved.customGoal<=100)state.customGoal=saved.customGoal;
   if(saved.timer&&['focus','break','ready'].includes(saved.timer.phase))state.timer=saved.timer;
  }
  settle();
 }
 function target(day){load();return state.customGoal||PM.goalSize(day?.total||0)}
 function settledPhase(){
  const timer=state.timer;
  if(!timer||!timer.running||PM.remaining(timer)>0)return false;
  if(state.mode==='classic'){
   state.timer=PM.begin(PM.classicNext(timer));
  }else state.timer=PM.timerState('ready',0);
  save();
  return true;
 }
 function settle(){settledPhase()}
 function clock(){
  if(state.loadedProfile!==profile())return;
  const changed=settledPhase();
  const value=PM.format(state.timer?PM.remaining(state.timer):0);
  const banner=document.getElementById('study-pomodoro-banner');
  if(banner)banner.hidden=!state.timer||!state.timer.running;
  for(const id of ['pomodoro-clock','study-pomodoro-clock']){
   const node=document.getElementById(id);
   if(node)node.textContent=value;
  }
  if(changed)mountLast();
 }
 function startClock(){if(!clockInterval)clockInterval=window.setInterval(clock,1000)}
 function mountLast(){
  if(typeof window.DailyMission==='undefined')return;
  window.DailyMission.render();
 }
 function renderControls(day){
  const modeOptions='<option value="goal" '+(state.mode==='goal'?'selected':'')+'>Por meta de questões</option><option value="classic" '+(state.mode==='classic'?'selected':'')+'>Convencional 25/5/15</option>';
  const isGoal=state.mode==='goal';
  const clock=PM.format(state.timer?PM.remaining(state.timer):0);
  const phase=state.timer?.phase||'idle';
  const status=phase==='break'?'Em intervalo':phase==='focus'?'Foco 25 minutos':phase==='ready'?'Intervalo concluído':'Aguardando início';
  return '<section class="dm-pomodoro" aria-label="Pomodoro de estudo">'+
   '<div class="dm-pomodoro-top"><div><h3>Pomodoro & pausas</h3><p>O modo por questões é recomendado: a pausa começa depois de completar seu bloco, não a cada poucos minutos.</p></div><span class="dm-pomodoro-clock" role="timer" id="pomodoro-clock">'+clock+'</span></div>'+
   '<div class="dm-controls"><label>Modo <select aria-label="Modo Pomodoro" onchange="StudyTimer.changeMode(this.value)">'+modeOptions+'</select></label>'+
   (isGoal?'<label>Pausa <select aria-label="Duração da pausa" onchange="StudyTimer.changeBreak(Number(this.value))">'+PM.BREAKS.map(n=>'<option value="'+n+'" '+(state.breakMinutes===n?'selected':'')+'>'+n+' minutos</option>').join('')+'</select></label>':'<span class="dm-tag">25 min foco • 5 min pausa • 15 min após 4 ciclos</span>')+
   '</div>'+
   (isGoal?'<div class="dm-controls"><label>Meta antes da pausa <input type="number" aria-label="Questões antes da pausa" min="10" max="100" value="'+target(day)+'" onchange="StudyTimer.changeGoal(Number(this.value))"></label><button class="dm-pomodoro-alt" onclick="StudyTimer.autoGoal()">Meta automática</button></div>':'')+
   '<div class="dm-pomodoro-actions"><span>'+status+'</span>'+
   (isGoal?(phase==='break'?'<button class="dm-action" onclick="StudyTimer.toggle()">'+(state.timer.running?'Pausar intervalo':'Retomar intervalo')+'</button><button class="dm-pomodoro-alt" onclick="StudyTimer.advance()">Encerrar intervalo</button>':'<span>Pausa de '+state.breakMinutes+' minutos ao concluir o bloco.</span>'):
    '<button class="dm-action" onclick="StudyTimer.toggle()">'+(state.timer?.running?'Pausar':'Iniciar / retomar')+'</button><button class="dm-pomodoro-alt" onclick="StudyTimer.advance()">Próxima etapa</button>')+
   '</div></section>';
 }
 function mount(day){
  load();startClock();
  const panel=document.querySelector('#dailyMissionContent .daily-mission');
  if(!panel)return;
  const controls=panel.querySelector('.dm-controls');
  if(controls)controls.insertAdjacentHTML('afterend',renderControls(day));
  const goal=target(day);
  panel.querySelectorAll('.dm-pass .dm-action').forEach(btn=>{
   btn.textContent=btn.textContent.replace(/até\s*\d+/, 'até '+goal);
  });
  panel.querySelectorAll('.dm-domain button').forEach(btn=>{
   btn.textContent='Estudar '+goal;
  });
  clock();
 }
 function changeMode(mode){
  if(!PM.MODES.includes(mode))return;
  state.mode=mode;state.timer=null;save();mountLast();
 }
 function changeBreak(n){if(!PM.BREAKS.includes(n))return;state.breakMinutes=n;save();mountLast()}
 function changeGoal(n){if(!Number.isInteger(n)||n<10||n>100){mountLast();return}state.customGoal=n;save();mountLast()}
 function autoGoal(){state.customGoal=null;save();mountLast()}
 function toggle(){
  if(!state.timer){if(state.mode!=='classic')return;state.timer=PM.timerState('focus',25)}
  state.timer=state.timer.running?PM.pause(state.timer):PM.begin(state.timer);
  save();mountLast();
 }
 function advance(){
  state.timer=state.mode==='classic'?PM.classicNext(state.timer||PM.timerState('focus',25)):PM.timerState('ready',0);
  save();mountLast();
 }
 function blockFinished(){
  load();
  if(state.mode==='goal'){
   state.timer=PM.begin(PM.timerState('break',state.breakMinutes));save();
  }
 }
 function canStudy(){
  load();
  return !(state.mode==='goal'&&state.timer?.phase==='break'&&PM.remaining(state.timer)>0);
 }
 window.StudyTimer={mount,target,blockFinished,canStudy,changeMode,changeBreak,changeGoal,autoGoal,toggle,advance};
})();
