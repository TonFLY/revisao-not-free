'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createRetriever,officialUrl,sourceUrls,excerpts,MAX_BYTES}=require('../lib/microsoft-learn');
const url='https://learn.microsoft.com/en-us/fabric/iq/ontology/how-to-use-ontology-graph';
const q={question:'Entity Types for an Ontology Materialized Graph',source_url:url},body={exam:'DP-600',message:'Where does the Delta Table requirement come from?'};
// Synthetic documentation fixture, not a call to the AI provider.
const article='---\ntitle: Ontology graph\nupdated_at: 2026-11-17T00:00:00Z\n---\n# Ontology graph\nMaterialize entities and relationships in a graph.\n## Limitations\nSources may be Delta tables in either lakehouses or mirrored databases. An entity backed by multiple tables is ineligible. Semantic model sources are not eligible.\n## Navigation\nOpen your workspace and review the entity types.';
const page=(text=article)=>new Response(text,{headers:{'content-type':'text/markdown'}});
test('only official HTTPS article URLs are allowed, without query tracking',()=>{
 assert.equal(officialUrl(url+'?secret=value#limitations'),url);
 for(const v of ['http://learn.microsoft.com/en-us/sql/a','https://learn.microsoft.com.evil.test/en-us/sql/a','https://user:pass@learn.microsoft.com/en-us/sql/a','https://127.0.0.1/en-us/sql/a','https://learn.microsoft.com/api/search','https://learn.microsoft.com:8443/en-us/sql/a'])assert.equal(officialUrl(v),null);
 assert.deepEqual(sourceUrls({...q,source_url:'https://evil.test',explanation:'See [Microsoft]('+url+').'}),[url]);
});
test('retrieves actual article content, prioritizes limitations, TTL caches public pages',async()=>{
 let calls=0,time=Date.now();const retrieve=createRetriever({local:()=>null,now:()=>time,fetch:async(u,args)=>{calls++;assert.equal(u,url+'?accept=text/markdown');assert.equal(args.redirect,'manual');assert.equal(args.headers.Authorization,undefined);return page();}});
 const first=await retrieve(q,body);assert.equal(first.status,'consulted');assert.match(first.sources[0].excerpt,/mirrored databases/);assert.match(first.sources[0].excerpt,/multiple tables/);assert.ok(Buffer.byteLength(first.sources[0].excerpt)<=MAX_BYTES);assert.equal(first.sources[0].cached,false);
 const second=await retrieve(q,body);assert.equal(calls,1);assert.equal(second.sources[0].cached,true);assert.equal(second.sources[0].consulted_at,first.sources[0].consulted_at);
 time+=16*60*1000;await retrieve(q,body);assert.equal(calls,2);
});
test('safe Microsoft redirect is followed, external redirect never fetched',async()=>{
 let calls=0;const retrieve=createRetriever({local:()=>null,fetch:async()=>{calls++;return new Response(null,{status:302,headers:{location:'https://evil.test/internal'}});}});
 await assert.rejects(retrieve(q,body),e=>e.status===424);assert.equal(calls,1);
 const urls=[];const ok=createRetriever({local:()=>null,fetch:async u=>{urls.push(u);return urls.length===1?new Response(null,{status:301,headers:{location:url}}):page();}});
 const r=await ok({...q,source_url:url.replace('/en-us','')},body);assert.equal(r.sources[0].url,url);assert.equal(urls.length,2);
});
test('when no link exists search stays on Learn and fetches article, not just search snippets',async()=>{
 const calls=[];const retrieve=createRetriever({local:()=>null,fetch:async(u,args)=>{calls.push(u);if(calls.length===1)return Response.json({results:[{url:'https://evil.test',title:'Ontology graph'},{url,title:'Ontology Materialized Graph',description:'Delta table limitations'}]});return page();}});
 const r=await retrieve({...q,source_url:null},body);assert.equal(r.discovery,'search');assert.equal(calls.length,2);assert.match(calls[0],/^https:\/\/learn.microsoft.com\/api\/search\?/);assert.match(r.sources[0].excerpt,/multiple tables/);
});
test('failed, empty, non-article, oversized and aborted retrieval fail closed',async()=>{
 for(const response of [new Response('unavailable',{status:503}),page(''),new Response('<h1>Sign in</h1>',{headers:{'content-type':'text/html'}}),page(article+'x'.repeat(351000))])await assert.rejects(createRetriever({local:()=>null,fetch:async()=>response})(q,body),e=>e.status===424);
 await assert.rejects(createRetriever({local:()=>null,fetch:async()=>Response.json({results:[]})})({...q,source_url:null},body),e=>e.status===424);
 const controller=new AbortController();controller.abort();await assert.rejects(createRetriever({local:()=>null,fetch:async(u,args)=>{args.signal.throwIfAborted();return page();}})(q,body,null,controller.signal),e=>e.status===499);
});
test('excerpts are bounded and do not silently imply a long section is complete',()=>{
 const text=excerpts('# Delta\n'+'Delta supported source '.repeat(2000),'Delta source',1000);assert.ok(Buffer.byteLength(text)<=1000);assert.match(text,/Seção parcial/);
});
