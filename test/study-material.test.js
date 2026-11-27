'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {resolveStudyMaterial,normalizeUid,normalizeExam}=require('../lib/study-materials');
const route=require('../api/study-material');

test('eight distinct logical profiles have their own Docs, and exam switches do not leak links',()=>{
 const profiles=[
  ['ernani','DP-300'],['priscilla','DP-300'],['ruan','DP-800'],
  ['sostenes','DP-300'],['stefany','DP-600'],
  ['thiagobrennerhard','DP-300'],['thiagobrenner','DP-300'],
  ['wellington','DP-300']
 ];
 const links=profiles.map(([uid,exam])=>{
  const material=resolveStudyMaterial(uid,exam);
  assert.ok(material,uid);
  assert.equal(material.user_id,uid);
  assert.equal(material.exam,exam);
  assert.match(material.url,/^https:\/\/docs\.google\.com\/document\/d\/[A-Za-z0-9_-]+\/edit$/);
  return material.url;
 });
 assert.equal(new Set(links).size,profiles.length);
 assert.equal(resolveStudyMaterial('Thiago Brenner Hard','DP-300').url,resolveStudyMaterial('thiagobrennerhard','DP-300').url);
 assert.notEqual(resolveStudyMaterial('thiagobrennerhard','DP-300').url,resolveStudyMaterial('thiagobrenner','DP-300').url);
 assert.equal(resolveStudyMaterial('ruan','DP-300'),null);
 assert.equal(resolveStudyMaterial('wellington','DP-800'),null);
 assert.equal(resolveStudyMaterial('unknown','DP-300'),null);
 assert.equal(normalizeUid('Thiago Brenner Hard'),'thiagobrennerhard');
 assert.equal(normalizeExam(' dp-600 '),'DP-600');
});
function fakeResponse(){
 return {code:200,headers:{},setHeader(name,v){this.headers[name]=v},status(code){this.code=code;return this},json(body){this.body=body;return this}};
}
test('API returns only requested profile and certification, with no full student directory',async()=>{
 const res=fakeResponse();
 await route({method:'GET',query:{uid:'wellington',exam:'DP-300'}},res);
 assert.equal(res.code,200);
 assert.equal(res.body.user_id,'wellington');
 assert.equal(res.body.exam,'DP-300');
 assert.ok(!JSON.stringify(res.body).includes('thiagobrenner'));
 assert.equal(res.headers['Cache-Control'],'private, no-store, max-age=0');
 const invalid=fakeResponse();
 await route({method:'GET',query:{uid:'wellington',exam:'DP-800'}},invalid);
 assert.equal(invalid.code,404);
 const notAllowed=fakeResponse();
 await route({method:'POST',query:{uid:'wellington',exam:'DP-300'}},notAllowed);
 assert.equal(notAllowed.code,405);
});
const html=fs.readFileSync(path.resolve(__dirname,'../public/index.html'),'utf8');
test('site shows personal material on entering, hides on logout and escapes URLs',()=>{
 assert.match(html,/<section id="studyMaterialCard" class="study-material-card" hidden/);
 assert.match(html,/void loadStudyMaterial\(\)/);
 assert.match(html,/function doLogout\([^)]*\)[\s\S]*?material\.hidden=true/);
 assert.match(html,/target="_blank" rel="noopener noreferrer"/);
 assert.match(html,/Qualquer pessoa com o link poderá visualizar o material/);
 const main=html.match(/<script>\n([\s\S]*?)<\/script>\n<script src="\/courses\/bridge.js"><\/script>/)?.[1];
 assert.ok(main);
 assert.doesNotThrow(()=>new vm.Script(main));
});
test('material card only renders matching profile; stale async responses are ignored',async()=>{
 const start=html.indexOf('  async function loadStudyMaterial(){');
 const end=html.indexOf('  async function load() {',start);
 assert.ok(start>=0&&end>start);
 const card={hidden:true,innerHTML:''};
 let load;
 const context={
  currentUid:'wellington',currentExam:'DP-300',
  document:{getElementById:()=>card},
  encodeURIComponent,
  ha:value=>String(value).replace(/&/g,'&amp;').replace(/"/g,'&quot;'),
  apiFetch:(url)=>load(url)
 };
 vm.createContext(context);vm.runInContext(html.slice(start,end),context);
 load=async()=>resolveStudyMaterial('wellington','DP-300');
 await context.loadStudyMaterial();
 assert.equal(card.hidden,false);
 assert.match(card.innerHTML,/Seu material de reforço personalizado/);
 assert.match(card.innerHTML,/1StVrhskUT78TGAblcMYaTeM6HglRxOI2WD2sFlkwFzM/);
 load=async()=>{throw Error('404')};
 context.currentUid='unknown';
 await context.loadStudyMaterial();
 assert.equal(card.hidden,true);
 assert.equal(card.innerHTML,'');
 let finish;
 load=()=>new Promise(resolve=>{finish=resolve});
 context.currentUid='wellington';
 const pending=context.loadStudyMaterial();
 context.currentUid='ruan';
 finish(resolveStudyMaterial('wellington','DP-300'));
 await pending;
 assert.equal(card.hidden,true);
 load=async()=>resolveStudyMaterial('ruan','DP-800');
 context.currentExam='DP-800';
 await context.loadStudyMaterial();
 assert.equal(card.hidden,false);
 assert.match(card.innerHTML,/1m__Sclvo05b3eyqlG-_KDAF_O26lz88ogYDA8_6ftpw/);
 assert.doesNotMatch(card.innerHTML,/1StVrhskUT78TGAblcMYaTeM6HglRxOI2WD2sFlkwFzM/);
});

