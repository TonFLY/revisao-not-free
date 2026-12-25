'use strict';

const form = document.querySelector('form');
const status = document.getElementById('profile-status');
let pending = false;
form.addEventListener('submit', async event => {
  event.preventDefault();
  if (pending || !event.submitter) return;
  const button = event.submitter;
  pending = true;
  status.hidden = true;
  button.disabled = true;
  try {
    const response = await fetch(form.action, {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: new URLSearchParams({ perfil: button.value }),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || 'Não foi possível entrar.');
    location.assign(data.next);
  } catch (error) {
    status.textContent = error.message;
    status.hidden = false;
    pending = false;
    button.disabled = false;
  }
});
