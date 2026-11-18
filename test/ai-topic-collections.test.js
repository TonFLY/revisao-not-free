'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {classifyAutomationQuestion}=require('../lib/ai-topic-classifier');
const classify=question=>classifyAutomationQuestion({question,topic:'Administração e Automação'});
test('automation collection identifies the four DP-300 areas',()=>{
 assert.match(classify('Configure um SQL Server Agent job step e on_fail_action'),/SQL Server Agent/);
 assert.match(classify('Azure SQL elastic jobs job agent target group'),/Elastic Jobs/);
 assert.match(classify('Deploy an Azure SQL Database using a Bicep template'),/Bicep/);
 assert.match(classify('Create an Azure SQL database using az sql db create'),/PowerShell e CLI/);
 assert.match(classify('Runbook do Azure Automation para manutenção de banco'),/Azure Automation/);
});
test('does not capture unrelated categories based only on broad topic',()=>{
 assert.equal(classify('Configurar Always On Availability Groups'),null);
 assert.equal(classify('Diagnosticar consultas lentas com Query Store'),null);
 assert.equal(classify('Migrar SQL Server usando Database Migration Service'),null);
});
test('Elastic Jobs take precedence when procedures overlap',()=>{
 assert.match(classify('Create Azure SQL Elastic Jobs with sp_add_job'),/Elastic Jobs/);
});
test('frontend exposes separate named collection and preserves existing queue',()=>{
 const js=fs.readFileSync(path.join(__dirname,'../public/ai-focus.js'),'utf8');
 const api=fs.readFileSync(path.join(__dirname,'../lib/ai-focus-handler.js'),'utf8');
 assert.match(js,/setGroup/);
 assert.match(js,/value="daily".*Recomendações por data/);
 assert.match(require('../public/ai-collections').automation,/automação de tarefas/i);
 assert.match(api,/classification\?\.domain!==group/);
 assert.match(api,/group:'daily'/);
 assert.match(api,/answered_ids/);
 assert.match(js,/studyTodayQueueIds=selected/);
});
