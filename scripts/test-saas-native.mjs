// Only ephemeral integration DB. No production env/credentials are inherited.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
const require=createRequire(import.meta.url);
const modulePath=process.env.SAAS_TEST_PG_MODULE || require.resolve('embedded-postgres');
const {default:EmbeddedPostgres}=await import(pathToFileURL(modulePath).href);
const root=await mkdtemp(join(tmpdir(),'revisao-saas-pg-'));
const password=randomBytes(24).toString('hex');
const port=55432;
const pg=new EmbeddedPostgres({databaseDir:join(root,'db'),user:'postgres',password,port,
  persistent:false,authMethod:'scram-sha-256',autoRehydrateSymlinks:true,
  postgresFlags:['-h','127.0.0.1','-c','unix_socket_directories='],
  initdbFlags:['--locale=C','--encoding=UTF8']});
let started=false;
try{
  await pg.initialise();
  await pg.start();started=true;
  await pg.createDatabase('revisao_saas_ci');
  // No DATABASE_URL/PG credentials from the parent.
  const env={PATH:process.env.PATH,HOME:process.env.HOME,LANG:process.env.LANG,
    RUN_SAAS_PG:'1',RUN_SAAS_BROWSER:process.env.RUN_SAAS_BROWSER||'0',SAAS_BROWSER_MODULE:process.env.SAAS_BROWSER_MODULE||'',SAAS_BROWSER_EXECUTABLE:process.env.SAAS_BROWSER_EXECUTABLE||'',PGHOST:'127.0.0.1',PGPORT:String(port),PGDATABASE:'revisao_saas_ci',
    SAAS_BROWSER_EVIDENCE_DIR:process.env.SAAS_BROWSER_EVIDENCE_DIR||'',SAAS_BROWSER_EVIDENCE_PHASE:process.env.SAAS_BROWSER_EVIDENCE_PHASE||'',PG_ADMIN_USER:'postgres',PG_ADMIN_PASSWORD:password};
  const exit=await new Promise((resolve,reject)=>{
    const child=spawn(process.execPath,['--test','tests/saas-rls.integration.test.js'],{env,stdio:'inherit'});
    child.on('error',reject);child.on('exit',resolve);
  });
  if(exit!==0)process.exitCode=1;
}finally{
  if(started)await pg.stop();
  await rm(root,{recursive:true,force:true});
}
