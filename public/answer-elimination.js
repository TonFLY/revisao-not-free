(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else {
    root.AnswerElimination = api.create(root.document);
    let uid = root.ReviewSession?.get()?.uid || '';
    root.ReviewSession?.subscribe(session=>{
      if (!session || session.uid !== uid) root.AnswerElimination.clear();
      uid = session?.uid || '';
    });
  }
})(typeof window === 'object' ? window : this, function() {
  'use strict';
  const icon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M8.12 8.12 20 20M14 14 20 4M8.12 15.88 12 12"/></svg>';
  function create(doc) {
    const discarded = new Map(), contexts = new WeakMap();
    function mount(root, {key,selector,ids,locked = false}) {
      if (!root) return;
      const previous = contexts.get(root);
      if (previous?.key === key && previous.rows.every(row=>root.contains(row.wrapper))) {
        if (locked) previous.lock();
        return;
      }
      const choices = [...root.querySelectorAll(selector)];
      if (!choices.length) return;
      if (!discarded.has(key)) discarded.set(key,new Set());
      const cuts = discarded.get(key), rows = [];
      const status = doc.createElement('p');
      status.className = 'cut-help'; status.setAttribute('role','status'); status.setAttribute('aria-live','polite'); status.setAttribute('aria-atomic','true');
      status.textContent = locked ? 'Resposta enviada. Descartes indisponíveis.' : 'Tesoura: descartar ou restaurar alternativa.';
      if (root.tagName === 'FIELDSET' && root.firstElementChild?.tagName === 'LEGEND') root.firstElementChild.after(status);
      else root.prepend(status);
      const context = {key,rows,lock(){
        locked = true; cuts.clear(); discarded.delete(key);
        status.textContent = 'Resposta enviada. Descartes indisponíveis.';
        rows.forEach(row=>paint(row));
      }};
      function selected(row) { return row.control.checked === true || row.choice.getAttribute('aria-pressed') === 'true' || row.choice.classList.contains('selected'); }
      function paint(row) {
        const cut = !locked && cuts.has(row.id);
        row.wrapper.classList.toggle('is-cut',cut);
        row.control.disabled = locked || cut || row.originalDisabled;
        row.tool.disabled = locked || row.originalDisabled;
        row.tool.setAttribute('aria-pressed',String(cut));
        const label = locked ? 'Descarte indisponível após responder: alternativa ' + row.id
          : (cut ? 'Restaurar alternativa ' : 'Descartar alternativa ') + row.id;
        row.tool.setAttribute('aria-label',label); row.tool.title = label;
      }
      choices.forEach((choice,index)=>{
        const control = choice.tagName === 'BUTTON' ? choice : choice.querySelector('input');
        if (!control) return;
        const id = String(ids[index] ?? index + 1), wrapper = doc.createElement('div'), tool = doc.createElement('button');
        wrapper.className = 'cut-option'; choice.classList.add('cut-choice');
        tool.type = 'button'; tool.className = 'cut-tool'; tool.innerHTML = icon;
        choice.before(wrapper); wrapper.append(choice,tool);
        const row = {id,wrapper,choice,control,tool,originalDisabled:control.disabled};
        if (selected(row)) cuts.delete(id);
        rows.push(row); paint(row);
        tool.addEventListener('click',event=>{
          event.preventDefault(); event.stopPropagation();
          if (locked || row.originalDisabled || root.matches(':disabled')) return;
          if (!cuts.has(id) && selected(row)) {
            status.textContent = id + ' está marcada. ' + (row.control.tagName === 'INPUT' ? 'Desmarque-a antes de descartar.' : 'Escolha outra antes de descartar.');
            return;
          }
          if (cuts.has(id)) cuts.delete(id); else cuts.add(id);
          paint(row);
          status.textContent = 'Alternativa ' + id + (cuts.has(id) ? ' descartada. Clique na tesoura novamente para restaurar.' : ' restaurada. Você pode selecioná-la novamente.');
        });
      });
      if (locked) context.lock();
      contexts.set(root,context);
    }
    return {mount,lock(root){contexts.get(root)?.lock();},clear(){discarded.clear();}};
  }
  return {create};
});
