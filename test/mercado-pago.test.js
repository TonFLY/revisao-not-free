'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const mp=require('../lib/mercado-pago');
const now=Date.now(),secret='webhook-test-secret-only',id='ABC123',topic='subscription_preapproval';
const config={token:'fake-api-token',mode:'test',collector:'11',application:'22',origin:'https://example.test',secret};
const sub={id:'1f3b36b3-37a0-4506-8faa-8b3baea6cf10',plan_name:'Plano de teste',provider_id:id,mode:'test',amount_cents:2990,created_at:new Date(now-10000)};
const providerSub={id,external_reference:sub.id,collector_id:11,application_id:22,status:'pending',
 auto_recurring:{frequency:1,frequency_type:'months',currency_id:'BRL',transaction_amount:'29.90'},
 last_modified:new Date(now).toISOString(),init_point:'https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id='+id};
function signed(ts=String(Math.floor(now/1000))){
 const requestId='req-0123',v=crypto.createHmac('sha256',secret).update('id:'+id.toLowerCase()+';request-id:'+requestId+';ts:'+ts+';').digest('hex');
 return {url:'/api/billing/webhook?data.id='+id+'&type='+topic,body:{type:topic,data:{id}},headers:{'x-request-id':requestId,'x-signature':'ts='+ts+',v1='+v}};
}
test('valid webhook signature in seconds and milliseconds; reject forged and replayed old timestamps',()=>{
 for(const ts of [String(Math.floor(now/1000)),String(now)])assert.equal(mp.signature(signed(ts),secret,now).id,id);
 assert.equal(mp.signature(signed(String(Math.floor((now-16*60000)/1000))),secret,now),null);
 assert.equal(mp.signature(signed(),'wrong-secret',now),null);
 const duplicate=signed();duplicate.url+='&data.id=other';assert.equal(mp.signature(duplicate,secret,now),null);
 const mismatch=signed();mismatch.body.data.id='other';assert.equal(mp.signature(mismatch,secret,now),null);
 const missing=signed();delete missing.headers['x-request-id'];assert.equal(mp.signature(missing,secret,now),null);
 const dupSig=signed();dupSig.headers['x-signature']+=',ts=1234567890';assert.equal(mp.signature(dupSig,secret,now),null);
});
test('checkout URL allowlist and exact subscription binding',()=>{
 assert.equal(mp.checkoutUrl(providerSub.init_point,id),providerSub.init_point);
 for(const u of ['https://www.mercadopago.com.br.evil.test/subscriptions/checkout?preapproval_id='+id,'http://www.mercadopago.com.br/subscriptions/checkout?preapproval_id='+id,
  'https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id=other','https://evil@www.mercadopago.com.br/subscriptions/checkout?preapproval_id='+id,
  providerSub.init_point+'&preapproval_id=other'])assert.throws(()=>mp.checkoutUrl(u,id),/invalid/);
});
test('preapproval verification rejects wrong scope, seller, application, money, interval and trial',()=>{
 assert.equal(mp.verifySubscription(sub,providerSub,config).status,'pending');
 for(const change of [{external_reference:'wrong'},{collector_id:99},{application_id:99},{preapproval_plan_id:'foreign'},
  {auto_recurring:{...providerSub.auto_recurring,transaction_amount:1}},{auto_recurring:{...providerSub.auto_recurring,currency_id:'USD'}},
  {auto_recurring:{...providerSub.auto_recurring,frequency:2}},{auto_recurring:{...providerSub.auto_recurring,free_trial:{frequency:1}}}])
  assert.throws(()=>mp.verifySubscription(sub,{...providerSub,...change},config),/verification failed/);
});
test('invoice requires matched approved payment, test/live isolation and exact amount; partial refund revokes',()=>{
 const invoice={id:123,type:'scheduled',preapproval_id:id,external_reference:sub.id,currency_id:'BRL',transaction_amount:29.9,
  debit_date:new Date(now-1000).toISOString(),last_modified:new Date(now).toISOString(),payment:{id:456,status:'approved'}};
 const payment={id:456,collector_id:11,live_mode:false,currency_id:'BRL',transaction_amount:29.9,transaction_amount_refunded:0,
  status:'approved',date_approved:new Date(now).toISOString(),date_last_updated:new Date(now).toISOString()};
 assert.equal(mp.verifyInvoice(sub,invoice,payment,config).status,'paid');
 assert.equal(mp.verifyInvoice(sub,invoice,{...payment,status:'authorized'},config).status,'unpaid');
 assert.equal(mp.verifyInvoice(sub,invoice,{...payment,status:'in_mediation'},config).status,'chargeback');
 assert.equal(mp.verifyInvoice(sub,invoice,{...payment,transaction_amount_refunded:.01},config).status,'refunded');
 for(const change of [{id:789},{collector_id:99},{live_mode:true},{transaction_amount:1},{currency_id:'USD'}])
  assert.throws(()=>mp.verifyInvoice(sub,invoice,{...payment,...change},config),/verification failed/);
 assert.throws(()=>mp.verifyInvoice(sub,{...invoice,external_reference:'other'},payment,config),/verification failed/);
 assert.throws(()=>mp.verifyInvoice(sub,invoice,{...payment,transaction_amount_refunded:undefined},config),/missing refunded amount/);
 assert.equal(mp.verifyInvoice(sub,{...invoice,payment:null},null,config).status,'unpaid');
});
test('only server price and email go to fixed hosted checkout API; no card data',async()=>{
 const mock=async(url,opts)=>{
   assert.equal(url,'https://api.mercadopago.com/preapproval');assert.equal(opts.method,'POST');
   assert.equal(opts.redirect,'error');assert.equal(opts.headers.Authorization,'Bearer '+config.token);
   const body=JSON.parse(opts.body);assert.equal(body.auto_recurring.transaction_amount,29.9);
   assert.equal(body.status,'pending');assert.equal(body.external_reference,sub.id);assert.equal(body.payer_email,'test@example.test');
   assert.equal(body.back_url,'https://example.test/?billing=return');assert.equal(body.card_token_id,undefined);
   return {ok:true,json:async()=>providerSub};
 };
 assert.equal((await mp.provider(config,mock).create(sub,'test@example.test')).id,id);
 assert.equal(mp.cents('29.90'),2990);assert.equal(mp.cents('29.901'),null);assert.equal(mp.cents(-1),null);
});
