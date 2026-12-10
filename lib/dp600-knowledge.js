'use strict';
const {cleanText}=require('./study-chat-domain');
const {readFileSync}=require('node:fs');
const {gunzipSync}=require('node:zlib');
const path=require('node:path');
const STOP=new Set(('a o as os um uma de da do das dos em no na nos nas para por com sem que qual quais como cada sua seu seus suas voce todos todas tem esta este esse essa isso ser sao ao aos ou e se nao sim mais menos sobre the a an of and or for to in on is are with from by this that what which your can must use using microsoft fabric please explique alternativa alternativas questao resposta gabarito correta correto errado errada precisa preciso quero duvida exigencia vem fonte fontes documentacao').split(/\s+/));
const ALIASES={
  relacoes:'relationship',relacionamento:'relationship',relacionamentos:'relationship',relationships:'relationship',
  modelo:'model',modelos:'model',models:'model',semantico:'semantic',semanticos:'semantic',
  tabelas:'table',tabela:'table',tables:'table',colunas:'column',coluna:'column',columns:'column',
  linhas:'row',linha:'row',rows:'row',medida:'measure',medidas:'measure',measures:'measure',
  seguranca:'security',permissao:'permission',permissoes:'permission',permissions:'permission',acesso:'access',
  atualizar:'refresh',atualizacao:'refresh',atualizacoes:'refresh',atualizaram:'refresh',
  armazenamento:'storage',modos:'mode',modo:'mode',filtros:'filter',filtro:'filter',filtrar:'filter',filters:'filter',
  soma:'sum',somar:'sum',agregar:'aggregate',agregacao:'aggregate',agregacoes:'aggregate',aggregation:'aggregate',
  janela:'window',janelas:'window',windows:'window',variavel:'variable',variaveis:'variable',variables:'variable',
  calculo:'calculation',calculos:'calculation',calculations:'calculation',grupos:'group',grupo:'group',groups:'group',
  entidades:'entity',entidade:'entity',entities:'entity',grafo:'graph',grafos:'graph',materializado:'materialized',
  compartilhado:'shared',compartilhar:'sharing',rotulo:'label',rotulos:'label',confidencialidade:'sensitivity',
  heranca:'inheritance',chave:'key',chaves:'key',espelhado:'mirrored',espelhamento:'mirroring',
  implantacao:'deployment',versoes:'version',estrela:'star',dimensao:'dimension',dimensoes:'dimension',
  desnormalizar:'denormalize',duplicados:'duplicate',nulos:'null',conexao:'connection',conexoes:'connection',
  importar:'import',importacao:'import',retorno:'return',formato:'format',formatacao:'format'
};
function tokens(value) {
  return (cleanText(value).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().match(/[a-z][a-z0-9_]{2,}|\b20\d{2}\b/g)||[]).filter(w=>!STOP.has(w)).map(w=>ALIASES[w]||w);
}
function clip(text,budget) {
  if(Buffer.byteLength(text)<=budget)return text;
  return Buffer.from(text).subarray(0,Math.max(0,budget)).toString('utf8').replace(/\uFFFD$/,'');
}
function sections(text) {
  return text.split(/(?=^#{1,6}\s)/m).flatMap(section=>{
    const heading=section.match(/^#{1,6}\s+.+/)?.[0]||'';
    if(Buffer.byteLength(section)<=2600)return [section.trim()];
    const out=[];let current=heading;
    for(const line of section.split('\n').slice(heading?1:0)){
      if(Buffer.byteLength(current+'\n'+line)>2300 && current!==heading){out.push(current.trim());current=heading+'\n[Continuação da seção]\n';}
      if(Buffer.byteLength(line)>2300){out.push((current+'\n'+clip(line,2300-Buffer.byteLength(current))).trim()+'\n[Trecho parcial]');current=heading;}
      else current+='\n'+line;
    }
    if(current.trim()&&current!==heading)out.push(current.trim());
    return out;
  }).filter(Boolean);
}
function createLocalRetriever(corpus) {
  const frequency=new Map();
  const articles=corpus.articles.map(article=>{
    const counts=new Map();for(const w of tokens(article.text))counts.set(w,(counts.get(w)||0)+1);
    for(const w of counts.keys())frequency.set(w,(frequency.get(w)||0)+1);
    return {article,counts,title:new Set(tokens(article.title+' '+new URL(article.url).pathname)),parts:null};
  });
  return function retrieve(question,body,caseDoc) {
    if(body.exam!=='DP-600')return null;
    const current=tokens(body.message),questionTokens=tokens([question.question,...(question.options||[]).map(o=>o.text||o.body),...['a','b','c','d','e','f'].map(k=>question['option_'+k]),JSON.stringify(question.interaction_json||question.interaction||''),caseDoc?.title].filter(Boolean).join(' '));
    const words=[...new Set([...current,...questionTokens])].slice(0,160),currentSet=new Set(current);
    const normalizeUrl=u=>String(u).replace(/https:\/\/learn\.microsoft\.com\/(?:[a-z]{2}-[a-z]{2}\/)?/,'https://learn.microsoft.com/en-us/').replace(/[?#].*$/,'').replace(/\/$/,'');
    const primary=new Set([question.source_url,...String(question.explanation||'').match(/https:\/\/learn\.microsoft\.com\/[^\s<>"'`]+/g)||[]].filter(Boolean).map(u=>normalizeUrl(u.replace(/[)\]},.;]+$/,''))));
    const idf=w=>Math.log(1+(articles.length-(frequency.get(w)||0)+0.5)/((frequency.get(w)||0)+0.5));
    const ranked=articles.map(record=>{
      let score=0,matches=0;
      for(const w of words)if(record.counts.has(w)){
        matches++;const tf=record.counts.get(w),boost=currentSet.has(w)?1.3:1;
        score+=idf(w)*boost*(tf/(tf+1.5)+(record.title.has(w)?2:0));
      }
      const exact=[record.article.url,...record.article.aliases||[]].some(u=>primary.has(normalizeUrl(u)));
      if(!exact){
        if(/^(?:Exercise|Knowledge check|Module assessment|Summary|Introduction)(?:\s|:|\s*-)/i.test(record.article.title))score*=0.4;
        if(['curriculum','module'].includes(record.article.kind))score*=0.65;
      }
      if(exact)score+=40;
      const distinctive=words.some(w=>w.length>3 && record.title.has(w) && (frequency.get(w)||0)<articles.length/10);
      return {record,score,matches,exact,distinctive};
    }).filter(r=>r.exact||(r.matches>=2&&r.score>=3)||r.distinctive).sort((a,b)=>b.score-a.score);
    if(!ranked.length)return null;
    // A comparison should not spend both slots on the same side (for example,
    // two OLS articles while omitting the RLS documentation).
    const first=ranked[0],rest=ranked.slice(1,40);
    rest.sort((a,b)=>{
      const diversity=r=>r.score+words.reduce((s,w)=>s+(r.record.title.has(w)&&!first.record.title.has(w)?idf(w)*(currentSet.has(w)?6:2):0),0)*(/^(?:Exercise|Knowledge check|Module assessment|Summary|Introduction)(?:\s|:)/i.test(r.record.article.title)?0.4:1);
      return diversity(b)-diversity(a);
    });
    const selected=[first,...rest.slice(0,1)],budget=Math.floor(6800/selected.length);
    const consulted_at=new Date().toISOString();
    const sources=selected.map(({record},index)=>{
      if(!record.parts)record.parts=sections(record.article.text).map((text,i)=>({text,i,words:new Set(tokens(text))}));
      const parts=record.parts.map(p=>({...p,score:words.reduce((s,w)=>s+(p.words.has(w)?idf(w)*(currentSet.has(w)?1.3:1):0),0)+(/^#{1,6}\s.*(?:limitation|restriction|supported|consideration)/im.test(p.text)?2:0)})).sort((a,b)=>b.score-a.score||a.i-b.i);
      const picked=[];let left=budget;
      for(const p of parts){if(left<180||picked.length>=3)break;const marker='\n[Trecho parcial; restante omitido.]';const truncated=Buffer.byteLength(p.text)>left;const text=truncated?clip(p.text,left-Buffer.byteLength(marker))+marker:p.text;picked.push({...p,text});left-=Buffer.byteLength(text)+2;}
      const a=record.article;
      return {id:index+1,title:a.title,url:a.url,consulted_at,updated_at:a.updated_at,snapshot_at:a.snapshot_at,origin:'local',cached:false,excerpt:picked.sort((a,b)=>a.i-b.i).map(p=>p.text).join('\n\n')};
    });
    return {status:'consulted',version:1,discovery:'local',corpus_version:corpus.built_at,sources};
  };
}
let retrieve;
function retrieveLocal(question,body,caseDoc) {
  if(body.exam!=='DP-600')return null;
  if(!retrieve)retrieve=createLocalRetriever(JSON.parse(gunzipSync(readFileSync(path.join(__dirname,'../knowledge/dp600-corpus.json.gz')))));
  return retrieve(question,body,caseDoc);
}
module.exports={createLocalRetriever,retrieveLocal,tokens,sections};
