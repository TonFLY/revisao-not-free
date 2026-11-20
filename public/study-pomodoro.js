(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.StudyPomodoro=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 const MODES=['goal','classic'];
 const BREAKS=[20,25,30];
 const clamp=(n,min,max)=>Math.min(max,Math.max(min,n));
 // Six substantial study blocks; hard cap avoids very long intervals for 3-pass days.
 const goalSize=remaining=>remaining>0?clamp(Math.ceil(Math.ceil(remaining/6)/5)*5,15,60):0;
 const blocksFor=remaining=>{const target=goalSize(remaining);return target?Math.ceil(remaining/target):0};
 const timerState=(phase='idle',minutes=0,now=Date.now())=>({
  phase,remainingMs:Math.max(0,Math.round(minutes*60000)),deadline:null,
  running:false,cycles:0,updatedAt:now
 });
 const remaining=(state,now=Date.now())=>state?.running&&Number.isFinite(state.deadline)
  ?Math.max(0,state.deadline-now):Math.max(0,Number(state?.remainingMs)||0);
 const begin=(state,now=Date.now())=>({...state,remainingMs:remaining(state,now),deadline:now+remaining(state,now),running:true,updatedAt:now});
 const pause=(state,now=Date.now())=>({...state,remainingMs:remaining(state,now),deadline:null,running:false,updatedAt:now});
 const format=ms=>{const sec=Math.ceil(Math.max(0,ms)/1000);return String(Math.floor(sec/60)).padStart(2,'0')+':'+String(sec%60).padStart(2,'0')};
 function classicNext(state,now=Date.now()){
  if(state.phase==='focus'){
   const cycles=(state.cycles||0)+1;
   return {...timerState('break',cycles%4===0?15:5,now),cycles};
  }
  return {...timerState('focus',25,now),cycles:state.cycles||0};
 }
 function safeLoad(storage,key){
  try{const data=JSON.parse(storage.getItem(key));return data&&MODES.includes(data.mode)&&BREAKS.includes(data.breakMinutes)?data:null}catch{return null}
 }
 return {MODES,BREAKS,goalSize,blocksFor,timerState,remaining,begin,pause,format,classicNext,safeLoad};
});
