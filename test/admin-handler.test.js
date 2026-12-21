'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validate}=require('../lib/admin-handler');
const id='a1000000-0000-4000-8000-000000000001';
test('admin RPC accepts only explicit actions and fields',()=>{
  assert.deepEqual(validate({action:'overview'}),{action:'overview',data:{}});
  assert.equal(validate({action:'overview',data:{admin:true}}),null);
  assert.equal(validate({action:'mark-paid',data:{id}}),null);
  assert.equal(validate({action:'users',data:{offset:-1}}),null);
  assert.equal(validate({action:'user',data:{id:'bad'}}),null);
  assert.equal(validate({action:'user',data:{id}}).data.id,id);
});
test('admin mutations require meaningful reason and typed values',()=>{
  const action='grant',data={user_id:id,scope:'global',reason:'Synthetic access',days:30};
  assert.deepEqual(validate({action,data}),{action,data});
  assert.equal(validate({action,data:{...data,reason:' '}}),null);
  assert.equal(validate({action,data:{...data,days:'30'}}),null);
  assert.equal(validate({action,data:{...data,payment_ref:'forged'}}),null);
  assert.equal(validate({action:'mat-publish',data:{id,revision:'1',attested:'true',reason:'Synthetic'}}),null);
  assert.equal(validate({action:'mat-save',data:{file_base64:'bad !',reason:'Synthetic'}}),null);
  assert.equal(validate({action:'mat-save',data:{file_base64:'A'.repeat(4194305),reason:'Synthetic'}}),null);
});
