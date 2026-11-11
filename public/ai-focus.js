
(function(){
  'use strict';
  const state={data:null,loading:false,day:'2026-11-23',group:'automation',reverse:false,shuffle:false,revealed:new Set(),profile:''};
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  // Reuse the existing authenticated-in-app profile, grading and attempt API.
  const profile=()=>String(currentUid||'')+'|'+String(currentExam||'');
  const validDay=v=>/^\d{4}-\d{2}-\d{2}$/.test(String(v||''))&&!Number.isNaN(Date.parse(v+'T12:00:00Z'));
  async function refresh(){
    const el=document.getElementById('aiFocusContent');
    if(!el||!currentUid)return;
    const key=profile();state.profile=key;
    state.loading=true;el.innerHTML='<div class="loader">Carregando recomendações do SQL Server…</div>';
    try{
      const u='/api/ai-focus?uid='+encodeURIComponent(currentUid)+'&exam='+encodeURIComponent(currentExam)+'&date='+encodeURIComponent(state.day)+'&group='+encodeURIComponent(state.group)+'&tz_offset='+encodeURIComponent(new Date().getTimezoneOffset());
      const result=await apiFetch(u);
      if(profile()!==key)return;
      state.data=result;
      render();
    }catch(e){
      if(profile()===key)el.innerHTML='<div class="empty">Não foi possível carregar as recomendações: '+esc(e.message)+'</div>';
    }finally{state.loading=false;}
  }
  function render(){
    const el=document.getElementById('aiFocusContent');
    if(!el)return;
    if(!state.data||state.profile!==profile()){void refresh();return}
    const data=state.data;
    const ordered=(data.ids||[]).map(Number);
    const lookup=new Map(qs.filter(isGradableQuestion).map(q=>[Number(q.id),q]));
    const done=new Set((data.answered_ids||[]).map(Number));
    const items=ordered.map(id=>({id,q:lookup.get(id),meta:(data.items||[]).find(x=>Number(x.id)===id)})).filter(x=>x.q);
    const completed=items.filter(x=>done.has(x.id)).length;
    const sections=new Map();
    for(const item of items){
      const key=item.meta?.category||item.q.topic||'Outras questões';
      if(!sections.has(key))sections.set(key,[]);
      sections.get(key).push(item);
    }
    const collectionControl='<div class="ai-focus-collections"><label for="aiFocusCollection">Coleção de estudo</label><select id="aiFocusCollection" onchange="AIFocus.setGroup(this.value)"><option value="automation" '+(state.group==='automation'?'selected':'')+'>Automação de tarefas (15–20%)</option><option value="daily" '+(state.group==='daily'?'selected':'')+'>Recomendações anteriores — por data</option></select><small>As coleções são independentes. Sua fila original permanece disponível.</small></div>';
    const header='<div class="ai-focus-header"><div><h2>🎯 Recomendações da IA</h2><p class="ai-focus-lead">'+esc(data.title||'Revisão personalizada')+'</p><p class="ai-focus-lead">'+esc(data.rationale||'Questões existentes no seu banco; respostas gravadas normalmente no SQL Server.')+'</p></div><label>Dia<br><input type="date" id="aiFocusDate" class="ai-focus-date" value="'+esc(state.day)+'" onchange="AIFocus.setDay(this.value)"></label></div>';
    const stats='<div class="ai-focus-stats"><div class="ai-focus-stat"><strong>'+items.length+'</strong><small>Selecionadas</small></div><div class="ai-focus-stat"><strong>'+completed+'</strong><small>Respondidas no dia</small></div><div class="ai-focus-stat"><strong>'+Math.max(0,items.length-completed)+'</strong><small>Restantes</small></div></div>';
    const reverseControls='<details class="ai-focus-settings"><summary>⚙ Ajustes do estudo</summary><div class="ai-reverse-controls"><label><input type="checkbox" '+(state.reverse?'checked':'')+' onchange="AIFocus.setReverse(this.checked)"> Estudo reverso (ver resposta e explicação antes de praticar)</label><label><input type="checkbox" '+(state.shuffle?'checked':'')+' onchange="AIFocus.setShuffle(this.checked)"> Embaralhar ordem</label></div></details>';
    const action='<div class="ai-focus-actions"><button class="ai-focus-action" type="button" onclick="AIFocus.start(false)" '+(items.length===completed?'disabled':'')+'>Continuar pendentes</button> <button class="ai-focus-action" type="button" onclick="AIFocus.start(true)" '+(!items.length?'disabled':'')+'>Refazer todas as '+items.length+' questões</button></div>';
    const content='<details class="ai-focus-question-list"><summary>Ver lista das '+items.length+' questões por assunto</summary>'+[...sections.entries()].map(([cat,records])=>'<section class="ai-focus-section"><h3>'+esc(cat)+' · '+records.length+'</h3>'+records.map(x=>'<div class="ai-focus-item"><span class="ai-focus-flag '+(done.has(x.id)?'done':'')+'">'+(done.has(x.id)?'Concluída':'Pendente')+'</span><div><div class="ai-focus-meta">#'+x.id+' · '+esc(x.q.topic)+' · '+esc(x.q.difficulty)+'</div><p>'+esc(x.q.question).slice(0,260)+(String(x.q.question).length>260?'…':'')+'</p>'+(state.reverse?'<button type="button" class="ai-reverse-button" onclick="AIFocus.reveal('+x.id+')">'+(state.revealed.has(x.id)?'Ocultar resposta':'Ver resposta e explicação')+'</button>'+(state.revealed.has(x.id)?'<div class="ai-reverse-answer"><strong>Resposta:</strong> '+esc(x.q.correct||x.q.correct_json||'Consulte o gabarito da questão')+'<p><strong>Explicação:</strong> '+esc(x.q.explanation||'Sem explicação cadastrada. Confira a documentação oficial antes de memorizar.')+'</p></div>':''):'')+'</div></div>').join('')+'</section>').join('')+'</details>';
    el.innerHTML=collectionControl+header+stats+reverseControls+(items.length?action:'<div class="empty">Nenhuma recomendação publicada para esta data e perfil.</div>')+content;
  }
  function start(repeatAll=false){
    const d=state.data;if(!d||state.profile!==profile())return;
    const done=new Set((d.answered_ids||[]).map(Number));
    const lookup=new Map(qs.filter(isGradableQuestion).map(q=>[Number(q.id),q]));
    const selected=(d.ids||[]).map(Number).filter(id=>repeatAll||!done.has(id)).map(id=>lookup.get(id)).filter(Boolean);
    if(state.shuffle){for(let i=selected.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[selected[i],selected[j]]=[selected[j],selected[i]];}}
    if(!selected.length)return;
    // Existing Study mode persists each answer in dbo.question_attempts.
    goTab('study');
    studyTodayQueueIds=selected.map(q=>q.id);
    sQueue=selected;sIdx=0;answered=false;
    renderCard();
    document.getElementById('fc')?.scrollIntoView({behavior:'smooth',block:'start'});
  }
  function setGroup(value){
    if(!['automation','daily'].includes(value))return;
    state.group=value;state.data=null;state.revealed=new Set();void refresh();
  }
  function setDay(value){if(validDay(value)){state.day=value;state.data=null;void refresh();}}
  function setReverse(value){state.reverse=!!value;state.revealed=new Set();render();}
  function reveal(id){if(state.revealed.has(id))state.revealed.delete(id);else state.revealed.add(id);render();}
  function setShuffle(value){state.shuffle=!!value;render();}
  window.AIFocus={refresh,render,start,setDay,setGroup,setReverse,reveal,setShuffle};
})();
