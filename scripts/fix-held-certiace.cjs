'use strict';
const fs=require('fs'),path=require('path');
const db=require('../lib/db');
const {normalizeCapturedQuestion}=require('../lib/question-format');
const {createQuestionVersion}=require('../lib/repositories/questions');
const {rewriteQuestion}=require('../lib/certiace-package');
const {setPreparationCheckpoint,answersEquivalent}=require('./import-prepared.cjs');
const root='/var/lib/revisao/certiace_data', receiptPath='/tmp/certiace-import-receipt.json';
async function main(){
 const receipt=JSON.parse(fs.readFileSync(receiptPath,'utf8'));
 const held=receipt.mapping.filter(x=>x.action==='held-answer-conflict');
 if(!held.length){console.log(JSON.stringify({updated:0,held:0}));return;}
 const actor=await db.getUserByHandle(process.env.CERTIACE_IMPORT_ACTOR||'wellington');
 if(!actor)throw new Error('Import actor not found');
 let updated=0; const remaining=[];
 const questionFiles=new Map(),manifestFiles=new Map();
 for(const x of held){
  const dir=path.join(root,x.exam);
  if(!questionFiles.has(x.exam))questionFiles.set(x.exam,JSON.parse(fs.readFileSync(path.join(dir,'questoes_importacao.json'),'utf8')));
  if(!manifestFiles.has(x.exam))manifestFiles.set(x.exam,JSON.parse(fs.readFileSync(path.join(dir,'imagens.json'),'utf8')));
  const source=questionFiles.get(x.exam).find(q=>q.id===x.source);
  if(!source)throw new Error('Prepared question missing: '+x.source);
  const priorResult=await db.query(`SELECT qv.interaction,qv.answer_key,qv.question_type,qv.verified FROM questions q JOIN question_versions qv ON qv.id=q.current_version_id WHERE q.id=$1`,[x.id]);
  if(!priorResult.rowCount)throw new Error('Question missing: '+x.id);
  const prior=priorResult.rows[0];
  const media=[];
  for(const m of source.interaction?.images||[]){
   const found=await db.query('SELECT asset_key FROM certiace_media WHERE exam=$1 AND question_id=$2 AND reference=$3 ORDER BY created_at DESC LIMIT 1',[x.exam,source.id,m.reference]);
   if(found.rowCount)media.push({...m,uploadedUrl:'/api/questions/certiace?asset='+String(found.rows[0].asset_key).trim(),asset:String(found.rows[0].asset_key).trim()});
  }
  const item=normalizeCapturedQuestion(rewriteQuestion(source,media));
  if(prior.verified&&!answersEquivalent(prior,item)){remaining.push(x);continue;}
  setPreparationCheckpoint(item,source,source.id);
  await createQuestionVersion({actorUserId:actor.id,questionId:x.id,examCode:x.exam,patch:item});
  x.action='new-version';updated++;
 }
 receipt.mapping=receipt.mapping.map(x=>held.some(h=>h.exam===x.exam&&h.source===x.source)?(remaining.some(h=>h.exam===x.exam&&h.source===x.source)?x:{...x,action:'new-version'}):x);
 receipt.actions=receipt.mapping.reduce((a,x)=>(a[x.action]=(a[x.action]||0)+1,a),{});
 receipt.finishedAt=new Date().toISOString();
 fs.writeFileSync(receiptPath,JSON.stringify(receipt));
 console.log(JSON.stringify({updated,held:remaining.length,actions:receipt.actions}));
}
main().catch(e=>{console.error('FIX_HELD_FAILED',e.stack||e.message);process.exitCode=1;}).finally(()=>db.closePool());
