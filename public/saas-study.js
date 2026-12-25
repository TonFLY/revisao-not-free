'use strict';
(function(){
 const {E,textBlock,render,images,describe,labels}=window.SaasInteractions;
 const $=id=>document.getElementById(id);
 const tabs=[['questions','Questões'],['exam','Simulados'],['flash','Flashcards'],['cases','Estudos de caso'],['materials','Materiais e labs'],['plan','Planejamento'],['notes','Anotações']];
 let ctx=null,seq=0,timer=null,tab='questions',offset=0,activeExam=null;
 const panel=()=>$('study-content');
 const clearTimer=()=>{clearInterval(timer);timer=null;};
 function destroy(){seq++;ctx=null;clearTimer();activeExam=null;panel().replaceChildren();$('workspace-metrics').replaceChildren();$('study-status').hidden=true;}
 function message(t){$('study-status').textContent=t;$('study-status').hidden=!t;}
 function btn(label,fn,cls='secondary'){const b=E('button',label,cls);b.type='button';b.addEventListener('click',fn);return b;}
 function card(title){const n=E('section',null,'study-card');if(title)n.append(E('h2',title));return n;}
 function field(label,tag='input',type){const l=E('label',null,'field'),input=E(tag);if(type)input.type=type;l.append(E('span',label),input);return {label:l,input};}
 function empty(text){panel().append(E('p',text,'empty')); }
 function query(path,extra={}){return path+'?'+new URLSearchParams({exam:ctx.exam,...extra});}
 async function request(path,method='GET',body,token=seq){
   const current=ctx;
   if(!current||token!==seq)throw Error('stale');
   const headers={Accept:'application/json','X-Revisao-Account':current.account};
   if(body!==undefined)headers['Content-Type']='application/json';
   const r=await fetch(path,{method,headers,credentials:'same-origin',cache:'no-store',...(body!==undefined?{body:JSON.stringify(body)}:{})});
   if(ctx!==current||token!==seq)throw Error('stale');
   const data=await r.json().catch(()=>({}));
   if(ctx!==current||token!==seq)throw Error('stale');
   if(r.status===401){current.onAuth();throw Error('stale');}
   if(r.status===403){current.onExit(data.error||'Seu acesso a esta certificação não está mais disponível.');throw Error('stale');}
   if(!r.ok)throw Object.assign(Error(data.error||'Não foi possível concluir.'),{status:r.status,data});
   return data;
 }
 function failure(err){if(err.message!=='stale')message(err.message);}
 const perform=(b,fn)=>async()=>{if(b.disabled)return;b.disabled=true;message('');try{await fn();}catch(e){failure(e);}finally{b.disabled=false;}};
 function action(label,fn,cls='primary'){const b=E('button',label,cls);b.type='button';b.addEventListener('click',perform(b,fn));return b;}
 async function metrics(token=seq){
   const m=await request(query('/api/study-summary'),'GET',undefined,token);ctx.metrics=m;
   const values=[['Questões disponíveis',m.total],['Questões respondidas',m.answered],['Acurácia',m.attempts?Math.round(100*m.correct/m.attempts)+'%':'—']];
   $('workspace-metrics').replaceChildren(...values.map(([label,val])=>{const a=E('div',null,'metric');a.append(E('span',label),E('strong',val));return a;}));
 }
 function mount(cert,user,onExit,onAuth){
   destroy();ctx={exam:cert.code,name:cert.name,account:user.public_id,onExit,onAuth};offset=0;
   $('workspace-title').textContent=cert.code;$('workspace-name').textContent=cert.name;
   $('back-catalog').onclick=()=>ctx?.onExit();
   $('study-tabs').replaceChildren(...tabs.map(([id,label])=>{const b=btn(label,()=>open(id),'tab-btn');b.dataset.tab=id;return b;}));
   void open('questions');
 }
 async function open(name){
   if(!ctx)return;tab=name;const token=++seq;clearTimer();activeExam=null;message('');
   for(const b of $('study-tabs').children)b.setAttribute('aria-current',b.dataset.tab===name?'page':'false');
   panel().replaceChildren(E('p','Carregando…','empty'));
   try{
     await metrics(token);if(token!==seq)return;panel().replaceChildren();
     await ({questions,exam,flash,cases,materials,plan,notes}[name])(token);
   }catch(e){if(token===seq){panel().replaceChildren();failure(e);}}
 }
 function feedbackBox(r){
   const ok=r.is_correct===true,n=E('div',null,'answer-feedback '+(ok?'good':'bad'));
   n.append(E('h3',ok?'Resposta correta!':'Revise esta questão'),E('p','Gabarito: '+describe(r.correct_payload??r.correct??r.correct_answer)));
   const exp=typeof r.explanation==='object'?r.explanation?.explanation||r.explanation?.why_correct:r.explanation||r.why_correct;
   if(exp)n.append(textBlock(exp));
   if(typeof r.explanation==='object'&&r.explanation?.memory_rule)n.append(E('h4','Para lembrar'),textBlock(r.explanation.memory_rule));
   return n;
 }
 function questionCard(q,title){
   const n=card();n.append(E('div',title,'question-counter'),E('div',[labels[q.question_type||q.type],q.topic].filter(Boolean).join(' · '),'muted'),textBlock(q.question),images(q));return n;
 }
 async function questions(token){
   if(!ctx.metrics.total){empty('Ainda não há questões publicadas nesta certificação.');return;}
   offset=Math.max(0,Math.min(offset,ctx.metrics.total-1));
   const list=await request(query('/api/questions',{origin:'all',limit:1,offset}),'GET',undefined,token);
   if(!list.length){empty('Nenhuma questão nesta página.');return;}
   const q=list[0],n=questionCard(q,'Questão '+(offset+1)+' de '+ctx.metrics.total),f=render(q),started=Date.now();
   n.append(f.root);
   const actions=E('div',null,'study-actions'),result=E('div');
   const submit=action('Confirmar resposta',async()=>{
     const answer=f.read();if(!answer){message('Selecione ou complete sua resposta.');return;}
     const r=await request(query('/api/attempts'),'POST',{question_id:q.id,question_version_id:q.version_id,answer,response_ms:Date.now()-started},token);
     result.replaceChildren(feedbackBox(r));submit.hidden=true;f.root.inert=true;await metrics(token);
   });
   const favorite=action(q.favorite?'★ Remover favorito':'☆ Favoritar',async()=>{
     const next=!q.favorite;await request(query('/api/questions/'+q.id),'PUT',{favorite:next},token);q.favorite=next;favorite.textContent=next?'★ Remover favorito':'☆ Favoritar';await metrics(token);
   },'secondary');
   actions.append(submit,favorite);n.append(actions,result);panel().append(n);
   const nav=E('div',null,'study-actions'),prev=btn('← Anterior',()=>{offset--;open('questions');}),next=btn('Próxima →',()=>{offset++;open('questions');});
   prev.disabled=offset===0;next.disabled=offset+1>=ctx.metrics.total;
   nav.append(prev,next);panel().append(nav);
 }
 async function flash(token){
   const list=await request(query('/api/flashcards'),'GET',undefined,token);
   const newCard=card('Criar flashcard'),front=field('Frente','textarea'),back=field('Verso','textarea');front.input.maxLength=10000;back.input.maxLength=20000;
   newCard.append(front.label,back.label,action('Salvar flashcard',async()=>{if(!front.input.value.trim()||!back.input.value.trim())return message('Preencha frente e verso.');await request(query('/api/flashcards'),'POST',{action:'create',front:front.input.value,back:back.input.value},token);await open('flash');}),action('Gerar de questões já respondidas',async()=>{await request(query('/api/flashcards'),'POST',{action:'generate'},token);await open('flash');},'secondary'));
   panel().append(newCard);
   if(!list.length){empty('Nenhum flashcard nesta certificação.');return;}
   for(const f of list){
     const n=card(),backText=textBlock(f.back);backText.hidden=true;
     n.append(textBlock(f.front),E('p',f.due_at?'Próxima revisão: '+new Date(f.due_at).toLocaleString('pt-BR'):'Ainda não revisado','muted'),backText);
     const grades=E('div',null,'study-actions');grades.hidden=true;
     const reveal=btn('Revelar resposta',()=>{backText.hidden=false;grades.hidden=false;reveal.hidden=true;});
     for(const [grade,label] of [[0,'Errei'],[1,'Difícil'],[2,'Acertei']])grades.append(action(label,async()=>{await request(query('/api/flashcards'),'POST',{action:'grade',id:Number(f.id),grade},token);await open('flash');},'secondary'));
     grades.append(action('Excluir cartão',async()=>{if(confirm('Excluir este flashcard?')){await request(query('/api/flashcards'),'POST',{action:'delete',id:Number(f.id)},token);await open('flash');}},'secondary'));
     n.append(reveal,grades);panel().append(n);
   }
 }
 async function materials(token){
   const {materials:list}=await request(query('/api/study-material'),'GET',undefined,token);
   if(!list.length){empty('Nenhum material autorizado publicado para você nesta certificação.');return;}
   const kinds={guide:'Guia',reference:'Referência',lesson:'Aula',lab:'Laboratório'};
   for(const m of list){const n=card(m.title);n.append(E('p',kinds[m.kind]+' · '+(m.individual?'Individual':'Compartilhado')+(m.completed?' · Concluído':''),'muted'),E('p',m.summary),action('Abrir material',async()=>materialDetail(m.id,token)));panel().append(n);}
 }
 async function materialDetail(id,token){
   const m=await request(query('/api/study-material',{id}),'GET',undefined,token);
   panel().replaceChildren(btn('← Voltar aos materiais',()=>open('materials')));
   const n=card(m.title);n.append(E('p',m.summary));
   if(m.body_text)n.append(textBlock(m.body_text));
   if(m.has_file){const a=E('a','Baixar PDF','primary download');a.href=query('/api/study-material',{id,download:1});a.download='material.pdf';n.append(a);}
   const note=field('Minhas anotações sobre este material','textarea');note.input.value=m.notes||'';note.input.maxLength=10000;
   const done=E('label',null,'choice'),check=E('input');check.type='checkbox';check.checked=m.completed;done.append(check,E('span','Marcar como concluído'));
   n.append(note.label,done,action('Salvar meu progresso',async()=>{await request(query('/api/study-material',{id}),'PUT',{completed:check.checked,notes:note.input.value},token);message('Progresso salvo.');}));panel().append(n);
 }
 async function cases(token){
   const {cases:list}=await request(query('/api/case-studies'),'GET',undefined,token);
   if(!list.length){empty('Nenhum estudo de caso autorizado publicado.');return;}
   for(const c of list){const n=card(c.title);n.append(E('p',c.answered+' de '+c.question_count+' respondidas'),action('Abrir caso',async()=>caseDetail(c.id,token)));panel().append(n);}
 }
 async function caseDetail(id,token){
   const d=await request(query('/api/case-studies',{case_id:id}),'GET',undefined,token);panel().replaceChildren(btn('← Voltar aos casos',()=>open('cases')));
   const n=card(d.title);for(const s of d.sections||[]){const detail=E('details');detail.open=true;detail.append(E('summary',s.title),textBlock(s.content));n.append(detail);}panel().append(n);
   for(const q of d.questions||[]){
     const item=questionCard(q,'Questão do caso'),saved=q.result?.selected;
     const prior=['single_choice','multi_select'].includes(q.type)?{selected:q.type==='single_choice'?saved?.[0]:saved}:saved;
     const f=render(q,prior||{}),result=E('div');item.append(f.root);
     if(q.result)result.append(feedbackBox(q.result));
     item.append(action('Confirmar resposta',async()=>{
       const a=f.read();if(!a)return message('Complete a resposta.');
       const selected=q.type==='single_choice'?[a.selected]:q.type==='multi_select'?a.selected:a;
       const r=await request(query('/api/case-studies',{case_id:id}),'POST',{op:'answer',question_id:q.id,selected,attempt_id:crypto.randomUUID()},token);result.replaceChildren(feedbackBox(r));
     }),result);panel().append(item);
   }
 }
 async function notes(token){
   let data=await request(query('/api/notes'),'GET',undefined,token);const n=card('Minhas anotações — '+ctx.exam),f=field('Anotações pessoais','textarea');f.input.value=data.text;f.input.maxLength=100000;f.input.rows=12;
   n.append(f.label,action('Salvar anotações',async()=>{data=await request(query('/api/notes'),'PUT',{text:f.input.value,version:data.version},token);message('Anotações salvas.');}));panel().append(n);
 }
 async function plan(token){
   const local=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
   const path=query('/api/study-plan',{day:local,tz_offset:new Date().getTimezoneOffset()});
   const p=await request(path,'GET',undefined,token),n=card('Plano de estudo'),date=field('Data da prova','input','date');date.input.value=p.plan?.exam_date||'';date.input.min=new Date(Date.now()+86400000).toISOString().slice(0,10);
   const days=E('div',null,'day-list'),selected=new Set((p.plan?.study_days||'1,2,3,4,5').split(',').map(Number)),checks=[];
   ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].forEach((d,i)=>{const l=E('label',null,'choice'),b=E('input');b.type='checkbox';b.checked=selected.has(i);l.append(b,E('span',d));days.append(l);checks.push(b);});
   n.append(date.label,E('h3','Dias de estudo'),days,action('Salvar planejamento',async()=>{await request(path,'PUT',{exam_date:date.input.value,study_days:checks.map((b,i)=>b.checked?i:null).filter(i=>i!==null)},token);await open('plan');}));panel().append(n);
   if(p.schedule?.today){const a=card('Hoje');a.append(E('p',(p.schedule.today.new||[]).length+' novas questões · '+(p.schedule.today.reviews||[]).length+' revisões'),E('p',(p.answered_today||[]).length+' respondidas hoje'),btn('Ir para questões',()=>open('questions')));panel().append(a);}
 }
 async function exam(token){
   const {sessions}=await request(query('/api/exam/history'),'GET',undefined,token);
   const active=sessions.find(s=>s.status==='in_progress'),submitted=sessions.filter(s=>s.status==='submitted'),n=card('Simulado');
   if(active)n.append(E('p','Você tem um simulado em andamento.'),action('Retomar simulado',async()=>loadExam(active.session_id,token)),
     action('Abandonar simulado',async()=>{if(confirm('Abandonar este simulado sem resultado?')){await request('/api/exam/abandon','POST',{session_id:active.session_id},token);await open('exam');}},'secondary'));
   else if(!ctx.metrics.total)n.append(E('p','Ainda não há questões publicadas para montar um simulado.'));
   else{
     const count=field('Quantidade de questões','select'),duration=field('Tempo (minutos)','select');
     const maximum=Math.min(ctx.metrics.total,60);
     const counts=[5,10,20,30,50].filter(value=>value<maximum).concat(maximum);
     for(const v of counts){const o=E('option',v);o.value=v;count.input.append(o);}
     for(const v of [10,30,60,100,120,180]){const o=E('option',v);o.value=v;duration.input.append(o);}
     count.input.value=String(counts.includes(20)?20:maximum);duration.input.value='60';
     n.append(count.label,duration.label,action('Iniciar simulado',async()=>{const s=await request(query('/api/exam/start'),'POST',{exam:ctx.exam,question_count:Number(count.input.value),duration_minutes:Number(duration.input.value)},token);await loadExam(s.session_id,token);}));
   }panel().append(n);
   if(submitted.length){const history=card('Histórico');for(const s of submitted){const line=E('div',null,'history-row');line.append(E('span',new Date(s.started_at).toLocaleDateString('pt-BR')+' · '+s.question_count+' questões · '+Number(s.raw_score_pct||0).toFixed(1)+'%'),action('Revisar resultado',()=>loadExam(s.session_id,token),'secondary'));history.append(line);}panel().append(history);}
 }
 async function loadExam(id,token){
   const d=await request('/api/exam/session?'+new URLSearchParams({session_id:id}),'GET',undefined,token);
   if(d.session.exam!==ctx.exam)throw Error('Certificação do simulado divergente.');
   activeExam={...d,index:0,submitting:false};drawExam(token);
 }
 function drawExam(token){
   clearTimer();if(!activeExam||token!==seq)return;const s=activeExam.session,q=activeExam.questions[activeExam.index];
   panel().replaceChildren(btn('← Voltar aos simulados',()=>open('exam')));
   if(s.status==='submitted'){
     const result=card('Resultado do simulado');result.append(E('strong',Number(s.raw_score_pct||0).toFixed(1)+'%','score'),E('p',s.points_earned+' / '+s.points_max+' pontos'));panel().append(result);
     for(const item of activeExam.questions){const n=questionCard(item,'Questão '+item.position);n.append(E('p','Sua resposta: '+describe(item.answer)),feedbackBox(item));panel().append(n);}return;
   }
   if(!q){empty('Nenhuma questão disponível.');return;}
   const top=E('div',null,'exam-top'),clock=E('strong','—'),number=E('span',q.position+' de '+s.question_count);top.append(number,clock);panel().append(top);
   const n=questionCard(q,'Questão '+q.position),f=render(q,q.answer||{});n.append(f.root);
   const nav=E('div',null,'study-actions'),currentStart=Date.now();
   const save=action('Salvar resposta',async()=>{const ans=f.read();if(!ans)return message('Complete a resposta.');await request('/api/exam/answer','POST',{session_id:s.session_id,position:q.position,answer:ans,response_ms:Date.now()-currentStart},token);q.answer=ans;message('Resposta salva.');});
   const mark=action(q.marked_for_review?'Desmarcar revisão':'Marcar para revisar',async()=>{const marked=!q.marked_for_review;await request('/api/exam/mark','POST',{session_id:s.session_id,position:q.position,marked},token);q.marked_for_review=marked;mark.textContent=marked?'Desmarcar revisão':'Marcar para revisar';},'secondary');
   const prev=btn('← Anterior',()=>{activeExam.index--;drawExam(token);}),next=btn('Próxima →',()=>{activeExam.index++;drawExam(token);});prev.disabled=activeExam.index===0;next.disabled=activeExam.index+1>=activeExam.questions.length;
   const finish=action('Finalizar simulado',async()=>{if(confirm('Finalizar? Respostas não salvas serão consideradas em branco.'))await submitExam(token);});
   nav.append(save,mark,prev,next,finish);n.append(nav,E('p','Salve cada resposta antes de avançar.','muted'));panel().append(n);
   const tick=()=>{if(token!==seq||!activeExam)return;const remaining=s.expires_at?Math.max(0,Math.ceil((Date.parse(s.expires_at)-Date.now())/1000)):null;
     if(remaining==null){clock.textContent='Sem limite de tempo';return;}
     clock.textContent=Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0');
     if(remaining===0){clearTimer();save.disabled=true;mark.disabled=true;f.root.inert=true;message('Tempo encerrado. Finalizando respostas salvas…');void submitExam(token).catch(failure);}
   };timer=setInterval(tick,1000);tick();
 }
 async function submitExam(token){if(!activeExam||activeExam.submitting)return;activeExam.submitting=true;const id=activeExam.session.session_id;
   try{await request('/api/exam/submit','POST',{session_id:id},token);await loadExam(id,token);await metrics(token);}finally{if(activeExam)activeExam.submitting=false;}}
 window.SaasStudy={mount,destroy,get current(){return ctx?{exam:ctx.exam,account:ctx.account}:null;}};
})();
