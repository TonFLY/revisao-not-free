// Actual app HTML/styles, local API fixtures only. Requires Playwright + Chromium.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(require.resolve('playwright',{paths:[process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES||process.cwd()]}));
const root=path.join(__dirname,'..');
const question={id:42,exam:'DP-600',question:'Um Notebook deve gravar a soma de TotalIncludingTax por região em uma tabela Delta, substituindo-a a cada execução. Qual célula utilizar?',topic:'Lakehouse — Delta Lake, Spark e Notebooks',difficulty:'dificil',status:'pendente',origin:'real',question_type:'single_choice',correct:'C',option_a:'CREATE OR REPLACE TABLE parquet.`Tables/dbo/aggregate_sale_by_region` AS SELECT ...',option_b:'CREATE OR REPLACE TEMPORARY VIEW aggregate_sale_by_region AS SELECT ...',option_c:'CREATE OR REPLACE TABLE delta.`Tables/dbo/aggregate_sale_by_region` AS SELECT ...',option_d:'SELECT ... INTO parquet.`Tables/dbo/aggregate_sale_by_region` FROM delta.`Tables/dbo/fact_sale`',explanation:'A opção C persiste uma tabela Delta e substitui o resultado a cada execução.'};
const explanation='**O que pede:** somar por região e substituir uma tabela persistente.\n\n**A — não atende**\nUsa Parquet puro e ignora o controle transacional Delta. **Chave:** formato.\n\n**B — não atende**\nGuarda uma consulta temporária, sem persistir o resultado como tabela. **Chave:** TEMPORARY VIEW.\n\n**C — atende**\nCria ou substitui a tabela Delta com a soma por região. **Chave:** CREATE OR REPLACE TABLE.\n\n**D — não atende**\nUsa SELECT INTO do T-SQL, incompatível com esse comando Spark SQL. **Chave:** dialeto.\n\n**Para lembrar:** a tabela é o caderno preenchido; a view é a receita para consultar.\n\n**Pegadinha:** OR REPLACE substitui o objeto indicado; não transforma uma view em tabela.';
const frames=text=>'data: '+JSON.stringify({type:'meta',documentation:{status:'consulted',version:1,discovery:'local',sources:[{id:1,title:'Lakehouse and Delta tables',url:'https://learn.microsoft.com/en-us/fabric/data-engineering/lakehouse-and-delta-tables',consulted_at:new Date().toISOString(),cached:false,origin:'local',snapshot_at:'2026-11-28T20:00:00Z',excerpt:'# Delta tables\nA lakehouse uses the Delta format for managed tables.'}]}})+'\n\ndata: '+JSON.stringify({type:'delta',text})+'\n\ndata: '+JSON.stringify({type:'done',partial:false,usage:{input_tokens:700,output_tokens:350,total_tokens:1050}})+'\n\n';
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
 try{
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];let calls=[];
  page.on('pageerror',e=>{errors.push(e.message);console.error('APP ERROR',e.message);});
  await page.addInitScript(()=>{localStorage.setItem('review_session_v1',JSON.stringify({id:'test-session',name:'estudante',uid:'estudante',lastActivity:Date.now()}));localStorage.setItem('review_exam','DP-600');});
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.hostname!=='127.0.0.1')return route.abort();
   if(u.pathname==='/api/study-chat'){calls.push(route.request().postDataJSON());return route.fulfill({contentType:'text/event-stream; charset=utf-8',body:frames(explanation)});}
   if(u.pathname==='/api/questions')return route.fulfill({json:[question,{...question,id:43,question:'Uma segunda questão sobre Delta Lake.'}]});
   if(u.pathname==='/api/attempts'&&route.request().method()==='POST')return route.fulfill({json:{is_correct:true,correct_payload:{selected:'C'},status:'acertei'}});
   if(u.pathname.startsWith('/api/'))return route.fulfill({json:u.pathname.includes('feedback')?{feedback:[],difficulty_question_ids:[]}:u.pathname.includes('study-plan')?{plan:null,today:[],schedule:null}:[]});
   const file=path.join(root,'public',u.pathname==='/'?'index.html':u.pathname);
   if(!fs.existsSync(file))return route.fulfill({status:404,body:'Missing fixture resource'});
   return route.fulfill({path:file,contentType:file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.js')?'application/javascript; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':'application/json'});
  });
  await page.goto('http://127.0.0.1:4173/');await page.locator('#fc .fc-question').waitFor();
  await page.getByRole('button',{name:'Tirar dúvida',exact:true}).click();assert.equal(calls.length,0);assert.equal(await page.locator('[data-explain]').isDisabled(),true);
  await page.locator('[data-close]').click();
  await page.locator('#studyInteraction .fc-opt').filter({hasText:'CREATE OR REPLACE TABLE delta'}).click();
  await page.locator('#fc-next').waitFor({state:'visible'});await page.locator('[data-explain-current]').click();
  await page.locator('[data-access]').fill('testing-access-code');await page.locator('[data-send]').click();await page.locator('[data-status]').filter({hasText:'Resposta concluída'}).waitFor({state:'attached'});
  assert.equal(await page.locator('[data-draft]').evaluate(el=>el===document.activeElement),true);assert.equal(calls.length,1);assert.equal(calls[0].action,'explain_options');assert.deepEqual(calls[0].history,[]);assert.match(await page.locator('.chat-sources summary').textContent(),/Fontes/);assert.equal(await page.locator('.chat-message-user .chat-message-content').textContent(),'Explicar alternativas');assert.match(await page.locator('.chat-sources small').textContent(),/Cópia salva em/);
  await page.locator('[data-explain]').click();assert.equal(calls.length,1);assert.match(await page.locator('[data-status]').textContent(),/Nenhuma nova consulta/);
  const reading=async()=>{
   const panel=await page.locator('#studyChat').boundingBox(),messages=await page.locator('[data-messages]').boundingBox();
   assert.ok(messages.height/panel.height>.72,'reading has at least 72% of the tutor height');
   assert.ok(await page.locator('[data-status]').evaluate(el=>el.classList.contains('chat-sr-only')));
   assert.equal(await page.locator('[data-settings]').isVisible(),false);
   return {panel:Math.round(panel.height),messages:Math.round(messages.height)};
  };
  const readingDesktop=await reading();
  await page.getByRole('button',{name:'Opções do tutor',exact:true}).click();
  assert.equal(await page.locator('#chatWindowOptions').isVisible(),true);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#chatWindowOptions').isVisible(),false);
  assert.equal(await page.locator('#studyChat').isVisible(),true);
  assert.equal(await page.locator('[aria-label="Opções do tutor"]').evaluate(el=>el===document.activeElement),true);
  assert.equal(calls.length,1);
  // Question and tutor never overlap in either desktop layout.
  const fit=async side=>{
   const q=await page.locator('#fc').boundingBox(),t=await page.locator('#studyChat').boundingBox();
   assert.ok(side==='right'?q.x+q.width<t.x:t.x+t.width<q.x,'question and tutor are separate');
  };
  await fit('right');await page.locator('.question-tools').scrollIntoViewIfNeeded();
  fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});await page.screenshot({path:path.join(root,'artifacts/tutor-app-right.png')});
  await page.getByRole('button',{name:'Opções do tutor',exact:true}).click();await page.getByRole('button',{name:'À esquerda',exact:true}).click();await fit('left');await page.screenshot({path:path.join(root,'artifacts/tutor-app-left.png')});
  await page.setViewportSize({width:375,height:812});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const readingMobile=await reading();await page.screenshot({path:path.join(root,'artifacts/tutor-app-mobile.png')});
  await page.locator('.chat-sources summary').click();await page.locator('.chat-sources summary').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(root,'artifacts/tutor-docs-saved-mobile.png')});
  const send=await page.locator('[data-send]').boundingBox();assert.ok(send.y+send.height<=812&&send.x+send.width<=375);
  await page.locator('[data-close]').click();assert.ok(!(await page.locator('body').getAttribute('class')||'').includes('chat-docked'));
  assert.deepEqual(errors,[]);console.log({readingDesktop,readingMobile});console.log('PASS: actual app, correction gate, one-call explanation, cached replay, desktop dock separation on both sides, mobile composer, close restores layout.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
