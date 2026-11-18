'use strict';

window.StudyNotes = (() => {
  const tab = document.getElementById('notesTab');
  const panel = document.getElementById('panel-notes');
  const field = document.getElementById('notesText');
  const save = document.getElementById('notesSave');
  const copy = document.getElementById('notesCopy');
  const paste = document.getElementById('notesPaste');
  const clear = document.getElementById('notesClear');
  const reload = document.getElementById('notesReload');
  const status = document.getElementById('notesStatus');
  let session = 0;
  let loaded = false;
  let busy = false;
  let conflict = false;
  let savedText = '';
  let version = null;

  function updateControls() {
    field.readOnly = !loaded || busy;
    save.disabled = field.readOnly || conflict || field.value === savedText;
    copy.disabled = !loaded || field.value.length === 0;
    paste.disabled = field.readOnly;
    clear.disabled = field.readOnly || field.value.length === 0;
    reload.disabled = busy;
  }

  function setProfile(uid) {
    session++;
    loaded = busy = conflict = false;
    field.value = savedText = '';
    version = null;
    status.textContent = '';
    reload.hidden = true;
    tab.hidden = panel.hidden = uid !== 'wellington';
    updateControls();
    if (panel.classList.contains('active')) goTab('study');
  }

  async function load() {
    if (tab.hidden || busy) return;
    const current = session;
    busy = true;
    updateControls();
    status.textContent = 'Carregando…';
    try {
      const note = await apiFetch(apiUrl('/api/notes'), { cache: 'no-store' });
      if (current !== session) return;
      field.value = note.text;
      savedText = field.value;
      version = note.version;
      loaded = true;
      conflict = false;
      reload.hidden = true;
      status.textContent = '';
    } catch {
      if (current !== session) return;
      status.textContent = 'Não foi possível carregar o texto.';
      reload.textContent = field.value !== savedText ? 'Substituir rascunho pelo texto salvo' : 'Carregar novamente';
      reload.hidden = false;
    } finally {
      if (current === session) { busy = false; updateControls(); }
    }
  }

  async function persist() {
    if (tab.hidden || save.disabled) return;
    const current = session;
    const text = field.value;
    busy = true;
    updateControls();
    status.textContent = 'Salvando…';
    try {
      const note = await apiFetch(apiUrl('/api/notes'), {
        method: 'PUT', body: JSON.stringify({ text, version })
      });
      if (current !== session) return;
      version = note.version;
      savedText = text;
      reload.hidden = true;
      status.textContent = text.length ? 'Texto salvo.' : 'Anotação apagada.';
    } catch (error) {
      if (current !== session) return;
      if (error.status === 409) {
        conflict = true;
        status.textContent = 'O texto mudou em outro dispositivo ou aba. Você pode copiar seu rascunho antes de carregar a versão salva.';
        reload.textContent = 'Substituir rascunho pelo texto salvo';
        reload.hidden = false;
      } else if (error.status === 413) {
        status.textContent = 'O texto ultrapassa o limite de envio da aplicação. Reduza o conteúdo e salve novamente.';
      } else {
        status.textContent = 'Falha ao salvar. Seu texto continua no campo. Tente novamente.';
      }
    } finally {
      if (current === session) { busy = false; updateControls(); }
    }
  }

  function edited() {
    updateControls();
    if (!conflict) status.textContent = field.value === savedText ? '' : 'Salve para manter as alterações.';
  }

  field.addEventListener('input', edited);
  save.addEventListener('click', persist);
  reload.addEventListener('click', load);
  clear.addEventListener('click', () => {
    field.value = '';
    edited();
    field.focus();
  });
  copy.addEventListener('click', async () => {
    const current = session;
    try {
      await navigator.clipboard.writeText(field.value);
      if (current === session) status.textContent = 'Texto copiado.';
    } catch {
      if (current !== session || !panel.classList.contains('active')) return;
      field.focus();
      field.select();
      status.textContent = 'Texto selecionado. Use Ctrl+C ou a opção Copiar do dispositivo.';
    }
  });
  paste.addEventListener('click', async () => {
    const current = session;
    try {
      const text = await navigator.clipboard.readText();
      if (current !== session || field.readOnly || !panel.classList.contains('active')) return;
      if (!text.length) {
        status.textContent = 'A área de transferência está vazia.';
        field.focus();
        return;
      }
      field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
      edited();
      field.focus();
    } catch {
      if (current !== session || !panel.classList.contains('active')) return;
      field.focus();
      status.textContent = 'Use Ctrl+V ou a opção Colar do dispositivo.';
    }
  });

  return {
    setProfile,
    open() { if (!conflict && field.value === savedText) return load(); }
  };
})();
