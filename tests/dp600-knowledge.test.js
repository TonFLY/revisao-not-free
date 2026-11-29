'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {createLocalRetriever,tokens}=require('../lib/dp600-knowledge');
const {createRetriever}=require('../lib/microsoft-learn');
const {readFileSync}=require('node:fs'),{gunzipSync}=require('node:zlib'),{createHash}=require('node:crypto'),path=require('node:path');
const url='https://learn.microsoft.com/en-us/fabric/iq/ontology/how-to-use-ontology-graph';
const corpus={built_at:'2026-11-28T20:00:00Z',articles:[
 {url,title:'Materialize an Ontology Graph',text:'# Ontology graph\nA materialized graph projects entity types.\n## Limitations\nOnly Delta tables in lakehouses or mirrored databases are supported. Multiple backing tables are not eligible.',snapshot_at:'2026-11-28T20:00:00Z'},
 {url:'https://learn.microsoft.com/en-us/dax/rankx-function-dax',title:'RANKX function DAX',text:'# RANKX\nRanks an expression over table rows.\n## Parameters\nSpecify the table and expression used for ranking.',snapshot_at:'2026-11-28T20:00:00Z'}
]};
test('local evidence includes the saved content and accurate snapshot provenance',()=>{
 const r=createLocalRetriever(corpus)({question:'Entity Types for an Ontology Materialized Graph',source_url:url},{exam:'DP-600',message:'De onde vem Delta Table?'});
 assert.equal(r.discovery,'local');assert.equal(r.corpus_version,corpus.built_at);assert.equal(r.sources[0].origin,'local');assert.equal(r.sources[0].snapshot_at,corpus.articles[0].snapshot_at);assert.match(r.sources[0].excerpt,/mirrored databases/);assert.match(r.sources[0].excerpt,/Multiple backing/);assert.ok(r.sources.reduce((n,s)=>n+Buffer.byteLength(s.excerpt),0)<=7000);
});
test('local lookup does not need a source link and maps common Portuguese terms',()=>{
 assert.deepEqual(tokens('relações de tabelas e modelos semânticos'),['relationship','table','model','semantic']);
 const r=createLocalRetriever(corpus)({question:'Use RANKX para ordenar linhas de uma tabela'},{exam:'DP-600',message:'Explique RANKX e sua expression'});assert.match(r.sources[0].url,/rankx/);
});
test('unrelated subjects and other exams are not passed off as local evidence',()=>{
 const lookup=createLocalRetriever(corpus);assert.equal(lookup({question:'fotossíntese clorofila'},{exam:'DP-600',message:'Explique clorofila'}),null);assert.equal(lookup({question:'Ontology Graph'},{exam:'DP-300',message:'Explique'}),null);
});
test('successful local lookup never requests Microsoft over the network',async()=>{
 let fetches=0;const retrieve=createRetriever({local:createLocalRetriever(corpus),fetch:async()=>{fetches++;throw new Error('Network blocked');}});
 const r=await retrieve({question:'Ontology Materialized Graph',source_url:url},{exam:'DP-600',message:'Delta Tables?'});assert.equal(r.discovery,'local');assert.equal(fetches,0);
});
test('bundled snapshot is complete within the declared crawl and matches its manifest',()=>{
 const bytes=gunzipSync(readFileSync(path.join(__dirname,'../knowledge/dp600-corpus.json.gz'))),snapshot=JSON.parse(bytes),manifest=require('../knowledge/dp600-manifest.json');
 assert.equal(createHash('sha256').update(bytes).digest('hex'),manifest.corpus_sha256);assert.equal(snapshot.articles.length,manifest.articles);assert.ok(snapshot.articles.length>=400);assert.equal(Object.keys(snapshot.learning_paths).length,5);assert.deepEqual(manifest.failures,{});
 const urls=new Set(snapshot.articles.flatMap(a=>[a.url,...a.aliases]));
 for(const modules of Object.values(snapshot.learning_paths))for(const url of modules)assert.ok(urls.has(url),'missing curriculum module: '+url);
 for(const article of snapshot.articles)assert.equal(createHash('sha256').update(article.text).digest('hex'),article.content_sha256);
});
test('actual bundled evidence works with a blocked Microsoft network, including comparisons',async()=>{
 let calls=0;const retrieve=createRetriever({fetch:async()=>{calls++;throw new Error('Network blocked');}});
 const r=await retrieve({question:'Entity Types para o Materialized Graph de uma Ontology. Entity Type Key e Data Bindings.',source_url:url},{exam:'DP-600',message:'De onde vem a exigência de Delta Tables?'});
 assert.equal(calls,0);assert.equal(r.discovery,'local');assert.match(r.sources[0].excerpt,/only delta tables from lakehouses or mirrored databases/i);assert.match(r.sources[0].excerpt,/multiple backing tables/i);assert.ok(r.sources.reduce((n,s)=>n+Buffer.byteLength(s.excerpt),0)<=7000);
 const comparison=await retrieve({question:'Proteger tabelas e colunas em um semantic model Power BI'},{exam:'DP-600',message:'Qual a diferença entre RLS e OLS?'});
 assert.ok(comparison.sources.some(s=>/Object-Level Security/i.test(s.title)));assert.ok(comparison.sources.some(s=>/Row-level security/i.test(s.title)));assert.equal(calls,0);
});
