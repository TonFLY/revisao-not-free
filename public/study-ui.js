/* Somente apresentação: diálogos, navegação por teclado e controles de busca local. */
const StudyUI = (() => {
  const openNotices = new Map();
  let messageCount = 0;

  function message(text, { title = 'Aviso', action = '', danger = false, key = null } = {}) {
    if (key && openNotices.has(key)) return openNotices.get(key).result;
    const dialog = document.createElement('dialog');
    dialog.className = 'ui-dialog';
    const heading = document.createElement('h2');
    const description = document.createElement('p');
    heading.textContent = title;
    description.textContent = text;
    const uid = 'study-dialog-' + (++messageCount);
    heading.id = uid;
    description.id = uid + '-text';
    dialog.setAttribute('aria-labelledby', heading.id);
    dialog.setAttribute('aria-describedby', description.id);
    const actions = document.createElement('div');
    actions.className = 'ui-dialog-actions';
    function button(label, value, style) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = style;
      el.textContent = label;
      el.addEventListener('click', () => dialog.close(value));
      actions.append(el);
      return el;
    }
    if (action) button('Cancelar', 'cancel', 'ui-button').autofocus = true;
    button(action || 'Fechar', 'accept', danger ? 'ui-danger' : 'ui-primary');
    dialog.append(heading, description, actions);
    document.body.append(dialog);
    const result = new Promise(resolve => dialog.addEventListener('close', () => {
      if (key) openNotices.delete(key);
      dialog.remove();
      resolve(dialog.returnValue === 'accept');
    }, { once: true }));
    if (key) openNotices.set(key, { dialog, result });
    dialog.showModal();
    return result;
  }

  document.addEventListener('click', event => {
    const clear = event.target.closest('[data-clear-search]');
    if (clear) {
      const input = document.getElementById(clear.dataset.clearSearch);
      input.value = '';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    }
    document.querySelectorAll('details[data-menu][open]').forEach(menu => {
      if (!menu.contains(event.target)) menu.open = false;
    });
  });
  document.addEventListener('input', event => {
    const clear = event.target.closest('.ui-search')?.querySelector('[data-clear-search]');
    if (clear) clear.hidden = !event.target.value;
  });
  document.addEventListener('keydown', event => {
    const menu = event.target.closest('details[data-menu][open]');
    if (menu && event.key === 'Escape') {
      menu.open = false;
      menu.querySelector('summary').focus();
      event.preventDefault();
    }
  });
  return {
    message,
    confirm: (text, action, options = {}) => message(text, { title: action, action, ...options }),
    dismiss: key => openNotices.get(key)?.dialog.close('cancel')
  };
})();
