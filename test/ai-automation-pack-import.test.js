'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {classifyAutomationQuestion}=require('../lib/ai-topic-classifier');
test('Imported DP-300 automation pack is classified by metadata in the AI collection',()=>{
 const cases=[
  ['SQL Server Agent | schedule','SQL Server Agent'],
  ['Bicep | dependency | parent','Bicep'],
  ['ARM | authorization','Bicep'],
  ['Azure PowerShell | context','PowerShell'],
  ['Azure CLI | az sql db','CLI'],
  ['Elastic Jobs | target groups','Elastic Jobs'],
  ['Azure Automation | identity','Azure Automation']
 ];
 cases.forEach(([exam_keyword,expected])=>assert.match(classifyAutomationQuestion({domain_code:'automation',exam_keyword,question:'Questão importada'}),new RegExp(expected)));
});
test('Importação é explícita, preserva questões existentes e recarrega a coleção',()=>{
 const js=fs.readFileSync(path.join(__dirname,'../public/ai-focus.js'),'utf8');
 const handler=fs.readFileSync(path.join(__dirname,'../lib/ai-focus-handler.js'),'utf8');
 assert.match(js,/AIFocus\.importPack/);
 assert.match(js,/seen\.has\(key\)/);
 assert.match(js,/\/api\/questions\/import/);
 assert.match(js,/rows\.length!==24/);
 assert.match(js,/domain_code/);
 for(const field of ['id','topic','question','domain_code','exam_keyword']) {
  assert.ok(handler.includes('q.'+field), 'A consulta da coleção precisa de '+field);
 }
});
