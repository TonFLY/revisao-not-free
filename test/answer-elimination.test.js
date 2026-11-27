'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {create} = require('../public/answer-elimination');
function element(tag) {
  let classes = new Set();
  const events = {}, attributes = {};
  const el = {tagName:tag.toUpperCase(),children:[],parentElement:null,disabled:false,checked:false,textContent:'',innerHTML:'',
    get className(){return [...classes].join(' ')},set className(value){classes=new Set(value.split(/\s+/).filter(Boolean))},
    classList:{add(c){classes.add(c)},contains:c=>classes.has(c),toggle(c,value){if(value)classes.add(c);else classes.delete(c)}},
    get firstElementChild(){return this.children[0]||null},
    setAttribute(k,v){attributes[k]=String(v)},getAttribute:k=>attributes[k]??null,
    addEventListener(type,fn){(events[type]??=[]).push(fn)},
    fire(type){const event={stopped:false,preventDefault(){},stopPropagation(){this.stopped=true}};for(const fn of events[type]||[])fn(event);return event},
    remove(){if(this.parentElement){const list=this.parentElement.children;list.splice(list.indexOf(this),1);this.parentElement=null}},
    append(...nodes){for(const node of nodes){node.remove();node.parentElement=this;this.children.push(node)}},
    prepend(node){node.remove();node.parentElement=this;this.children.unshift(node)},
    before(node){const parent=this.parentElement;node.remove();node.parentElement=parent;parent.children.splice(parent.children.indexOf(this),0,node)},
    after(node){const parent=this.parentElement;node.remove();node.parentElement=parent;parent.children.splice(parent.children.indexOf(this)+1,0,node)},
    matches(selector){return selector===':disabled'?this.disabled:selector.startsWith('.')?classes.has(selector.slice(1)):this.tagName===selector.toUpperCase()},
    contains(node){return this===node||this.children.some(child=>child.contains(node))},
    querySelectorAll(selector){return this.children.flatMap(child=>[...(child.matches(selector)?[child]:[]),...child.querySelectorAll(selector)])},
    querySelector(selector){return this.querySelectorAll(selector)[0]||null}
  };
  return el;
}
const doc={createElement:element};
function question(api, {key='q1',multi=false,selected=false,locked=false,fieldset=false}={}) {
  const root=element(fieldset?'fieldset':'div');
  if(fieldset)root.append(element('legend'));
  const choices=['A','B','C'].map(id=>{
    const choice=element(multi?'label':'button');choice.className='choice';
    if(multi){const input=element('input');input.type='checkbox';input.checked=selected&&id==='A';choice.append(input)}
    else if(selected&&id==='A')choice.setAttribute('aria-pressed','true');
    root.append(choice);return choice;
  });
  api.mount(root,{key,selector:'.choice',ids:['A','B','C'],locked});
  const tools=root.querySelectorAll('.cut-tool'),controls=choices.map(choice=>multi?choice.querySelector('input'):choice);
  return {root,choices,tools,controls,status:()=>root.querySelector('.cut-help').textContent};
}
test('scissors are sibling buttons, discard reversibly and never click the answer',()=>{
  const api=create(doc),q=question(api);let answers=0;
  q.choices[0].addEventListener('click',()=>answers++);
  assert.equal(q.tools[0].type,'button');
  assert.equal(q.choices[0].contains(q.tools[0]),false);
  assert.equal(q.tools[0].fire('click').stopped,true);
  assert.equal(answers,0);assert.equal(q.controls[0].disabled,true);
  assert.equal(q.choices[0].parentElement.classList.contains('is-cut'),true);
  assert.equal(q.tools[0].getAttribute('aria-pressed'),'true');
  assert.match(q.tools[0].getAttribute('aria-label'),/Restaurar alternativa A/);
  q.tools[0].fire('click');assert.equal(q.controls[0].disabled,false);
  assert.equal(q.tools[0].getAttribute('aria-pressed'),'false');assert.match(q.status(),/restaurada/);
});
test('marked checkbox and saved single-choice responses are preserved until deliberately unmarked',()=>{
  for(const multi of [true,false]) {
    const q=question(create(doc),{multi,selected:true});
    q.tools[0].fire('click');assert.equal(q.controls[0].disabled,false);
    assert.equal(q.tools[0].getAttribute('aria-pressed'),'false');assert.match(q.status(),multi?/Desmarque-a/:/Escolha outra/);
    if(multi){assert.equal(q.controls[0].checked,true);q.controls[0].checked=false}
    else {assert.equal(q.choices[0].getAttribute('aria-pressed'),'true');q.choices[0].setAttribute('aria-pressed','false')}
    q.tools[0].fire('click');assert.equal(q.controls[0].disabled,true);
  }
});
test('discards survive rerender/navigation but stay isolated by question and profile scope',()=>{
  const api=create(doc),first=question(api,{key:'user1:q1'});first.tools[0].fire('click');
  assert.equal(question(api,{key:'user1:q2'}).controls[0].disabled,false);
  assert.equal(question(api,{key:'user2:q1'}).controls[0].disabled,false);
  const back=question(api,{key:'user1:q1'});assert.equal(back.controls[0].disabled,true);
  assert.equal(back.controls[1].disabled,false);api.clear();
  assert.equal(question(api,{key:'user1:q1'}).controls[0].disabled,false);
});
test('submission removes strike-through and locks tools without changing answers or correction classes',()=>{
  const api=create(doc),q=question(api,{multi:true});q.tools[1].fire('click');
  q.controls[0].checked=true;q.choices[0].classList.add('correct-answer');api.lock(q.root);
  assert.equal(q.controls[0].checked,true);assert.equal(q.choices[0].classList.contains('correct-answer'),true);
  for(const tool of q.tools)assert.equal(tool.disabled,true);
  assert.equal(q.choices[1].parentElement.classList.contains('is-cut'),false);
  q.tools[1].fire('click');assert.equal(q.choices[1].parentElement.classList.contains('is-cut'),false);
  assert.equal(question(api).controls[1].disabled,false);
});
test('busy fieldsets reject actions, retain native legend semantics and do not toggle a checkbox',()=>{
  const q=question(create(doc),{fieldset:true,multi:true});
  assert.equal(q.root.firstElementChild.tagName,'LEGEND');q.root.disabled=true;
  q.tools[0].fire('click');assert.equal(q.controls[0].checked,false);
  assert.equal(q.tools[0].getAttribute('aria-pressed'),'false');
});
test('mount is idempotent and finished questions have no enabled discard controls',()=>{
  const api=create(doc),q=question(api);
  api.mount(q.root,{key:'q1',selector:'.choice',ids:['A','B','C']});
  assert.equal(q.root.querySelectorAll('.cut-tool').length,3);assert.equal(q.root.querySelectorAll('.cut-help').length,1);
  const done=question(api,{locked:true});assert.ok(done.tools.every(button=>button.disabled));
});
