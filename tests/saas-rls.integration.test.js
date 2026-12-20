'use strict';
// Native PostgreSQL 17 in CI; optional PGlite (embedded PostgreSQL) for isolated local checks.
// Never uses the personal database. Native requires an explicitly named disposable DB.
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const embedded=process.env.RUN_SAAS_PGLITE==='1';
const native=process.env.RUN_SAAS_PG==='1';
const result=r=>({rows:r.rows||[],rowCount:r.rows?.length || r.affectedRows || r.rowCount || 0});
test('commercial RLS, entitlement and HTTP handler integration', {skip:!embedded&&!native}, async t=>{
  let admin,close,asOwner,appQuery;
  Object.assign(process.env,{APP_ORIGIN:'https://saas.example.test',GOOGLE_CLIENT_ID:'test-client.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET:'test-secret-not-live',AUTH_PGPASSWORD:'ci-only-auth-role'});
  if(embedded){
    const {PGlite}=require('@electric-sql/pglite');
    const pg=await PGlite.create();
    admin={query:async(sql,params)=> {
      if(params===undefined && sql.includes(';')) {
        const r=await pg.exec(sql); return result(r.at(-1)||{});
      }
      return result(await pg.query(sql,params||[]));
    }};
    await admin.query('CREATE ROLE revisao_app NOLOGIN NOBYPASSRLS');
    await admin.query('CREATE ROLE revisao_auth NOLOGIN NOBYPASSRLS');
    asOwner=async fn=>{await admin.query('RESET ROLE');try{return await fn()}finally{await admin.query('SET ROLE revisao_app')}};
    // Adapter only in this test process; actual queries go through the embedded PostgreSQL engine.
    const pgModule=require('pg');
    pgModule.Pool=class {
      constructor(config){this.auth=config.user==='revisao_auth'||config.connectionString?.includes('revisao_auth')}
      on(){}
      async query(sql,p){
        if(!this.auth)return admin.query(sql,p);
        await admin.query('SET ROLE revisao_auth');
        try{return await admin.query(sql,p)}finally{await admin.query('SET ROLE revisao_app')}
      }
      async connect(){return {query:this.query.bind(this),release(){}}} async end(){}
    };
    close=()=>pg.close();
    appQuery=admin.query;
  } else {
    assert.match(process.env.PGDATABASE||'',/^revisao_saas_ci(?:_[a-z0-9]+)?$/,'Use a disposable commercial test database');
    const {Client}=require('pg');
    const owner=new Client({host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),
      database:process.env.PGDATABASE,user:process.env.PG_ADMIN_USER||'postgres',password:process.env.PG_ADMIN_PASSWORD});
    await owner.connect();
    admin=owner;
    await admin.query(`DO $$ BEGIN
      IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='revisao_app') THEN
        CREATE ROLE revisao_app LOGIN NOBYPASSRLS PASSWORD 'ci-only-local-role';
      END IF;
      IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='revisao_auth') THEN
        CREATE ROLE revisao_auth LOGIN NOBYPASSRLS PASSWORD 'ci-only-auth-role';
      END IF;
    END $$`);
    process.env.PGUSER='revisao_app';process.env.PGPASSWORD='ci-only-local-role';process.env.PGPOOL_MAX='1';
    delete process.env.DATABASE_URL;
    asOwner=fn=>fn();
    close=()=>owner.end();
    appQuery=(sql,p)=>require('../lib/db').getPool().query(sql,p);
  }
  try {
    for(const name of fs.readdirSync(path.join(__dirname,'../db/migrations')).sort()) {
      await admin.query(fs.readFileSync(path.join(__dirname,'../db/migrations',name),'utf8'));
    }
    const certs=(await admin.query("SELECT id,code FROM certifications WHERE code IN ('DP-300','DP-700')")).rows;
    const c=Object.fromEntries(certs.map(r=>[r.code,Number(r.id)]));
    // fixtures only; approved synthetic material.
    const a=(await admin.query("INSERT INTO users(handle,display_name) VALUES ('saas_a','A') RETURNING id")).rows[0].id;
    const b=(await admin.query("INSERT INTO users(handle,display_name) VALUES ('saas_b','B') RETURNING id")).rows[0].id;
    const no=(await admin.query("INSERT INTO users(handle,display_name) VALUES ('saas_none','None') RETURNING id")).rows[0].id;
    const future=(await admin.query("INSERT INTO users(handle,display_name) VALUES ('saas_future','Future') RETURNING id")).rows[0].id;
    const expired=(await admin.query("INSERT INTO users(handle,display_name) VALUES ('saas_expired','Expired') RETURNING id")).rows[0].id;
    const revoked=(await admin.query("INSERT INTO users(handle,display_name) VALUES ('saas_revoked','Revoked') RETURNING id")).rows[0].id;
    const suspended=(await admin.query("INSERT INTO users(handle,display_name,status) VALUES ('saas_suspended','Suspended','suspended') RETURNING id")).rows[0].id;
    await admin.query("INSERT INTO user_roles(user_id,role_id) SELECT id,(SELECT id FROM roles WHERE code='student') FROM users WHERE handle LIKE 'saas_%'");
    await admin.query("INSERT INTO user_certifications(user_id,certification_id,source) VALUES ($1,$3,'manual'),($2,NULL,'subscription'),($4,$3,'legacy'),($5,$3,'manual')",[a,b,c['DP-300'],no,suspended]);
    await admin.query("INSERT INTO user_certifications(user_id,certification_id,source,starts_at,ends_at) VALUES ($1,$3,'manual',now()+interval '1 day',now()+interval '2 days'),($2,$3,'manual',now()-interval '2 days',now()-interval '1 day')",[future,expired,c['DP-300']]);
    await admin.query("INSERT INTO user_certifications(user_id,certification_id,source,revoked_at) VALUES ($1,$2,'manual',now())",[revoked,c['DP-300']]);
    async function question(cert,license='authorized'){
      const q=(await admin.query("INSERT INTO questions(status,origin,license_status) VALUES('published','editorial',$1) RETURNING id",[license])).rows[0].id;
      const v=(await admin.query("INSERT INTO question_versions(question_id,version_no,fingerprint,question_type,stem,answer_key) VALUES($1,1,repeat('a',64),'single_choice','Synthetic question','[\"B\"]') RETURNING id",[q])).rows[0].id;
      await admin.query('UPDATE questions SET current_version_id=$1 WHERE id=$2',[v,q]);
      await admin.query("INSERT INTO question_options(version_id,option_key,position,body) VALUES($1,'A',0,'A'),($1,'B',1,'B')",[v]);
      await admin.query('INSERT INTO question_certifications(question_id,certification_id) VALUES($1,$2)',[q,cert]);
      return {q:Number(q),v:Number(v)};
    }
    const q300=await question(c['DP-300']);const q700=await question(c['DP-700']);const blocked=await question(c['DP-300'],'restricted');
    await admin.query("INSERT INTO study_notes(user_id,note_text) VALUES($1,'A private'),($2,'B private')",[a,b]);
    await admin.query("INSERT INTO flashcards(user_id,certification_id,front,back) VALUES($1,$3,'A','A'),($2,$3,'B','B')",[a,b,c['DP-300']]);
    const fc=Number((await admin.query('SELECT id FROM flashcards WHERE user_id=$1',[b])).rows[0].id);
    const ownSession=(await admin.query("INSERT INTO exam_sessions(user_id,certification_id,mode,status,question_count,started_at) VALUES($1,$2,'real','in_progress',1,now()) RETURNING id",[a,c['DP-300']])).rows[0].id;
    await admin.query('INSERT INTO exam_session_questions(session_id,position,question_id,question_version_id) VALUES($1,1,$2,$3)',[ownSession,q300.q,q300.v]);
    // No extra personal data: course mappings use synthetic IDs.
    await admin.query("INSERT INTO courses.courses(course_id,title,folder_id,access_notice) VALUES('c1','Synthetic','x','x'),('c2','Synthetic2','y','y')");
    await admin.query("INSERT INTO courses.tracks(course_id,track_number,title) VALUES('c1',1,'Track'),('c2',1,'Track')");
    await admin.query("INSERT INTO courses.modules(module_id,course_id,track_number,module_number,title,folder_id) VALUES('m1','c1',1,1,'Module','x'),('m2','c2',1,1,'Module','y')");
    await admin.query("INSERT INTO courses.course_certifications VALUES('c1',$1),('c2',$2)",[c['DP-300'],c['DP-700']]);
    await admin.query("INSERT INTO user_identities(provider,subject,user_id) VALUES('google','synthetic-a',$1),('google','synthetic-b',$2)",[a,b]);
    if(embedded)await admin.query('SET ROLE revisao_app');
    const db=require('../lib/db');const auth=require('../lib/auth');
    const req=(method,body={},query={},token)=>({method,body,query,headers:token?{cookie:'__Host-revisao_sid='+token}:{}});
    async function call(handler,request){const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v},status(s){this.statusCode=s;return this},json(v){this.body=v;return this},end(v){this.body=v;return this}};await handler(request,res);return res;}
    const questions=require('../api/questions'),detail=require('../api/questions/[id]'),attempts=require('../api/attempts'),flash=require('../api/flashcards'),courses=require('../api/courses'),labs=require('../api/labs'),plan=require('../api/study-plan'),materials=require('../api/study-material'),exam=require('../lib/exam/session');
    const asset=require('../api/questions/certiace');
    const tokenA=await auth.issueGoogleSession({subject:'synthetic-a',email:'a@example.test',name:'A'},{});
    const tokenB=await auth.issueGoogleSession({subject:'synthetic-b',email:'b@example.test',name:'B'},{});
    const has=(uid,cert)=>db.withUserContext(Number(uid),client=>db.hasCertificationAccess(client,Number(uid),cert));
    await t.test('default deny, invalid context, role without bypass',async()=>{
      await db.assertCommercialDatabase();
      assert.equal((await appQuery('SELECT * FROM study_notes')).rows.length,0);
      assert.equal((await appQuery('SELECT * FROM questions')).rows.length,0);
      assert.equal((await appQuery('SELECT * FROM question_versions')).rows.length,0);
      assert.equal((await appQuery('SELECT * FROM v_question_performance')).rows.length,0);
      await db.withTransaction(async client=>{await client.query("SELECT set_config('app.user_id','invalid',true)");assert.equal((await client.query('SELECT app_user_id() AS uid')).rows[0].uid,null);});
    });
    await t.test('individual/global/future/expired/revoked/legacy/suspended',async()=>{
      assert.equal(await has(a,c['DP-300']),true);assert.equal(await has(a,c['DP-700']),false);
      assert.equal(await has(b,c['DP-300']),true);assert.equal(await has(b,c['DP-700']),true);
      for(const id of [no,future,expired,revoked,suspended])assert.equal(await has(id,c['DP-300']),false);
    });
    await t.test('RLS read/write, parent ownership, pool context restoration and no privilege escalation',async()=>{
      await db.withUserContext(Number(a),async client=>{
        assert.deepEqual((await client.query('SELECT note_text FROM study_notes')).rows.map(r=>r.note_text),['A private']);
        assert.equal((await client.query('SELECT * FROM flashcards WHERE user_id=$1',[b])).rows.length,0);
        assert.deepEqual((await client.query('SELECT id FROM questions ORDER BY id')).rows.map(r=>Number(r.id)),[q300.q]);
        assert.deepEqual((await client.query('SELECT id FROM question_versions ORDER BY id')).rows.map(r=>Number(r.id)),[q300.v]);
      });
      await assert.rejects(db.withUserContext(Number(a),client=>client.query("INSERT INTO flashcard_progress(user_id,flashcard_id) VALUES($1,$2)",[a,fc])),/row-level security/i);
      await assert.rejects(db.withUserContext(Number(a),client=>client.query("INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE code='admin'",[a])),/permission denied/i);
      await assert.rejects(db.withUserContext(Number(a),client=>client.query("INSERT INTO user_certifications(user_id,source) VALUES($1,'manual')",[a])),/permission denied/i);
      assert.deepEqual(await db.withUserContext(Number(b),async client=>(await client.query('SELECT note_text FROM study_notes')).rows.map(r=>r.note_text)),['B private']);
      assert.equal((await appQuery('SELECT * FROM study_notes')).rows.length,0);
      const registeredToken=await auth.issueGoogleSession({subject:'synthetic-new',email:'student-new@example.test',name:'New user'},{});
      const registered=await auth.resolveRequestUser(req('GET',{}, {},registeredToken));
      assert.deepEqual(registered.roles,['student']);
      assert.equal(await has(registered.id,c['DP-300']),false);
    });
    await t.test('HTTP session mandatory, no uid legacy, status forgery and cert substitution',async()=>{
      process.env.ALLOW_LEGACY_UID='true';
      assert.equal((await call(questions,req('GET',{}, {uid:'saas_b',exam:'DP-700'}))).statusCode,401);
      const forbidden=await call(questions,req('GET',{}, {uid:'saas_b',exam:'DP-700'},tokenA));assert.equal(forbidden.statusCode,403);
      assert.equal((await call(detail,req('PUT',{status:'acertei'},{id:q700.q,exam:'DP-300'},tokenA))).statusCode,404);
      assert.equal((await call(detail,req('PUT',{status:'acertei'},{id:q300.q,exam:'DP-300'},tokenA))).statusCode,200);
      const r=await call(detail,req('GET',{}, {id:q300.q,exam:'DP-300',include_answers:'true'},tokenA));
      assert.equal(r.statusCode,200);assert.ok(!Object.hasOwn(r.body,'correct'));
      assert.equal((await call(detail,req('GET',{}, {id:blocked.q,exam:'DP-300'},tokenA))).statusCode,404);
      assert.equal((await call(attempts,req('POST',{question_id:q300.q,answer:{selected:'B'}},{exam:'DP-300'},tokenA))).statusCode,409);
      // B can study the same question; A's live test does not affect B.
      assert.equal((await call(attempts,req('POST',{question_id:q300.q,answer:{selected:'B'}},{exam:'DP-300'},tokenB))).statusCode,200);
      const answered=await call(detail,req('GET',{}, {id:q300.q,exam:'DP-300',include_answers:'true'},tokenB));assert.equal(answered.body.correct,'B');
    });
    await t.test('paywall flashcards, labs, course mapping, legacy integrations, session ownership',async()=>{
      assert.equal((await call(labs,req('GET',{}, {exam:'DP-700'},tokenA))).statusCode,403);
      assert.equal((await call(flash,req('POST',{action:'generate'},{exam:'DP-700'},tokenA))).statusCode,403);
      assert.equal((await call(flash,req('POST',{action:'grade',id:fc,grade:2},{exam:'DP-300'},tokenA))).statusCode,404);
      const item=id=>({id,done:true,fav:false,notes:''});
      assert.equal((await call(courses,req('POST',{items:[item('m1'),item('m2')]},{},tokenA))).statusCode,403);
      assert.equal((await call(courses,req('POST',{items:[item('m1')]},{},tokenA))).statusCode,200);
      assert.equal((await call(exam,req('GET',{}, {session_id:ownSession},tokenB))).statusCode,404);
      assert.equal((await call(materials,req('GET',{}, {uid:'saas_b'}))).statusCode,401);
      assert.equal((await call(materials,req('GET',{}, {uid:'saas_b'},tokenA))).statusCode,404);
      assert.equal((await call(asset,req('GET',{}, {asset:'a'.repeat(64)}))).statusCode,401);
      assert.equal((await call(asset,req('GET',{}, {asset:'a'.repeat(64)},tokenA))).statusCode,404);
      for(const mode of ['study-chat','oauth','mcp','mcp-public'])assert.equal((await call(plan,req('POST',{}, {mode},tokenA))).statusCode,404);
    });
    await t.test('Google flow: PKCE, browser binding, one-time state, account isolation, cookie rotation and logout',async()=>{
      const o=require('../lib/google-oidc');
      const origin=process.env.APP_ORIGIN;
      const startReq=()=>({method:'POST',headers:{origin},query:{action:'google-start'}});
      let exchanges=0;
      const fake=auth.createAuthHandler({exchange:async(config,code,verifier,nonce)=>{
        exchanges++;
        assert.equal(o.challenge(verifier),expectedChallenge);
        assert.equal(nonce,expectedNonce);
        if(code==='bad')throw Error('invalid token');
        return {subject:'federated-unique',email:'federated@example.test',name:'Federated Student'};
      }});
      let expectedChallenge,expectedNonce;
      const start=async()=>{
        const r=await call(fake,startReq());assert.equal(r.statusCode,200);
        const url=new URL(r.body.url);
        assert.equal(url.origin,'https://accounts.google.com');assert.equal(url.searchParams.get('code_challenge_method'),'S256');
        assert.equal(url.searchParams.get('redirect_uri'),origin+'/api/auth/google/callback');
        expectedChallenge=url.searchParams.get('code_challenge');expectedNonce=url.searchParams.get('nonce');
        assert.match(r.headers['Set-Cookie'],/HttpOnly; SameSite=Lax; Max-Age=600; Secure/);
        return {state:url.searchParams.get('state'),cookie:r.headers['Set-Cookie'].split(';')[0]};
      };
      const callback=(flow,browser=flow.cookie,code='valid',session='')=>call(fake,{method:'GET',headers:{cookie:browser+(session?'; '+session:'')},query:{action:'google-callback',state:flow.state,code}});
      assert.equal((await call(fake,{...startReq(),headers:{origin:'https://evil.example'}})).statusCode,403);
      assert.equal((await call(fake,{...startReq(),headers:{}})).statusCode,403);
      const f=await start();
      assert.equal((await callback(f,'__Host-revisao_oauth='+o.random())).headers.Location,'/?login=invalid');
      assert.equal(exchanges,0);
      const success=await callback(f);assert.equal(success.statusCode,303);assert.equal(success.headers.Location,'/');
      const session=success.headers['Set-Cookie'][1];assert.match(session,/^__Host-revisao_sid=.+; Path=\/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure$/);
      const old=session.split(';')[0];
      const me=await call(fake,{method:'GET',query:{action:'me'},headers:{cookie:old}});
      assert.equal(me.statusCode,200);assert.deepEqual(me.body.user.roles,['student']);assert.ok(!('token' in me.body));assert.ok(!('id' in me.body.user));
      assert.equal((await callback(f)).headers.Location,'/?login=invalid');assert.equal(exchanges,1);
      const f2=await start();const second=await callback(f2,f2.cookie,'valid',old);
      const fresh=second.headers['Set-Cookie'][1].split(';')[0];assert.notEqual(fresh,old);
      assert.equal((await call(fake,{method:'GET',query:{action:'me'},headers:{cookie:old}})).statusCode,401);
      const current=await call(fake,{method:'GET',query:{action:'me'},headers:{cookie:fresh}});
      assert.equal(current.body.user.public_id,me.body.user.public_id);
      const raw=fresh.split('=')[1];
      assert.equal((await call(fake,{method:'GET',query:{action:'me'},headers:{authorization:'Bearer '+raw}})).statusCode,401);
      assert.equal((await call(fake,{method:'POST',query:{action:'logout'},headers:{cookie:fresh}})).statusCode,403);
      assert.equal((await call(fake,{method:'POST',query:{action:'logout'},headers:{cookie:fresh,origin}})).statusCode,200);
      assert.equal((await call(fake,{method:'GET',query:{action:'me'},headers:{cookie:fresh}})).statusCode,401);
      const invalid=await start();assert.equal((await callback(invalid,invalid.cookie,'bad')).headers.Location,'/?login=failed');
      assert.equal((await callback(invalid)).headers.Location,'/?login=invalid');
      const expired=await start();await asOwner(()=>admin.query("UPDATE auth_oauth_states SET expires_at=now()-interval '1 second' WHERE state_hash=$1",[o.hash(expired.state)]));
      assert.equal((await callback(expired)).headers.Location,'/?login=invalid');
      await assert.rejects(appQuery('SELECT * FROM user_sessions'),/permission denied/i);
      await assert.rejects(appQuery('SELECT * FROM user_identities'),/permission denied/i);
      await assert.rejects(appQuery('SELECT * FROM auth_oauth_states'),/permission denied/i);
      await assert.rejects(appQuery('SELECT public.auth_login_google($1,$2,$3,$4,$5,$6)',['x','x@example.test','X',o.hash(o.random()),'',null]),/permission denied/i);
      await assert.rejects(db.getAuthPool().query('SELECT * FROM question_versions'),/permission denied/i);
      const clash=await asOwner(()=>admin.query("INSERT INTO users(handle,display_name,email) VALUES('existing_admin','Admin','collision@example.test') RETURNING id"));
      await asOwner(()=>admin.query("INSERT INTO user_roles(user_id,role_id) SELECT $1,id FROM roles WHERE code='admin'",[clash.rows[0].id]));
      await assert.rejects(auth.issueGoogleSession({subject:'other-google-id',email:'collision@example.test',name:'Impostor'},{}),/unique|duplicate/i);
      const active=await auth.issueGoogleSession({subject:'federated-unique',email:'new@example.test',name:'A'},{}); // same sub, not same email
      assert.equal((await auth.resolveRequestUser(req('GET',{}, {},active))).public_id,me.body.user.public_id);
      await asOwner(()=>admin.query("UPDATE user_sessions SET last_seen_at=now()-interval '61 minutes' WHERE token_hash=$1",[o.hash(active)]));
      assert.equal(await auth.resolveRequestUser(req('GET',{}, {},active)),null);
      const absoluteExpired=await auth.issueGoogleSession({subject:'federated-unique',email:'new@example.test',name:'A'},{});
      await asOwner(()=>admin.query("UPDATE user_sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",[o.hash(absoluteExpired)]));
      assert.equal(await auth.resolveRequestUser(req('GET',{}, {},absoluteExpired)),null);
      const suspendedToken=await auth.issueGoogleSession({subject:'federated-unique',email:'new@example.test',name:'A'},{});
      await asOwner(()=>admin.query("UPDATE users SET status='suspended' WHERE public_id=$1",[me.body.user.public_id]));
      assert.equal(await auth.resolveRequestUser(req('GET',{}, {},suspendedToken)),null);
      await assert.rejects(auth.issueGoogleSession({subject:'federated-unique',email:'new@example.test',name:'A'},{}),/account unavailable/);
    });
    await t.test('HTTP commercial shell, exact origin and legacy file denial', {skip:!native}, async()=>{
      const {server}=require('../server');
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
      const base='http://127.0.0.1:'+server.address().port;
      const httpGet=(url,opts={})=>fetch(base+url,{redirect:'manual',...opts});
      try{
        const root=await httpGet('/');assert.equal(root.status,200);
        assert.match(await root.text(),/Entrar com Google/);
        assert.match(root.headers.get('content-security-policy'),/frame-ancestors 'none'/);
        assert.match(root.headers.get('cache-control'),/no-store/);
        for(const url of ['/index.html','/real.html','/flashcards.html','/cases.html','/decoreba-collections.js','/courses.html','/courses/catalog.json'])assert.equal((await httpGet(url)).status,404,url);
        assert.equal((await httpGet('/saas.js')).status,200);
        assert.equal((await httpGet('/api/auth/me')).status,401);
        const cookie='__Host-revisao_sid='+tokenA;
        const access=await httpGet('/api/access',{headers:{cookie}});assert.equal(access.status,200);
        assert.equal((await access.json()).certifications.find(x=>x.code==='DP-300').accessible,true);
        assert.equal((await httpGet('/api/auth/google/start',{method:'POST'})).status,403);
        assert.equal((await httpGet('/api/auth/google/start',{method:'POST',headers:{origin:'https://evil.example'}})).status,403);
        assert.equal((await httpGet('/api/auth/google/start',{method:'POST',headers:{origin:process.env.APP_ORIGIN}})).status,200);
        assert.equal((await httpGet('/api/auth/google/callback?state=a&state=b')).status,400);
        assert.equal((await httpGet('/api/auth/register',{method:'POST',headers:{origin:process.env.APP_ORIGIN}})).status,410);
        assert.equal((await httpGet('/api/auth/login',{method:'POST',headers:{origin:process.env.APP_ORIGIN}})).status,410);
        assert.equal((await httpGet('/api/attempts',{method:'POST',headers:{cookie}})).status,403);
        const noCors=await httpGet('/api/auth/me',{headers:{origin:'https://evil.example'}});
        assert.equal(noCors.headers.get('access-control-allow-origin'),null);
        // Optional local visualization check using real Chromium and synthetic test login.
        if(process.env.RUN_SAAS_BROWSER==='1'){
          const {chromium}=require(process.env.SAAS_BROWSER_MODULE||'playwright');
          const browser=await chromium.launch({executablePath:process.env.SAAS_BROWSER_EXECUTABLE||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
          const originalOrigin=process.env.APP_ORIGIN,originalLocal=process.env.AUTH_ALLOW_INSECURE_LOCALHOST,originalNodeEnv=process.env.NODE_ENV;
          process.env.APP_ORIGIN=base;process.env.AUTH_ALLOW_INSECURE_LOCALHOST='true';process.env.NODE_ENV='development';
          try{
            const page=await browser.newPage({viewport:{width:1280,height:800}});
            await page.goto(base);await page.locator('#google').waitFor({state:'visible'});
            // Actual authenticated API/DB via a synthetic Google identity/session, not a live Google account.
            await page.context().addCookies([{name:'revisao_dev_sid',value:tokenA,url:base,httpOnly:true,sameSite:'Lax'}]);
            await page.reload();await page.locator('#dashboard').waitFor({state:'visible'});
            await page.locator('.cert').filter({hasText:'DP-300'}).getByText('Acesso liberado').waitFor();
            await page.locator('.cert').filter({hasText:'DP-700'}).getByText('Acesso indisponível').waitFor();
            await page.setViewportSize({width:390,height:844});
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
            // Separate browser session for logout; keep tokenA for subsequent RLS regression.
            const testToken=await auth.issueGoogleSession({subject:'synthetic-a',email:'a@example.test',name:'A'},{});
            await page.context().addCookies([{name:'revisao_dev_sid',value:testToken,url:base,httpOnly:true,sameSite:'Lax'}]);
            await page.reload();await page.locator('#logout').waitFor({state:'visible'});
            await page.locator('#logout').click();await page.locator('#google').waitFor({state:'visible'});
            assert.equal(await auth.resolveRequestUser({headers:{cookie:'revisao_dev_sid='+testToken}}),null);
            console.log('Chromium: login shell, authenticated access dashboard, mobile and logout passed.');
          }finally{
            await browser.close();
            process.env.APP_ORIGIN=originalOrigin;
            if(originalLocal===undefined)delete process.env.AUTH_ALLOW_INSECURE_LOCALHOST;else process.env.AUTH_ALLOW_INSECURE_LOCALHOST=originalLocal;
            if(originalNodeEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=originalNodeEnv;
          }
        }
      }finally{await new Promise(resolve=>server.close(resolve));}
    });
    await t.test('revocation immediately denies cert and existing exam, history preserved',async()=>{
      await asOwner(()=>admin.query('UPDATE user_certifications SET revoked_at=now() WHERE user_id=$1',[a]));
      assert.equal(await has(a,c['DP-300']),false);
      assert.equal((await call(exam,req('GET',{}, {session_id:ownSession},tokenA))).statusCode,404);
      assert.equal((await call(questions,req('GET',{}, {exam:'DP-300'},tokenA))).statusCode,403);
      await asOwner(async()=>assert.equal((await admin.query('SELECT * FROM exam_sessions WHERE id=$1',[ownSession])).rows.length,1));
    });
  } finally {
    if(require.cache[require.resolve('../lib/db')])await require('../lib/db').closePool();
    await close();
    delete process.env.ALLOW_LEGACY_UID;
  }
});
