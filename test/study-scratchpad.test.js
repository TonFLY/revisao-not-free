'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {create} = require('../public/study-scratchpad');
function setup() {
  let subscription,config,focus=null;
  const events={},children=[];
  const field={value:'',focus(){focus=field}},opener={setAttribute(k,v){this[k]=v},focus(){focus=opener}};
  const classes=new Set();
  const node={hidden:true,className:'',innerHTML:'',classList:{contains:c=>classes.has(c)},setAttribute(){},querySelector:()=>field};
  const parent={appendChild(value){if(!children.includes(value))children.push(value)}};
  const controller={sync(){},dismiss(){},action(name){if(name==='minimize'){if(classes.has('is-minimized'))classes.delete('is-minimized');else classes.add('is-minimized')}},activate(event){controller.action(event.name)}};
  const win={document:{body:parent,createElement:()=>node,getElementById:()=>parent,querySelectorAll:()=>[opener]},
    StudyWindow:{create(_win,c){config=c;return controller}},
    ReviewSession:{get:()=>({uid:'wellington'}),subscribe(fn){subscription=fn}},
    addEventListener(type,fn){events[type]=fn},
    fetch(){throw Error('Scratchpad must not use the network')}};
  Object.defineProperty(win,'localStorage',{get(){throw Error('Scratchpad must not use storage')}});
  const api=create(win);
  return {api,node,field,opener,events,children,config:()=>config,focus:()=>focus,session:value=>subscription(value)};
}
test('starts hidden, opens with focus and keeps text through minimize, restore and hide',()=>{
  const s=setup();assert.equal(s.node.hidden,true);assert.equal(s.config().persist,false);
  s.api.open(s.opener);assert.equal(s.node.hidden,false);assert.equal(s.focus(),s.field);
  s.field.value='DAX: revisar CALCULATE';
  s.api.windowAction({name:'minimize'});assert.equal(s.node.classList.contains('is-minimized'),true);
  assert.equal(s.opener['aria-expanded'],'false');assert.equal(s.field.value,'DAX: revisar CALCULATE');
  s.api.open(s.opener);assert.equal(s.node.classList.contains('is-minimized'),false);
  s.api.hide();assert.equal(s.node.hidden,true);assert.equal(s.focus(),s.opener);
  s.api.open(s.opener);assert.equal(s.field.value,'DAX: revisar CALCULATE');
  assert.equal(s.children.length,1);
});
test('refresh/navigation and a new page instance discard the draft',()=>{
  const s=setup();s.api.open(s.opener);s.field.value='temporário';
  s.events.pagehide();assert.equal(s.field.value,'');assert.equal(s.node.hidden,true);
  s.field.value='BFCache';s.events.pageshow({persisted:true});assert.equal(s.field.value,'');
  assert.equal(setup().field.value,'');
});
test('logout and profile changes clear private text; the same profile preserves it',()=>{
  const s=setup();s.api.open(s.opener);s.field.value='rascunho';
  s.session({uid:'wellington'});assert.equal(s.field.value,'rascunho');
  s.session(null);assert.equal(s.field.value,'');assert.equal(s.node.hidden,true);
  s.api.open(s.opener);s.field.value='outro';s.session({uid:'jessica'});assert.equal(s.field.value,'');
});
test('the widget never copies user text into HTML and leaves database notes unchanged',()=>{
  const s=setup(),markup=s.node.innerHTML;
  s.api.open(s.opener);s.field.value='<img src=x onerror=alert(1)>';
  s.api.windowAction({name:'minimize'});s.api.open();assert.equal(s.node.innerHTML,markup);
  const script=fs.readFileSync(path.join(__dirname,'../public/study-scratchpad.js'),'utf8');
  assert.doesNotMatch(script,/apiFetch|localStorage|sessionStorage|\/api\/notes|StudyNotes/);
  assert.match(markup,/autocomplete="off"/);assert.match(markup,/aria-describedby="scratchpadHelp"/);
});
test('question pages expose the same floating note action and shared controller',()=>{
  for(const file of ['index.html','real.html','cases.html']) {
    const html=fs.readFileSync(path.join(__dirname,'../public',file),'utf8');
    assert.match(html,/data-open-scratchpad/);assert.match(html,/study-scratchpad.css/);
    assert.ok(html.indexOf('/study-timer-window.js')<html.indexOf('/study-scratchpad.js'));
  }
});
