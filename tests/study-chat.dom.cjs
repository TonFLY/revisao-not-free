// Functional DOM tests. Requires jsdom (CHAT_TEST_NODE_MODULES may point to its node_modules).
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {JSDOM}=require(require.resolve('jsdom',{paths:[process.env.CHAT_TEST_NODE_MODULES||process.cwd()]}));
const tick=()=>new Promise(resolve=>setTimeout(resolve,10));
async function until(check){for(let i=0;i<100;i++){if(check())return;await tick();}throw new Error('Timed out waiting for DOM state');}
(async()=>{
 const dom=new JSDOM('<!doctype html><main id="reviewApp"><button id="open">Tirar dúvida</button></main>',{url:'https://review.test',runScripts:'outside-only',pretendToBeVisual:true});
 const win=dom.window,doc=win.document;let subscribers=[],calls=[],pending=null,mode='normal';
 win.TextEncoder=TextEncoder;win.TextDecoder=TextDecoder;win.AbortController=AbortController;
 win.ReviewSession={get:()=>({id:'session-1'}),subscribe:f=>subscribers.push(f)};win.StudyUI={confirm:async()=>true};
 win.fetch=async(url,args)=>{
  const body=JSON.parse(args.body);calls.push(body);
  if(mode==='error')return Response.json({error:'Limite atingido.'},{status:429});
  const stream=new ReadableStream({start(c){
   c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({type:'meta',documentation:{status:'consulted',version:1,discovery:'local',sources:[{id:1,title:'Lakehouse and Delta tables',url:'https://learn.microsoft.com/en-us/fabric/data-engineering/lakehouse-and-delta-tables',consulted_at:new Date().toISOString(),cached:false,origin:'local',snapshot_at:'2026-11-28T20:00:00Z',excerpt:'# Delta tables\nA lakehouse uses the Delta format for managed tables.'}]}})+'\n\n'));
   c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({type:'delta',text:'**Delta**\n```sql\nSELECT 1;\n```\n<script>window.pwned=true</script>'})+'\n\n'));
   const done=()=>{try{c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({type:'done',usage:{total_tokens:123},partial:false})+'\n\n'));c.close();}catch{}};
   if(mode==='slow')pending=done;else setTimeout(done,5);
   args.signal.addEventListener('abort',()=>{try{c.error(new DOMException('Aborted','AbortError'));}catch{}});
  }});return new Response(stream,{headers:{'content-type':'text/event-stream'}});
 };
 for(const file of ['study-text.js','study-timer-window.js','study-chat.js'])win.eval(fs.readFileSync(path.join(__dirname,'../public',file),'utf8'));
 let q={uid:'wellington',exam:'DP-600',kind:'question',question_id:1,label:'DP-600 · Questão 1',preview:'Delta Lake',revealed:true};
 const bind=()=>win.StudyChat.setQuestion(()=>q),$=s=>doc.querySelector(s),input=(selector,value)=>{$(selector).value=value;$(selector).dispatchEvent(new win.Event('input',{bubbles:true}));};
 bind();assert.equal(calls.length,0);win.StudyChat.open($('#open'));input('[data-draft]','Por que B?');assert.equal(calls.length,0);
 $('[data-send]').click();assert.equal(calls.length,0);assert.equal($('[data-settings]').open,true);assert.equal($('.study-window-options').hidden,false);
 input('[data-access]','test-access-code');$('[data-send]').click();await until(()=>$('[data-status]').textContent.includes('concluída'));
 assert.equal(calls.length,1);assert.equal($('.study-window-options').hidden,true);assert.equal($('[data-status]').classList.contains('chat-sr-only'),true);assert.equal($('[data-clear]').closest('.study-window-options')!==null,true);assert.equal($('[data-usage]').closest('.study-window-options')!==null,true);assert.equal(calls[0].question_id,1);assert.deepEqual(calls[0].history,[]);assert.equal($('.chat-message-content pre').textContent,'SELECT 1;');assert.equal(win.pwned,undefined);assert.equal($('[data-send]').getAttribute('aria-label'),'Enviar pergunta');
 assert.match($('.chat-sources summary').textContent,/Fontes/);assert.match($('.chat-sources summary').title,/Documentação salva/);assert.match($('.chat-source-excerpt').textContent,/Delta/);assert.equal($('.chat-sources a').hostname,'learn.microsoft.com');assert.equal($('.chat-sources a').rel,'noopener noreferrer');assert.match($('.chat-sources small').textContent,/Cópia salva em/);$('.chat-sources').open=true;await tick();win.StudyChat.open($('#open'));assert.equal($('.chat-sources').open,true);assert.equal(calls.length,1);
 $('[data-window-action="minimize"]').click();assert.equal($('#studyChat').classList.contains('is-minimized'),true);$('[data-window-action="minimize"]').click();assert.equal(calls.length,1);
 input('[data-draft]','E no SQL Server?');$('[data-send]').click();await until(()=>$('[data-status]').textContent.includes('concluída'));assert.equal(calls.length,2);assert.equal(calls[1].history.length,2);
 q={...q,question_id:2};bind();assert.equal(doc.querySelectorAll('.chat-message').length,0);assert.equal(calls.length,2);
 mode='error';input('[data-draft]','Pergunta preservada');$('[data-send]').click();await until(()=>$('[data-status]').textContent==='Limite atingido.');assert.equal($('[data-draft]').value,'Pergunta preservada');assert.equal($('[data-status]').classList.contains('chat-sr-only'),false);assert.equal(doc.querySelectorAll('.chat-message').length,0);assert.equal(calls.length,3);
 mode='normal';$('[data-send]').click();await until(()=>$('[data-status]').textContent.includes('concluída'));assert.equal(calls[3].question_id,2);assert.deepEqual(calls[3].history,[]);
 q={...q,question_id:1};bind();assert.equal(doc.querySelectorAll('.chat-message').length,4);
 mode='slow';input('[data-draft]','Resposta demorada');$('[data-send]').click();await until(()=>$('[data-status]').textContent==='Respondendo…');assert.equal($('[data-send]').hidden,true);assert.equal($('[data-draft]').value,'');q={...q,question_id:2};bind();await until(()=>$('[data-stop]').hidden);assert.equal(doc.querySelectorAll('.chat-message').length,2);assert.equal($('[data-draft]').disabled,false);pending?.();
 for(const width of [320,360,375,430,480,768,1440]){win.innerWidth=width;win.dispatchEvent(new win.Event('resize'));assert.ok(parseFloat($('#studyChat').style.width)<=width-16);assert.ok(parseFloat($('#studyChat').style.left)>=0);}
 $('[data-clear]').click();await tick();assert.equal(doc.querySelectorAll('.chat-message').length,0);assert.equal(calls.length,5);
 q={...q,question_id:3,revealed:false,contextVersion:'v1'};bind();assert.equal($('[data-explain]').disabled,true);win.StudyChat.explain();assert.equal(calls.length,5);
 q={...q,revealed:true};bind();mode='normal';win.StudyChat.explain();await until(()=>$('[data-status]').textContent.includes('concluída'));assert.equal(calls.length,6);assert.equal(calls[5].action,'explain_options');assert.deepEqual(calls[5].history,[]);
 win.StudyChat.explain();assert.equal(calls.length,6);assert.match($('[data-status]').textContent,/Nenhuma nova consulta/);
 q={...q,contextVersion:'v2'};bind();win.StudyChat.explain();await until(()=>$('[data-status]').textContent.includes('concluída'));assert.equal(calls.length,7);
 win.innerWidth=1440;win.dispatchEvent(new win.Event('resize'));$('[data-layout-choice="left"]').click();assert.equal(doc.body.classList.contains('chat-docked-left'),true);assert.equal($('#studyChat').dataset.layout,'left');
 $('[data-layout-choice="floating"]').click();assert.equal(doc.body.classList.contains('chat-docked-left'),false);
 $('[data-show-access]').click();assert.equal($('[data-access]').type,'text');$('[data-show-access]').click();assert.equal($('[data-access]').type,'password');
 subscribers.forEach(f=>f(null));assert.equal($('#studyChat').hidden,true);assert.equal(Object.keys(win.sessionStorage).some(k=>k.startsWith('review-chat-v1:')),false);
 dom.window.close();console.log('PASS: functional DOM: zero idle calls, code gate, SSE, XSS, history, independent questions, errors, cancel/navigation, clear, logout, window geometry at seven widths.');
})().catch(e=>{console.error(e);process.exitCode=1;});
