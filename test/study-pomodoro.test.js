'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const timer=require('../public/study-pomodoro');
test('target matches dynamic daily volume without tiny pauses',()=>{
 assert.equal(timer.goalSize(0),0);
 assert.equal(timer.goalSize(24),15);
 assert.equal(timer.goalSize(267),45);
 assert.equal(timer.goalSize(400),60);
 assert.equal(timer.blocksFor(267),6);
 assert.equal(timer.blocksFor(400),7);
});
test('timer uses wall clock timestamps and persists remaining correctly',()=>{
 let state=timer.begin(timer.timerState('break',25,1000),1000);
 assert.equal(timer.remaining(state,1000+5*60000),20*60000);
 state=timer.pause(state,1000+10*60000);
 assert.equal(timer.remaining(state,999999999),15*60000);
 state=timer.begin(state,999999999);
 assert.equal(timer.remaining(state,999999999+15*60000),0);
 assert.equal(timer.format(61100),'01:02');
});
test('conventional 25/5/15 after four cycles',()=>{
 let state=timer.timerState('focus',25,0);
 for(let i=1;i<=4;i++){
  state=timer.classicNext(state,100);
  assert.equal(state.phase,'break');
  assert.equal(state.remainingMs,(i===4?15:5)*60000);
  state=timer.classicNext(state,100);
  assert.equal(state.phase,'focus');
 }
 assert.equal(state.cycles,4);
});
test('invalid settings are rejected without crashing',()=>{
 const storage={getItem:()=>'{broken'};
 assert.equal(timer.safeLoad(storage,'x'),null);
 assert.equal(timer.safeLoad({getItem:()=>JSON.stringify({mode:'goal',breakMinutes:5})},'x'),null);
});
