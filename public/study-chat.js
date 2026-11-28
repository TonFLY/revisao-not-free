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
    let selected = pairs.slice(-3).flat();
    while (selected.length && bytes(selected)>8000) selected=selected.slice(2);
    return selected;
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
    const $=selector=>node.querySelector(selector);
    function entry() {
      if(!current)return null;
      const key=conversationKey(current,sessionId);
      if(!conversations.has(key)) {
        let saved;
        try { saved=JSON.parse(win.sessionStorage.getItem(key)||'null'); } catch {}
        const messages=Array.isArray(saved?.messages)?saved.messages.filter(m=>m&&['user','assistant'].includes(m.role)&&typeof m.content==='string'&&m.content.length<=50000).slice(-40):[];
        conversations.set(key,{messages,draft:typeof saved?.draft==='string'?saved.draft.slice(0,2000):'',includeExplanation:saved?.includeExplanation===true,status:'',usage:saved?.usage||null});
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
    function makeNode() {
      if(node)return;
      node=doc.createElement('aside'); node.id='studyChat'; node.className='study-chat'; node.hidden=true;
      node.setAttribute('aria-label','Tutor da questão');
      node.innerHTML=`
        <div class="study-window-titlebar">
          <button type="button" class="study-window-drag" data-window-drag data-window-action="options" aria-label="Mover tutor: arraste ou use as setas. Clique para opções."><span aria-hidden="true">⠿</span> Tutor da questão</button>
          <div class="study-window-actions">
            <button type="button" data-window-action="minimize" aria-label="Minimizar tutor">−</button>
            <button type="button" data-window-action="maximize" aria-label="Maximizar tutor">□</button>
            <button type="button" data-window-action="options" aria-label="Opções da janela" aria-expanded="false" aria-controls="chatWindowOptions">⋯</button>
            <button type="button" data-close aria-label="Fechar tutor">×</button>
          </div>
        </div>
        <div class="study-window-body">
          <div class="chat-question"><span data-question-label></span><button type="button" data-clear title="Apagar a conversa desta questão">Nova conversa</button><p data-question-preview></p></div>
          <div class="chat-messages" data-messages tabindex="0" aria-label="Conversa desta questão"></div>
          <div class="chat-suggestions" data-suggestions><button type="button" data-suggest="Explique o conceito principal desta questão.">Entender o conceito</button><button type="button" data-suggest="Dê um exemplo curto para eu entender.">Ver um exemplo</button><button type="button" data-suggest="Dê uma pista sem revelar a resposta.">Quero uma pista</button></div>
          <details class="chat-settings" data-settings><summary>Acesso e contexto</summary><label>Código de acesso ao tutor<input type="password" data-access maxlength="256" autocomplete="off" placeholder="Código configurado para o tutor"></label><label class="chat-check"><input type="checkbox" data-explanation> Incluir explicação cadastrada após a correção</label><p>Conversa guardada nesta aba. Histórico recente enviado somente ao perguntar.</p></details>
          <form class="chat-compose"><label class="chat-field-label" for="chatDraft">Sua dúvida sobre esta questão</label><textarea id="chatDraft" data-draft rows="2" maxlength="2000" placeholder="Por que a alternativa B não atende?" aria-describedby="chatHint"></textarea><div class="chat-compose-actions"><span id="chatHint">Enter envia · Shift + Enter quebra linha</span><button type="button" data-stop hidden>Parar</button><button type="submit" data-send>Enviar pergunta <span aria-hidden="true">↗</span></button></div></form>
          <p class="chat-status" data-status role="status" aria-live="polite"></p>
          <small class="chat-usage" data-usage></small>
        </div>
        <div class="study-window-options" id="chatWindowOptions" hidden><p>Posição do tutor</p><div class="study-window-presets"><button type="button" data-window-action="snap-top-left">Superior esquerdo</button><button type="button" data-window-action="snap-top-right">Superior direito</button><button type="button" data-window-action="snap-bottom-left">Inferior esquerdo</button><button type="button" data-window-action="snap-bottom-right">Inferior direito</button><button type="button" data-window-action="reset">Restaurar tamanho</button></div></div>
        <button type="button" class="study-window-resize" data-window-resize data-window-action="options" aria-label="Redimensionar tutor: arraste ou use as setas">◢</button>`;
      const parent=doc.getElementById('reviewApp')||doc.body;
      controller=win.StudyWindow.create(win,{key:'review-tutor-window',title:'tutor',parent,persist:false,minimizedWidth:300,initialLayout:view=>({width:460,height:640,x:view.x+view.width-476,y:view.y+16})});
      parent.appendChild(node);
      node.addEventListener('click',e=>{if(e.target.closest('[data-window-action]'))controller.activate(e);});
      $('[data-close]').addEventListener('click',()=>{saveCurrent();stop();controller.dismiss();node.hidden=true;opener?.focus({preventScroll:true});});
      $('[data-stop]').addEventListener('click',stop);
      $('[data-clear]').addEventListener('click',async()=>{
        if(active)return;
        const e=entry(); if(!e)return;
        if(e.messages.length&&!await win.StudyUI.confirm('Apagar a conversa desta questão nesta aba?','Nova conversa'))return;
        e.messages=[];e.usage=null;e.status='';e.draft='';persist(conversationKey(current,sessionId),e);render();$('[data-draft]').focus();
      });
      node.querySelector('form').addEventListener('submit',e=>{e.preventDefault();send();});
      $('[data-draft]').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send();}});
      $('[data-draft]').addEventListener('input',()=>{saveCurrent();$('[data-send]').disabled=!!active||!$('[data-draft]').value.trim();});
      $('[data-explanation]').addEventListener('change',saveCurrent);
      $('[data-access]').addEventListener('input',()=>{accessCode=$('[data-access]').value;});
      node.querySelectorAll('[data-suggest]').forEach(b=>b.addEventListener('click',()=>{if(active||!current)return;$('[data-draft]').value=b.dataset.suggest;saveCurrent();send();}));
      node.addEventListener('keydown',e=>{if(e.key==='Escape'&&!e.target.closest('.study-window-options')){$('[data-close]').click();e.stopPropagation();}});
      controller.sync(node);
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
        if(message.role==='assistant'&&!message.complete&&message.content){const note=doc.createElement('small');note.textContent='Resposta parcial';article.appendChild(note);}
        list.appendChild(article);
      }
      if(scroll||nearBottom)list.scrollTop=list.scrollHeight;
    }
    function render() {
      if(!node)return;
      const e=entry();
      $('[data-question-label]').textContent=current?.label||'Selecione uma questão';
      $('[data-question-preview]').textContent=current?.preview||'';
      $('[data-draft]').value=e?.draft||'';
      $('[data-draft]').disabled=!current||!!active;
      $('[data-explanation]').checked=!!e?.includeExplanation;
      $('[data-explanation]').disabled=!current?.revealed;
      $('[data-send]').disabled=!current||!!active||!e?.draft.trim();
      $('[data-stop]').hidden=!active; $('[data-clear]').disabled=!!active||!e?.messages.length;
      $('[data-suggestions]').hidden=!current||!!active||!!e?.messages.length;
      $('[data-status]').textContent=e?.status||'';
      $('[data-usage]').textContent=e?.usage?.total_tokens!=null?'Última resposta: '+e.usage.total_tokens.toLocaleString('pt-BR')+' tokens · texto e raciocínio contabilizados pelo provedor.':'';
      $('[data-messages]').setAttribute('aria-busy',String(!!active));
      renderMessages();
    }
    function setQuestion(getter) {
      if(node)saveCurrent();
      const next=getter?.()||null;
      const oldKey=current&&conversationKey(current,sessionId),newKey=next&&conversationKey(next,sessionId);
      if(oldKey!==newKey)stop();
      getQuestion=getter;current=next;
      if(node)render();
    }
    function open(button) {
      if(!getQuestion?.())return;
      makeNode();current=getQuestion();opener=button||opener;node.hidden=false;controller.sync(node);
      if(node.classList.contains('is-minimized'))controller.action('minimize');
      render();$('[data-draft]').focus({preventScroll:true});
    }
    async function send() {
      if(active||!getQuestion)return;
      const q=getQuestion();if(!q)return;
      current=q;const e=entry(),message=$('[data-draft]').value.trim();
      if(!message)return;
      if(!accessCode){e.status='Informe o código de acesso e envie sua pergunta.';$('[data-settings]').open=true;render();$('[data-access]').focus();return;}
      e.draft=message;
      const history=recentHistory(e.messages),key=conversationKey(q,sessionId),identity=sessionId;
      const user={role:'user',content:message},answer={role:'assistant',content:'',complete:false};
      e.messages.push(user,answer);e.status='Consultando o tutor…';
      const operation={controller:new AbortController(),key};active=operation;render();
      const timer=win.setTimeout(()=>operation.controller.abort(),55000);
      let done=false;
      try {
        const response=await win.fetch('/api/study-chat',{
          method:'POST',headers:{'Content-Type':'application/json','Authorization':'Bearer '+accessCode},cache:'no-store',signal:operation.controller.signal,
          body:JSON.stringify({uid:q.uid,exam:q.exam,kind:q.kind,question_id:q.question_id,case_id:q.case_id,request_id:win.crypto.randomUUID(),message,history,revealed:!!q.revealed,selected:q.selected,include_explanation:e.includeExplanation})
        });
        if(!response.ok){const data=await response.json().catch(()=>({}));if(response.status===401){accessCode='';$('[data-access]').value='';$('[data-settings]').open=true;}throw new Error(data.error||'Não foi possível consultar o tutor.');}
        await readStream(response.body,data=>{
          if(identity!==sessionId)return;
          if(data.type==='delta'){answer.content+=data.text||'';if(answer.content.length>50000)throw new Error('Resposta muito grande.');e.status='Respondendo…';}
          else if(data.type==='error')throw new Error(data.error);
          else if(data.type==='done'){done=true;answer.complete=!data.partial;e.usage=data.usage;e.status=data.partial?'O limite de resposta foi atingido. Peça para explicar um ponto específico.':'Resposta concluída. O tutor pode errar; confira informações importantes.';}
          if(current&&conversationKey(current,sessionId)===key){renderMessages(false);$('[data-status]').textContent=e.status;}
        });
        if(!done)throw new Error('A conexão terminou antes da resposta completa.');
        e.draft='';
      } catch(error) {
        e.status=error.name==='AbortError'?'Resposta interrompida. Sua pergunta foi preservada.':error.message;
        if(!answer.content)e.messages.splice(e.messages.indexOf(user),2);
      } finally {
        win.clearTimeout(timer);
        if(active===operation)active=null;
        if(identity===sessionId){persist(key,e);if(current){render();if(!node.hidden)$('[data-draft]').focus({preventScroll:true});}}
      }
    }
    function reset() {
      stop();current=null;getQuestion=null;accessCode='';conversations.clear();
      try {const keys=[];for(let i=0;i<win.sessionStorage.length;i++){const key=win.sessionStorage.key(i);if(key?.startsWith(PREFIX))keys.push(key);}keys.forEach(key=>win.sessionStorage.removeItem(key));}catch{}
      if(node){$('[data-access]').value='';node.hidden=true;}
    }
    win.ReviewSession?.subscribe(session=>{if(!session||session.id!==sessionId){reset();sessionId=session?.id||'';}});
    win.addEventListener('pagehide',()=>{saveCurrent();stop();});
    return {setQuestion,open,reset};
  }
  return {create,recentHistory,conversationKey,readStream};
});
