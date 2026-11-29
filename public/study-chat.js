(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StudyChat = api.create(root);
})(typeof window === 'object' ? window : this, function() {
  'use strict';
  const PREFIX = 'review-chat-v1:', MAX_CONVERSATIONS = 12;
  const bytes = value => new TextEncoder().encode(JSON.stringify(value)).length;
  function recentHistory(messages) {
    const pairs = [];
    for (let i=0;i<messages.length-1;i++) {
      if (messages[i].role==='user' && messages[i+1].role==='assistant' && messages[i+1].complete) {
        pairs.push(messages.slice(i,i+2).map(({role,content})=>({role,content}))); i++;
      }
    }
    let selected = pairs.slice(-1).flat();
    while (selected.length && bytes(selected)>6000) selected=selected.slice(2);
    return selected;
  }
  function fingerprint(value) {
    let hash=2166136261;
    for(const char of String(value)){hash^=char.codePointAt(0);hash=Math.imul(hash,16777619);}
    return (hash>>>0).toString(16);
  }
  function explanationSignature(q,includeExplanation) {
    return fingerprint(JSON.stringify(['microsoft-learn-local-v1',q.contextVersion||q.preview,q.revealed,q.selected,includeExplanation]));
  }
  function consulted(message) {
    return message.documentation?.status==='consulted' && message.documentation?.version===1 && message.documentation.sources?.length>0;
  }
  function reusable(message,signature) {
    return message.role==='assistant' && message.complete && message.action==='explain_options' && message.signature===signature && consulted(message) && message.documentation.sources.every(s=>{
      const age=Date.now()-Date.parse(s.consulted_at);return Number.isFinite(age)&&age>=0&&age<15*60*1000;
    });
  }
  function conversationKey(q,session) {
    return PREFIX + JSON.stringify([session,q.uid,q.exam,q.kind,q.case_id||'',q.question_id]);
  }
  async function readStream(stream,onEvent) {
    const reader=stream.getReader(), decoder=new TextDecoder(); let buffer='';
    function consume() {
      let end;
      while ((end=buffer.indexOf('\n\n'))>=0) {
        const frame=buffer.slice(0,end); buffer=buffer.slice(end+2);
        const raw=frame.split('\n').filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trimStart()).join('\n');
        if(raw)onEvent(JSON.parse(raw));
      }
    }
    try {
      for (;;) { const {value,done}=await reader.read(); if(done)break; buffer+=decoder.decode(value,{stream:true}); if(buffer.length>100000)throw new Error('Resposta inválida.'); consume(); }
      buffer+=decoder.decode(); if(buffer.trim())buffer+='\n\n'; consume();
    } finally { await reader.cancel().catch(()=>{}); reader.releaseLock(); }
  }
  function create(win) {
    const doc=win.document, conversations=new Map();
    let current=null, getQuestion=null, node=null, controller=null, active=null, opener=null, accessCode='', sessionId=win.ReviewSession?.get()?.id||'';
    let opened=false, layout='right';
    try{const saved=win.sessionStorage.getItem('review-tutor-layout-v1:'+sessionId);if(['left','right','floating'].includes(saved))layout=saved;}catch{}
    const $=selector=>node.querySelector(selector);
    function entry() {
      if(!current)return null;
      const key=conversationKey(current,sessionId);
      if(!conversations.has(key)) {
        let saved;
        try { saved=JSON.parse(win.sessionStorage.getItem(key)||'null'); } catch {}
        const messages=Array.isArray(saved?.messages)?saved.messages.filter(m=>m&&['user','assistant'].includes(m.role)&&typeof m.content==='string'&&m.content.length<=50000).slice(-40):[];
        conversations.set(key,{messages,draft:typeof saved?.draft==='string'?saved.draft.slice(0,2000):'',includeExplanation:saved?.includeExplanation===true,status:'',usage:saved?.usage||null,pendingAction:null});
        while(conversations.size>MAX_CONVERSATIONS)conversations.delete(conversations.keys().next().value);
      }
      return conversations.get(key);
    }
    function persist(key,value) {
      if(!key||!value)return;
      const saved={messages:value.messages.slice(-40),draft:value.draft,includeExplanation:value.includeExplanation,usage:value.usage};
      while(bytes(saved)>60000&&saved.messages.length>2)saved.messages.splice(0,2);
      try {
        win.sessionStorage.setItem(key,JSON.stringify(saved));
        const keys=[]; for(let i=0;i<win.sessionStorage.length;i++){const k=win.sessionStorage.key(i);if(k?.startsWith(PREFIX))keys.push(k);}
        while(keys.length>MAX_CONVERSATIONS)win.sessionStorage.removeItem(keys.shift());
      } catch {} // Chat remains usable when browser storage is unavailable.
    }
    function saveCurrent(){if(current&&node){const e=entry();e.draft=$('[data-draft]').value;e.includeExplanation=$('[data-explanation]').checked;persist(conversationKey(current,sessionId),e);}}
    function stop() {active?.controller.abort();}
    function applyLayout() {
      if(!node)return;
      node.dataset.layout=layout;
      node.hidden=!opened||!current;
      const wide=win.innerWidth>=1180;
      for(const side of ['left','right'])doc.body.classList.toggle('chat-docked-'+side,!node.hidden&&wide&&layout===side&&!node.classList.contains('is-minimized'));
      node.querySelectorAll('[data-layout-choice]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.layoutChoice===layout)));
      const floating=layout==='floating';
      $('[data-window-drag]').hidden=!floating;
      $('[data-chat-title]').hidden=floating;
      $('[data-window-action="maximize"]').hidden=!floating;
      $('[data-window-resize]').hidden=!floating||node.classList.contains('is-minimized')||node.classList.contains('is-maximized');
    }
    function chooseLayout(value) {
      if(!['left','right','floating'].includes(value))return;
      layout=value;try{win.sessionStorage.setItem('review-tutor-layout-v1:'+sessionId,layout);}catch{}
      controller.dismiss();controller.sync(node);applyLayout();
      $('.study-window-actions [data-window-action="options"]').focus({preventScroll:true});
    }
    function makeNode() {
      if(node)return;
      node=doc.createElement('aside'); node.id='studyChat'; node.className='study-chat'; node.hidden=true;
      node.setAttribute('aria-label','Tutor da questão');
      node.innerHTML=`
        <div class="study-window-titlebar">
          <strong class="chat-title" data-chat-title>Tutor da questão</strong>
          <button type="button" class="study-window-drag" data-window-drag data-window-action="options" aria-label="Mover tutor: arraste ou use as setas. Clique para opções."><span aria-hidden="true">⠿</span> Tutor da questão</button>
          <div class="study-window-actions">
            <button type="button" data-window-action="minimize" aria-label="Minimizar tutor" title="Minimizar tutor">−</button>
            <button type="button" data-window-action="maximize" aria-label="Maximizar tutor" title="Maximizar tutor">□</button>
            <button type="button" data-window-action="options" title="Posição do tutor" aria-label="Posição do tutor" aria-expanded="false" aria-controls="chatWindowOptions">⋯</button>
            <button type="button" data-close aria-label="Fechar tutor" title="Fechar tutor">×</button>
          </div>
        </div>
        <div class="study-window-body">
          <div class="chat-question"><span data-question-label></span><button type="button" data-clear title="Apagar a conversa desta questão">Nova conversa</button><p data-question-preview></p></div>
          <div class="chat-learning"><button type="button" data-explain>Explicar alternativas <span aria-hidden="true">→</span></button><p data-explain-hint>Conceito, palavras-chave e pegadinha em uma resposta.</p></div>
          <div class="chat-messages" data-messages tabindex="0" aria-label="Conversa desta questão"></div>
          <div class="chat-suggestions" data-suggestions><button type="button" data-suggest="Explique o conceito principal desta questão.">Entender o conceito</button><button type="button" data-suggest="Dê um exemplo curto para eu entender.">Ver um exemplo</button><button type="button" data-suggest="Dê uma pista sem revelar a resposta.">Quero uma pista</button></div>
          <div class="chat-followups" data-followups hidden><button type="button" data-deepen>Aprofundar com exemplo</button></div>
          <details class="chat-settings" data-settings><summary>Acesso e contexto</summary><label>Código de acesso ao tutor<span class="chat-access-field"><input id="chatAccess" type="password" data-access maxlength="256" autocomplete="off" placeholder="Código configurado para o tutor"></span></label><button type="button" class="chat-show-access" data-show-access aria-label="Mostrar código de acesso" aria-controls="chatAccess" aria-pressed="false">Mostrar código</button><label class="chat-check"><input type="checkbox" data-explanation> Incluir explicação cadastrada após a correção</label><p>Conversa guardada nesta aba. Histórico recente enviado somente ao perguntar.</p></details>
          <form class="chat-compose" novalidate><label class="chat-field-label" for="chatDraft">Sua dúvida sobre esta questão</label><textarea id="chatDraft" data-draft style="resize:none" rows="2" maxlength="2000" placeholder="Por que a alternativa B não atende?" aria-describedby="chatHint chatStatus"></textarea><div class="chat-compose-actions"><span id="chatHint">Enter envia · Shift + Enter quebra linha</span><button type="button" data-stop hidden>Parar</button><button type="submit" data-send>Enviar pergunta <span aria-hidden="true">→</span></button></div></form>
          <p id="chatStatus" class="chat-status" data-status role="status" aria-live="polite"></p>
          <small class="chat-usage" data-usage></small>
        </div>
        <div class="study-window-options" id="chatWindowOptions" hidden><p>Encaixar tutor</p><div class="study-window-presets chat-layout-choices"><button type="button" data-layout-choice="right" aria-pressed="true">À direita</button><button type="button" data-layout-choice="left" aria-pressed="false">À esquerda</button><button type="button" data-layout-choice="floating" aria-pressed="false">Janela flutuante</button></div><p>Posição da janela flutuante</p><div class="study-window-presets chat-floating-presets"><button type="button" data-window-action="snap-top-left">Superior esquerdo</button><button type="button" data-window-action="snap-top-right">Superior direito</button><button type="button" data-window-action="snap-bottom-left">Inferior esquerdo</button><button type="button" data-window-action="snap-bottom-right">Inferior direito</button><button type="button" data-window-action="reset">Restaurar tamanho</button></div></div>
        <button type="button" class="study-window-resize" data-window-resize data-window-action="options" aria-label="Redimensionar tutor: arraste ou use as setas">◢</button>`;
      const parent=doc.getElementById('reviewApp')||doc.body;
      controller=win.StudyWindow.create(win,{key:'review-tutor-window',title:'tutor',parent,persist:false,minimizedWidth:300,initialLayout:view=>({width:460,height:640,x:view.x+view.width-476,y:view.y+16})});
      parent.appendChild(node);
      node.addEventListener('click',e=>{if(e.target.closest('[data-window-action]')){controller.activate(e);applyLayout();}});
      node.querySelectorAll('[data-layout-choice]').forEach(b=>b.addEventListener('click',()=>chooseLayout(b.dataset.layoutChoice)));
      $('[data-explain]').addEventListener('click',()=>explain());
      $('[data-deepen]').addEventListener('click',()=>{if(active)return;$('[data-draft]').value='Aprofunde com um exemplo curto.';saveCurrent();send('deepen');});
      $('[data-show-access]').addEventListener('click',()=>{const input=$('[data-access]'),show=input.type==='password';input.type=show?'text':'password';$('[data-show-access]').setAttribute('aria-pressed',String(show));$('[data-show-access]').setAttribute('aria-label',show?'Ocultar código de acesso':'Mostrar código de acesso');$('[data-show-access]').textContent=show?'Ocultar código':'Mostrar código';});
      $('[data-close]').addEventListener('click',()=>{saveCurrent();stop();controller.dismiss();opened=false;applyLayout();const target=opener?.isConnected?opener:doc.querySelector('.question-tools button, #caseAssessment button[onclick]');target?.focus({preventScroll:true});});
      $('[data-stop]').addEventListener('click',stop);
      $('[data-clear]').addEventListener('click',async()=>{
        if(active)return;
        const e=entry(); if(!e)return;
        if(e.messages.length&&!await win.StudyUI.confirm('Apagar a conversa desta questão nesta aba?','Nova conversa'))return;
        e.messages=[];e.usage=null;e.status='';e.draft='';e.pendingAction=null;persist(conversationKey(current,sessionId),e);render();$('[data-draft]').focus();
      });
      node.querySelector('form').addEventListener('submit',e=>{e.preventDefault();send();});
      $('[data-draft]').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send();}});
      $('[data-draft]').addEventListener('input',()=>{if(current)entry().pendingAction=null;autoGrow();saveCurrent();$('[data-send]').disabled=!!active||!$('[data-draft]').value.trim();});
      $('[data-explanation]').addEventListener('change',()=>{saveCurrent();render();});
      $('[data-access]').addEventListener('input',()=>{accessCode=$('[data-access]').value;});
      node.querySelectorAll('[data-suggest]').forEach(b=>b.addEventListener('click',()=>{if(active||!current)return;$('[data-draft]').value=b.dataset.suggest;saveCurrent();send();}));
      node.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.target.closest('.study-window-options')){$('[data-close]').click();e.stopPropagation();}});
      controller.sync(node);
    }
    function autoGrow() {
      const field=$('[data-draft]');field.style.height='auto';field.style.height=Math.min(130,Math.max(62,field.scrollHeight))+'px';
    }
    function renderMessages(scroll=true) {
      const e=entry(),list=$('[data-messages]');
      const nearBottom=list.scrollHeight-list.scrollTop-list.clientHeight<80;
      list.replaceChildren();
      if(!e?.messages.length){const empty=doc.createElement('div');empty.className='chat-empty';empty.innerHTML='<strong>Qual parte ficou confusa?</strong><p>Faça uma pergunta sobre o enunciado, uma alternativa ou o código.</p><small>O tutor só é consultado quando você envia uma pergunta.</small>';list.appendChild(empty);}
      for(const message of e?.messages||[]) {
        const article=doc.createElement('article');article.className='chat-message chat-message-'+message.role;
        const label=doc.createElement('strong');label.className='chat-speaker';label.textContent=message.role==='user'?'Você':'Tutor';
        const content=doc.createElement('div');content.className='chat-message-content';content.innerHTML=win.StudyText.render(message.content||'Preparando resposta…');
        article.append(label,content);
        if(message.role==='assistant'&&message.content) {
          const evidence=doc.createElement('details');evidence.className='chat-sources';
          const local=message.documentation?.discovery==='local';
          const summary=doc.createElement('summary');summary.textContent=consulted(message)?(local?'Microsoft Learn · documentação salva':'Microsoft Learn · fontes consultadas'):'Sem consulta documental registrada';evidence.appendChild(summary);
          const note=doc.createElement('p');note.textContent=consulted(message)?'Confira os trechos usados. Consultar a fonte não garante que a interpretação do tutor esteja correta.':'Esta resposta antiga não foi validada com documentação. Faça uma nova pergunta para consultar a Microsoft Learn.';evidence.appendChild(note);
          for(const source of (consulted(message)?message.documentation.sources.slice(0,2):[])) {
            let url;try{url=new URL(source.url);if(url.protocol!=='https:'||url.hostname!=='learn.microsoft.com'||url.username||url.password||url.port)continue;}catch{continue;}
            const link=doc.createElement('a');link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';link.textContent='['+source.id+'] '+source.title;
            const time=doc.createElement('small'),date=new Date(source.snapshot_at||source.consulted_at);time.textContent=Number.isFinite(date.getTime())?(source.origin==='local'?'Cópia salva em ':'Consultada em ')+date.toLocaleString('pt-BR')+(source.cached?' · cache de até 15 min':''):'';
            const excerpt=doc.createElement('pre');excerpt.className='chat-source-excerpt';excerpt.textContent=source.excerpt || '';
            evidence.append(link,time,excerpt);
          }
          article.appendChild(evidence);
        }
        if(message.role==='assistant'&&!message.complete&&message.content){const note=doc.createElement('small');note.textContent='Resposta parcial';article.appendChild(note);}
        list.appendChild(article);
      }
      if(scroll||nearBottom)list.scrollTop=list.scrollHeight;
    }
    function render(scroll=false) {
      if(!node)return;
      const e=entry();
      $('[data-question-label]').textContent=current?.label||'Selecione uma questão';
      $('[data-question-preview]').textContent=current?.preview||'';
      $('[data-draft]').value=e?.draft||'';
      $('[data-draft]').disabled=!current;$('[data-draft]').readOnly=!!active;autoGrow();
      $('[data-explanation]').checked=!!e?.includeExplanation;
      $('[data-explanation]').disabled=!current?.revealed;
      $('[data-send]').disabled=!current||!!active||!e?.draft.trim();
      $('[data-stop]').hidden=!active; $('[data-clear]').disabled=!!active||!e?.messages.length;
      $('[data-suggestions]').hidden=!current||!!active||!!e?.messages.length;
      $('[data-explain]').disabled=!current?.revealed||!!active;
      const hasExplanation=!!current&&e?.messages.some(m=>reusable(m,explanationSignature(current,e.includeExplanation)));
      $('[data-explain]').firstChild.textContent=hasExplanation?'Rever alternativas ':'Explicar alternativas ';
      $('[data-explain-hint]').textContent=!current?.revealed?'Confirme sua resposta para analisar as alternativas.':'Conceito, palavras-chave e pegadinha em uma resposta.';
      $('[data-followups]').hidden=!!active||!e?.messages.some(m=>m.role==='assistant'&&m.complete);
      $('[data-status]').textContent=e?.status||'';
      $('[data-usage]').textContent=e?.usage?.total_tokens!=null?'Última resposta: '+e.usage.total_tokens.toLocaleString('pt-BR')+' tokens · texto e raciocínio contabilizados pelo provedor.':'';
      $('[data-messages]').setAttribute('aria-busy',String(!!active));
      renderMessages(scroll);
      applyLayout();
    }
    function setQuestion(getter) {
      if(node)saveCurrent();
      const next=getter?.()||null;
      const oldKey=current&&conversationKey(current,sessionId),newKey=next&&conversationKey(next,sessionId);
      if(oldKey!==newKey)stop();
      getQuestion=getter;current=next;
      doc.querySelectorAll('[data-explain-current]').forEach(b=>{b.disabled=!current?.revealed;b.title=current?.revealed?'Explicar todas as alternativas':'Confirme sua resposta primeiro';});
      if(node)render(true);
    }
    function open(button) {
      if(!getQuestion?.())return;
      makeNode();current=getQuestion();opener=button||opener;opened=true;controller.sync(node);applyLayout();
      if(node.classList.contains('is-minimized'))controller.action('minimize');
      render(true);$('[data-draft]').focus({preventScroll:true});
    }
    function explain(button) {
      if(active||!getQuestion?.())return;
      open(button);
      const e=entry();
      if(!current.revealed){e.status='Confirme sua resposta antes de analisar as alternativas.';render();return;}
      const signature=explanationSignature(current,e.includeExplanation);
      const cached=[...e.messages].reverse().find(m=>reusable(m,signature));
      if(cached){
        e.status='Explicação já gerada nesta aba. Nenhuma nova consulta.';render();
        const list=$('[data-messages]'),item=list.children[e.messages.indexOf(cached)];
        if(item)list.scrollTop+=item.getBoundingClientRect().top-list.getBoundingClientRect().top;
        return;
      }
      $('[data-draft]').value='Explique cada alternativa, com palavras-chave e uma analogia curta.';
      saveCurrent();e.pendingAction='explain_options';send('explain_options');
    }
    async function send(requestedAction) {
      if(active||!getQuestion)return;
      const q=getQuestion();if(!q)return;
      current=q;const e=entry(),message=$('[data-draft]').value.trim(),action=requestedAction||e.pendingAction||'chat';
      if(action==='explain_options'&&!q.revealed){e.status='Confirme sua resposta primeiro.';render();return;}
      if(!message)return;
      if(!accessCode){e.status='Informe o código de acesso e envie sua pergunta.';$('[data-settings]').open=true;render();$('[data-access]').focus();return;}
      $('[data-settings]').open=false;
      e.draft=message;
      const history=action==='explain_options'?[]:recentHistory(e.messages),key=conversationKey(q,sessionId),identity=sessionId;
      const user={role:'user',content:message},answer={role:'assistant',content:'',complete:false,action,signature:explanationSignature(q,e.includeExplanation)};
      e.messages.push(user,answer);e.status=q.exam==='DP-600'?'Consultando a documentação salva da DP-600…':'Consultando a documentação Microsoft Learn…';
      const operation={controller:new AbortController(),key};active=operation;render();
      const timer=win.setTimeout(()=>operation.controller.abort(),55000);
      let done=false;
      try {
        const response=await win.fetch('/api/study-chat',{
          method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+accessCode},cache:'no-store',signal:operation.controller.signal,
          body:JSON.stringify({uid:q.uid,exam:q.exam,kind:q.kind,question_id:q.question_id,case_id:q.case_id,request_id:win.crypto.randomUUID(),action,message,history,revealed:!!q.revealed,selected:q.selected,include_explanation:e.includeExplanation})
        });
        if(!response.ok){const data=await response.json().catch(()=>({}));if(response.status===401){accessCode='';$('[data-access]').value='';$('[data-settings]').open=true;}throw new Error(data.error||'Não foi possível consultar o tutor.');}
        await readStream(response.body,data=>{
          if(identity!==sessionId)return;
          if(data.type==='meta'&&data.documentation){answer.documentation=data.documentation;e.status=data.documentation.discovery==='local'?'Documentação salva encontrada. Preparando a explicação…':'Documentação consultada. Preparando a explicação…';}
          else if(data.type==='delta'){answer.content+=data.text||'';if(answer.content.length>50000)throw new Error('Resposta muito grande.');e.status='Respondendo…';}
          else if(data.type==='error')throw new Error(data.error);
          else if(data.type==='done'){done=true;answer.complete=!data.partial;e.usage=data.usage;e.status=data.partial?'O limite de resposta foi atingido. Peça para explicar um ponto específico.':'Resposta concluída. O tutor pode errar; confira informações importantes.';}
          if(current&&conversationKey(current,sessionId)===key){renderMessages(false);$('[data-status]').textContent=e.status;}
        });
        if(!done)throw new Error('A conexão terminou antes da resposta completa.');
        e.draft='';e.pendingAction=null;
      } catch(error) {
        e.status=error.name==='AbortError'?'Resposta interrompida. Sua pergunta foi preservada.':error.message;
        if(!answer.content)e.messages.splice(e.messages.indexOf(user),2);
      } finally {
        win.clearTimeout(timer);
        if(active===operation)active=null;
        if(identity===sessionId){persist(key,e);if(current){const refocus=doc.activeElement===$('[data-draft]')||doc.activeElement===$('[data-send]')||doc.activeElement===$('[data-stop]');render();if(!node.hidden&&refocus)$('[data-draft]').focus({preventScroll:true});}}
      }
    }
    function reset() {
      stop();current=null;getQuestion=null;accessCode='';conversations.clear();
      try {const keys=[];for(let i=0;i<win.sessionStorage.length;i++){const key=win.sessionStorage.key(i);if(key?.startsWith(PREFIX))keys.push(key);}keys.forEach(key=>win.sessionStorage.removeItem(key));}catch{}
      opened=false;if(node){$('[data-access]').value='';$('[data-access]').type='password';$('[data-show-access]').setAttribute('aria-pressed','false');$('[data-show-access]').setAttribute('aria-label','Mostrar código de acesso');$('[data-show-access]').textContent='Mostrar código';applyLayout();}
    }
    win.ReviewSession?.subscribe(session=>{if(!session||session.id!==sessionId){reset();sessionId=session?.id||'';}});
    win.addEventListener('resize',applyLayout);
    win.visualViewport?.addEventListener('resize',applyLayout);
    win.addEventListener('pagehide',()=>{saveCurrent();stop();});
    return {setQuestion,open,explain,reset};
  }
  return {create,recentHistory,conversationKey,readStream,explanationSignature};
});
