'use strict';
const crypto=require('node:crypto');
const {config:googleConfig}=require('./google-oidc');
const API='https://api.mercadopago.com';
const TOPICS=new Set(['subscription_preapproval','subscription_authorized_payment','payment']);
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const resourceId=v=>{
  if(typeof v==='number'&&!Number.isSafeInteger(v))throw Error('invalid provider id');
  const s=String(v??'');if(!/^[a-zA-Z0-9_-]{1,128}$/.test(s))throw Error('invalid provider id');return s;
};
function cents(value){
  const s=String(value??'');
  if(!/^\d{1,9}(?:\.\d{1,2})?$/.test(s))return null;
  const [a,b='']=s.split('.');const n=Number(a)*100+Number(b.padEnd(2,'0'));
  return Number.isSafeInteger(n)?n:null;
}
function iso(v){
  if(typeof v!=='string'||!/^\d{4}-\d\d-\d\dT/.test(v)||!/(?:Z|[+-]\d\d:\d\d)$/.test(v))throw Error('invalid provider date');
  const n=Date.parse(v);if(!Number.isFinite(n))throw Error('invalid provider date');return new Date(n).toISOString();
}
function config(){
  if(process.env.MP_ENABLED!=='true')return null;
  const mode=process.env.MP_MODE,token=process.env.MP_ACCESS_TOKEN,secret=process.env.MP_WEBHOOK_SECRET;
  const collector=process.env.MP_COLLECTOR_ID,application=process.env.MP_APPLICATION_ID;
  const {origin,secure}=googleConfig();
  if(!['test','live'].includes(mode)||!token||!secret||secret.length<16||!/^\d+$/.test(collector||'')||!/^\d+$/.test(application||'')||!secure)
    throw Error('Configuração Mercado Pago incompleta (HTTPS, modo, vendedor e aplicação).');
  if(mode==='live'&&process.env.MP_LIVE_CONFIRMED!=='true')throw Error('Cobrança real exige MP_LIVE_CONFIRMED=true.');
  return {mode,token,secret,collector,application,origin};
}
function checkoutUrl(raw,id){
  const u=new URL(raw);
  if(u.protocol!=='https:'||u.port||u.username||u.password||u.hash||u.hostname!=='www.mercadopago.com.br'||
      u.pathname!=='/subscriptions/checkout'||u.searchParams.getAll('preapproval_id').length!==1||
      u.searchParams.get('preapproval_id')!==id)throw Error('invalid checkout URL');
  return u.href;
}
function signature(req,secret,now=Date.now()){
  const url=new URL(req.url,'http://localhost');
  const id=url.searchParams.get('data.id'),topic=url.searchParams.get('type');
  if(url.searchParams.getAll('data.id').length!==1||url.searchParams.getAll('type').length!==1||
    !id||!TOPICS.has(topic)||!req.body||req.body.type!==topic||String(req.body.data?.id??'')!==id)return null;
  try{resourceId(id);}catch{return null;}
  const requestId=req.headers?.['x-request-id'],raw=req.headers?.['x-signature'];
  if(typeof raw!=='string'||raw.length>500||typeof requestId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(requestId))return null;
  const fields=Object.create(null);
  for(const part of raw.split(',')){const m=part.trim().match(/^(ts|v1)=(\w+)$/);if(!m||fields[m[1]])return null;fields[m[1]]=m[2];}
  const ts=fields.ts,v=fields.v1;
  if(!/^\d{10}(?:\d{3})?$/.test(ts||'')||!(/^[0-9a-f]{64}$/i.test(v||'')))return null;
  const ms=Number(ts)*(ts.length===10?1000:1);
  if(Math.abs(now-ms)>15*60*1000)return null;
  const manifest='id:'+id.toLowerCase()+';request-id:'+requestId+';ts:'+ts+';';
  const expected=crypto.createHmac('sha256',secret).update(manifest).digest();
  if(!crypto.timingSafeEqual(expected,Buffer.from(v,'hex')))return null;
  return {topic,id,key:expected.toString('hex')};
}
function provider(settings,fetcher=fetch){
  async function http(method,path,body,key){
    if(!path.startsWith('/')||path.startsWith('//'))throw Error('invalid provider path');
    const headers={Authorization:'Bearer '+settings.token,Accept:'application/json'};
    if(body)headers['Content-Type']='application/json';
    if(key)headers['X-Idempotency-Key']=key;
    // Fixed origin, no redirects, no logging of credentials or provider payload.
    const r=await fetcher(API+path,{method,headers,body:body?JSON.stringify(body):undefined,redirect:'error',signal:AbortSignal.timeout(3500)});
    if(!r.ok){const e=Error('Mercado Pago indisponível');e.providerStatus=r.status;throw e;}
    return r.json();
  }
  return {
    create(s,email){return http('POST','/preapproval',{reason:s.plan_name.slice(0,200),external_reference:s.id,payer_email:email,
      auto_recurring:{frequency:1,frequency_type:'months',transaction_amount:s.amount_cents/100,currency_id:'BRL'},back_url:settings.origin+'/?billing=return',status:'pending'},s.id);},
    subscription(id){return http('GET','/preapproval/'+resourceId(id));},
    cancel(id){return http('PUT','/preapproval/'+resourceId(id),{status:'cancelled'});},
    find(ref){return http('GET','/preapproval/search?'+new URLSearchParams({external_reference:ref,limit:'10'}));},
    invoice(id){return http('GET','/authorized_payments/'+resourceId(id));},
    invoices(id,offset=0){return http('GET','/authorized_payments/search?'+new URLSearchParams({preapproval_id:resourceId(id),limit:'15',offset:String(offset)}));},
    invoiceForPayment(id){return http('GET','/authorized_payments/search?'+new URLSearchParams({payment_id:resourceId(id),limit:'15'}));},
    payment(id){return http('GET','/v1/payments/'+resourceId(id));}
  };
}
function verifySubscription(s,p,c){
  const id=resourceId(p.id),a=p.auto_recurring||{};
  if((s.provider_id&&s.provider_id!==id)||p.external_reference!==s.id||String(p.collector_id)!==c.collector||
    String(p.application_id)!==c.application||s.mode!==c.mode||p.preapproval_plan_id||a.currency_id!=='BRL'||
    cents(a.transaction_amount)!==s.amount_cents||a.frequency!==1||a.frequency_type!=='months'||
    (a.free_trial&&Number(a.free_trial.frequency)>0)||!['pending','authorized','paused','cancelled'].includes(p.status))
    throw Error('subscription verification failed');
  const updated=iso(p.last_modified);
  const url=p.status==='pending'?checkoutUrl(p.init_point,id):null;
  return {id,status:p.status,updated,url};
}
function verifyInvoice(s,invoice,payment,c){
  const invoiceId=resourceId(invoice.id);
  if(invoice.preapproval_id!==s.provider_id||invoice.external_reference!==s.id||invoice.currency_id!=='BRL'||
    cents(invoice.transaction_amount)!==s.amount_cents||invoice.type!=='scheduled')throw Error('invoice verification failed');
  const debit=iso(invoice.debit_date), updated=iso(invoice.last_modified);
  // An invoice must belong to this subscription's own period; allow modest clock skew.
  if(Date.parse(debit)<new Date(s.created_at).getTime()-86400000)throw Error('invoice date before reservation');
  const pid=invoice.payment?.id;
  if(!pid)return {invoiceId,paymentId:null,debit,approved:null,updated,status:'unpaid'};
  const paymentId=resourceId(pid);
  if(!payment||resourceId(payment.id)!==paymentId||String(payment.collector_id)!==c.collector||
    payment.live_mode!==(c.mode==='live')||payment.currency_id!=='BRL'||cents(payment.transaction_amount)!==s.amount_cents)
    throw Error('payment verification failed');
  const refund=cents(payment.transaction_amount_refunded);
  if(refund===null)throw Error('missing refunded amount');
  let status='unpaid',approved=null;
  if(payment.status==='charged_back'||payment.status==='in_mediation')status='chargeback';
  else if(payment.status==='refunded'||refund>0)status='refunded';
  else if(payment.status==='approved'&&invoice.payment.status==='approved'&&refund===0){
    approved=iso(payment.date_approved);
    if(Date.parse(approved)>Date.now()+300000||Date.parse(approved)<new Date(s.created_at).getTime()-86400000)throw Error('invalid approval date');
    status='paid';
  }
  const pUpdated=iso(payment.date_last_updated);
  return {invoiceId,paymentId,debit,approved,status,updated:Date.parse(pUpdated)>Date.parse(updated)?pUpdated:updated};
}
module.exports={config,provider,signature,verifySubscription,verifyInvoice,checkoutUrl,cents,resourceId,UUID};
