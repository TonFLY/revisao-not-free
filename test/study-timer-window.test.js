'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {create}=require('../public/study-timer-window');
function setup({saved,blocked=false,config={}}={}){
 const store=new Map(),nodes=new Map();let focus=null,appends=0,reads=0,writes=0;
 const key='review-study-timer-window-v1:wellington:DP-300';if(saved)store.set(key,JSON.stringify(saved));
 function element(name){
  const events={},attributes={},classes=new Set(),captures=new Set();
  const node={name,events,attributes,hidden:false,style:{},dataset:{},textContent:'',scrollHeight:280,
   classList:{toggle:(c,on)=>on?classes.add(c):classes.delete(c),add:c=>classes.add(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)},
   addEventListener:(type,fn)=>(events[type]??=[]).push(fn),
   emit(type,event={}){for(const fn of events[type]||[])fn({currentTarget:node,target:node,preventDefault(){},...event})},
   focus:()=>{focus=node},setAttribute:(k,v)=>{attributes[k]=v},getAttribute:k=>attributes[k],
   setPointerCapture:id=>captures.add(id),hasPointerCapture:id=>captures.has(id),releasePointerCapture:id=>captures.delete(id),
   closest:selector=>(selector.includes('data-window-drag')&&name==='drag')||(selector.includes('data-window-resize')&&name==='resize')||selector==='[data-window-action]'?node:null};
  nodes.set(name,node);return node;
 }
 const banner=element('banner'),doc=element('document'),win=element('window');
 const drag=element('drag'),resize=element('resize'),min=element('min'),max=element('max'),optionsButton=element('options-button');
 for(const [button,action] of [[drag,'options'],[resize,'options'],[min,'minimize'],[max,'maximize'],[optionsButton,'options']])button.dataset.windowAction=action;
 const options=element('options'),body=element('body'),summary=element('summary'),count=element('count'),clock=element('clock'),first=element('first');options.hidden=true;
 const query={'.study-window-body':body,'[data-window-resize]':resize,'[data-window-drag]':drag,
  '[data-window-action="minimize"]':min,'[data-window-action="maximize"]':max,
  '.study-window-actions [data-window-action="options"]':optionsButton,'.study-window-options':options,
  '.study-window-summary':summary,'#study-counter-number':count,'#study-pomodoro-clock':clock};
 banner.querySelector=s=>query[s]||null;banner.querySelectorAll=()=>[drag,resize,optionsButton];
 banner.contains=n=>nodes.has(n.name)&&!['document','window'].includes(n.name);
 banner.getBoundingClientRect=()=>{const left=parseFloat(banner.style.left)||0,top=parseFloat(banner.style.top)||0,width=parseFloat(banner.style.width)||392;return {left,top,right:left+width,bottom:top+(parseFloat(banner.style.height)||288)}};
 options.querySelector=()=>first;
 doc.getElementById=()=>({appendChild:()=>appends++});
 Object.assign(win,{document:doc,currentUid:'wellington',currentExam:'DP-300',innerWidth:1440,innerHeight:900,
  localStorage:{getItem:k=>{reads++;if(blocked)throw Error('storage blocked');return store.get(k)||null},setItem:(k,v)=>{writes++;if(blocked)throw Error('storage blocked');store.set(k,v)}}});
 const api=create(win,config);api.sync(banner);
 const pointer=(target,type,x,y,extra={})=>target.emit(type,{pointerId:7,button:0,clientX:x,clientY:y,...extra});
 return {api,win,doc,banner,nodes,store,key,drag,resize,min,max,options,optionsButton,body,count,clock,summary,
  focus:()=>focus,appends:()=>appends,storageAccess:()=>({reads,writes}),pointer,saved:()=>JSON.parse(store.get(key))};
}
test('drag persists once, sync does not duplicate listeners, and reload restores position',()=>{
 const s=setup();const x=parseFloat(s.banner.style.left),y=parseFloat(s.banner.style.top);
 s.pointer(s.drag,'pointerdown',x,y);s.pointer(s.doc,'pointermove',x-300,y-200);s.pointer(s.doc,'pointerup',x-300,y-200);
 assert.equal(s.saved().x,x-300);assert.equal(s.saved().y,y-200);
 for(let i=0;i<5;i++)s.api.sync(s.banner);
 assert.equal(s.appends(),1);assert.equal(s.doc.events.pointermove.length,1);
 const restored=setup({saved:s.saved()});assert.equal(restored.banner.style.left,s.banner.style.left);assert.equal(restored.banner.style.top,s.banner.style.top);
});
test('pointer cancellation and Escape roll back the gesture without saving',()=>{
 for(const escape of [false,true]){
  const s=setup();const left=s.banner.style.left;
  s.pointer(s.drag,'pointerdown',500,400);s.pointer(s.doc,'pointermove',100,100);
  if(escape)s.banner.emit('keydown',{key:'Escape',target:s.drag});else s.pointer(s.doc,'pointercancel',100,100);
  assert.equal(s.banner.style.left,left);assert.equal(s.store.has(s.key),false);
  s.api.activate({target:s.drag});assert.equal(s.options.hidden,false);
 }
});
test('a drag suppresses only its synthetic click, never the next window button',()=>{
 const s=setup();s.pointer(s.drag,'pointerdown',500,400);s.pointer(s.doc,'pointermove',100,100);s.pointer(s.doc,'pointerup',100,100);
 s.api.activate({target:s.drag});assert.equal(s.options.hidden,true);
 s.api.activate({target:s.min});assert.equal(s.body.hidden,true);
});
test('resize works by pointer and keyboard with viewport bounds',()=>{
 const s=setup();s.api.action('snap-top-left');
 s.pointer(s.resize,'pointerdown',392,288);s.pointer(s.doc,'pointermove',550,450);s.pointer(s.doc,'pointerup',550,450);
 assert.equal(s.saved().width,550);assert.equal(s.saved().height,450);
 s.banner.emit('keydown',{target:s.resize,key:'ArrowRight',shiftKey:true});assert.equal(s.saved().width,590);
 s.win.innerWidth=320;s.win.innerHeight=240;s.win.emit('resize');
 assert.ok(parseFloat(s.banner.style.width)<=304);assert.ok(parseFloat(s.banner.style.height)<=224);
});
test('minimizing and maximizing never change the timer and retain a live compact count',()=>{
 const s=setup();s.store.set('review-study-timer-v1:wellington:DP-300','timer unchanged');
 s.count.textContent='3 / 24';s.clock.textContent='12:40';s.api.sync(s.banner);
 s.api.action('minimize');assert.equal(s.body.hidden,true);assert.equal(s.banner.style.height,'48px');assert.equal(s.summary.textContent,'3/24 · 12:40');
 assert.equal(s.min.getAttribute('aria-label'),'Restaurar Pomodoro');assert.equal(s.focus(),s.min);
 s.clock.textContent='12:41';s.api.sync(s.banner);assert.equal(s.summary.textContent,'3/24 · 12:41');
 s.api.action('minimize');assert.equal(s.body.hidden,false);assert.equal(s.banner.style.height,'288px');
 s.api.action('maximize');assert.equal(s.banner.style.width,'1424px');assert.equal(s.resize.hidden,true);
 s.api.action('maximize');assert.equal(s.banner.style.width,'392px');assert.equal(s.resize.hidden,false);
 assert.equal(s.store.get('review-study-timer-v1:wellington:DP-300'),'timer unchanged');
});
test('position and size presets offer a non-drag path and Escape restores focus',()=>{
 const s=setup();s.api.action('options');assert.equal(s.options.hidden,false);assert.equal(s.optionsButton.getAttribute('aria-expanded'),'true');
 s.banner.emit('keydown',{key:'Escape',target:s.optionsButton});assert.equal(s.options.hidden,true);assert.equal(s.focus(),s.optionsButton);
 s.api.action('snap-top-left');assert.equal(s.banner.style.left,'8px');assert.equal(s.banner.style.top,'8px');
 s.api.action('size-wide');assert.equal(s.banner.style.width,'560px');
 s.api.action('reset');assert.equal(s.banner.style.width,'392px');
});
test('preferences are isolated by profile and storage failures do not break window controls',()=>{
 const s=setup();s.api.action('size-wide');s.api.action('minimize');
 s.win.currentUid='outro';s.api.sync(s.banner);assert.equal(s.body.hidden,false);assert.equal(s.banner.style.width,'392px');
 s.win.currentUid='wellington';s.api.sync(s.banner);assert.equal(s.body.hidden,true);s.api.action('minimize');assert.equal(s.banner.style.width,'560px');
 const blocked=setup({blocked:true});assert.doesNotThrow(()=>{blocked.api.action('minimize');blocked.api.action('maximize');blocked.api.action('reset')});
});


test('temporary note windows skip storage, use independent labels and keep text untouched',()=>{
 const s=setup({config:{persist:false,title:'bloco de notas',maximize:false,minimizedWidth:260,initialLayout:{x:8,y:300,width:320,height:280}}});
 assert.equal(s.store.size,0); assert.equal(s.banner.style.left,'8px');
 s.api.action('minimize');assert.equal(s.banner.style.width,'260px');
 assert.equal(s.min.getAttribute('aria-label'),'Restaurar bloco de notas');
 s.api.action('minimize');s.api.action('snap-top-left');s.api.action('maximize');
 assert.equal(s.banner.classList.contains('is-maximized'),false);
 s.pointer(s.drag,'pointerdown',100,100);s.pointer(s.doc,'pointermove',150,150);s.pointer(s.doc,'pointerup',150,150);
 assert.equal(s.store.size,0);assert.deepEqual(s.storageAccess(),{reads:0,writes:0});
 s.api.action('reset');assert.equal(s.banner.style.left,'8px');assert.equal(s.banner.style.top,'300px');
});
