'use strict';
const db=require('./db');
const mp=require('./mercado-pago');
const {resolveRequestUser}=require('./auth');
const {config:authConfig}=require('./google-oidc');
class BillingError extends Error{constructor(status,message){super(message);this.status=status;}}
const conflict=()=>new BillingError(409,'Existe uma assinatura ou período pago incompatível, ou o preço mudou. Confira seus acessos e atualize os planos.');
const safeId=id=>typeof id==='string'&&mp.UUID.test(id);
const publicSub=s=>({id:s.id,plan_name:s.plan_name,amount_cents:s.amount_cents,status:s.status});
function createService(settings,provider=mp.provider(settings),pool=db.getBillingPool()){
  async function tx(fn){
    const c=await pool.connect();
    try{
      await c.query('BEGIN');
      await c.query("SET LOCAL lock_timeout='8s'");
      const result=await fn(c);await c.query('COMMIT');return result;
    }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}finally{c.release();}
  }
  async function lock(c,id,user){
    const r=await c.query('SELECT * FROM billing_subscriptions WHERE id=$1 AND mode=$2'+(user?' AND user_id=$3':'')+' FOR UPDATE',
      user?[id,settings.mode,user]:[id,settings.mode]);
    return r.rows[0]||null;
  }
  async function storeSub(c,s,p){
    const v=mp.verifySubscription(s,p,settings);
    if(s.status==='cancelled'&&v.status!=='cancelled')throw Error('cancelled subscription cannot reopen');
    if(s.provider_updated_at&&new Date(v.updated)<new Date(s.provider_updated_at))throw Error('stale provider subscription');
    const r=await c.query(`UPDATE billing_subscriptions SET provider_id=$2,status=$3,provider_updated_at=$4,checkout_url=$5 WHERE id=$1 RETURNING *`,
      [s.id,v.id,v.status,v.updated,v.url]);
    return r.rows[0];
  }
  async function syncSub(c,s){
    let id=s.provider_id;
    if(!id){
      const search=await provider.find(s.id);
      if(!Array.isArray(search.results))throw Error('invalid subscription search');
      const matches=search.results.filter(p=>p.external_reference===s.id);
      if(matches.length===0)return s; // ambiguous create outcome: never issue a second POST automatically
      if(matches.length!==1)throw Error('duplicate provider subscription; review required');
      id=mp.resourceId(matches[0].id);
    }
    return storeSub(c,s,await provider.subscription(id));
  }
  async function applyInvoice(c,s,invoiceId){
    const invoice=await provider.invoice(invoiceId);
    if(mp.resourceId(invoice.id)!==String(invoiceId))throw Error('invoice identifier mismatch');
    const pid=invoice.payment?.id;
    const payment=pid?await provider.payment(mp.resourceId(pid)):null;
    const v=mp.verifyInvoice(s,invoice,payment,settings);
    const prev=(await c.query('SELECT * FROM billing_subscription_charges WHERE invoice_id=$1 FOR UPDATE',[v.invoiceId])).rows[0];
    if(prev&&prev.subscription_id!==s.id)throw Error('invoice belongs to different subscription');
    if(prev&&new Date(v.updated)<new Date(prev.provider_updated_at))return;
    // A delayed "scheduled" response must not undo or overwrite a confirmed payment.
    if(prev?.payment_id&&!v.paymentId)throw Error('missing payment on existing invoice');
    await c.query(`INSERT INTO billing_subscription_charges(invoice_id,subscription_id,payment_id,debit_at,approved_at,amount_cents,currency,status,provider_updated_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
      ON CONFLICT(invoice_id) DO UPDATE SET payment_id=excluded.payment_id,debit_at=excluded.debit_at,approved_at=excluded.approved_at,
      status=excluded.status,provider_updated_at=excluded.provider_updated_at
      WHERE billing_subscription_charges.subscription_id=excluded.subscription_id`,
      [v.invoiceId,s.id,v.paymentId,v.debit,v.approved,s.amount_cents,'BRL',v.status,v.updated]);
    await c.query('SELECT public.billing_sync_grant($1)',[v.invoiceId]);
  }
  async function checkout(user,code,amount){
    if(typeof code!=='string'||!/^[a-z0-9_-]{1,80}$/.test(code)||!Number.isSafeInteger(amount)||amount<=0)throw new BillingError(400,'Plano inválido.');
    let reserve;
    try{reserve=(await pool.query('SELECT * FROM public.billing_reserve($1,$2,$3,$4)',[user,code,amount,settings.mode])).rows[0];}
    catch(e){if(['22023','23505'].includes(e.code))throw conflict();if(e.code==='28000')throw new BillingError(409,'Conta sem e-mail de assinatura.');throw e;}
    const id=reserve.subscription_id;
    if(!reserve.created){
      const s=(await pool.query('SELECT * FROM billing_subscriptions WHERE id=$1 AND user_id=$2',[id,user])).rows[0];
      return {...publicSub(s),checkout_url:s.status==='pending'&&s.checkout_url?mp.checkoutUrl(s.checkout_url,s.provider_id):null};
    }
    try{
      // Local reservation was committed before POST. If outcome is unknown, do not retry or create another subscription.
      const s=(await pool.query('SELECT * FROM billing_subscriptions WHERE id=$1',[id])).rows[0];
      const created=await provider.create(s,reserve.payer_email);
      const latest=await tx(async c=>{
        const row=await lock(c,id,user);
        // A webhook may have already attached the subscription.
        if(row.provider_id){
          if(row.provider_id!==mp.resourceId(created.id))throw Error('duplicate remote subscription');
          return row;
        }
        return storeSub(c,row,created);
      });
      return {...publicSub(latest),checkout_url:latest.status==='pending'?latest.checkout_url:null};
    }catch(e){
      await pool.query("UPDATE billing_subscriptions SET status='unknown' WHERE id=$1 AND status='creating' AND provider_id IS NULL",[id]);
      console.warn('[billing-create]',e.code||e.providerStatus||e.name);
      throw new BillingError(503,'Não foi possível confirmar a criação. Atualize o status antes de tentar novamente.');
    }
  }
  async function sync(id,user=null,{cancel=false,charges=true,throttle=false}={}){
    if(!safeId(id))throw new BillingError(400,'Assinatura inválida.');
    // User-initiated network actions are rate limited in the DB, including across instances.
    if(throttle){
      const q=await pool.query(`UPDATE billing_subscriptions SET last_user_sync_at=now()
        WHERE id=$1 AND user_id=$2 AND mode=$3 AND (last_user_sync_at IS NULL OR last_user_sync_at<now()-interval '10 seconds') RETURNING id`,[id,user,settings.mode]);
      if(!q.rowCount){
        const exists=await pool.query('SELECT id FROM billing_subscriptions WHERE id=$1 AND user_id=$2 AND mode=$3',[id,user,settings.mode]);
        throw exists.rowCount?new BillingError(429,'Aguarde 10 segundos antes de atualizar.'):new BillingError(404,'Assinatura não encontrada.');
      }
    }
    const sub=await tx(async c=>{
      let s=await lock(c,id,user);
      if(!s)throw new BillingError(404,'Assinatura não encontrada.');
      s=await syncSub(c,s);
      if(cancel){
        if(!s.provider_id)throw new BillingError(409,'Criação ainda não confirmada. Atualize o status ou procure suporte.');
        if(s.status!=='cancelled'){
          await provider.cancel(s.provider_id);
          s=await syncSub(c,s);
          if(s.status!=='cancelled')throw new BillingError(503,'Cancelamento ainda não confirmado. Atualize o status.');
        }
      }
      return s;
    });
    // Separate bounded transactions per invoice; never roll back a confirmed cancellation due to a later invoice check.
    if(charges&&sub.provider_id){
      let offset=0;
      for(let page=0;page<(user?1:12);page++){
        const search=await provider.invoices(sub.provider_id,offset);
        if(!Array.isArray(search.results)||search.results.length>15)throw Error('invalid invoice search');
        for(const inv of search.results){
          if(inv.preapproval_id!==sub.provider_id)throw Error('invoice search mismatch');
          await tx(async c=>{const row=await lock(c,id,user);if(!row)throw Error('missing subscription');await applyInvoice(c,row,mp.resourceId(inv.id));});
        }
        offset+=search.results.length;
        if(search.results.length<15||offset>=Number(search.paging?.total??Infinity))break;
        if(!user&&page===11)throw Error('invoice pagination limit exceeded');
      }
    }
    if(!user)await pool.query('UPDATE billing_subscriptions SET last_checked_at=now() WHERE id=$1',[id]);
    return {...publicSub(sub),checkout_url:sub.status==='pending'?mp.checkoutUrl(sub.checkout_url,sub.provider_id):null};
  }
  async function subFromProvider(id){
    const p=await provider.subscription(id);
    if(mp.resourceId(p.id)!==String(id))throw Error('subscription identifier mismatch');
    if(!safeId(p.external_reference))return null;
    return tx(async c=>{
      const s=await lock(c,p.external_reference);
      if(!s)return null;
      // Fetch inside the row lock to prevent stale events overwriting more recent provider state.
      return storeSub(c,s,await provider.subscription(id));
    });
  }
  async function invoiceEvent(id){
    const inv=await provider.invoice(id);
    if(mp.resourceId(inv.id)!==String(id))throw Error('invoice identifier mismatch');
    const s=await subFromProvider(mp.resourceId(inv.preapproval_id));if(!s)return;
    await tx(async c=>{const row=await lock(c,s.id);if(!row)throw Error('missing subscription');await applyInvoice(c,row,id);});
  }
  async function webhook(event){
    if((await pool.query('SELECT 1 FROM billing_webhook_receipts WHERE signature_hash=$1',[event.key])).rowCount)return;
    if(event.topic==='subscription_preapproval')await subFromProvider(event.id);
    else if(event.topic==='subscription_authorized_payment')await invoiceEvent(event.id);
    else if(event.topic==='payment'){
      // Do not use a bare payment or external_reference to grant access. Find the matching scheduled invoice.
      const mapped=(await pool.query('SELECT invoice_id FROM billing_subscription_charges WHERE payment_id=$1',[event.id])).rows;
      const ids=new Set(mapped.map(i=>i.invoice_id));
      const search=await provider.invoiceForPayment(event.id);
      if(!Array.isArray(search.results)||search.results.length>15)throw Error('invalid payment invoice search');
      for(const inv of search.results)if(String(inv.payment?.id)===event.id)ids.add(mp.resourceId(inv.id));
      if(ids.size>1)throw Error('payment linked to multiple invoices');
      for(const id of ids)await invoiceEvent(id);
    }
    await pool.query('INSERT INTO billing_webhook_receipts(signature_hash,topic,resource_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING',[event.key,event.topic,event.id]);
  }
  async function reconcile(limit=20){
    const items=(await pool.query(`SELECT id FROM billing_subscriptions WHERE mode=$1
      ORDER BY last_checked_at NULLS FIRST,created_at LIMIT $2`,[settings.mode,limit])).rows;
    let ok=0,failed=0;
    for(const item of items){
      try{await sync(item.id);ok++;}
      catch(e){failed++;console.warn('[billing-reconcile]',e.code||e.providerStatus||e.name);
        await pool.query('UPDATE billing_subscriptions SET last_checked_at=now() WHERE id=$1',[item.id]);}
    }
    return {ok,failed};
  }
  return {checkout,sync,webhook,reconcile};
}
async function catalog(user,settings){
  return db.withUserContext(user,async c=>{
    const plans=(await c.query(`SELECT p.code,p.name,p.price_cents,p.kind,c.code AS certification
      FROM billing_plans p LEFT JOIN certifications c ON c.id=p.certification_id
      WHERE p.is_active AND p.recurring_monthly AND (p.certification_id IS NULL OR c.status='active')
      ORDER BY p.kind,p.price_cents,p.code`)).rows;
    const subscriptions=(await c.query(`SELECT s.id,s.plan_name,s.amount_cents,s.status,s.mode,c.code AS certification,s.created_at,s.last_checked_at,
      (SELECT max(g.ends_at) FROM billing_subscription_charges ch JOIN user_certifications g ON g.payment_ref='mp-sub:'||ch.invoice_id
       WHERE ch.subscription_id=s.id AND g.revoked_at IS NULL AND g.starts_at<=now() AND g.ends_at>now()) AS paid_until,
      coalesce((SELECT jsonb_agg(to_jsonb(recent) ORDER BY recent.debit_at DESC) FROM
        (SELECT ch.debit_at,ch.approved_at,ch.amount_cents,ch.status FROM billing_subscription_charges ch
         WHERE ch.subscription_id=s.id ORDER BY ch.debit_at DESC LIMIT 12) recent),'[]'::jsonb) AS payments
      FROM billing_subscriptions s LEFT JOIN certifications c ON c.id=s.certification_id
      WHERE s.user_id=app_user_id() ORDER BY s.created_at DESC LIMIT 100`)).rows;
    return {enabled:Boolean(settings),mode:settings?.mode||null,plans:settings?plans:[],subscriptions};
  });
}
function createHandler({settings=mp.config,service=c=>createService(c)}={}){
  return async function handler(req,res){
    res.setHeader('Cache-Control','private,no-store');
    const webhook=req.query?.action==='webhook';
    try{
      if(webhook){
        if(req.method!=='POST')return res.status(405).json({error:'Use POST.'});
        const cfg=settings();if(!cfg)return res.status(503).json({error:'Cobrança indisponível.'});
        const event=mp.signature(req,cfg.secret);
        if(!event)return res.status(401).json({error:'Notificação inválida.'});
        await service(cfg).webhook(event);return res.status(200).json({ok:true});
      }
      const user=await resolveRequestUser(req);if(!user)return res.status(401).json({error:'Autenticação obrigatória.'});
      if(req.method==='GET'&&req.query?.action==='catalog')return res.status(200).json(await catalog(user.id,settings()));
      if(req.method!=='POST')return res.status(405).json({error:'Método não permitido.'});
      if(req.headers?.origin!==authConfig().origin)return res.status(403).json({error:'Origem não permitida.'});
      const cfg=settings();if(!cfg)return res.status(503).json({error:'Assinaturas ainda indisponíveis.'});
      const svc=service(cfg),b=req.body||{};
      if(req.query.action==='checkout')return res.status(200).json(await svc.checkout(user.id,b.plan,b.expected_price_cents));
      if(req.query.action==='refresh'||req.query.action==='cancel')return res.status(200).json(await svc.sync(b.id,user.id,{cancel:req.query.action==='cancel',charges:req.query.action!=='cancel',throttle:true}));
      return res.status(404).json({error:'Ação inválida.'});
    }catch(e){
      if(e instanceof BillingError)return res.status(e.status).json({error:e.message});
      console.warn('[billing]',e.code||e.providerStatus||e.name);
      return res.status(503).json({error:'Não foi possível confirmar o estado da assinatura. Tente novamente.'});
    }
  };
}
module.exports={createService,createHandler,handler:createHandler(),catalog,BillingError};
