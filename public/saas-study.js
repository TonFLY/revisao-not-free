'use strict';
(function(){
 const {E,textBlock,render,images,describe,labels}=window.SaasInteractions;
 const $=id=>document.getElementById(id);
 const tabs=[['questions','Questões'],['exam','Simulados'],['flash','Flashcards'],['cases','Estudos de caso'],['materials','Materiais e labs'],['plan','Planejamento'],['notes','Anotações']];
 let ctx=null,seq=0,timer=null,tab='questions',offset=0,activeExam=null;
 const panel=()=>$('study-content');
 const clearTimer=()=>{clearInterval(timer);timer=null;};
 function destroy(){seq++;ctx=null;clearTimer();activeExam=null;panel().replaceChildren();$('workspace-metrics').replaceChildren();$('study-status').hidden=true;}
 function message(t,kind=''){const n=$('study-status');n.textContent=t;n.hidden=!t;n.dataset.kind=kind;}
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
 function failure(err){if(err.message!=='stale')message(err.message,'error');}
 const perform=(b,fn)=>async()=>{if(b.disabled)return;b.disabled=true;message('');try{await fn();}catch(e){failure(e);}finally{b.disabled=false;}};
 function action(label,fn,cls='primary'){const b=E('button',label,cls);b.type='button';b.addEventListener('click',perform(b,fn));return b;}
 async function metrics(token=seq){
   const m=await request(query('/api/study-summary'),'GET',undefined,token);ctx.metrics=m;
   const values=[['Disponíveis',m.total],['Respondidas',m.answered],['Acurácia',m.attempts?Math.round(100*m.correct/m.attempts)+'%':'—']];
   $('workspace-metrics').replaceChildren(...values.map(([label,val])=>{const a=E('div',null,'study-stat');a.append(E('dt',label),E('dd',val));return a;}));
 }
 function mount(cert,user,onExit,onAuth){
   destroy();ctx={exam:cert.code,name:cert.name,account:user.public_id,onExit,onAuth,materialDrafts:new Map(),noteDraft:null,planDraft:null};offset=0;
   $('workspace-title').textContent=cert.code;$('workspace-name').textContent=cert.name;
   $('back-catalog').onclick=()=>{if(canLeaveExam())ctx?.onExit();};
   $('study-tabs').replaceChildren(...tabs.map(([id,label])=>{const b=btn(label,()=>open(id),'tab-btn');b.dataset.tab=id;return b;}));
   void open('questions');
 }
 async function open(name,focusQuestion=false){
   if(!ctx||!canLeaveExam())return;tab=name;const token=++seq;clearTimer();activeExam=null;message('');
   for(const b of $('study-tabs').children)b.setAttribute('aria-current',b.dataset.tab===name?'page':'false');
   panel().replaceChildren(E('p','Carregando…','empty'));
   try{
     if(!ctx.metrics)await metrics(token);
     if(token!==seq)return;panel().replaceChildren();
     await ({questions,exam,flash,cases,materials,plan,notes}[name])(token);
     if(focusQuestion&&token===seq)panel().querySelector('.question-stem')?.focus();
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
   const n=card();n.classList.add('question-sheet');
   const header=E('header',null,'question-context');
   header.append(E('span',ctx.exam,'exam-code'),E('h2',title,'question-counter'));
   const topic=q.topic&&q.topic!=='Outro'?q.topic:labels[q.question_type||q.type];
   if(topic)header.append(E('span',topic,'question-topic'));
   const stem=textBlock(q.question);stem.classList.add('question-stem');stem.tabIndex=-1;
   const media=images(q);
   n.append(header,stem);
   if(media.childElementCount)n.append(media);
   return n;
 }
 async function questions(token){
   if(!ctx.metrics.total){empty('Ainda não há questões publicadas nesta certificação.');return;}
   offset=Math.max(0,Math.min(offset,ctx.metrics.total-1));
   const list=await request(query('/api/questions',{origin:'all',limit:1,offset}),'GET',undefined,token);
   if(!list.length){empty('Nenhuma questão nesta página.');return;}
   const q=list[0],n=questionCard(q,'Questão '+(offset+1)+' de '+ctx.metrics.total),f=render(q),started=Date.now();
   n.append(f.root);
   const actions=E('div',null,'study-actions'),result=E('div');
   const prev=btn('← Anterior',()=>move(-1)),next=btn('Próxima →',()=>move(1));
   function move(step){offset+=step;void open('questions',true);}
   const atEnd=offset+1>=ctx.metrics.total;
   prev.disabled=offset===0;next.disabled=atEnd;
   const submit=action('Confirmar resposta',async()=>{
     const answer=f.read();if(!answer){message('Selecione ou complete sua resposta.');return;}
     prev.disabled=true;next.disabled=true;f.root.disabled=true;
     submit.textContent='Enviando…';
     try{
       const r=await request(query('/api/attempts'),'POST',{question_id:q.id,question_version_id:q.version_id,answer,response_ms:Date.now()-started},token);
       const feedback=feedbackBox(r);feedback.tabIndex=-1;
       result.replaceChildren(feedback);submit.hidden=true;
       if(!atEnd)next.className='primary';
       feedback.focus({preventScroll:true});
       try{await metrics(token);}catch(err){failure(err);}
     }finally{
       submit.textContent='Confirmar resposta';
       f.root.disabled=submit.hidden;prev.disabled=offset===0;next.disabled=atEnd;
     }
   });
   const favorite=action(q.favorite?'★ Remover favorito':'☆ Favoritar',async()=>{
     const next=!q.favorite;await request(query('/api/questions/'+q.id),'PUT',{favorite:next},token);q.favorite=next;favorite.setAttribute('aria-pressed',String(next));favorite.textContent=next?'★ Remover favorito':'☆ Favoritar';await metrics(token);
   },'secondary');
   favorite.setAttribute('aria-pressed',String(q.favorite===true));
   const nav=E('div',null,'study-actions question-navigation');nav.append(prev,next);
   actions.append(submit,favorite);n.append(actions,result,nav);panel().append(n);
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
   for(const m of list){const n=card(m.title);n.append(E('p',kinds[m.kind]+' · '+(m.individual?'Individual':'Compartilhado')+(m.completed?' · Concluído':''),'muted'),E('p',m.summary),action('Abrir material',async()=>materialDetail(m.id)));panel().append(n);}
 }
 async function materialDetail(id){
   const token=++seq;
   const m=await request(query('/api/study-material',{id}),'GET',undefined,token);
   panel().replaceChildren(btn('← Voltar aos materiais',()=>open('materials')));
   const n=card(m.title);n.append(E('p',m.summary));
   if(m.body_text)n.append(textBlock(m.body_text));
   if(m.has_file){const a=E('a','Baixar PDF','primary download');a.href=query('/api/study-material',{id,download:1});a.download='material.pdf';n.append(a);}
   const draft=ctx.materialDrafts.get(id)||m;
   const note=field('Minhas anotações sobre este material','textarea');note.input.value=draft.notes||'';note.input.maxLength=10000;
   const done=E('label',null,'choice'),check=E('input');check.type='checkbox';check.checked=draft.completed;done.append(check,E('span','Marcar como concluído'));
   const progress=()=>({completed:check.checked,notes:note.input.value});
   const changed=()=>{ctx.materialDrafts.set(id,progress());message('Alterações não salvas.','warning');};
   note.input.addEventListener('input',changed);check.addEventListener('change',changed);
   if(draft!==m)message('Rascunho recuperado.','warning');
   n.append(note.label,done,action('Salvar meu progresso',async()=>{
     const sent=progress();await request(query('/api/study-material',{id}),'PUT',sent,token);
     if(JSON.stringify(sent)===JSON.stringify(progress()))ctx.materialDrafts.delete(id);
     message(ctx.materialDrafts.has(id)?'Alterações não salvas.':'Progresso salvo.',ctx.materialDrafts.has(id)?'warning':'success');
   }));panel().append(n);
 }
 async function cases(token){
   const {cases:list}=await request(query('/api/case-studies'),'GET',undefined,token);
   if(!list.length){empty('Nenhum estudo de caso autorizado publicado.');return;}
   for(const c of list){const n=card(c.title);n.append(E('p',c.answered+' de '+c.question_count+' respondidas'),action('Abrir caso',async()=>caseDetail(c.id)));panel().append(n);}
 }
 async function caseDetail(id){
   const token=++seq;
   const d=await request(query('/api/case-studies',{case_id:id}),'GET',undefined,token);panel().replaceChildren(btn('← Voltar aos casos',()=>open('cases')));
   const n=card(d.title);
   const scenario=n.querySelector('h2');scenario.tabIndex=-1;
   const firstQuestion=()=>panel().querySelector('.question-stem')?.focus();
   if(d.questions?.length)n.append(btn('Ir às perguntas',firstQuestion));
   for(const s of d.sections||[]){const detail=E('details');detail.open=true;detail.append(E('summary',s.title),textBlock(s.content));n.append(detail);}panel().append(n);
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
   if(d.questions?.length)panel().append(btn('Voltar ao contexto',()=>scenario.focus()));
 }
 async function notes(token){
   const path=query('/api/notes');
   const saved=await request(path,'GET',undefined,token);
   const n=card('Minhas anotações — '+ctx.exam),f=field('Anotações pessoais','textarea');
   const draft=ctx.noteDraft;
   let version=draft?draft.version:saved.version;
   f.input.value=draft?.text??saved.text;f.input.maxLength=100000;f.input.rows=12;
   const conflict=E('details',null,'note-conflict');conflict.hidden=true;
   f.input.addEventListener('input',()=>{ctx.noteDraft={text:f.input.value,version};message('Alterações não salvas.','warning');});
   if(draft)message('Rascunho recuperado.','warning');
   n.append(f.label,action('Salvar anotações',async()=>{
     const sent=f.input.value;
     try{
       const updated=await request(path,'PUT',{text:sent,version},token);
       version=updated.version;
       ctx.noteDraft=sent===f.input.value?null:{text:f.input.value,version};
       conflict.hidden=true;
       message(ctx.noteDraft?'Alterações não salvas.':'Anotações salvas.',ctx.noteDraft?'warning':'success');
     }catch(error){
       if(error.status!==409)throw error;
       const current=await request(path,'GET',undefined,token);
       conflict.replaceChildren(E('summary','Ver a versão salva em outra sessão'),textBlock(current.text),
         btn('Usar meu rascunho como próxima versão',()=>{
           version=current.version;ctx.noteDraft={text:f.input.value,version};conflict.hidden=true;
           message('Rascunho mantido. Confira o texto e salve para substituir a versão atual.','warning');
         }));
       conflict.hidden=false;
       message('A anotação mudou em outra sessão. Seu rascunho foi mantido.','warning');
     }
   }),conflict);panel().append(n);
 }
 async function plan(token){
   const local=new Date(Date.now()-new Date().getTimezoneOffset()*60000).toISOString().slice(0,10);
   const path=query('/api/study-plan',{day:local,tz_offset:new Date().getTimezoneOffset()});
   const p=await request(path,'GET',undefined,token),n=card('Plano de estudo'),date=field('Data da prova','input','date');date.input.value=ctx.planDraft?.exam_date??p.plan?.exam_date??'';date.input.min=new Date(Date.now()+86400000).toISOString().slice(0,10);
   const days=E('div',null,'day-list'),selected=new Set(ctx.planDraft?.study_days??(p.plan?.study_days||'1,2,3,4,5').split(',').map(Number)),checks=[];
   ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'].forEach((d,i)=>{const l=E('label',null,'choice'),b=E('input');b.type='checkbox';b.checked=selected.has(i);l.append(b,E('span',d));days.append(l);checks.push(b);});
   const planInput=()=>({exam_date:date.input.value,study_days:checks.flatMap((b,i)=>b.checked?[i]:[])});
   const changed=()=>{ctx.planDraft=planInput();message('Alterações não salvas.','warning');};
   date.input.addEventListener('input',changed);days.addEventListener('change',changed);
   if(ctx.planDraft)message('Rascunho recuperado.','warning');
   n.append(date.label,E('h3','Dias de estudo'),days,action('Salvar planejamento',async()=>{
     if(!date.input.value||!date.input.reportValidity()){message('Informe uma data futura.','error');date.input.focus();return;}
     const sent=planInput();
     if(!sent.study_days.length){message('Selecione ao menos um dia de estudo.','error');checks[0].focus();return;}
     await request(path,'PUT',sent,token);
     if(JSON.stringify(sent)!==JSON.stringify(planInput()))return;
     const current=ctx;ctx.planDraft=null;await open('plan');
     if(ctx===current&&tab==='plan')message('Planejamento salvo.','success');
   }));panel().append(n);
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
   activeExam={...d,index:0,submitting:false,saving:false,drafts:new Map()};drawExam(token);
 }
 function answerKey(answer){
   if(!answer)return '';
   return JSON.stringify(Object.entries(answer).sort(([a],[b])=>a.localeCompare(b)).map(([key,value])=>
     [key,key==='selected'&&Array.isArray(value)?[...value].sort():value]));
 }
 function canLeaveExam(){
   if(!activeExam)return true;
   if(activeExam.saving||activeExam.submitting)return false;
   return !activeExam.drafts.size||confirm('Sair do simulado e descartar as alterações não salvas?');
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
   const current=activeExam;
   const draft=current.drafts.has(q.position)?current.drafts.get(q.position):q.answer;
   const n=questionCard(q,'Questão '+q.position),f=render(q,draft||{});n.append(f.root);
   const nav=E('div',null,'study-actions'),currentStart=Date.now();
   const state=E('p',null,'exam-save-status');state.setAttribute('role','status');
   const save=action('Salvar resposta',async()=>{
     const ans=f.read();if(!ans)return message('Complete a resposta.','error');
     current.saving=true;f.root.disabled=true;updateSaveStatus();
     try{
       await request('/api/exam/answer','POST',{session_id:s.session_id,position:q.position,answer:ans,response_ms:Date.now()-currentStart},token);
       q.answer=ans;
     }finally{
       current.saving=false;f.root.disabled=false;updateSaveStatus();
     }
   });
   function updateSaveStatus(){
     const selected=f.snapshot(),dirty=answerKey(selected)!==answerKey(q.answer);
     if(dirty)current.drafts.set(q.position,selected);
     else current.drafts.delete(q.position);
     state.textContent=current.saving?'Salvando resposta…':dirty?'Alterações não salvas.':q.answer?'Resposta salva.':'Sem resposta salva.';
     state.dataset.kind=current.saving?'pending':dirty?'warning':q.answer?'success':'';
   }
   f.root.addEventListener('change',updateSaveStatus);
   f.root.addEventListener('click',updateSaveStatus);
   updateSaveStatus();
   const mark=action(q.marked_for_review?'Desmarcar revisão':'Marcar para revisar',async()=>{const marked=!q.marked_for_review;await request('/api/exam/mark','POST',{session_id:s.session_id,position:q.position,marked},token);q.marked_for_review=marked;mark.textContent=marked?'Desmarcar revisão':'Marcar para revisar';},'secondary');
   function move(step){
     if(current.saving||current.submitting)return;
     if(current.drafts.has(q.position)&&!confirm('Mudar de questão sem salvar? A alteração ficará como rascunho até você sair ou finalizar.'))return;
     current.index+=step;drawExam(token);panel().querySelector('.question-stem')?.focus();
   }
   const prev=btn('← Anterior',()=>move(-1)),next=btn('Próxima →',()=>move(1));
   prev.disabled=current.index===0;next.disabled=current.index+1>=current.questions.length;
   const finish=action('Finalizar simulado',async()=>{
     if(current.saving)return;
     const pending=current.drafts.size?' Alterações não salvas serão descartadas.':'';
     if(confirm('Finalizar o simulado com as respostas salvas?'+pending))await submitExam(token);
   },'secondary');
   nav.append(save,mark);n.append(state,nav);
   const navigation=E('div',null,'study-actions question-navigation');navigation.append(prev,next);
   const ending=E('div',null,'exam-ending');ending.append(finish);
   n.append(navigation,ending);panel().append(n);
   const tick=()=>{if(token!==seq||!activeExam)return;const remaining=s.expires_at?Math.max(0,Math.ceil((Date.parse(s.expires_at)-Date.now())/1000)):null;
     if(remaining==null){clock.textContent='Sem limite de tempo';return;}
     clock.textContent=Math.floor(remaining/60)+':'+String(remaining%60).padStart(2,'0');
     if(remaining===0&&!current.saving){clearTimer();save.disabled=true;mark.disabled=true;f.root.inert=true;message('Tempo encerrado. Finalizando respostas salvas…');void submitExam(token).catch(failure);}
   };timer=setInterval(tick,1000);tick();
 }
 async function submitExam(token){if(!activeExam||activeExam.submitting||activeExam.saving)return;activeExam.submitting=true;const id=activeExam.session.session_id;
   try{await request('/api/exam/submit','POST',{session_id:id},token);await loadExam(id,token);await metrics(token);}finally{if(activeExam)activeExam.submitting=false;}}
 window.SaasStudy={mount,destroy,get current(){return ctx?{exam:ctx.exam,account:ctx.account}:null;}};
})();
