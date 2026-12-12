'use strict';
const crypto=require('node:crypto');
const fail=(message,status=400)=>Object.assign(new Error(message),{status});
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
function identity(body) {
  const exam=String(body.exam || ''),questionId=String(body.questionId ?? '');
  if(!/^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(exam) || !questionId || questionId.length>512)throw fail('Certificação ou questionId inválido.');
  return {exam,questionId};
}
function imageUpload(body) {
  const {exam,questionId}=identity(body),reference=String(body.reference || '');
  if(!reference || reference.length>4096 || typeof body.base64!=='string' || body.base64.length>4194304 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(body.base64))throw fail('Referência ou base64 inválido (máximo de 3 MiB por imagem).');
  const bytes=Buffer.from(body.base64,'base64');
  let mime=null;
  if(bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))mime='image/png';
  else if(bytes[0]===255 && bytes[1]===216 && bytes[2]===255)mime='image/jpeg';
  else if(/^GIF8[79]a$/.test(bytes.subarray(0,6).toString('ascii')))mime='image/gif';
  else if(bytes.subarray(0,4).toString()==='RIFF' && bytes.subarray(8,12).toString()==='WEBP')mime='image/webp';
  else if(bytes.subarray(4,8).toString()==='ftyp' && /avif|avis/.test(bytes.subarray(8,32).toString('ascii')))mime='image/avif';
  else if(/^\uFEFF?\s*(?:<\?xml[^?]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg(?:\s|>)/i.test(bytes.toString('utf8')))mime='image/svg+xml';
  if(!mime || !bytes.length || bytes.length>3145728)throw fail('Arquivo não é PNG, JPEG, GIF, WebP, AVIF ou SVG reconhecido.');
  const sha256=digest(bytes);
  if(body.sha256 && sha256!==body.sha256)throw fail('SHA-256 divergente; arquivo não enviado.');
  const asset=digest(JSON.stringify([exam,questionId,reference,sha256]));
  return {exam,questionId,reference,sha256,asset,bytes,mime,url:'/api/questions/certiace?asset='+asset};
}
function rewriteQuestion(question,images) {
  const replacements=new Map();
  for(const m of images)for(const value of [m.reference,m.localPath,m.local_path,m.url,m.original_url])if(value){replacements.set(value,m.uploadedUrl);replacements.set(value.replace(/&/g,'&amp;'),m.uploadedUrl);}
  const pattern=[...replacements.keys()].sort((a,b)=>b.length-a.length).map(x=>x.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|');
  const regex=pattern ? new RegExp(pattern,'g') : null;
  function walk(v,key='') {
    if(['original_url','reference','source_url','reference_links'].includes(key))return v;
    if(typeof v==='string')return regex ? v.replace(regex,x=>replacements.get(x)) : v;
    if(Array.isArray(v))return v.map(x=>walk(x,key));
    if(v && typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,walk(x,k)]));
    return v;
  }
  const out=walk(question);
  // interaction_json takes precedence in the existing normalizer. Rebuild it from the rewritten object.
  if(!out.interaction && out.interaction_json) {try{out.interaction=walk(JSON.parse(out.interaction_json));}catch{throw fail('interaction_json inválido.');}}
  out.interaction=out.interaction || {};
  out.interaction.images=images.map(m=>({questionId:m.questionId,reference:m.reference,original_url:m.url || m.original_url || m.reference,url:m.uploadedUrl,local_path:null,status:'uploaded',asset:m.asset}));
  if(out.case_study)out.interaction.case_study={title:out.case_study_title || '',content:out.case_study};
  out.interaction_json=JSON.stringify(out.interaction);
  // Detect accidental local references in rendered content, while preserving source metadata.
  const content=[out.question,out.explanation,out.option_a,out.option_b,out.option_c,out.option_d,out.case_study,out.interaction.options,out.interaction.slots,out.interaction.rows,out.interaction.code];
  if(/(?:["'(\s]|^)imagens\//i.test(JSON.stringify(content)))throw fail('Há referências locais sem upload confirmado.');
  return out;
}
module.exports={identity,imageUpload,rewriteQuestion,fail};
