
(function(){
  'use strict';
  const state={data:null,loading:false,day:'2026-11-23',group:'automation',reverse:false,shuffle:false,revealed:new Set(),profile:'',importing:false,importNotice:''};
  const collections=window.AIStudyCollections;
  let requestId=0;
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  // Reuse the existing authenticated-in-app profile, grading and attempt API.
  const profile=()=>String(currentUid||'')+'|'+String(currentExam||'');
  const validDay=v=>/^\d{4}-\d{2}-\d{2}$/.test(String(v||''))&&!Number.isNaN(Date.parse(v+'T12:00:00Z'));
  async function refresh(){
    const el=document.getElementById('aiFocusContent');
    if(!el||!currentUid)return;
    const key=profile(),id=++requestId;
    if(state.profile!==key)state.data=null;
    state.profile=key;
    state.loading=true;el.innerHTML='<div class="loader" role="status">Carregando recomendações do SQL Server…</div>';
    try{
      const u='/api/ai-focus?uid='+encodeURIComponent(currentUid)+'&exam='+encodeURIComponent(currentExam)+'&date='+encodeURIComponent(state.day)+'&group='+encodeURIComponent(state.group)+'&tz_offset='+encodeURIComponent(new Date(state.day+'T00:00:00').getTimezoneOffset());
      const result=await apiFetch(u);
      if(profile()!==key||id!==requestId)return;
      state.data=result;
      render();
    }catch(e){
      if(profile()===key&&id===requestId)el.innerHTML='<div class="empty">Não foi possível carregar as recomendações: '+esc(e.message)+'<p><button type="button" class="btn bs" onclick="AIFocus.refresh()">Tentar novamente</button></p></div>';
    }finally{if(id===requestId)state.loading=false;}
  }
  function render(){
    const el=document.getElementById('aiFocusContent');
    if(!el)return;
    if(!state.data||state.profile!==profile()){void refresh();return}
    const data=state.data;
    const ordered=(data.ids||[]).map(Number);
    const lookup=new Map(qs.filter(isGradableQuestion).map(q=>[Number(q.id),q]));
    const done=new Set((data.answered_ids||[]).map(Number));
    const meta=new Map((data.items||[]).map(item=>[Number(item.id),item]));
    const items=ordered.map(id=>({id,q:lookup.get(id),meta:meta.get(id)})).filter(x=>x.q);
    const completed=items.filter(x=>done.has(x.id)).length;
    const sections=new Map();
    for(const item of items){
      const key=item.meta?.category||item.q.topic||'Outras questões';
      if(!sections.has(key))sections.set(key,[]);
      sections.get(key).push(item);
    }
    const importControl=state.group==='automation'
      ? '<details id="aiImport" class="ai-focus-import"><summary>＋ Adicionar questões ao grupo de Automação</summary><p>Importe o JSON de 24 questões do simulado e recuperação. Questões já existentes são ignoradas.</p><label class="ai-focus-upload">Selecionar JSON <input type="file" accept=".json,application/json" onchange="AIFocus.importPack(this.files)" '+(state.importing?'disabled':'')+'></label>'+(state.importNotice?'<p role="status">'+esc(state.importNotice)+'</p>':'')+'</details>'
      : '';
    const isDaily=state.group==='daily';
    const options=Object.entries(collections).map(([group,label])=>
      '<option value="'+esc(group)+'" '+(state.group===group?'selected':'')+'>'+esc(label)+'</option>').join('');
    const collectionControl='<div class="ai-focus-collections"><label for="aiFocusCollection">Coleção de estudo</label><select id="aiFocusCollection" onchange="AIFocus.setGroup(this.value)">'+options+'<option value="daily" '+(isDaily?'selected':'')+'>Recomendações por data</option></select></div>';
    const dateControl=isDaily?'<label>Data da fila<br><input type="date" id="aiFocusDate" class="ai-focus-date" value="'+esc(state.day)+'" onchange="AIFocus.setDay(this.value)"></label>':'';
    const header='<div class="ai-focus-header"><div><h2>Recomendações da IA</h2><p class="ai-focus-lead">'+esc(data.title||'Revisão personalizada')+'</p><p class="ai-focus-lead">'+esc(data.rationale||'')+'</p></div>'+dateControl+'</div>';
    const stats='<div class="ai-focus-stats"><div class="ai-focus-stat"><strong>'+items.length+'</strong><small>Selecionadas</small></div><div class="ai-focus-stat"><strong>'+completed+'</strong><small>'+(isDaily?'Respondidas na fila':'Respondidas no histórico')+'</small></div><div class="ai-focus-stat"><strong>'+Math.max(0,items.length-completed)+'</strong><small>Restantes</small></div></div>';
    const reverseControls='<details id="aiSettings" class="ai-focus-settings"><summary>Ajustes do estudo</summary><div class="ai-reverse-controls"><label><input id="aiReverse" type="checkbox" '+(state.reverse?'checked':'')+' onchange="AIFocus.setReverse(this.checked)"> Estudo reverso (ver resposta e explicação antes de praticar)</label><label><input id="aiShuffle" type="checkbox" '+(state.shuffle?'checked':'')+' onchange="AIFocus.setShuffle(this.checked)"> Embaralhar ordem</label></div></details>';
    const action='<div class="ai-focus-actions"><button class="ai-focus-action" type="button" onclick="AIFocus.start(false)" '+(items.length===completed?'disabled':'')+'>Continuar pendentes</button> <button class="ai-focus-action" type="button" onclick="AIFocus.start(true)" '+(!items.length?'disabled':'')+'>Refazer todas as '+items.length+' questões</button></div>';
    const content='<details id="aiQuestions" class="ai-focus-question-list"><summary>Ver lista das '+items.length+' questões por assunto</summary>'+[...sections.entries()].map(([cat,records])=>'<section class="ai-focus-section"><h3>'+esc(cat)+' · '+records.length+'</h3>'+records.map(x=>'<div class="ai-focus-item"><span class="ai-focus-flag '+(done.has(x.id)?'done':'')+'">'+(done.has(x.id)?'Concluída':'Pendente')+'</span><div><div class="ai-focus-meta">#'+x.id+' · '+esc(x.q.topic)+' · '+esc(x.q.difficulty)+'</div><p>'+window.StudyText.render(String(x.q.question).slice(0,260)+(String(x.q.question).length>260?'…':''))+'</p>'+(state.reverse?'<button type="button" id="aiReveal-'+x.id+'" aria-expanded="'+state.revealed.has(x.id)+'" class="ai-reverse-button" onclick="AIFocus.reveal('+x.id+')">'+(state.revealed.has(x.id)?'Ocultar resposta':'Ver resposta e explicação')+'</button>'+(state.revealed.has(x.id)?'<div class="ai-reverse-answer"><strong>Resposta:</strong> '+esc(x.q.correct||x.q.correct_json||'Consulte o gabarito da questão')+'<p><strong>Explicação:</strong> '+window.StudyText.render(x.q.explanation||'Sem explicação cadastrada. Confira a documentação oficial antes de memorizar.')+'</p></div>':''):'')+'</div></div>').join('')+'</section>').join('')+'</details>';
    const expanded = Array.from(el.querySelectorAll('details[open]'), section => section.id);
    const focusId = el.contains(document.activeElement) ? document.activeElement.id : '';
    el.innerHTML=header+collectionControl+stats+reverseControls+(items.length?action:'<div class="empty">Nenhuma questão disponível nesta coleção.</div>')+content+importControl;
    expanded.forEach(id => { const section = document.getElementById(id); if (section) section.open = true; });
    if (focusId) document.getElementById(focusId)?.focus({preventScroll:true});
  }
  function start(repeatAll=false){
    const d=state.data;if(!d||state.profile!==profile())return;
    const done=new Set((d.answered_ids||[]).map(Number));
    const lookup=new Map(qs.filter(isGradableQuestion).map(q=>[Number(q.id),q]));
    const selected=(d.ids||[]).map(Number).filter(id=>repeatAll||!done.has(id)).map(id=>lookup.get(id)).filter(Boolean);
    if(state.shuffle){for(let i=selected.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[selected[i],selected[j]]=[selected[j],selected[i]];}}
    if(!selected.length)return;
    // Existing Study mode persists each answer in dbo.question_attempts.
    studyAttemptMode=d.group==='daily'?'ai-daily:'+d.date:'ai-collection';
    studyTodayQueueIds=selected.map(q=>q.id);
    studyTodayMode=false;
    sQueue=selected;sIdx=0;answered=false;
    goTab('study');
    document.getElementById('fc')?.scrollIntoView({behavior:'smooth',block:'start'});
  }
  async function importPack(files){
    const file=files&&files[0];if(!file||state.importing)return;
    const user=String(currentUid||''),exam=String(currentExam||'');
    if(!user||exam!=='DP-300'){state.importNotice='Selecione o seu perfil e a certificação DP-300.';render();return;}
    state.importing=true;state.importNotice='Validando arquivo e conferindo duplicatas…';render();
    try{
      const input=JSON.parse(await file.text());
      const rows=Array.isArray(input)?input:input.questions;
      if(!Array.isArray(rows)||rows.length!==24||rows.some(q=>String(q.domain_code||'').toLowerCase()!=='automation'||!q.question||!q.correct)){
        throw new Error('Este importador espera o pacote de 24 questões DP-300 com domain_code=automation.');
      }
      const normalize=q=>String(q||'').replace(/\s+/g,' ').trim().toLocaleLowerCase('pt-BR');
      const existing=await apiFetch('/api/questions?uid='+encodeURIComponent(user)+'&exam='+encodeURIComponent(exam)+'&origin=all');
      const seen=new Set(existing.map(q=>normalize(q.question)));
      const missing=rows.filter(q=>{const key=normalize(q.question);if(seen.has(key))return false;seen.add(key);return true;});
      if(missing.length){
        const result=await apiFetch('/api/questions/import?uid='+encodeURIComponent(user)+'&exam='+encodeURIComponent(exam),{method:'POST',body:JSON.stringify({questions:missing})});
        if(Number(result.inserted)!==missing.length)throw new Error('A importação não confirmou todas as questões.');
      }
      if(String(currentUid)!==user||String(currentExam)!==exam)throw new Error('O perfil mudou durante a importação. Recarregue a aba.');
      qs=(await apiFetch('/api/questions?uid='+encodeURIComponent(user)+'&exam='+encodeURIComponent(exam)+'&origin=all')).map(normalizeQuestion);
      state.importNotice=missing.length+' questões adicionadas; '+(rows.length-missing.length)+' já existentes. Coleção atualizada.';
      state.data=null;
      await refresh();
    }catch(e){state.importNotice='Importação não concluída: '+e.message;render();}
    finally{state.importing=false;render();}
  }
  function setGroup(value){
    if(value!=='daily'&&!Object.hasOwn(collections,value))return;
    state.group=value;state.data=null;state.revealed=new Set();void refresh();
  }
  function setDay(value){if(validDay(value)){state.day=value;state.data=null;void refresh();}}
  function setReverse(value){state.reverse=!!value;state.revealed=new Set();render();}
  function reveal(id){if(state.revealed.has(id))state.revealed.delete(id);else state.revealed.add(id);render();}
  function setShuffle(value){state.shuffle=!!value;render();}
  window.AIFocus={refresh,render,start,importPack,setDay,setGroup,setReverse,reveal,setShuffle};
})();

