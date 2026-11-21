'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {normalize,rect}=require('../public/study-timer-window');
const desktop={x:0,y:0,width:1440,height:900};
function inside(box,view){
 assert.ok(box.x>=view.x+8&&box.y>=view.y+8);
 assert.ok(box.x+box.width<=view.x+view.width-8);
 assert.ok(box.y+box.height<=view.y+view.height-8);
}
test('saved geometry remains reachable on phones, narrow zoom and landscape',()=>{
 for(const width of [240,320,360,375,430,480,768,1440])for(const height of [200,420,900]){
  const view={x:0,y:0,width,height};
  for(const flags of [{},{minimized:true},{maximized:true}]){
   const saved={x:1400,y:1000,width:560,height:450,...flags};inside(rect(saved,view),view);
  }
 }
});
test('visual viewport offsets, keyboard and rotation never strand window controls',()=>{
 const saved=normalize({},desktop);
 for(const view of [{x:130,y:210,width:320,height:260},{x:0,y:0,width:844,height:390}]){
  inside(rect(saved,view),view);inside(rect({...saved,minimized:true},view),view);inside(rect({...saved,maximized:true},view),view);
 }
});
test('invalid or stale persisted values cannot create a zero-sized or invisible window',()=>{
 const layout=normalize({x:Infinity,y:NaN,width:'999999',height:-500,minimized:'true',maximized:1},desktop);
 assert.equal(layout.width,392);assert.equal(layout.height,180);assert.equal(layout.minimized,false);assert.equal(layout.maximized,false);inside(rect(layout,desktop),desktop);
});
test('maximize and minimize preserve the normal rectangle for restore',()=>{
 const layout=normalize({x:80,y:90,width:420,height:300},desktop);
 assert.equal(rect({...layout,minimized:true},desktop).height,48);
 assert.deepEqual(rect({...layout,maximized:true},desktop),{x:8,y:8,width:1424,height:884});
 assert.deepEqual(rect(layout,desktop),{x:80,y:90,width:420,height:300});
});
test('branches em desenvolvimento não acionam deploy automático',()=>{
 const vercel=JSON.parse(fs.readFileSync(path.join(__dirname,'../vercel.json'),'utf8'));
 assert.equal(vercel.git.deploymentEnabled['feat/*'],false);assert.equal(vercel.git.deploymentEnabled['fix/*'],false);
});
