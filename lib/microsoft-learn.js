'use strict';
// Public documentation only. No provider key, user/profile, history or answer key
// is ever forwarded to Microsoft. Fetching a page is not proof an answer is right.
const { cleanText } = require('./study-chat-domain');
const HOST = 'learn.microsoft.com', TTL = 15 * 60 * 1000, MAX_BYTES = 7000;
const STOP = new Set(('a o as os um uma de da do das dos em no na nos nas para por com sem que qual quais como cada sua seu seus suas voce todos todas tem tenha esta este esse essa isso ser sao sao ao aos ou e se nao sim mais menos sobre the a an of and or for to in on is are with from by this that what which your can must use using microsoft fabric sql server please explique alternativa alternativas questao resposta gabarito correta correto errado errada exige precisa selecionar configurados configurado entidade entidades tabela tabelas dados um dois duas tipo tipos preciso quero duvida exigencia vem fonte fontes documentação documentacao').split(/\s+/));
function terms(text) {
  return [...new Set(cleanText(text).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().match(/[a-z][a-z0-9_-]{2,}|\b20\d{2}\b/g) || [])].filter(w=>!STOP.has(w));
}
function officialUrl(value) {
  try {
    const u = new URL(value);
    if (u.protocol !== 'https:' || u.hostname !== HOST || u.port || u.username || u.password || !/^\/(?:[a-z]{2}-[a-z]{2}\/)?(?:fabric|power-bi|sql|azure|dax|analysis-services|power-query|training)\//i.test(u.pathname)) return null;
    if(!/^\/[a-z]{2}-[a-z]{2}\//i.test(u.pathname)) u.pathname='/en-us'+u.pathname;
    u.search=''; u.hash=''; return u.href;
  } catch { return null; }
}
function sourceUrls(question, caseDoc) {
  const texts = [question.source_url,question.explanation,question.why_correct,caseDoc?.source_url];
  return [...new Set(texts.flatMap(v=>String(v || '').match(/https:\/\/[^\s<>"'`]+/g) || []).map(v=>officialUrl(v.replace(/[)\]},.;]+$/,''))).filter(Boolean))].slice(0,2);
}
function bounded(text, bytes) {
  if (Buffer.byteLength(text)<=bytes) return text;
  let out = Buffer.from(text).subarray(0,bytes).toString('utf8');
  return out.replace(/\uFFFD$/,'');
}
function documentText(raw) {
  const front = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(raw);
  const title = front?.[1].match(/^title:\s*(.+)$/m)?.[1]?.replace(/^['"]|['"]$/g,'') || raw.match(/^#\s+(.+)$/m)?.[1];
  const updated = front?.[1].match(/^updated_at:\s*(.+)$/m)?.[1];
  const text = (front ? raw.slice(front[0].length) : raw).trim();
  if (!title || text.length<120 || !/^#{1,6}\s/m.test(text)) throw new Error('Not an article');
  return {title:cleanText(title).slice(0,220), updated_at:updated?.trim() || null,text};
}
function excerpts(text, query, budget) {
  const words = terms(query);
  const sections = text.split(/(?=^#{1,6}\s)/m).map((text,index)=>({text:text.trim(),index})).filter(s=>s.text);
  for (const section of sections) {
    const heading=terms(section.text.split('\n')[0]), content=new Set(terms(section.text));
    section.score=words.reduce((score,w)=>score+(content.has(w)?1:0)+(heading.includes(w)?3:0),0);
    // Eligibility/limitations often contain the exception that an overview omits.
    if (/^#{1,6}\s.*(?:limitation|restriction|supported|consideration|limitaç|restriç)/im.test(section.text)) section.score+=3;
  }
  const selected=[]; let remaining=budget;
  for(const section of sections.sort((a,b)=>b.score-a.score || a.index-b.index)) {
    if(remaining<200 || selected.length===3) break;
    // Whole short sections; long sections carry an explicit truncation marker.
    const fragment=bounded(section.text,Math.min(remaining,3500));
    const clipped=fragment.length<section.text.length;
    const marker='\n[Seção parcial; demais trechos omitidos.]';
    const value=clipped ? bounded(fragment,Math.max(0,remaining-Buffer.byteLength(marker)))+marker : fragment;
    selected.push({index:section.index,text:value}); remaining-=Buffer.byteLength(value)+2;
  }
  return selected.sort((a,b)=>a.index-b.index).map(s=>s.text).join('\n\n');
}
function searchQuery(question, body) {
  const options=question.options || ['a','b','c','d','e','f'].map(k=>({text:question['option_'+k]}));
  const topic=[question.question,...options.map(o=>o.text||o.body),body.message].filter(Boolean).join(' ');
  const product=['DP-600','DP-700'].includes(body.exam)?'Microsoft Fabric':'Microsoft SQL Server Azure SQL';
  const words=terms(topic).slice(0,14);
  return {query:(product+' '+words.join(' ')).slice(0,230),topic};
}
async function readBounded(response, max) {
  if (!response.body || Number(response.headers.get('content-length'))>max) { await response.body?.cancel(); throw new Error('Document too large'); }
  const reader=response.body.getReader(), chunks=[]; let bytes=0;
  try { for(;;) { const {done,value}=await reader.read(); if(done) break; bytes+=value.byteLength; if(bytes>max) throw new Error('Document too large'); chunks.push(Buffer.from(value)); } }
  finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
  return Buffer.concat(chunks).toString('utf8');
}
function createRetriever({fetch:fetcher=globalThis.fetch,now=Date.now,local=require('./dp600-knowledge').retrieveLocal}={}) {
  // Per-instance bounded TTL cache of public pages, never conversations or keys.
  const cache=new Map();
  async function request(url, signal, markdown=false, redirects=0) {
    const response=await fetcher(url,{signal,redirect:'manual',headers:{Accept:markdown?'text/markdown':'application/json'}});
    if([301,302,303,307,308].includes(response.status)) {
      const next=officialUrl(new URL(response.headers.get('location'),url).href);
      await response.body?.cancel();
      if(!markdown || !next || redirects>=2) throw new Error('Unsafe redirect');
      return request(next+'?accept=text/markdown',signal,true,redirects+1);
    }
    if(!response.ok) { await response.body?.cancel(); throw new Error('Documentation unavailable'); }
    const type=response.headers.get('content-type') || '';
    if(!(markdown ? /text\/(?:markdown|plain)/i : /application\/json/i).test(type)) { await response.body?.cancel(); throw new Error('Unexpected documentation format'); }
    return {url:officialUrl(url),raw:await readBounded(response,markdown?350000:150000)};
  }
  async function article(url,signal) {
    const cached=cache.get(url);
    if(cached && now()-cached.time<TTL) return {...cached.value,cached:true};
    const result=await request(url+'?accept=text/markdown',signal,true);
    const value={...documentText(result.raw),url:result.url,consulted_at:new Date(now()).toISOString()};
    cache.delete(url); cache.set(url,{time:now(),value});
    while(cache.size>32) cache.delete(cache.keys().next().value);
    return {...value,cached:false};
  }
  return async function retrieve(question,body,caseDoc,parentSignal) {
    if(parentSignal?.aborted)throw Object.assign(new Error('Consulta interrompida.'),{status:499});
    // DP-600 uses the versioned bundled snapshot first; never a paid AI search.
    const saved=local(question,body,caseDoc);
    if(saved)return saved;
    const signal=AbortSignal.any([...(parentSignal?[parentSignal]:[]),AbortSignal.timeout(12000)]);
    const {query,topic}=searchQuery(question,body);
    let urls=sourceUrls(question,caseDoc),discovery='question';
    try {
      if(!urls.length) {
        discovery='search';
        const url=new URL('https://learn.microsoft.com/api/search');
        url.searchParams.set('search',query);url.searchParams.set('locale','en-us');url.searchParams.set('$top','5');
        const result=JSON.parse((await request(url.href,signal)).raw);
        const words=terms(topic);
        urls=(result.results || []).map(r=>({url:officialUrl(r.url),score:words.filter(w=>terms(r.title+' '+r.description).includes(w)).length})).filter(r=>r.url && r.score>=2).sort((a,b)=>b.score-a.score).map(r=>r.url);
        urls=[...new Set(urls)].slice(0,2);
      }
      if(!urls.length) throw new Error('No relevant documentation');
      const results=await Promise.allSettled(urls.map(url=>article(url,signal)));
      const pages=results.filter(r=>r.status==='fulfilled').map(r=>r.value);
      if(!pages.length || parentSignal?.aborted) throw new Error('Documentation unavailable');
      const sources=pages.map((page,index)=>({id:index+1,title:page.title,url:page.url,consulted_at:page.consulted_at,updated_at:page.updated_at,cached:page.cached,excerpt:excerpts(page.text,topic,Math.floor(MAX_BYTES/pages.length)-120)}));
      return {status:'consulted',version:1,discovery,sources};
    } catch {
      throw Object.assign(new Error('Não foi possível consultar documentação relevante da Microsoft Learn. O tutor não gerou uma resposta nem consumiu tokens da IA. Tente novamente ou confira o link de documentação cadastrado na questão.'),{status:424});
    }
  };
}
module.exports={createRetriever,officialUrl,sourceUrls,excerpts,searchQuery,MAX_BYTES};
