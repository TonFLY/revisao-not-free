// Run with Node and Playwright installed (or CODEX_PRIMARY_RUNTIME_NODE_MODULES).
// All provider traffic is simulated. No credentials or external API calls.
const assert=require('node:assert/strict');
const http=require('node:http');
const fs=require('node:fs');
const path=require('node:path');
const {chromium}=require(require.resolve('playwright',{paths:[process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES||process.cwd()]}));
const root=path.join(__dirname,'..');
let requests=[],mode='normal';
const fixture=`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/study-ui.css"><link rel="stylesheet" href="/daily-mission.css"><link rel="stylesheet" href="/study-chat.css"></head><body><main id="reviewApp" style="padding:24px;max-width:800px"><h1>Lakehouse · Delta Lake</h1><p>Um Notebook deve substituir a soma de vendas por região a cada execução.</p><button id="open">Tirar dúvida</button><button id="next">Próxima questão</button></main><script>window.sessionId='fixture-session';window.listeners=[];window.ReviewSession={get:()=>({id:sessionId}),subscribe:f=>listeners.push(f)};window.StudyUI={confirm:async()=>true};</script><script src="/study-text.js"></script><script src="/study-timer-window.js"></script><script src="/study-chat.js"></script><script>window.q={uid:'wellington',exam:'DP-600',kind:'question',question_id:1,label:'DP-600 · Questão 1',preview:'Por que usar CREATE OR REPLACE TABLE em Delta?',revealed:true};function bind(){StudyChat.setQuestion(()=>q)}bind();document.getElementById('open').onclick=function(){StudyChat.open(this)};document.getElementById('next').onclick=()=>{q={...q,question_id:q.question_id+1,label:'DP-600 · Questão '+(q.question_id+1)};bind()};</script></body></html>`;
const server=http.createServer(async(req,res)=>{
 if(req.url==='/__chat-test'){res.setHeader('content-type','text/html');return res.end(fixture);}
 if(req.url==='/api/study-chat'){
  let raw='';for await(const c of req)raw+=c;requests.push(JSON.parse(raw));
  if(mode==='error'){res.writeHead(429,{'content-type':'application/json'});return res.end(JSON.stringify({error:'Limite de uso. Aguarde.'}));}
  res.writeHead(200,{'content-type':'text/event-stream'});
  res.write('data: '+JSON.stringify({type:'meta',documentation:{status:'consulted',version:1,sources:[{id:1,title:'Lakehouse and Delta tables',url:'https://learn.microsoft.com/en-us/fabric/data-engineering/lakehouse-and-delta-tables',consulted_at:new Date().toISOString(),cached:false,excerpt:'# Delta tables\nA lakehouse uses the Delta format for managed tables.'}]}})+'\n\n');
  res.write('data: '+JSON.stringify({type:'delta',text:'**Delta** mantém o log de transações.\n\n```sql\nCREATE OR REPLACE TABLE dbo.total\nAS SELECT Region, SUM(Amount) AS Total\nFROM dbo.sales GROUP BY Region;\n```\n<script>window.pwned=true</script>'})+'\n\n');
  const timer=setTimeout(()=>{res.end('data: '+JSON.stringify({type:'done',usage:{total_tokens:550},partial:false})+'\n\n');},mode==='slow'?2500:80);
  res.on('close',()=>clearTimeout(timer));return;
 }
 const name=path.basename(req.url.split('?')[0]),file=path.join(root,'public',name);
 if(!fs.existsSync(file)){res.writeHead(404);return res.end();}
 res.setHeader('content-type',name.endsWith('.css')?'text/css':'application/javascript');fs.createReadStream(file).pipe(res);
});
(async()=>{
 await new Promise(r=>server.listen(process.env.CHAT_FIXTURE_ONLY?4173:0,'0.0.0.0',r));
 if(process.env.CHAT_FIXTURE_ONLY){console.log('Fixture ready: http://127.0.0.1:4173/__chat-test');return;}
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
 try {
  const page=await browser.newPage({viewport:{width:1440,height:900}});const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('PAGE ERROR:',e.message);});
  await page.goto(`http://127.0.0.1:${server.address().port}/__chat-test`);
  await page.locator('#open').click();await page.locator('[data-draft]').fill('Por que a B está errada?');assert.equal(requests.length,0,'opening and typing are free');
  await page.locator('[data-send]').click();assert.equal(requests.length,0,'missing access code is free');
  await page.locator('[data-access]').fill('testing-access-code');await page.locator('[data-send]').click();
  await page.getByText('Resposta concluída.',{exact:false}).waitFor({state:'attached'});assert.equal(requests.length,1);assert.equal(requests[0].question_id,1);assert.deepEqual(requests[0].history,[]);assert.equal(await page.evaluate(()=>window.pwned),undefined);
  assert.equal(await page.locator('.chat-message-content pre').count(),1);
  await page.locator('[data-window-action="minimize"]').click();assert.equal(requests.length,1);await page.locator('[data-window-action="minimize"]').click();
  await page.locator('[data-draft]').fill('E no SQL Server?');await page.locator('[data-draft]').press('Enter');await page.getByText('Resposta concluída.',{exact:false}).waitFor({state:'attached'});assert.equal(requests.length,2);assert.equal(requests[1].history.length,2);
  await page.evaluate(()=>document.getElementById('next').click());assert.equal(await page.locator('.chat-message').count(),0);assert.equal(requests.length,2);
  mode='error';await page.locator('[data-draft]').fill('Uma dúvida preservada');await page.locator('[data-send]').click();await page.getByText('Limite de uso. Aguarde.',{exact:true}).waitFor();assert.equal(await page.locator('[data-draft]').inputValue(),'Uma dúvida preservada');assert.equal(await page.locator('.chat-message').count(),0);assert.equal(requests.length,3);
  mode='normal';await page.locator('[data-send]').click();await page.getByText('Resposta concluída.',{exact:false}).waitFor({state:'attached'});assert.equal(requests.length,4);assert.equal(requests[3].question_id,2);assert.deepEqual(requests[3].history,[]);
  await page.evaluate(()=>{q={...q,question_id:1,label:'DP-600 · Questão 1'};bind()});assert.equal(await page.locator('.chat-message').count(),4);assert.equal(requests.length,4);
  // Capture desktop and verify all interactive controls remain reachable on narrow screens.
  fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});
  await page.screenshot({path:path.join(root,'artifacts/study-chat-desktop.png')});
  for(const width of [320,360,375,430,480,768,1440]){
   await page.setViewportSize({width,height:800});await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   const box=await page.locator('#studyChat').boundingBox();assert.ok(box.x>=0&&box.y>=0&&box.x+box.width<=width+1,'window fits '+width);
   const send=await page.locator('[data-send]').boundingBox();assert.ok(send.x>=0&&send.x+send.width<=width+1&&send.y+send.height<=800,'send accessible '+width);
  }
  await page.setViewportSize({width:375,height:812});await page.screenshot({path:path.join(root,'artifacts/study-chat-mobile.png')});
  // Refresh restores conversation but makes no provider request.
  await page.reload();await page.locator('#open').click();assert.equal(await page.locator('.chat-message').count(),4);assert.equal(requests.length,4);
  await page.getByRole('button',{name:'Opções do tutor',exact:true}).click();await page.locator('[data-settings] summary').click();await page.locator('[data-access]').fill('testing-access-code');
  mode='slow';await page.locator('[data-draft]').fill('Resposta demorada');await page.locator('[data-send]').click();await page.getByText('Respondendo…',{exact:true}).waitFor();await page.evaluate(()=>document.getElementById('next').click());await page.locator('[data-stop]').waitFor({state:'hidden'});assert.equal(await page.locator('.chat-message').count(),2,'new question keeps only its conversation');assert.equal(await page.locator('[data-draft]').isEnabled(),true);
  await page.evaluate(()=>{listeners.forEach(f=>f(null));});assert.equal(await page.locator('#studyChat').isHidden(),true);assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).some(k=>k.startsWith('review-chat-v1:'))),false);
  assert.deepEqual(errors,[]);console.log('PASS: zero idle calls, stream, XSS, per-question history, refresh, error preservation, cancel/navigation, logout, and 7 responsive widths.');
 } finally {await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
