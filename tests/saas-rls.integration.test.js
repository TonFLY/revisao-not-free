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
    GOOGLE_CLIENT_SECRET:'test-secret-not-live',AUTH_PGPASSWORD:'ci-only-auth-role',BILLING_PGPASSWORD:'ci-only-billing-role',ADMIN_PGPASSWORD:'ci-only-admin-role'});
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
    await admin.query('CREATE ROLE revisao_billing NOLOGIN NOBYPASSRLS');
    await admin.query('CREATE ROLE revisao_admin NOLOGIN NOBYPASSRLS');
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
      IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='revisao_billing') THEN
        CREATE ROLE revisao_billing LOGIN NOBYPASSRLS PASSWORD 'ci-only-billing-role';
      END IF;
      IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='revisao_admin') THEN
        CREATE ROLE revisao_admin LOGIN NOBYPASSRLS PASSWORD 'ci-only-admin-role';
      END IF;
    END $$`);
    process.env.PGUSER='revisao_app';process.env.PGPASSWORD='ci-only-local-role';process.env.PGPOOL_MAX='1';
    delete process.env.DATABASE_URL;
    asOwner=fn=>fn();
    close=()=>owner.end();
    appQuery=(sql,p)=>require('../lib/db').getPool().query(sql,p);
  }
  try {
    if(native){
      const db=await admin.query('SELECT current_database() AS name');
      assert.equal(db.rows[0].name,process.env.PGDATABASE);
    }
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
      const v=(await admin.query("INSERT INTO question_versions(question_id,version_no,fingerprint,question_type,stem,answer_key,interaction) VALUES($1,1,repeat('a',64),'single_choice','Synthetic question','[\"B\"]',$2) RETURNING id",[q,JSON.stringify({options:[{id:'A',text:'A',correct:'PRIVATE_SOLUTION'},{id:'B',text:'B',why_wrong:'PRIVATE_SOLUTION'}],answer:'PRIVATE_SOLUTION',source:{id:'PRIVATE_SOURCE'}})])).rows[0].id;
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
    async function material(cert,title,assigned=null,kind='guide',isPdf=false,status='published'){
      const m=(await admin.query(`INSERT INTO study_materials(certification_id,assigned_user_id,title,kind,status,license_status,license_note)
       VALUES($1,$2,$3,$4,$5,'authorized','Synthetic rights fixture') RETURNING id`,[cert,assigned,title,kind,status])).rows[0].id;
      if(isPdf)await admin.query("INSERT INTO study_material_contents(material_id,file_data,mime_type) VALUES($1,$2,'application/pdf')",[m,Buffer.from('%PDF-1.4 synthetic test')]);
      else await admin.query('INSERT INTO study_material_contents(material_id,body_text) VALUES($1,$2)',[m,'Synthetic body: '+title]);
      return m;
    }
    const shared=await material(c['DP-300'],'Guia compartilhado'),privateB=await material(c['DP-300'],'Guia individual B',b),labA=await material(c['DP-300'],'Lab individual A',a,'lab'),
      pdf=await material(c['DP-700'],'PDF DP-700',null,'reference',true),draft=await material(c['DP-300'],'Rascunho',null,'guide',false,'draft');
    const imageData=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6i0AAAAASUVORK5CYII=','base64');
    const imageId=(await admin.query("INSERT INTO question_assets(version_id,kind,mime_type,sha256,byte_size,data) VALUES($1,'image','image/png',repeat('b',64),$2,$3) RETURNING id",[q700.v,imageData.length,imageData])).rows[0].id;
    const caseDoc={id:'synthetic-case',title:'Caso sintético',sections:[{id:'intro',title:'Contexto',content:'Estudo de teste.'}],questions:[{id:'q1',question:'Escolha B',type:'single_choice',options:[{id:'A',text:'A'},{id:'B',text:'B'}],correct:['B'],explanation:'B é a resposta de teste.'}]};
    await admin.query("INSERT INTO case_studies(certification_id,fingerprint,legacy_case_key,title,document,status,license_status) VALUES($1,repeat('c',64),'synthetic-case','Caso sintético',$2,'published','authorized')",[c['DP-300'],JSON.stringify(caseDoc)]);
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
      assert.equal((await call(materials,req('GET',{}, {uid:'saas_b'},tokenA))).statusCode,400);
      assert.equal((await call(asset,req('GET',{}, {asset:'a'.repeat(64)}))).statusCode,401);
      assert.equal((await call(asset,req('GET',{}, {asset:'a'.repeat(64)},tokenA))).statusCode,404);
      for(const mode of ['study-chat','oauth','mcp','mcp-public'])assert.equal((await call(plan,req('POST',{}, {mode},tokenA))).statusCode,404);
    });
    await t.test('private material catalog, PDF, per-cert notes and same-question progress isolation',async()=>{
      const listA=await call(materials,req('GET',{}, {exam:'DP-300',uid:'saas_b'},tokenA));
      assert.equal(listA.statusCode,200);
      assert.deepEqual(listA.body.materials.map(m=>m.id).sort(),[shared,labA].sort());
      const listB=await call(materials,req('GET',{}, {exam:'DP-300'},tokenB));
      assert.deepEqual(listB.body.materials.map(m=>m.id).sort(),[shared,privateB].sort());
      for(const id of [privateB,draft,pdf])assert.equal((await call(materials,req('GET',{}, {exam:'DP-300',id},tokenA))).statusCode,404);
      assert.equal((await call(materials,req('GET',{}, {exam:'DP-700',id:pdf,download:'1'},tokenA))).statusCode,403);
      const download=await call(materials,req('GET',{}, {exam:'DP-700',id:pdf,download:'1'},tokenB));
      assert.equal(download.statusCode,200);assert.match(download.headers['Content-Disposition'],/^attachment/);
      assert.equal(download.body.subarray(0,5).toString(),'%PDF-');
      assert.equal((await call(materials,req('PUT',{completed:true,notes:'Aluno B'}, {exam:'DP-300',id:shared},tokenB))).statusCode,200);
      assert.equal((await call(materials,req('GET',{}, {exam:'DP-300',id:shared},tokenA))).body.notes,'');
      assert.equal((await call(materials,req('PUT',{completed:true,notes:'Forged'}, {exam:'DP-300',id:privateB},tokenA))).statusCode,404);
      assert.equal((await appQuery('SELECT * FROM study_material_contents')).rows.length,0);
      await assert.rejects(db.withUserContext(Number(a),client=>client.query("INSERT INTO study_material_progress(user_id,material_id,completed) VALUES($1,$2,true)",[a,privateB])),/row-level security/);
      const notes=require('../lib/certification-notes-handler');
      const save=await call(notes,req('PUT',{text:'Nota privada B',version:null},{exam:'DP-300'},tokenB));
      assert.equal(save.statusCode,200);
      assert.equal((await call(notes,req('GET',{}, {exam:'DP-700'},tokenB))).body.text,'');
      assert.equal((await call(notes,req('GET',{}, {exam:'DP-300'},tokenA))).body.text,'');
      assert.equal((await call(notes,req('PUT',{text:'Stale',version:null},{exam:'DP-300'},tokenB))).statusCode,409);
      await asOwner(()=>admin.query('INSERT INTO question_certifications(question_id,certification_id) VALUES($1,$2)',[q300.q,c['DP-700']]));
      assert.equal((await call(detail,req('PUT',{favorite:true},{id:q300.q,exam:'DP-300'},tokenB))).statusCode,200);
      const other=await call(detail,req('GET',{}, {id:q300.q,exam:'DP-700',include_answers:'true'},tokenB));
      assert.equal(other.body.status,'pendente');assert.equal(other.body.favorite,false);assert.ok(!('correct' in other.body));
      assert.ok(!JSON.stringify(other.body).includes('PRIVATE_SOLUTION'));
      assert.ok(!JSON.stringify(other.body).includes('PRIVATE_SOURCE'));
      const assets=require('../api/question-assets');
      assert.equal((await call(assets,req('GET',{}, {id:imageId,exam:'DP-700'},tokenA))).statusCode,403);
      assert.equal((await call(assets,req('GET',{}, {id:imageId,exam:'DP-300'},tokenB))).statusCode,404);
      assert.equal((await call(assets,req('GET',{}, {id:imageId,exam:'DP-700'},tokenB))).statusCode,200);
      assert.equal((await call(attempts,req('POST',{question_id:q700.q,answer:{selected:'Z'}},{exam:'DP-700'},tokenB))).statusCode,400);
      assert.equal((await call(attempts,req('POST',{question_id:q700.q,question_version_id:q300.v,answer:{selected:'B'}},{exam:'DP-700'},tokenB))).statusCode,409);
      const cs=require('../lib/case-studies-handler');
      const cr=await call(cs,req('GET',{}, {exam:'DP-300',case_id:'synthetic-case'},tokenA));assert.equal(cr.statusCode,200);
      assert.ok(!('correct' in cr.body.questions[0]));assert.equal(cr.body.questions[0].result,null);
      assert.equal((await call(cs,req('POST',{op:'answer',question_id:'q1',selected:['B'],attempt_id:require('crypto').randomUUID()},{exam:'DP-300',case_id:'synthetic-case'},tokenB))).body.is_correct,true);
      assert.equal((await call(cs,req('GET',{}, {exam:'DP-300',case_id:'synthetic-case'},tokenA))).body.questions[0].result,null);
      await assert.rejects(db.withUserContext(Number(a),client=>client.query('SELECT drive_file_id FROM courses.lessons')),/permission denied/);
    });
    await t.test('simulation starts, hides nested answers, validates saved responses and expires server-side',async()=>{
      const start=require('../lib/exam/start'),answer=require('../lib/exam/answer'),mark=require('../lib/exam/mark'),submit=require('../lib/exam/submit'),history=require('../lib/exam/history');
      const s=await call(start,req('POST',{exam:'DP-700',question_count:5,duration_minutes:10},{},tokenB));assert.equal(s.statusCode,200);
      const id=s.body.session_id;
      const duplicate=await call(start,req('POST',{exam:'DP-700',question_count:5,duration_minutes:10},{},tokenB));assert.equal(duplicate.statusCode,409);
      const d=await call(exam,req('GET',{}, {session_id:id},tokenB));assert.equal(d.statusCode,200);assert.ok(d.body.session.expires_at);
      assert.ok(!JSON.stringify(d.body).includes('PRIVATE_SOLUTION'));
      assert.ok(!d.body.questions.some(q=>Object.hasOwn(q,'correct_payload')));
      assert.equal((await call(answer,req('POST',{session_id:id,position:1,answer:{selected:'Z'}},{},tokenB))).statusCode,400);
      assert.equal((await call(answer,req('POST',{session_id:id,position:1,answer:{selected:'B'}},{},tokenB))).statusCode,200);
      assert.equal((await call(mark,req('POST',{session_id:id,position:1,marked:true},{},tokenB))).statusCode,200);
      assert.equal((await call(history,req('GET',{}, {exam:'DP-700'},tokenB))).body.sessions[0].session_id,id);
      await asOwner(()=>admin.query("UPDATE exam_sessions SET started_at=now()-interval '11 minutes' WHERE id=$1",[id]));
      assert.equal((await call(answer,req('POST',{session_id:id,position:1,answer:{selected:'A'}},{},tokenB))).statusCode,409);
      const result=await call(submit,req('POST',{session_id:id},{},tokenB));assert.equal(result.statusCode,200);
      assert.equal(result.body.results[0].is_correct,true);
      assert.equal((await call(exam,req('GET',{}, {session_id:id},tokenB))).body.session.status,'submitted');
      assert.equal((await call(exam,req('GET',{}, {session_id:id},tokenA))).statusCode,404);
      const abandoned=await call(start,req('POST',{exam:'DP-700',question_count:5,duration_minutes:10},{},tokenB));
      assert.equal(abandoned.statusCode,200);
      const abandon=require('../lib/exam/abandon'),abandonedId=abandoned.body.session_id;
      assert.equal((await call(abandon,req('POST',{session_id:abandonedId},{},tokenA))).statusCode,404);
      assert.equal((await call(abandon,req('POST',{session_id:abandonedId},{},tokenB))).statusCode,200);
      const abandonedData=await call(exam,req('GET',{}, {session_id:abandonedId},tokenB));
      assert.equal(abandonedData.body.session.status,'abandoned');assert.ok(!abandonedData.body.questions.some(q=>Object.hasOwn(q,'correct_payload')));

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
        for(const asset of ['/saas-glass.js','/saas-glass.css','/saas-theme.css']){
          const response=await httpGet(asset);
          assert.equal(response.status,200);
          assert.equal(response.headers.get('content-security-policy'),root.headers.get('content-security-policy'));
          assert.equal((await httpGet(asset+'.map')).status,404);
        }
        for(const file of ['/ui/liquid-glass/vendor/engine.ts','/graphify-out/graph.json','/.codex/config.toml']){
          assert.equal((await httpGet(file)).status,404);
        }
        assert.equal((await httpGet('/api/auth/me')).status,401);
        assert.equal((await httpGet('/api/billing/catalog')).status,401);
        assert.equal((await httpGet('/api/billing/checkout',{method:'POST'})).status,403);
        assert.equal((await httpGet('/api/billing/webhook',{method:'POST'})).status,503);
        const cookie='__Host-revisao_sid='+tokenA;
        const access=await httpGet('/api/access',{headers:{cookie}});assert.equal(access.status,200);
        assert.equal((await access.json()).certifications.find(x=>x.code==='DP-300').accessible,true);
        assert.equal((await httpGet('/api/access',{headers:{cookie,'X-Revisao-Account':'different-account'}})).status,401);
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
            let googleTarget;
            await page.route('https://accounts.google.com/**', route=>{
              const target=new URL(route.request().url());
              googleTarget=target.pathname;
              return route.fulfill({status:200,contentType:'text/plain',body:'Synthetic Google navigation stopped'});
            });
            await page.locator('#google').click();
            await page.waitForURL('https://accounts.google.com/**');
            assert.equal(googleTarget,'/o/oauth2/v2/auth');
            // Actual authenticated API/DB via a synthetic Google identity/session, not a live Google account.
            await page.context().addCookies([{name:'revisao_dev_sid',value:tokenA,url:base,httpOnly:true,sameSite:'Lax'}]);
            const evidence=require('./saas-browser-evidence.cjs');
            const observed=evidence.observe(page);
            await page.goto(base);await page.locator('#dashboard').waitFor({state:'visible'});
            await page.waitForLoadState('networkidle');
            await evidence.capture(page,observed);
            await require('./saas-catalog-browser.cjs')({page,browser,base,tokenA,tokenB,admin,student:a,observed});
            await page.context().addCookies([{name:'revisao_dev_sid',value:tokenA,url:base,httpOnly:true,sameSite:'Lax'}]);
            await page.reload();
            await page.locator('.cert').filter({hasText:'DP-300'}).getByText('Acesso liberado').waitFor();
            await page.locator('.cert').filter({hasText:'DP-700'}).getByText('Acesso indisponível').waitFor();
            await page.setViewportSize({width:390,height:844});
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
            // Real study workspace with a different synthetic account and published content.
            await page.context().addCookies([{name:'revisao_dev_sid',value:tokenB,url:base,httpOnly:true,sameSite:'Lax'}]);
            await page.reload();await page.getByRole('button',{name:'Estudar DP-300',exact:true}).click();
            await page.locator('#workspace').waitFor({state:'visible'});
            assert.deepEqual(await page.locator('#study-tabs button').allTextContents(),
              ['Questões','Simulados','Flashcards','Estudos de caso','Materiais e labs','Planejamento','Anotações']);
            await page.getByRole('radio',{name:'B · B'}).check();
            await page.getByRole('button',{name:'Confirmar resposta',exact:true}).click();
            await page.getByText('Resposta correta!',{exact:true}).waitFor();
            await page.getByRole('button',{name:'Materiais e labs',exact:true}).click();
            assert.equal(await page.locator('#study-tabs button[aria-current="page"]').textContent(),'Materiais e labs');
            await page.getByRole('heading',{name:'Guia individual B'}).waitFor();
            assert.equal(await page.getByRole('heading',{name:'Lab individual A'}).count(),0);
            await page.locator('.study-card').filter({has:page.getByRole('heading',{name:'Guia compartilhado'})}).getByRole('button',{name:'Abrir material'}).click();
            await page.getByText('Synthetic body: Guia compartilhado',{exact:true}).waitFor();
            await page.getByLabel('Minhas anotações sobre este material').fill('Nota do navegador');
            await page.getByRole('button',{name:'Salvar meu progresso'}).click();
            await page.getByText('Progresso salvo.',{exact:true}).waitFor();
            await page.getByRole('button',{name:'Anotações',exact:true}).click();
            await page.getByLabel('Anotações pessoais').fill('Anotação comercial teste');
            await page.getByRole('button',{name:'Salvar anotações'}).click();
            await page.getByText('Anotações salvas.',{exact:true}).waitFor();
            await page.getByRole('button',{name:'Flashcards',exact:true}).click();
            await page.getByLabel('Frente',{exact:true}).fill('Browser front');
            await page.getByLabel('Verso',{exact:true}).fill('Browser back');
            await page.getByRole('button',{name:'Salvar flashcard'}).click();
            await page.getByText('Browser front',{exact:true}).waitFor();
            await page.getByRole('button',{name:'Estudos de caso',exact:true}).click();
            await page.getByRole('button',{name:'Abrir caso'}).click();
            await page.getByRole('heading',{name:'Caso sintético'}).waitFor();
            await page.getByRole('button',{name:'Simulados',exact:true}).click();
            await page.getByRole('button',{name:'Iniciar simulado',exact:true}).click();
            await page.getByRole('button',{name:'Salvar resposta',exact:true}).waitFor();
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
            await page.getByRole('button',{name:'← Certificações'}).click();
            console.log('Chromium: questions, private material, notes, flashcards, case, simulation and mobile passed.');
            // Separate browser session for logout; keep tokenA for subsequent RLS regression.
            const testToken=await auth.issueGoogleSession({subject:'synthetic-a',email:'a@example.test',name:'A'},{});
            await page.context().addCookies([{name:'revisao_dev_sid',value:testToken,url:base,httpOnly:true,sameSite:'Lax'}]);
            await page.reload();await page.locator('#logout').waitFor({state:'visible'});
            await page.locator('#logout').click();await page.locator('#google').waitFor({state:'visible'});
            assert.equal(await auth.resolveRequestUser({headers:{cookie:'revisao_dev_sid='+testToken}}),null);
            assert.equal(await page.locator('#certs .cert, #catalog-glass canvas').count(),0);
            assert.equal(await page.locator('#catalog-native :checked').inputValue(),'all');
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
    await t.test('Mercado Pago subscription: checkout, approved invoice, renewal, cancellation, refunds and isolation',{skip:!native},async()=>{
      const {createService,createHandler,catalog}=require('../lib/billing-service');
      const {createHmac}=require('node:crypto');
      await db.assertBillingDatabase();
      const cfg={mode:'test',collector:'111',application:'222',secret:'synthetic-webhook-secret',origin:process.env.APP_ORIGIN};
      await admin.query(`INSERT INTO billing_plans(code,name,kind,certification_id,price_cents,recurring_monthly)
        VALUES('test-dp300','DP-300 mensal','single_certification',$1,2990,true),
        ('test-all','Todos','all_access_subscription',NULL,5990,true),
        ('test-legacy','Legado','single_certification',$2,1000,false)`,[c['DP-300'],c['DP-700']]);
      const token1=await auth.issueGoogleSession({subject:'billing-student-one',email:'billing-one@example.test',name:'Billing One'},{});
      const token2=await auth.issueGoogleSession({subject:'billing-student-two',email:'billing-two@example.test',name:'Billing Two'},{});
      const u1=(await auth.resolveRequestUser(req('GET',{}, {},token1))).id,u2=(await auth.resolveRequestUser(req('GET',{}, {},token2))).id;
      const remote=new Map(),invoices=new Map(),payments=new Map();let creates=0,unknown=false;
      const now=()=>new Date().toISOString();
      const fake={
        async create(s,email){
          creates++;const id='provider'+creates;
          const p={id,external_reference:s.id,collector_id:111,application_id:222,status:'pending',
            auto_recurring:{frequency:1,frequency_type:'months',transaction_amount:s.amount_cents/100,currency_id:'BRL'},
            last_modified:now(),init_point:'https://www.mercadopago.com.br/subscriptions/checkout?preapproval_id='+id};
          assert.match(email,/@example\.test$/);remote.set(id,p);if(unknown)throw Error('network timeout');return structuredClone(p);
        },
        async subscription(id){return structuredClone(remote.get(id));},
        async find(ref){return {results:[...remote.values()].filter(p=>p.external_reference===ref).map(p=>structuredClone(p))};},
        async cancel(id){const p=remote.get(id);p.status='cancelled';p.last_modified=now();return structuredClone(p);},
        async invoice(id){return structuredClone(invoices.get(id));},
        async invoices(id){const results=[...invoices.values()].filter(i=>i.preapproval_id===id);return {results:structuredClone(results),paging:{total:results.length}};},
        async invoiceForPayment(id){return {results:structuredClone([...invoices.values()].filter(i=>String(i.payment?.id)===id))};},
        async payment(id){return structuredClone(payments.get(id));}
      };
      const svc=createService(cfg,fake);
      assert.equal((await catalog(u1,cfg)).plans.length,2);
      await assert.rejects(svc.checkout(u1,'test-dp300',1),e=>e.status===409);
      await assert.rejects(svc.checkout(u1,'test-legacy',1000),e=>e.status===409);
      const first=await svc.checkout(u1,'test-dp300',2990);
      assert.equal(first.status,'pending');assert.equal(creates,1);
      assert.equal((await svc.checkout(u1,'test-dp300',2990)).id,first.id);assert.equal(creates,1);
      await assert.rejects(svc.checkout(u1,'test-all',5990),e=>e.status===409);
      await assert.rejects(svc.sync(first.id,u2,{throttle:true}),e=>e.status===404);
      assert.equal((await catalog(u2,cfg)).subscriptions.length,0);
      assert.equal(await has(u1,c['DP-300']),false);
      const p=remote.get('provider1');p.status='authorized';p.last_modified=now();
      await svc.sync(first.id,u1);assert.equal(await has(u1,c['DP-300']),false);
      // Set older reservation solely in the disposable DB to simulate a lapsed billing cycle.
      await admin.query("UPDATE billing_subscriptions SET created_at=now()-interval '45 days' WHERE id=$1",[first.id]);
      function charge(id,providerId,amount,debit,status='approved'){
        const sub=remote.get(providerId),paymentId='pay'+id;
        const d=new Date(debit).toISOString();
        invoices.set(id,{id,preapproval_id:providerId,external_reference:sub.external_reference,currency_id:'BRL',
          transaction_amount:amount,type:'scheduled',debit_date:d,last_modified:now(),payment:{id:paymentId,status}});
        payments.set(paymentId,{id:paymentId,collector_id:111,live_mode:false,currency_id:'BRL',transaction_amount:amount,
          transaction_amount_refunded:0,status,date_approved:d,date_last_updated:now()});
        return paymentId;
      }
      charge('old','provider1',29.90,Date.now()-35*86400000);
      await svc.sync(first.id,u1);assert.equal(await has(u1,c['DP-300']),false);
      const pay=charge('renew','provider1',29.90,Date.now()-2000,'pending');
      await svc.sync(first.id,u1);assert.equal(await has(u1,c['DP-300']),false);
      invoices.get('renew').payment.status='approved';payments.get(pay).status='approved';
      // Forged/wrong amount or mode cannot grant entitlement.
      payments.get(pay).transaction_amount=1;
      await assert.rejects(svc.sync(first.id,u1),/verification failed/);assert.equal(await has(u1,c['DP-300']),false);
      payments.get(pay).transaction_amount=29.90;payments.get(pay).live_mode=true;
      await assert.rejects(svc.sync(first.id,u1),/verification failed/);
      payments.get(pay).live_mode=false;
      const handler=createHandler({settings:()=>cfg,service:()=>svc});
      function signed(topic,id,reqid='req-1',secret=cfg.secret){
        const ts=String(Math.floor(Date.now()/1000)),v=createHmac('sha256',secret).update('id:'+id.toLowerCase()+';request-id:'+reqid+';ts:'+ts+';').digest('hex');
        return {method:'POST',query:{action:'webhook'},url:'/api/billing/webhook?data.id='+id+'&type='+topic,
          headers:{'x-request-id':reqid,'x-signature':'ts='+ts+',v1='+v},body:{type:topic,data:{id}}};
      }
      assert.equal((await call(handler,signed('subscription_authorized_payment','renew','bad','wrong-secret'))).statusCode,401);
      const event=signed('subscription_authorized_payment','renew');
      assert.equal((await call(handler,event)).statusCode,200);
      assert.equal((await call(handler,event)).statusCode,200);
      await Promise.all([svc.sync(first.id,u1),svc.sync(first.id,u1)]);
      assert.equal(await has(u1,c['DP-300']),true);assert.equal(await has(u1,c['DP-700']),false);
      assert.equal((await admin.query("SELECT count(*)::int AS n FROM user_certifications WHERE payment_ref='mp-sub:renew'")).rows[0].n,1);
      assert.equal((await catalog(u1,cfg)).subscriptions[0].paid_until instanceof Date,true);
      assert.equal((await catalog(u1,cfg)).subscriptions[0].payments.filter(p=>p.status==='paid').length,2);
      await assert.rejects(appQuery("SELECT public.billing_sync_grant('renew')"),/permission denied/);
      await assert.rejects(appQuery('SELECT * FROM billing_webhook_receipts'),/permission denied/);
      await assert.rejects(db.getBillingPool().query('SELECT * FROM question_versions'),/permission denied/);
      await assert.rejects(db.getBillingPool().query('UPDATE user_certifications SET revoked_at=now()'),/permission denied/);
      assert.equal((await svc.sync(first.id,u1,{cancel:true,charges:false})).status,'cancelled');
      assert.equal(await has(u1,c['DP-300']),true);
      await assert.rejects(svc.checkout(u1,'test-all',5990),e=>e.status===409);
      payments.get(pay).status='refunded';payments.get(pay).transaction_amount_refunded=29.90;payments.get(pay).date_last_updated=now();
      assert.equal((await call(handler,signed('payment',pay,'refund-1'))).statusCode,200);
      assert.equal(await has(u1,c['DP-300']),false);
      // Global access, duplicate payment prevention and chargeback.
      const global=await svc.checkout(u2,'test-all',5990);remote.get('provider2').status='authorized';remote.get('provider2').last_modified=now();
      const gp=charge('global','provider2',59.90,Date.now()-1000);
      await svc.sync(global.id,u2);assert.equal(await has(u2,c['DP-300']),true);assert.equal(await has(u2,c['DP-700']),true);
      payments.get(gp).status='charged_back';payments.get(gp).date_last_updated=now();
      await svc.sync(global.id,u2);assert.equal(await has(u2,c['DP-700']),false);
      // Provider timeout after creating remote subscription: reconcile original id, never send a second POST.
      unknown=true;
      await assert.rejects(svc.checkout(u1,'test-all',5990),e=>e.status===503);
      const before=creates;const second=await svc.checkout(u1,'test-all',5990);
      assert.equal(second.status,'unknown');assert.equal(creates,before);
      assert.equal((await svc.sync(second.id,u1)).status,'pending');
      assert.equal(creates,before);
      assert.equal(await has(u1,c['DP-700']),false);
      assert.equal((await svc.reconcile()).failed,0);
      // HTTP route and optional real-browser billing preview: the provider remains fully synthetic.
      const billingModule=require('../lib/billing-service'),oldHandler=billingModule.handler;
      const {server}=require('../server');
      billingModule.handler=handler;
      const oldOrigin=process.env.APP_ORIGIN,oldLocal=process.env.AUTH_ALLOW_INSECURE_LOCALHOST,oldEnv=process.env.NODE_ENV;
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
      const base='http://127.0.0.1:'+server.address().port;
      try{
        const invalid=await fetch(base+'/api/billing/webhook?data.id=renew&type=subscription_authorized_payment',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({type:'subscription_authorized_payment',data:{id:'renew'}})});
        assert.equal(invalid.status,401);
        const good=signed('subscription_authorized_payment','renew','actual-http');
        assert.equal((await fetch(base+good.url,{method:'POST',headers:{...good.headers,'content-type':'application/json'},body:JSON.stringify(good.body)})).status,200);
        const cookie='__Host-revisao_sid='+token1;
        assert.equal((await fetch(base+'/api/billing/cancel',{method:'POST',headers:{cookie,'content-type':'application/json'},body:JSON.stringify({id:second.id})})).status,403);
        assert.equal((await fetch(base+'/api/billing/catalog',{headers:{cookie}})).status,200);
        if(process.env.RUN_SAAS_BROWSER==='1'){
          const {chromium}=require(process.env.SAAS_BROWSER_MODULE||'playwright');
          const browser=await chromium.launch({executablePath:process.env.SAAS_BROWSER_EXECUTABLE||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
          process.env.APP_ORIGIN=base;process.env.AUTH_ALLOW_INSECURE_LOCALHOST='true';process.env.NODE_ENV='development';
          try{
            const page=await browser.newPage({viewport:{width:1280,height:900}});
            await page.context().addCookies([{name:'revisao_dev_sid',value:token1,url:base,httpOnly:true,sameSite:'Lax'}]);
            await page.goto(base);await page.getByRole('heading',{name:'Planos e assinaturas'}).waitFor();
            await page.getByText('Ambiente de teste: não use um meio de pagamento real.').waitFor();
            const card=page.locator('#billing-subscriptions .study-card').filter({hasText:'Checkout pendente'});
            await card.getByRole('button',{name:'Cancelar renovação'}).waitFor();
            await page.setViewportSize({width:390,height:844});
            assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
            page.on('dialog',d=>d.accept());
            await card.getByRole('button',{name:'Cancelar renovação'}).click();
            await page.getByText('Renovação cancelada; o período pago permanece disponível.').waitFor({timeout:5000});
            assert.equal((await admin.query('SELECT status FROM billing_subscriptions WHERE id=$1',[second.id])).rows[0].status,'cancelled');
            assert.equal(await has(u1,c['DP-700']),false);
            console.log('Chromium: subscription plans, mobile account and synthetic cancellation passed.');
          }finally{await browser.close();}
        }
      }finally{
        billingModule.handler=oldHandler;
        process.env.APP_ORIGIN=oldOrigin;
        if(oldLocal===undefined)delete process.env.AUTH_ALLOW_INSECURE_LOCALHOST;else process.env.AUTH_ALLOW_INSECURE_LOCALHOST=oldLocal;
        if(oldEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldEnv;
        await new Promise(resolve=>server.close(resolve));
      }

    });
    await t.test('admin panel: dedicated SQL role, HTTP authorization, audited operations and browser', {skip:embedded}, async()=>{
      const {handler}=require('../lib/admin-handler');
      const {hash}=require('../lib/google-oidc');
      const token=await auth.issueGoogleSession({subject:'admin-panel-test',email:'admin@example.test',name:'Painel Teste'},{});
      const student=await auth.issueGoogleSession({subject:'admin-student-test',email:'student@example.test',name:'Aluno Painel'},{});
      const other=await auth.issueGoogleSession({subject:'admin-other-test',email:'other@example.test',name:'Outro Painel'},{});
      const au=await auth.resolveRequestUser(req('GET',{}, {},token)),su=await auth.resolveRequestUser(req('GET',{}, {},student)),ou=await auth.resolveRequestUser(req('GET',{}, {},other));
      await admin.query("INSERT INTO user_roles(user_id,role_id) SELECT id,(SELECT id FROM roles WHERE code='admin') FROM users WHERE public_id=$1",[au.public_id]);
      process.env.ADMIN_ENABLED='true';
      const pool=db.getAdminPool(),reason='Synthetic test reason';
      async function rpc(action,data={},session=token){return (await pool.query("SELECT public.admin_rpc($1,$2,$3::jsonb) AS result",[hash(session),action,JSON.stringify(data)])).rows[0].result;}
      const request=(action,data={},session=token,account=au.public_id)=>{const r=req('POST',{action,data},{},session);r.headers.origin=process.env.APP_ORIGIN;r.headers['x-revisao-account']=account;return r;};
      const refuse=(action,data,code)=>assert.rejects(rpc(action,data),e=>e.code===code);
      await db.assertAdminDatabase();
      await assert.rejects(pool.query('SELECT * FROM users'),/permission denied/);
      await assert.rejects(pool.query('SELECT * FROM admin_action_log'),/permission denied/);
      for(const p of [db.getPool(),db.getAuthPool(),db.getBillingPool()])await assert.rejects(p.query("SELECT public.admin_rpc('fake','overview','{}')"),/permission denied/);
      await assert.rejects(rpc('overview',{},student),e=>e.code==='42501');
      await assert.rejects(rpc('overview',{},'bad-token'),e=>e.code==='42501');
      assert.equal((await call(handler,request('overview'))).statusCode,200);
      assert.equal((await call(handler,request('overview',{},student,su.public_id))).statusCode,403);
      assert.equal((await call(handler,request('overview',{},token,su.public_id))).statusCode,401);
      const cross=request('overview');cross.headers.origin='https://evil.example';assert.equal((await call(handler,cross)).statusCode,403);
      assert.equal((await call(handler,request('grant',{user_id:su.public_id,reason,days:30,scope:'global',payment_ref:'forged'}))).statusCode,400);
      assert.ok((await rpc('users',{search:'Aluno Painel'})).some(x=>x.public_id===su.public_id));
      const grant={user_id:su.public_id,scope:'certification',certification:'DP-300',days:30,reason};
      await refuse('grant',{...grant,user_id:au.public_id},'42501');
      await rpc('grant',grant);assert.equal(await has(su.id,c['DP-300']),true);assert.equal(await has(su.id,c['DP-700']),false);
      await refuse('grant',grant,'23505');
      await rpc('grant',{...grant,user_id:ou.public_id});
      const manual=(await rpc('user',{id:su.public_id})).grants[0];
      const bPublic=(await admin.query('SELECT public_id FROM users WHERE id=$1',[b])).rows[0].public_id;
      const paid=(await rpc('user',{id:bPublic})).grants.find(x=>x.source==='subscription');
      await refuse('revoke',{user_id:bPublic,grant_id:paid.id,reason},'42501');
      const cert={code:'ADMIN-TEST',name:'Synthetic certification',status:'hidden',reason};
      await rpc('cert-save',cert);await rpc('cert-save',{...cert,status:'active',expected_status:'hidden',expected_name:cert.name});await refuse('cert-save',{...cert,expected_status:'hidden',expected_name:cert.name},'40001');
      assert.equal((await rpc('certifications',{search:cert.code}))[0].status,'active');
      const mat={title:'Individual synthetic',certification:'DP-300',assigned_user:su.public_id,kind:'guide',body_text:'Synthetic private guide',reason};
      const {id:mid}=await rpc('mat-save',mat);
      let md=await rpc('material',{id:mid});assert.equal(md.status,'draft');
      await rpc('mat-save',{...mat,id:mid,revision:md.revision,body_text:'Updated private guide'});
      await refuse('mat-save',{...mat,id:mid,revision:md.revision},'40001');
      md=await rpc('material',{id:mid});assert.equal(md.body_text,'Updated private guide');
      const pub={id:mid,revision:md.revision,license_note:'Original synthetic content rights',attested:true,reason};
      await refuse('mat-publish',{...pub,attested:false},'22023');await rpc('mat-publish',pub);
      assert.equal((await call(materials,req('GET',{}, {exam:'DP-300',id:mid},student))).statusCode,200);
      assert.equal((await call(materials,req('GET',{}, {exam:'DP-300',id:mid},other))).statusCode,404);
      md=await rpc('material',{id:mid});await refuse('mat-save',{...mat,id:mid,revision:md.revision},'40001');await rpc('mat-retire',{id:mid,revision:md.revision,reason});
      assert.equal((await call(materials,req('GET',{}, {exam:'DP-300',id:mid},student))).statusCode,404);
      const pdfBytes=Buffer.from('%PDF-1.4 synthetic admin PDF');
      const {id:pid}=await rpc('mat-save',{title:'Synthetic PDF',certification:'DP-300',kind:'reference',file_base64:pdfBytes.toString('base64'),reason});
      assert.deepEqual(Buffer.from((await rpc('material-file',{id:pid})).file_base64,'base64'),pdfBytes);
      await refuse('mat-save',{title:'Bad PDF',certification:'DP-300',kind:'reference',file_base64:Buffer.from('invalid').toString('base64'),reason},'22023');
      const newPlan={code:'admin-test-plan',name:'Synthetic plan',scope:'certification',certification:'ADMIN-TEST',price_cents:2990,reason};
      await rpc('plan-create',newPlan);assert.equal((await rpc('plans',{search:newPlan.code}))[0].is_active,false);
      await rpc('plan-status',{code:newPlan.code,active:true,expected_active:false,reason});
      assert.equal((await rpc('plans',{search:newPlan.code}))[0].is_active,true);
      assert.equal((await rpc('subscriptions',{})).some(x=>x.plan_name===newPlan.name),false);
      await refuse('plan-status',{code:newPlan.code,active:false,expected_active:false,reason},'40001');
      const q=await question(c['DP-300']);
      const {public_id:qid}= (await admin.query("UPDATE questions SET status='review',license_status='unreviewed' WHERE id=$1 RETURNING public_id",[q.q])).rows[0];
      await assert.rejects(db.withUserContext(Number(au.id),client=>client.query("UPDATE questions SET status='published',license_status='authorized' WHERE id=$1",[q.q])),/publication requires|permission denied/);
      const qr={id:qid,version_id:String(q.v),expected_status:'review',expected_license:'unreviewed',decision:'publish',attested:true,license_note:'Original synthetic authored content',reason};
      await refuse('question-review',{...qr,attested:false},'22023');
      await rpc('question-review',qr);assert.equal((await rpc('question',{id:qid})).status,'published');
      await assert.rejects(db.withUserContext(Number(au.id),client=>client.query("INSERT INTO question_options(version_id,option_key,position,body) VALUES($1,'C',2,'Unreviewed option')",[q.v])),/published version requires|permission denied/);
      await assert.rejects(db.withUserContext(Number(au.id),client=>client.query("INSERT INTO question_certifications(question_id,certification_id) VALUES($1,$2)",[q.q,c['DP-700']])),/new commercial scope requires|permission denied/);
      await refuse('question-review',qr,'40001');
      await rpc('question-review',{...qr,expected_status:'published',expected_license:'authorized',decision:'retire'});
      await rpc('revoke',{user_id:su.public_id,grant_id:manual.id,reason});assert.equal(await has(su.id,c['DP-300']),false);
      await rpc('user-status',{user_id:su.public_id,status:'suspended',expected_status:'active',reason});
      assert.equal(await auth.resolveRequestUser(req('GET',{}, {},student)),null);
      await rpc('user-status',{user_id:su.public_id,status:'active',expected_status:'suspended',reason});
      const logs=await rpc('audit');assert.ok(logs.length>=12);assert.equal(logs[0].actor,au.public_id);
      await assert.rejects(admin.query("UPDATE admin_action_log SET reason='tampered'"),/append.only|immutable|imutavel/i);
      const {server}=require('../server');const oldOrigin=process.env.APP_ORIGIN,oldLocal=process.env.AUTH_ALLOW_INSECURE_LOCALHOST,oldEnv=process.env.NODE_ENV;
      await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
      const base='http://127.0.0.1:'+server.address().port;
      process.env.APP_ORIGIN=base;process.env.AUTH_ALLOW_INSECURE_LOCALHOST='true';process.env.NODE_ENV='development';
      const cookie='revisao_dev_sid='+token;
      try{
        assert.equal((await fetch(base+'/admin',{redirect:'manual'})).status,303);
        assert.equal((await fetch(base+'/admin.html',{headers:{cookie:'revisao_dev_sid='+other}})).status,403);
        assert.equal((await fetch(base+'/admin',{headers:{cookie}})).status,200);
        const downloaded=await fetch(base+'/api/admin',{method:'POST',headers:{cookie,origin:base,'content-type':'application/json','x-revisao-account':au.public_id},body:JSON.stringify({action:'material-file',data:{id:pid}})});
        assert.equal(downloaded.status,200);assert.deepEqual(Buffer.from(await downloaded.arrayBuffer()),pdfBytes);
        if(process.env.RUN_SAAS_BROWSER==='1'){
          const {chromium}=require(process.env.SAAS_BROWSER_MODULE||'playwright');
          const browser=await chromium.launch({executablePath:process.env.SAAS_BROWSER_EXECUTABLE||'/usr/bin/chromium',headless:true,args:['--no-sandbox']});
          try{
            const page=await browser.newPage({viewport:{width:1280,height:900}});
            await page.context().addCookies([{name:'revisao_dev_sid',value:token,url:base,httpOnly:true,sameSite:'Lax'}]);
            page.on('dialog',d=>d.accept());
            await page.goto(base+'/admin');await page.getByText('Alunos ativos',{exact:true}).waitFor();
            await page.getByRole('button',{name:'Alunos e acessos',exact:true}).click();
            assert.equal(await page.locator('#nav button[aria-current="page"]').textContent(),'Alunos e acessos');
            const search=page.getByLabel('Buscar',{exact:true});
            const submit=page.getByRole('button',{name:'Buscar',exact:true});
            await page.locator('#search-glass button').waitFor();
            assert.equal(await page.locator('#search-form button[type="submit"]').count(),1);
            let searches=0;
            page.on('request',r=>{
              if(new URL(r.url()).pathname==='/api/admin'&&r.postDataJSON()?.data?.search==='Aluno Painel')searches++;
            });
            await search.fill('Aluno Painel');
            for(const action of [()=>search.press('Enter'),()=>submit.click()]){
              const response=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/admin');
              await action();
              assert.equal((await response).status(),200);
              await page.getByRole('row').filter({hasText:'Aluno Painel'}).waitFor();
            }
            assert.equal(searches,2);
            await page.getByRole('row').filter({hasText:'Aluno Painel'}).getByRole('button',{name:'Detalhes'}).click();
            await page.getByLabel('Código da certificação').fill('DP-700');
            await page.locator('form').filter({has:page.getByRole('button',{name:'Conceder acesso',exact:true})}).getByLabel('Motivo da alteração').fill('Synthetic browser grant');
            await page.getByRole('button',{name:'Conceder acesso',exact:true}).click();
            await page.getByText('Alteração registrada com sucesso.').waitFor();
            assert.equal(await has(su.id,c['DP-700']),true);
            await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
            for(const label of ['Certificações','Materiais e labs','Questões e revisão','Planos e preços','Assinaturas','Auditoria']){
              await page.getByRole('button',{name:label,exact:true}).click();
              await page.getByRole('heading',{name:label,exact:true}).waitFor();
              await page.locator('#pagination').waitFor();
            }
            console.log('Chromium: admin navigation, manual grant and mobile layout passed.');
          }finally{await browser.close();}
        }
        process.env.ADMIN_ENABLED='false';assert.equal((await fetch(base+'/admin',{headers:{cookie}})).status,404);
      }finally{
        delete process.env.ADMIN_ENABLED;process.env.APP_ORIGIN=oldOrigin;
        if(oldLocal===undefined)delete process.env.AUTH_ALLOW_INSECURE_LOCALHOST;else process.env.AUTH_ALLOW_INSECURE_LOCALHOST=oldLocal;
        if(oldEnv===undefined)delete process.env.NODE_ENV;else process.env.NODE_ENV=oldEnv;
        await new Promise(resolve=>server.close(resolve));
      }
    });
    await t.test('revocation immediately denies cert and existing exam, history preserved',async()=>{
      await asOwner(()=>admin.query('UPDATE user_certifications SET revoked_at=now() WHERE user_id=$1',[a]));
      assert.equal(await has(a,c['DP-300']),false);
      assert.equal((await call(exam,req('GET',{}, {session_id:ownSession},tokenA))).statusCode,404);
      assert.equal((await call(questions,req('GET',{}, {exam:'DP-300'},tokenA))).statusCode,403);
      assert.equal((await call(materials,req('GET',{}, {exam:'DP-300',id:labA},tokenA))).statusCode,403);
      await asOwner(async()=>assert.equal((await admin.query('SELECT * FROM exam_sessions WHERE id=$1',[ownSession])).rows.length,1));
    });
  } finally {
    if(require.cache[require.resolve('../lib/db')])await require('../lib/db').closePool();
    await close();
    delete process.env.ALLOW_LEGACY_UID;
  }
});
