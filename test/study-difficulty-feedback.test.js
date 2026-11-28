'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

test('feedback API keeps the recent list capped but returns every active question ID', async () => {
  const recent = Array.from({length:100}, (_,i)=>({id:i+1}));
  const ids = Array.from({length:125}, (_,i)=>({question_id:i+1}));
  const parameters = {};
  let statement = '';
  const request = {
    input(name, type, value) { parameters[name]=value; return this; },
    async query(sql) { statement=sql; return {recordset:recent,recordsets:[recent,ids]}; }
  };
  const context = {
    module:{exports:{}}, console,
    require(name) {
      assert.equal(name,'./db');
      return {sql:{NVarChar:()=>null},openAttemptsPool:async()=>({request:()=>request}),
        cleanUid:value=>value.toLowerCase(),cleanExam:value=>value.toUpperCase()};
    }
  };
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../lib/study-feedback-handler.js'),'utf8'),context);
  let response;
  await context.module.exports({method:'GET',query:{uid:'Wellington',exam:'dp-600'}},
    {setHeader(){},json(value){response=value;}});
  assert.equal(response.feedback.length,100);
  assert.equal(response.difficulty_question_ids.length,125);
  assert.equal(response.difficulty_question_ids[124],125);
  assert.deepEqual(parameters,{uid:'wellington',exam:'DP-600'});
  const idsQuery=statement.slice(statement.indexOf('SELECT DISTINCT question_id'));
  assert.match(idsQuery,/user_id=@uid AND exam=@exam/);
  assert.match(idsQuery,/is_resolved=0 AND difficulty_level=N'difficulty' AND question_id IS NOT NULL/);
  assert.doesNotMatch(idsQuery,/TOP\s*\(/i);
});
