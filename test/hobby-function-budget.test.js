'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const root=path.resolve(__dirname,'..');
const api=path.join(root,'api');
function serverlessEntries(dir,rel=''){
  return fs.readdirSync(dir,{withFileTypes:true}).flatMap(item=>{
    const next=path.join(dir,item.name),file=rel?rel+'/'+item.name:item.name;
    // Helpers prefixed _ are imported modules, not deployable function entrypoints.
    if(item.isDirectory())return item.name.startsWith('_')?[]:serverlessEntries(next,file);
    return item.isFile()&&item.name.endsWith('.js')?[file]:[];
  });
}
const config=JSON.parse(fs.readFileSync(path.join(root,'vercel.json'),'utf8'));
test('Vercel Hobby stays within 12 serverless entrypoints',()=>{
  const files=serverlessEntries(api);
  assert.ok(files.length<=12,'Found '+files.length+' API functions: '+files.join(', '));
  assert.ok(!files.includes('daily-mission.js'));
});
test('Mission uses an existing function via rewrite',()=>{
  const route=config.rewrites.find(x=>x.source==='/api/daily-mission');
  assert.equal(route?.destination,'/api/study-plan?mode=daily-mission');
  const router=fs.readFileSync(path.join(api,'study-plan.js'),'utf8');
  assert.match(router,/mode==='daily-mission'/);
  assert.match(router,/require\('\.\.\/lib\/daily-mission-handler'\)/);
});
test('Moved mission handler imports lib dependencies, not deleted api modules',()=>{
  const handler=fs.readFileSync(path.join(root,'lib/daily-mission-handler.js'),'utf8');
  assert.match(handler,/require\('\.\/db'\)/);
  assert.match(handler,/require\('\.\/ai-topic-classifier'\)/);
  assert.match(handler,/require\('\.\/daily-mission'\)/);
});
