// Real app rendering, with local API/image fixtures only. No provider calls.
'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require(require.resolve('playwright',{paths:[process.env.CODEX_PRIMARY_RUNTIME_NODE_MODULES||process.cwd()]}));
const root=path.join(__dirname,'..'),base='https://raw.githubusercontent.com/TonFLY/imagens/6e6805c6f04d754cb016973b577522cb2ee6d19b/images/';
const image=n=>base+String(n).padStart(5,'0')+'.png';
const question={id:42,exam:'DP-600',topic:'DAX',difficulty:'dificil',status:'pendente',question_type:'single_choice',correct:'A',question:'Escolha a alternativa correta.\n![Diagrama da questão]('+image(6)+')',option_a:'[Imagem: '+image(7)+']',option_b:'[Imagem: '+image(8)+']',option_c:'[Imagem: '+image(9)+']',option_d:'[Imagem: '+image(10)+']',explanation:'Resolução em Markdown:\n![Resolução]('+image(11)+')\nFormato importado:\n[Imagem: '+image(12)+']'};
const svg='<svg xmlns="http://www.w3.org/2000/svg" width="800" height="180" viewBox="0 0 800 180"><rect width="800" height="180" fill="#fff"/><rect x="24" y="24" width="752" height="132" rx="6" fill="#ecf2f8" stroke="#718096"/><text x="48" y="80" fill="#142940" font-family="monospace" font-size="28">SUMX ( Sales, Sales[Amount] )</text><text x="48" y="125" fill="#365b9e" font-family="sans-serif" font-size="22">Imagem de teste de leitura</text></svg>';
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{})});
 try {
  const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[],requests=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.addInitScript(()=>{localStorage.setItem('review_session_v1',JSON.stringify({id:'image-session',name:'estudante',uid:'estudante',lastActivity:Date.now()}));localStorage.setItem('review_exam','DP-600');});
  await page.route('**/*',async route=>{
   const u=new URL(route.request().url());
   if(u.hostname==='raw.githubusercontent.com'){requests.push(route.request());return route.fulfill({contentType:'image/svg+xml',body:svg});}
   if(u.hostname!=='127.0.0.1')return route.abort();
   if(u.pathname==='/api/questions')return route.fulfill({json:[question]});
   if(u.pathname==='/api/study-chat')return route.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify({type:'delta',text:'![Imagem da resposta]('+image(13)+')'})+'\n\ndata: '+JSON.stringify({type:'done',partial:false,usage:{total_tokens:30}})+'\n\n'});
   if(u.pathname==='/api/attempts'&&route.request().method()==='POST')return route.fulfill({json:{is_correct:true,correct_payload:{selected:'A'},status:'acertei'}});
   if(u.pathname.startsWith('/api/'))return route.fulfill({json:u.pathname.includes('feedback')?{feedback:[],difficulty_question_ids:[]}:u.pathname.includes('study-plan')?{plan:null,today:[],schedule:null}:[]});
   const file=path.join(root,'public',u.pathname==='/'?'index.html':u.pathname);
   if(!fs.existsSync(file))return route.fulfill({status:404,body:''});
   return route.fulfill({path:file,contentType:file.endsWith('.html')?'text/html; charset=utf-8':file.endsWith('.js')?'application/javascript; charset=utf-8':file.endsWith('.css')?'text/css; charset=utf-8':'application/json'});
  });
  await page.goto('http://127.0.0.1:4173/');await page.locator('#fc .fc-question img').waitFor();
  assert.equal(await page.locator('#studyInteraction .fc-opt img').count(),4);
  for(const img of await page.locator('#studyInteraction .fc-opt img').all()){await img.scrollIntoViewIfNeeded();await img.evaluate(el=>el.decode());assert.ok(await img.evaluate(el=>el.naturalWidth>0));}
  assert.ok(!(await page.locator('#studyInteraction').textContent()).includes('[Imagem:'));
  await page.locator('#studyInteraction .fc-opt').first().locator('img').click();
  await page.locator('#fc-next').waitFor();
  assert.equal(await page.locator('.answer-key img').count(),1);assert.equal(await page.locator('.learn-correct .learn-text img').count(),2);
  assert.equal(await page.locator('.answer-key img').getAttribute('src'),image(7));
  for(const width of [1440,375,320]) {
   await page.setViewportSize({width,height:900});
   for(const img of await page.locator('#fc .study-text-image').all()) {
    await img.scrollIntoViewIfNeeded();await img.evaluate(el=>el.decode());
    const box=await img.boundingBox();assert.ok(box.width>0&&box.x>=0&&box.x+box.width<=width+1,'image fits '+width);
   }
  }
  assert.ok(requests.every(r=>!r.headers().referer));assert.deepEqual(errors,[]);
  fs.mkdirSync(path.join(root,'artifacts'),{recursive:true});await page.locator('.learn-correct .learn-text').scrollIntoViewIfNeeded();await page.screenshot({path:path.join(root,'artifacts/study-markdown-images-mobile.png')});
  await page.getByRole('button',{name:'Tirar dúvida',exact:true}).click();await page.locator('[data-draft]').fill('Mostre um exemplo.');await page.locator('[data-send]').click();
  await page.locator('[data-access]').fill('test-image-access');await page.locator('[data-send]').click();await page.locator('.chat-message-assistant img').waitFor();
  const tutorImage=page.locator('.chat-message-assistant img');await tutorImage.scrollIntoViewIfNeeded();await tutorImage.evaluate(el=>el.decode());assert.equal(await tutorImage.getAttribute('src'),image(13));assert.deepEqual(errors,[]);
  console.log('PASS: question, four image alternatives, answer key, both explanation formats, chat response, selection, image loading and layout at 1440/375/320 px.');
 } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
