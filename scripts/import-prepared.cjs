'use strict';
// One-shot, resumable production import. Run only on the app host after migrations.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const db = require('../lib/db');
const { normalizeCapturedQuestion } = require('../lib/question-format');
const { importQuestions, createQuestionVersion } = require('../lib/repositories/questions');
const { imageUpload, rewriteQuestion } = require('../lib/certiace-package');
const { normalizeImport: normalizeCases } = require('../lib/case-studies-domain');
const { resolveCertificationId } = db;

const sha = x => crypto.createHash('sha256').update(x).digest('hex');
function setPreparationCheckpoint(item, sourceQuestion, sourceId=null) {
  const prior=item.interaction?.source||{};
  const source={...prior,preparation_sha256:sha(JSON.stringify(sourceQuestion))};
  if(sourceId){source.id=sourceId;source.question_id=sourceId;}
  item.interaction={...(item.interaction||{}),source};
  item.interaction_json=JSON.stringify(item.interaction);
  return item;
}
const normAnswerText=x=>String(x??'').normalize('NFKC').replace(/\s+/g,' ').trim().toLowerCase();
const stableValue=x=>Array.isArray(x)?`[${x.map(stableValue).join(',')}]`:x&&typeof x==='object'?`{${Object.keys(x).sort().map(k=>JSON.stringify(k)+':'+stableValue(x[k])).join(',')}}`:JSON.stringify(x);
function answersEquivalent(prior,item){
  const old=prior.answer_key, next=item.correct_payload??item.correct_json??item.correct;
  const type=prior.question_type||item.question_type;
  if(old==null||next==null)return false;
  if(type==='yes_no_matrix'){
    const a=prior.interaction?.rows||[],b=item.interaction?.rows||[];
    if(!a.length||a.length!==b.length)return false;
    const am=new Map(a.map(r=>[normAnswerText(r.text),old[r.id]])),bm=new Map(b.map(r=>[normAnswerText(r.text),next[r.id]]));
    return am.size===bm.size&&a.every(r=>am.has(normAnswerText(r.text))&&am.get(normAnswerText(r.text))===bm.get(normAnswerText(r.text)));
  }
  if(type==='hotspot_dropdown'){
    const a=prior.interaction?.slots||[],b=item.interaction?.slots||[];
    if(!a.length||a.length!==b.length)return false;
    return a.every((s,i)=>{
      const t=b[i]; if(s.label&&t?.label&&normAnswerText(s.label)!==normAnswerText(t.label))return false;
      const av=old[s.id],bv=next[t.id];
      const ao=s.options?.find(o=>(typeof o==='object'?o.id:o)===av);
      const bo=t.options?.find(o=>(typeof o==='object'?o.id:o)===bv);
      return normAnswerText(ao?.text??av)===normAnswerText(bo?.text??bv);
    });
  }
  if(type==='single_choice'||type==='multi_select'){
    const list=x=>{const v=x&&typeof x==='object'&&!Array.isArray(x)?(x.selected??x.correct):x;return(Array.isArray(v)?v:[v]).map(normAnswerText).sort();};
    return stableValue(list(old))===stableValue(list(next));
  }
  return stableValue(old)===stableValue(next);
}
const read = p => JSON.parse(fs.readFileSync(p, 'utf8'));
const actorName = process.env.CERTIACE_IMPORT_ACTOR || 'wellington';

async function main() {
  const root=path.resolve(process.argv[2] || '');
  const dry=process.argv.includes('--dry-run');
  if(!process.argv[2] || !fs.existsSync(root)) throw new Error('Prepared package directory required');
  const exams=fs.readdirSync(root).filter(x=>fs.existsSync(path.join(root,x,'questoes_importacao.json'))).sort();
  const actor = await db.getUserByHandle(actorName);
  if (!actor) throw new Error('Import actor not found');
  const all = [];
  for (const exam of exams) {
    const dir=path.join(root,exam), questions=read(path.join(dir,'questoes_importacao.json'));
    const images=read(path.join(dir,'imagens.json'));
    const cases=read(path.join(dir,'cases_revisados_'+exam+'.json'));
    if (!Array.isArray(questions) || !Array.isArray(images) || cases.version!=='1.0' || !Array.isArray(cases.cases)) throw new Error('Invalid package: '+exam);
    for(const q of questions) { if(q.exam!==exam || !q.id || !q.question) throw new Error('Invalid question record: '+exam); all.push({exam,dir,q}); }
  }
  console.log(JSON.stringify({phase:'preflight',exams:exams.length,questions:all.length,cases:exams.reduce((n,e)=>n+read(path.join(root,e,'cases_revisados_'+e+'.json')).cases.length,0),dry}));
  if(dry) return;
  const sourceIds=all.map(x=>x.q.id);
  const existingRows=await db.query(`SELECT q.id,qv.id version_id,qv.version_no,qv.interaction,qv.answer_key,qv.question_type,qv.verified FROM questions q JOIN question_versions qv ON qv.id=q.current_version_id WHERE qv.interaction->'source'->>'id'=ANY($1::text[])`,[sourceIds]);
  const existingBySource=new Map(existingRows.rows.map(x=>[x.interaction?.source?.id,{...x,exam:x.interaction?.source?.exam}]));
  const mediaMap=new Map(); let mediaUploaded=0;
  for(const exam of exams) {
    await db.resolveCertificationId(exam);
    const dir=path.join(root,exam);
    for(const m of read(path.join(dir,'imagens.json'))) {
      if(m.status!=='complete' || !m.localPath) continue;
      const f=path.resolve(dir,m.localPath); if(!f.startsWith(path.resolve(dir)+path.sep) || !fs.existsSync(f)) throw new Error('Missing/unsafe image '+exam+'/'+m.questionId);
      const bytes=fs.readFileSync(f); if(sha(bytes)!==m.sha256) throw new Error('Image hash mismatch '+m.questionId);
      const result=imageUpload({exam,questionId:m.questionId,reference:m.reference,base64:bytes.toString('base64'),sha256:m.sha256});
      await db.query(`INSERT INTO certiace_media(asset_key,exam,question_id,reference,sha256,mime_type,byte_size,data) VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(asset_key) DO NOTHING`,[result.asset,exam,m.questionId,m.reference,m.sha256,result.mime,bytes.length,bytes]);
      mediaMap.set(exam+'|'+m.questionId+'|'+m.reference,{...m,uploadedUrl:result.url,asset:result.asset}); mediaUploaded++;
    }
  }
  const mapped=[]; const inserted={}; const batchResults=[];
  async function processExam(exam) {
    const dir=path.join(root,exam), rows=read(path.join(dir,'questoes_importacao.json'));
    const cases=read(path.join(dir,'cases_revisados_'+exam+'.json'));
    await db.resolveCertificationId(exam);
    for(const q of rows) {
      const ims=(q.interaction?.images||[]).map(m=>mediaMap.get(exam+'|'+q.id+'|'+m.reference)).filter(Boolean);
      const rewritten=rewriteQuestion(q,ims);
      const item=normalizeCapturedQuestion(rewritten);
      const prior=existingBySource.get(q.id);
      if(prior) {
        if(prior.interaction?.source?.preparation_sha256===sha(JSON.stringify(q))) { mapped.push({exam,source:q.id,id:prior.id,action:'already-imported'}); continue; }
        if(prior.verified===true&&!answersEquivalent(prior,item)) { mapped.push({exam,source:q.id,id:prior.id,action:'held-answer-conflict'}); continue; }
        setPreparationCheckpoint(item,q);
        await createQuestionVersion({actorUserId:actor.id,questionId:prior.id,examCode:exam,patch:item});
        mapped.push({exam,source:q.id,id:prior.id,action:'new-version'});
      } else {
        setPreparationCheckpoint(item,q,q.id);
        (inserted[exam] ||= []).push(item);
      }
    }
    const batch=inserted[exam]||[];
    for(let i=0;i<batch.length;i+=50) {
      const chunk=batch.slice(i,i+50);
      const result=await importQuestions({actorUserId:actor.id,defaultExam:exam,items:chunk});
      if(result.rejected) throw new Error('Rejected import rows '+exam+': '+result.rejected);
      batchResults.push({exam,received:chunk.length,inserted:result.inserted,reactivated:result.reactivated,reused_existing:result.reused_existing,published:result.published,conflicts:result.conflicts,rejected:result.rejected});
      for(let j=0;j<result.question_ids.length;j++) mapped.push({exam,source:chunk[j]?.interaction?.source?.id,id:result.question_ids[j],action:'processed-by-dedup-importer'});
    }
    const normalized=[];
    for(let i=0;i<cases.cases.length;i+=20) normalized.push(...normalizeCases({version:cases.version,cases:cases.cases.slice(i,i+20)}));
    await db.withTransaction(async client=>{
      const cert=await resolveCertificationId(exam,client);
      for(const doc of normalized) {
        const fingerprint=sha(JSON.stringify(doc));
        await client.query(`INSERT INTO case_studies(certification_id,fingerprint,legacy_case_key,title,document,status) VALUES($1,$2,$3,$4,$5,'published') ON CONFLICT(fingerprint) DO NOTHING`,[cert,fingerprint,doc.id,doc.title,JSON.stringify(doc)]);
      }
    });
  }
  // The only exact cross-exam stem collisions are DP-600/DP-700; keep that pair sequential.
  const special=exams.filter(e=>e==='DP-600'||e==='DP-700');
  const remaining=exams.filter(e=>e!=='DP-600'&&e!=='DP-700');
  const lanes=[special,[],[],[]];
  remaining.forEach((exam,i)=>lanes[1+(i%3)].push(exam));
  await Promise.all(lanes.map(async lane=>{for(const exam of lane) await processExam(exam);}));
  const out={finishedAt:new Date().toISOString(),exams:exams.length,questions:mapped.length,actions:mapped.reduce((a,x)=>(a[x.action]=(a[x.action]||0)+1,a),{}),importResults:batchResults.reduce((a,x)=>{for(const k of ['received','inserted','reactivated','reused_existing','published','conflicts','rejected'])a[k]=(a[k]||0)+Number(x[k]||0);return a;},{}),mediaUploaded,mapping:mapped};
  fs.writeFileSync('/tmp/certiace-import-receipt.json',JSON.stringify(out));
  console.log(JSON.stringify({...out,mapping:undefined}));
}
if(require.main===module) main().catch(e=>{console.error('IMPORT_FAILED',e.stack||e.message);process.exitCode=1;}).finally(()=>db.closePool());
module.exports={setPreparationCheckpoint,answersEquivalent};
