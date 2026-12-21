'use strict';
// Run only on the separate commercial DB; schedule with a single-instance cron/systemd job.
const db=require('../lib/db');
const {config}=require('../lib/mercado-pago');
const {createService}=require('../lib/billing-service');
(async()=>{
  if(process.env.REVISAO_SAAS_DB_CONFIRMED!=='true'||process.env.ALLOW_LEGACY_UID==='true')throw Error('Banco comercial separado obrigatório.');
  const cfg=config();if(!cfg)throw Error('Mercado Pago está desabilitado.');
  await db.assertBillingDatabase();
  const incompatible=await db.getBillingPool().query('SELECT 1 FROM billing_subscriptions WHERE mode<>$1 LIMIT 1',[cfg.mode]);
  if(incompatible.rowCount)throw Error('Não misture teste e produção.');
  const result=await createService(cfg).reconcile(20);
  console.log('Reconciliação Mercado Pago',result);if(result.failed)process.exitCode=1;
})().catch(e=>{console.error('[reconcile]',e.code||e.name);process.exitCode=1;}).finally(()=>db.closePool());
