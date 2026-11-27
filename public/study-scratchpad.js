(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StudyScratchpad = api.create(root);
})(typeof window === 'object' ? window : this, function() {
  'use strict';
  function create(win) {
    const doc = win.document;
    const parent = doc.getElementById('reviewApp') || doc.body;
    const node = doc.createElement('section');
    node.id = 'studyScratchpad';
    node.className = 'study-pomodoro-banner study-scratchpad';
    node.hidden = true;
    node.setAttribute('aria-label','Bloco de notas temporário');
    node.innerHTML = `
      <div class="study-window-titlebar">
        <button type="button" class="study-window-drag" data-window-drag data-window-action="options" onclick="StudyScratchpad.windowAction(event)" aria-label="Mover bloco de notas: arraste ou use as setas. Clique para opções." title="Arraste para mover ou use as setas"><span aria-hidden="true">⠿</span> Notas rápidas</button>
        <div class="study-window-actions">
          <button type="button" data-window-action="minimize" onclick="StudyScratchpad.windowAction(event)" aria-label="Minimizar bloco de notas" aria-controls="scratchpadBody" aria-expanded="true" title="Minimizar bloco de notas">−</button>
          <button type="button" data-window-action="options" onclick="StudyScratchpad.windowAction(event)" aria-label="Posição do bloco de notas" aria-controls="scratchpadOptions" aria-expanded="false" title="Posição do bloco de notas">⋯</button>
          <button type="button" onclick="StudyScratchpad.hide()" aria-label="Ocultar bloco de notas" title="Ocultar sem apagar">×</button>
        </div>
      </div>
      <div class="study-window-body" id="scratchpadBody">
        <label class="study-filter-sr" for="scratchpadText">Anotações temporárias desta página</label>
        <textarea id="scratchpadText" rows="6" autocomplete="off" spellcheck="true" placeholder="Anote dúvidas, regras ou ideias enquanto responde…" aria-describedby="scratchpadHelp"></textarea>
        <p id="scratchpadHelp">Temporário: o texto é apagado ao atualizar ou sair desta página.</p>
      </div>
      <div class="study-window-options" id="scratchpadOptions" aria-label="Posição do bloco de notas" hidden>
        <p>Posição na tela</p>
        <div class="study-window-presets">
          <button type="button" data-window-action="snap-top-left" onclick="StudyScratchpad.windowAction(event)">Superior esquerdo</button>
          <button type="button" data-window-action="snap-top-right" onclick="StudyScratchpad.windowAction(event)">Superior direito</button>
          <button type="button" data-window-action="snap-bottom-left" onclick="StudyScratchpad.windowAction(event)">Inferior esquerdo</button>
          <button type="button" data-window-action="snap-bottom-right" onclick="StudyScratchpad.windowAction(event)">Inferior direito</button>
          <button type="button" data-window-action="reset" onclick="StudyScratchpad.windowAction(event)">Restaurar posição</button>
        </div>
      </div>
      <button type="button" class="study-window-resize" data-window-resize data-window-action="options" onclick="StudyScratchpad.windowAction(event)" aria-label="Redimensionar bloco de notas: arraste ou use as setas. Clique para opções." title="Arraste para redimensionar ou use as setas"><span aria-hidden="true">◢</span></button>`;
    const field = node.querySelector('#scratchpadText');
    let opener = null;
    const controller = win.StudyWindow.create(win,{
      key:'review-scratchpad-window',title:'bloco de notas',persist:false,maximize:false,parent,minimizedWidth:260,
      initialLayout:view=>({width:320,height:280,x:view.x+8,y:view.y+view.height-288})
    });
    function expanded() {
      const value = String(!node.hidden && !node.classList.contains('is-minimized'));
      doc.querySelectorAll('[data-open-scratchpad]').forEach(button=>button.setAttribute('aria-expanded',value));
    }
    function open(button) {
      if (button) opener = button;
      node.hidden = false;
      controller.sync(node);
      if (node.classList.contains('is-minimized')) controller.action('minimize');
      expanded(); field.focus({preventScroll:true});
    }
    function hide(focus = true) {
      controller.dismiss(); node.hidden = true; expanded();
      if (focus) opener?.focus({preventScroll:true});
    }
    function reset() { field.value = ''; hide(false); }
    let profile = win.ReviewSession?.get()?.uid || '';
    win.ReviewSession?.subscribe(session=>{
      if (!session || session.uid !== profile) reset();
      profile = session?.uid || '';
    });
    win.addEventListener('pagehide',reset);
    win.addEventListener('pageshow',event=>{ if (event.persisted) reset(); });
    parent.appendChild(node);
    return {open,hide,reset,windowAction(event){ controller.activate(event); expanded(); }};
  }
  return {create};
});
