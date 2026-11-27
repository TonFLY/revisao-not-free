(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 if(root?.document){root.StudyWindow=api;root.StudyTimerWindow=api.create(root);}
})(typeof window==='undefined'?null:window,function(){
 'use strict';
 const GAP=8,HEADER=48;
 const sizes={compact:{width:300,height:260},normal:{width:392,height:288},wide:{width:560,height:280}};
 const finite=(n,fallback)=>typeof n==='number'&&Number.isFinite(n)?n:fallback;
 const clamp=(n,min,max)=>Math.min(Math.max(n,min),Math.max(min,max));
 function viewport(win){
  const v=win.visualViewport;
  return {x:v?.offsetLeft||0,y:v?.offsetTop||0,width:v?.width||win.innerWidth,height:v?.height||win.innerHeight};
 }
 function normalize(value={},view){
  const maxW=Math.max(1,view.width-2*GAP),maxH=Math.max(1,view.height-2*GAP);
  const width=clamp(finite(value.width,sizes.normal.width),Math.min(280,maxW),maxW);
  const height=clamp(finite(value.height,sizes.normal.height),Math.min(180,maxH),maxH);
  return {x:finite(value.x,view.x+view.width-width-16),y:finite(value.y,view.y+view.height-height-16),width,height,
   minimized:value.minimized===true,maximized:value.maximized===true};
 }
 function rect(value,view,minimizedWidth=340){
  const s=normalize(value,view),maxW=Math.max(1,view.width-2*GAP),maxH=Math.max(1,view.height-2*GAP);
  const width=s.minimized?Math.min(s.width,minimizedWidth):s.maximized?maxW:s.width;
  const height=s.minimized?Math.min(HEADER,maxH):s.maximized?maxH:s.height;
  return {x:s.maximized&&!s.minimized?view.x+GAP:clamp(s.x,view.x+GAP,view.x+view.width-width-GAP),
   y:s.maximized&&!s.minimized?view.y+GAP:clamp(s.y,view.y+GAP,view.y+view.height-height-GAP),width,height};
 }
 function create(win,config={}){
  const doc=win.document;
  const title=config.title||'Pomodoro';
  const initial=()=>typeof config.initialLayout==='function'?config.initialLayout(viewport(win)):config.initialLayout||{};
  let node=null,layout=null,loadedKey='',gesture=null,suppressClick=false;
  const storageKey=()=>[config.key||'review-study-timer-window-v1',win.currentUid??(typeof currentUid!=='undefined'?currentUid:''),win.currentExam??(typeof currentExam!=='undefined'?currentExam:'')].join(':');
  const find=selector=>node?.querySelector(selector);
  const optionsTrigger=()=>find('.study-window-actions [data-window-action="options"]');
  function expanded(open){node?.querySelectorAll('[data-window-action="options"]').forEach(button=>button.setAttribute('aria-expanded',String(open)))}
  function save(){if(config.persist===false)return;try{win.localStorage.setItem(loadedKey,JSON.stringify(layout))}catch(_){}}
  function load(){
   const key=storageKey();
   if(key===loadedKey)return;
   cancelGesture();closeOptions();loadedKey=key;
   let saved={};if(config.persist!==false)try{const value=JSON.parse(win.localStorage.getItem(key)||'null');if(value&&typeof value==='object')saved=value}catch(_){}
   layout=normalize({...initial(),...saved},viewport(win));
  }
  function paint(){
   if(!node||!layout)return;
   const view=viewport(win),box=rect(layout,view,config.minimizedWidth);
   if(!layout.maximized||layout.minimized){layout.x=box.x;layout.y=box.y;}
   Object.assign(node.style,{left:box.x+'px',top:box.y+'px',width:box.width+'px',height:box.height+'px'});
   node.classList.toggle('is-minimized',layout.minimized);
   node.classList.toggle('is-maximized',layout.maximized&&!layout.minimized);
   const body=find('.study-window-body');if(body)body.hidden=layout.minimized;
   const handle=find('[data-window-resize]');if(handle)handle.hidden=layout.minimized||layout.maximized;
   const min=find('[data-window-action="minimize"]');
   if(min){min.setAttribute('aria-expanded',String(!layout.minimized));min.setAttribute('aria-label',layout.minimized?'Restaurar '+title:'Minimizar '+title);min.title=min.getAttribute('aria-label');min.textContent=layout.minimized?'▱':'−';}
   const max=find('[data-window-action="maximize"]');
   if(max){max.setAttribute('aria-label',layout.maximized&&!layout.minimized?'Restaurar tamanho '+(config.title?'de '+title:'do Pomodoro'):'Maximizar '+title);max.title=max.getAttribute('aria-label');max.textContent=layout.maximized&&!layout.minimized?'▱':'□';}
   const options=find('.study-window-options');if(options&&!options.hidden)positionOptions();
  }
  function closeOptions(focus=false){
   const options=find('.study-window-options'),trigger=optionsTrigger();
   if(options)options.hidden=true;
   expanded(false);
   if(focus)trigger?.focus({preventScroll:true});
  }
  function positionOptions(){
   const options=find('.study-window-options');if(!options||options.hidden)return;
   const view=viewport(win),box=node.getBoundingClientRect();
   options.style.width=Math.min(264,view.width-2*GAP)+'px';
   options.style.maxHeight=Math.max(1,view.height-2*GAP)+'px';
   const height=Math.min(options.scrollHeight,view.height-2*GAP);
   const below=view.y+view.height-(box.top+HEADER)-GAP;
   const top=below>=height?box.top+HEADER:Math.max(view.y+GAP,box.top-height);
   options.style.top=(top-box.top)+'px';
   options.style.left=(clamp(box.right-Math.min(264,view.width-2*GAP),view.x+GAP,view.x+view.width-Math.min(264,view.width-2*GAP)-GAP)-box.left)+'px';
  }
  function toggleOptions(){
   const options=find('.study-window-options');if(!options)return;
   const open=options.hidden;options.hidden=!open;
   expanded(open);
   if(open){positionOptions();options.querySelector('button')?.focus({preventScroll:true})}
  }
  function action(name){
   load();
   if(name==='options'){toggleOptions();return}
   closeOptions();
   if(name==='minimize')layout.minimized=!layout.minimized;
   else if(name==='maximize'){if(config.maximize===false)return;layout.maximized=layout.minimized?true:!layout.maximized;layout.minimized=false;}
   else if(name==='reset')layout=normalize(initial(),viewport(win));
   else if(name.startsWith('size-')){
    const size=sizes[name.slice(5)];if(!size)return;
    layout=normalize({...layout,...size,minimized:false,maximized:false},viewport(win));
   }else if(name.startsWith('snap-')){
    const view=viewport(win);layout.maximized=false;
    const box=rect(layout,view,config.minimizedWidth),location=name.slice(5);
    layout.x=location.endsWith('left')?view.x+GAP:view.x+view.width-box.width-GAP;
    layout.y=location.startsWith('top')?view.y+GAP:view.y+view.height-box.height-GAP;
   }else return;
   paint();save();
   // Restoring or changing geometry must not send focus to a now-hidden control.
   (name==='minimize'?find('[data-window-action="minimize"]'):name==='maximize'?find('[data-window-action="maximize"]'):optionsTrigger())?.focus({preventScroll:true});
  }
  function beginGesture(event,type){
   if(event.isPrimary===false||event.button!==0||gesture)return;
   load();if(layout.maximized&&!layout.minimized)return;
   if(type==='resize'&&layout.minimized)return;
   closeOptions();
   const target=event.currentTarget,box=rect(layout,viewport(win),config.minimizedWidth);
   gesture={type,id:event.pointerId,target,startX:event.clientX,startY:event.clientY,before:{...layout},box,moved:false};
   suppressClick=false;target.focus({preventScroll:true});event.preventDefault();
   target.setPointerCapture?.(event.pointerId);
   node.classList.add('is-manipulating');
  }
  function moveGesture(event){
   if(!gesture||event.pointerId!==gesture.id)return;
   const dx=event.clientX-gesture.startX,dy=event.clientY-gesture.startY;
   if(Math.abs(dx)+Math.abs(dy)<3&&!gesture.moved)return;
   gesture.moved=true;
   if(gesture.type==='move'){layout.x=gesture.box.x+dx;layout.y=gesture.box.y+dy;}
   else{
    const view=viewport(win);
    layout=normalize({...layout,width:gesture.box.width+dx,height:gesture.box.height+dy},view);
    layout.width=Math.min(layout.width,view.x+view.width-gesture.box.x-GAP);
    layout.height=Math.min(layout.height,view.y+view.height-gesture.box.y-GAP);
   }
   paint();
  }
  function endGesture(event,cancel=false){
   if(!gesture||(event&&event.pointerId!==gesture.id))return;
   const current=gesture;gesture=null;suppressClick=current.moved&&!cancel?current.target:null;
   if(cancel)layout=current.before;
   node?.classList.remove('is-manipulating');
   if(current.target.hasPointerCapture?.(current.id))current.target.releasePointerCapture(current.id);
   paint();if(!cancel)save();
  }
  function cancelGesture(){if(gesture)endGesture(null,true)}
  function keydown(event){
   if(event.isComposing)return;
   if(event.key==='Escape'){
    if(gesture){event.preventDefault();cancelGesture();return}
    if(!find('.study-window-options')?.hidden){event.preventDefault();closeOptions(true)}
    return;
   }
   const resize=event.target.closest?.('[data-window-resize]'),move=event.target.closest?.('[data-window-drag]');
   if(!resize&&!move)return;
   const delta={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
   if(!delta)return;
   event.preventDefault();load();if(layout.maximized&&!layout.minimized)return;
   const step=event.shiftKey?40:10;
   if(resize)layout=normalize({...layout,width:layout.width+delta[0]*step,height:layout.height+delta[1]*step},viewport(win));
   else{layout.x+=delta[0]*step;layout.y+=delta[1]*step;}
   paint();save();
  }
  function activate(event){
   if(suppressClick&&event.target.closest('[data-window-drag],[data-window-resize]')===suppressClick){suppressClick=null;return}
   suppressClick=null;
   const button=event.target.closest('[data-window-action]');
   if(button)action(button.dataset.windowAction);
  }
  function attach(banner){
   if(node===banner)return;
   node=banner;loadedKey='';
   // Each non-modal window stays below native modal dialogs.
   (config.parent||doc.getElementById('reviewApp')).appendChild(node);
   const drag=find('[data-window-drag]'),resize=find('[data-window-resize]');
   drag.addEventListener('pointerdown',event=>beginGesture(event,'move'));
   resize.addEventListener('pointerdown',event=>beginGesture(event,'resize'));
   for(const handle of [drag,resize])handle.addEventListener('lostpointercapture',()=>endGesture());
   doc.addEventListener('pointermove',moveGesture);
   doc.addEventListener('pointerup',event=>endGesture(event));
   doc.addEventListener('pointercancel',event=>endGesture(event,true));
   node.addEventListener('keydown',keydown);
   if(config.maximize!==false)drag.addEventListener('dblclick',()=>action('maximize'));
   doc.addEventListener('pointerdown',event=>{if(!node.contains(event.target))closeOptions()});
   const onResize=()=>{if(!layout)return;cancelGesture();paint();save()};
   win.addEventListener('resize',onResize);
   win.visualViewport?.addEventListener('resize',onResize);
   win.visualViewport?.addEventListener('scroll',onResize);
  }
  function sync(banner){
   if(!banner)return;attach(banner);load();
   const mini=find('.study-window-summary');
   const count=find('#study-counter-number')?.textContent||'',time=find('#study-pomodoro-clock')?.textContent||'';
   if(mini)mini.textContent=config.summary?config.summary():(count.includes('/')?count.replace(/\s/g,'')+' · ':'')+time;
   paint();
  }
  return {sync,action,activate,dismiss(){cancelGesture();closeOptions();}};
 }
 return {create,normalize,rect};
});

