'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const {create,KEY,IDLE_MS} = require('../public/review-session');
function browser() {
  let time=10000000,seq=0,identity=0;
  const data=new Map(),timers=new Map(),tabs=[];
  const target=()=>{
    const listeners=new Map();
    return {visibilityState:'visible',addEventListener(k,fn){if(!listeners.has(k))listeners.set(k,new Set());listeners.get(k).add(fn)},
      removeEventListener(k,fn){listeners.get(k)?.delete(fn)},fire(k,event={}){for(const fn of listeners.get(k)||[])fn(event)}};
  };
  function tab({blocked=false}={}) {
    const events=target(),document=target(),changes=[];
    const storage={getItem(k){if(blocked)throw Error('unavailable');return data.get(k)??null},
      setItem(k,v){if(blocked)throw Error('unavailable');data.set(k,v)},removeItem(k){if(blocked)throw Error('unavailable');data.delete(k)}};
    const session=create({storage,events,document,now:()=>time,id:()=>String(++identity),
      setTimeout(fn,ms){const n=++seq;timers.set(n,{fn,at:time+ms});return n},clearTimeout(n){timers.delete(n)}});
    session.subscribe((value,reason)=>changes.push({value,reason}));
    const value={session,events,document,changes};tabs.push(value);return value;
  }
  function advance(ms,run=true) {
    const end=time+ms;
    if(run) {
      for (;;) {
        const next=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];
        if(!next)break; time=next[1].at;timers.delete(next[0]);next[1].fn();
      }
    }
    time=end;
  }
  const broadcast=()=>tabs.forEach(t=>t.events.fire('storage',{key:KEY}));
  return {tab,advance,broadcast,data,now:()=>time};
}
test('refresh restores the active profile and its original inactivity deadline',()=>{
  const b=browser(),a=b.tab();a.session.login('Wellington');b.advance(30*60*1000);
  a.session.destroy();const refreshed=b.tab();
  assert.equal(refreshed.session.get().name,'Wellington');
  assert.equal(refreshed.session.get().uid,'wellington');
  b.advance(30*60*1000);
  assert.equal(refreshed.session.get(),null);
  assert.equal(refreshed.session.reason(),'expired');
});
test('activity renews the hour; timer expires exactly at one hour after the last interaction',()=>{
  const b=browser(),a=b.tab();a.session.login('Wellington');
  b.advance(59*60*1000);a.events.fire('keydown',{isTrusted:true});
  b.advance(IDLE_MS-1);assert.ok(a.session.get());
  b.advance(1);assert.equal(a.session.get(),null);
});
test('background work, synthetic events and focus never renew inactivity',()=>{
  const b=browser(),a=b.tab();a.session.login('Wellington');b.advance(IDLE_MS-1);
  a.events.fire('pointermove',{isTrusted:false});a.events.fire('focus');a.events.fire('pageshow');
  b.advance(1);assert.equal(a.session.get(),null);
});
test('a suspended tab cannot revive an expired session on its first click',()=>{
  const b=browser(),a=b.tab();a.session.login('Wellington');b.advance(IDLE_MS+1000,false);
  a.events.fire('pointerdown',{isTrusted:true});
  assert.equal(a.session.get(),null);assert.equal(b.data.has(KEY),false);
});
test('activity in another tab keeps the shared session active',()=>{
  const b=browser(),a=b.tab();a.session.login('Wellington');const other=b.tab();
  b.advance(59*60*1000);other.session.touch();b.broadcast();b.advance(2*60*1000);
  assert.ok(a.session.get());assert.ok(other.session.get());
});
test('manual logout propagates and stale pending writes cannot restore it',()=>{
  const b=browser(),a=b.tab();a.session.login('Wellington');const other=b.tab();
  b.advance(100);other.session.touch();a.session.logout();b.broadcast();b.advance(2000);
  assert.equal(other.session.get(),null);assert.equal(b.data.has(KEY),false);
  assert.equal(other.session.reason(),'logout');
  assert.equal(b.tab().session.get(),null);
});
test('hiding/reloading a page flushes the final activity timestamp without resetting it',()=>{
  const b=browser(),a=b.tab();a.session.login('Wellington');b.advance(150);a.session.touch();
  a.document.visibilityState='hidden';a.document.fire('visibilitychange');
  assert.equal(JSON.parse(b.data.get(KEY)).lastActivity,b.now());
  b.advance(IDLE_MS-1,false);const restored=b.tab();assert.ok(restored.session.get());
  b.advance(1,false);restored.events.fire('pageshow');assert.equal(restored.session.get(),null);
});
test('invalid sessions and remembered profile names never count as a login',()=>{
  const b=browser();b.data.set('review_lastUser','wellington');assert.equal(b.tab().session.get(),null);
  b.data.set(KEY,JSON.stringify({id:'x',name:'Wellington',uid:'other',lastActivity:b.now()}));
  assert.equal(b.tab().session.get(),null);
  b.data.set(KEY,JSON.stringify({id:'x',name:'Wellington',uid:'wellington',lastActivity:b.now()+1000}));
  assert.equal(b.tab().session.get(),null);
});
test('profile changes from another tab replace the session without reviving the old one',()=>{
  const b=browser(),a=b.tab();a.session.login('Wellington');const other=b.tab();
  b.advance(100);a.session.touch();other.session.login('Jessica');b.broadcast();b.advance(2000);
  assert.equal(a.session.get().uid,'jessica');
  assert.equal(JSON.parse(b.data.get(KEY)).uid,'jessica');
});
test('blocked storage still permits an in-memory session and voluntary logout',()=>{
  const b=browser(),a=b.tab({blocked:true});a.session.login('Wellington');assert.ok(a.session.get());
  a.session.logout();assert.equal(a.session.get(),null);
});
test('page integrations use a session, restore after controllers load and preserve offline course access',()=>{
  const read=f=>fs.readFileSync(path.join(__dirname,'../public',f),'utf8');
  const index=read('index.html');
  assert.match(index,/DOMContentLoaded',restoreActiveSession/);
  assert.match(index,/if \(!restoring\) ReviewSession.login\(val\)/);
  assert.match(index,/if \(!restoring\) showPixSupport\(\)/);
  for(const f of ['real.html','flashcards.html','cases.html'])assert.match(read(f),/review-session.js" data-session-required/);
  assert.match(read('courses-offline-sw.js'),/'\/review-session.js'/);
  assert.doesNotMatch(read('courses/offline.js'),/if\(name\)CourseSync.init/);
  const script=index.match(/<script>\s*(const API[\s\S]*?)<\/script>\s*<script src="\/courses\/bridge\.js"/)[1];
  assert.doesNotThrow(()=>new vm.Script(script));
});

function mainPage(b,tab) {
  const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
  const elements={};
  for(const key of ['loginInput','loginSessionStatus','reviewApp','loginScreen','workspace','headerUser','studyMaterialCard'])elements[key]={value:'',textContent:'',innerHTML:'',hidden:false,focus(){}};
  elements.reviewApp.hidden=true;
  const ctx={ReviewSession:tab.session,window:tab.events,document:{getElementById:id=>elements[id],querySelectorAll:()=>[]},
    localStorage:{getItem:k=>b.data.get(k)||null,setItem:(k,v)=>b.data.set(k,v)},currentUid:'',qs:[],sQueue:[],dQueue:[],
    StudyNotes:{setProfile(){}},CourseBridge:{leave(){ctx.leaves++}},leaves:0,loads:0,invitations:0,
    renderAttemptSaveStatus(){},setExamUI(){},load(){ctx.loads++},showPixSupport(){ctx.invitations++}};
  vm.createContext(ctx);
  const login=html.slice(html.indexOf('  function doLogin('),html.indexOf('  function apiUrl('));
  const restore=html.slice(html.indexOf('  function showSessionStatus('),html.indexOf('  function quickLogin('));
  vm.runInContext(login+'\n'+restore,ctx);
  return {ctx,elements};
}
test('main page restores on refresh without showing a new invitation or extending the deadline',()=>{
  const b=browser(),first=b.tab();first.session.login('Wellington');b.advance(30*60*1000);first.session.destroy();
  const tab=b.tab(),{ctx,elements}=mainPage(b,tab);tab.events.fire('DOMContentLoaded');
  assert.equal(ctx.currentUid,'wellington');assert.equal(elements.reviewApp.hidden,false);
  assert.equal(elements.loginScreen.hidden,true);assert.equal(ctx.loads,1);assert.equal(ctx.invitations,0);
  b.advance(30*60*1000);
  assert.equal(ctx.currentUid,'');assert.equal(elements.reviewApp.hidden,true);assert.equal(elements.loginScreen.hidden,false);
  assert.match(elements.loginSessionStatus.textContent,/1 hora sem atividade/);
});
test('actual Sair clears the persisted session and cannot auto-login on refresh',()=>{
  const b=browser(),tab=b.tab(),{ctx,elements}=mainPage(b,tab);
  elements.loginInput.value='Wellington';ctx.doLogin();assert.equal(ctx.currentUid,'wellington');
  ctx.doLogout();assert.equal(ctx.currentUid,'');assert.equal(ctx.leaves,1);assert.equal(tab.session.get(),null);
  const next=b.tab(),page=mainPage(b,next);next.events.fire('DOMContentLoaded');
  assert.equal(page.ctx.currentUid,'');assert.equal(page.ctx.loads,0);
});
test('main page clears the old study context when another tab changes the profile',()=>{
  const b=browser(),tab=b.tab(),{ctx,elements}=mainPage(b,tab);
  elements.loginInput.value='Wellington';ctx.doLogin();ctx.qs=[{id:99}];ctx.sQueue=[{id:99}];
  const other=b.tab();other.session.login('Jessica');b.broadcast();
  assert.equal(ctx.currentUid,'jessica');assert.equal(ctx.qs.length,0);assert.equal(ctx.sQueue.length,0);
  assert.equal(ctx.loads,2);assert.equal(ctx.leaves,1);
});
