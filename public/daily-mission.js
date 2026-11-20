(function(){
 'use strict';
 const EXAM='DP-300';
 const DATES=['2026-11-20','2026-11-21','2026-11-22'];
 const currentLocalDay=()=>{const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-')};
 const state={day:DATES.includes(currentLocalDay())?currentLocalDay():DATES[0],passes:2,data:null,profile:'',loading:false};
 let requestId=0;
 const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const profile=()=>String(currentUid||'')+'|'+String(currentExam||'');
 const el=()=>document.getElementById('dailyMissionContent');
 async function refresh(){
  const node=el();
  if(!node||!currentUid)return;
  const key=profile(),request=++requestId;
  state.profile=key;state.loading=true;
  if(currentExam!==EXAM){node.innerHTML='<div class="dm-empty">Esta missão foi preparada para a prova DP-300 em 23/11/2026.</div>';state.loading=false;return;}
  node.innerHTML='<div class="loader" role="status">Consultando questões e respostas no SQL Server…</div>';
  try{
   const uri='/api/daily-mission?uid='+encodeURIComponent(currentUid)+'&exam='+encodeURIComponent(currentExam)+'&date='+state.day+'&passes='+state.passes+'&tz_offset='+new Date().getTimezoneOffset();
   const data=await apiFetch(uri);
   if(profile()!==key||request!==requestId)return;
   state.data=data;render();
  }catch(err){
   if(profile()===key&&request===requestId){
    node.innerHTML='<div class="dm-empty" role="alert">Falha ao consultar missão: '+escape(err.message)+'<p><button type="button" class="btn bs" onclick="DailyMission.refresh()">Tentar novamente</button></p></div>';
   }
  }finally{if(request===requestId)state.loading=false}
 }
 function render(){
  const node=el();if(!node||!state.data||profile()!==state.profile)return;
  const data=state.data,day=data.days.find(d=>d.date===state.day);
  if(!day)return;
  const pct=data.total?Math.round(data.completed/data.total*100):0;
  const perDay=data.days.map(d=>'<button type="button" class="dm-day" aria-pressed="'+(d.date===state.day)+'" onclick="DailyMission.setDay(\''+d.date+'\')"><strong>'+d.date.slice(8)+'/'+d.date.slice(5,7)+'</strong><small>'+d.completed+' / '+d.total+' respostas</small></button>').join('');
  const passParts=Array.from({length:state.passes},(_,idx)=>{
   const pass=idx+1,items=day.items.filter(x=>x.pass===pass);
   if(!items.length)return '';
   const done=items.filter(x=>x.done).length,remaining=items.length-done;
   const domains=new Map();
   for(const item of items){if(!domains.has(item.domain))domains.set(item.domain,[]);domains.get(item.domain).push(item)}
   const rows=[...domains.entries()].map(([domain,list])=>{
    const pending=list.filter(x=>!x.done).length;
    const label=escape(data.days.flatMap(d=>d.groups).find(g=>g.domain===domain)?.label||domain);
    return '<div class="dm-domain"><span>'+label+'</span><small>'+pending+' pendentes de '+list.length+'</small><button type="button" '+(!pending?'disabled':'')+' onclick="DailyMission.start('+pass+',\''+escape(domain)+'\')">Estudar 25</button></div>';
   }).join('');
   return '<section class="dm-pass"><div class="dm-pass-title"><h3>'+pass+'ª volta</h3><button type="button" class="dm-action" '+(!remaining?'disabled':'')+' onclick="DailyMission.start('+pass+')">Iniciar próximo bloco (até 25)</button></div><p>'+done+' de '+items.length+' concluídas. '+(remaining?remaining+' restantes.':'Volta do dia concluída.')+'</p><div class="dm-domain-list">'+rows+'</div></section>';
  }).join('');
  node.innerHTML='<div class="daily-mission"><div class="dm-head"><div><h2>Missão do dia · DP-300</h2><p>Questões reais da sua base, distribuídas entre Segurança, Automação, Monitoramento, Plataforma e HA/DR. O histórico de cada volta é salvo no SQL Server.</p></div><span class="dm-tag">Prova 23/11/2026</span></div>'+
   '<div class="dm-controls"><label for="dailyMissionPasses">Meta de repetição <select id="dailyMissionPasses" onchange="DailyMission.setPasses(Number(this.value))"><option value="2" '+(state.passes===2?'selected':'')+'>2 voltas</option><option value="3" '+(state.passes===3?'selected':'')+'>3 voltas</option></select></label><span style="font-size:12px;color:var(--muted)">Voltas em dias diferentes · blocos de até 25</span></div>'+
   '<div class="dm-days" aria-label="Dias disponíveis">'+perDay+'</div>'+
   '<div class="dm-stats"><div class="dm-stat"><strong>'+data.questions+'</strong><small>Questões avaliáveis</small></div><div class="dm-stat"><strong>'+data.completed+'/'+data.total+'</strong><small>Respostas da meta</small></div><div class="dm-stat"><strong>'+data.remaining+'</strong><small>Respostas restantes</small></div></div>'+
   '<div class="dm-track" role="progressbar" aria-label="Progresso da meta" aria-valuemin="0" aria-valuemax="100" aria-valuenow="'+pct+'"><div class="dm-fill" style="width:'+pct+'%"></div></div>'+
   '<p class="dm-warning">Carga necessária: '+data.total+' respostas até 22/11 ('+Math.ceil(data.total/3)+' por dia em média). A opção de 3 voltas aumenta a carga. Se começar mais tarde, selecione os dias anteriores para recuperar pendências. A prova ocorre no dia 23/11; não há filas novas nesse dia.</p>'+
   (passParts||'<div class="dm-empty">Não há questões avaliáveis disponíveis neste dia.</div>')+
   '<p style="margin-top:18px;font-size:12px;color:var(--muted)">A missão contabiliza somente tentativas realizadas por estes blocos. Respostas de outras abas não são contadas como uma volta concluída.</p></div>';
  if(window.StudyTimer)window.StudyTimer.mount(day);
 }
 function setDay(date){if(!DATES.includes(date))return;state.day=date;render()}
 function setPasses(passes){if(![2,3].includes(passes))return;state.passes=passes;void refresh()}
 function start(pass,domain){
  if(!state.data||state.profile!==profile()||currentExam!==EXAM||!Number.isInteger(pass)||pass<1||pass>state.passes)return;
  if(window.hasPendingAttemptSaves?.()){StudyUI.message('Aguarde a confirmação das respostas antes de iniciar outro bloco.');return;}
  const day=state.data.days.find(d=>d.date===state.day);
  const lookup=new Map(qs.filter(isGradableQuestion).map(q=>[Number(q.id),q]));
  if(window.StudyTimer&&!window.StudyTimer.canStudy()){
   StudyUI.message('Pausa ativa: descanse ou encerre o intervalo no painel Pomodoro.');return;
  }
  const goal=window.StudyTimer?window.StudyTimer.target(day):25;
  const chosen=day.items.filter(item=>item.pass===pass&&!item.done&&(!domain||item.domain===domain)).slice(0,goal);
  const questions=chosen.map(item=>lookup.get(item.id)).filter(Boolean);
  if(!questions.length){void refresh();return;}
  if(window.StudyTimer)window.StudyTimer.startBlock(questions.map(q=>q.id));
  studyAttemptMode='daily23-p'+pass;
  studyTodayMode=false;startStudyFilters.clear();startStudyShuffle=false;
  sQueue=questions;sIdx=0;answered=false;
  goTab('study');
  sQueue=questions;sIdx=0;answered=false;renderCard();
  document.getElementById('fc')?.scrollIntoView({block:'start',behavior:'smooth'});
 }
 function finish(){
  if(window.hasPendingAttemptSaves?.()){StudyUI.message('Ainda há respostas aguardando gravação. Confira o aviso no topo.');return;}
  if(window.StudyTimer)window.StudyTimer.blockFinished();goTab('mission');void refresh();
 }
 window.DailyMission={refresh,render,setDay,setPasses,start,finish};
})();
