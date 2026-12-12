'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const profile = ReviewSession.get()?.name || '';
  const uid = profile.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 50);
  const storedExam = String(localStorage.getItem('review_exam') || 'DP-300').trim().toUpperCase();
  const exam = /^[A-Z0-9][A-Z0-9_-]{1,31}$/.test(storedExam) ? storedExam : 'DP-300';
  let doc = null, index = 0, section = '', busy = false, importing = false, pending = null;
  let listVersion = 0, opening = false, revising = false;
  const positions = new Map();
  $('caseProfile').textContent = profile ? `${profile} · ${exam}` : 'Selecione um perfil na plataforma';
  const node = (tag, text, className) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (className) e.className = className; return e; };
  function button(text, action, className = 'ui-button') {
    const b = node('button', text, className); b.type = 'button'; b.addEventListener('click', action); return b;
  }
  function errorText(error) { return error.name === 'AbortError' ? 'O servidor demorou a responder. Tente novamente.' : error.message; }
  async function api(params = {}, body) {
    const url = '/api/case-studies?' + new URLSearchParams({ uid, exam, ...params });
    const controller = new AbortController(), timer = setTimeout(() => controller.abort(), 25000);
    try {
      const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json' }, cache: 'no-store', signal: controller.signal, ...(body ? { body: JSON.stringify(body) } : {}) });
      let data;
      try { data = await r.json(); } catch { throw new Error('O serviço não respondeu corretamente. Tente novamente.'); }
      if (!r.ok) throw new Error(data.error || 'Não foi possível concluir a operação.');
      return data;
    } finally { clearTimeout(timer); }
  }
  function state(title, description, retry) {
    const box = node('div', undefined, 'case-state'); box.append(node('h2', title), node('p', description));
    if (retry) box.append(button('Tentar novamente', loadCatalog));
    $('caseList').replaceChildren(box);
  }
  async function loadCatalog() {
    const version = ++listVersion;
    if (!uid) { $('importCase').disabled = true; state('Escolha seu perfil', 'Volte à plataforma e entre com seu perfil para acessar os estudos de caso.'); return; }
    state('Carregando casos…', 'Buscando seu caderno de ' + exam + '.');
    try {
      const data = await api(); if (version !== listVersion) return;
      $('caseList').replaceChildren();
      if (!data.cases.length) { state('Seu primeiro cenário começa aqui', 'Importe um arquivo de estudos de caso. Use o Modelo JSON para organizar as seções, as questões e os gabaritos deste módulo.'); return; }
      for (const c of data.cases) {
        const card = node('article', undefined, 'case-catalog-card');
        card.append(node('span', exam, 'cases-kicker'), node('h2', c.title), node('p', `${c.question_count} questões · ${c.answered} respondidas`), button(c.answered ? 'Continuar caso' : 'Abrir caso', () => openCase(c.id), 'ui-primary'));
        $('caseList').append(card);
      }
    } catch (e) { if (version === listVersion) state('Não foi possível carregar', errorText(e), true); }
  }
  async function openCase(id) {
    if (opening) return;
    opening = true;
    const controls = [...$('caseList').querySelectorAll('button')]; controls.forEach(b => { b.disabled = true; });
    $('importStatus').textContent = 'Abrindo estudo de caso…';
    try {
      doc = await api({ case_id: id });
      index = Math.min(positions.get(id) || 0, doc.questions.length - 1);
      section = doc.sections[0].id; pending = null; revising = false;
      $('caseTitle').textContent = doc.title; $('caseExam').textContent = exam + ' · Estudo de caso';
      $('caseCatalog').hidden = true; $('caseReader').hidden = false;
      document.title = doc.title + ' · ' + exam + ' · Revisão';
      renderNav(); renderQuestion(); showSection(section); updateProgress();
      $('importStatus').textContent = '';
    } catch (e) { $('importStatus').textContent = errorText(e); }
    finally { opening = false; controls.forEach(b => { b.disabled = false; }); }
  }
  function renderNav() {
    const nav = $('caseNav'); nav.replaceChildren(node('p', 'Estudo de caso'));
    doc.sections.forEach(s => { const b = button(s.title, () => showSection(s.id, true), ''); b.dataset.section = "section:" + s.id; nav.append(b); });
    const assessment = node('div', undefined, 'case-nav-assessment'); assessment.append(node('p', 'Prática'));
    const questions = button('Questões', showQuestions, ''); questions.dataset.section = 'questions'; assessment.append(questions); nav.append(assessment);
  }
  function selectNav(id) {
    $('caseNav').querySelectorAll('button').forEach(b => { if (b.dataset.section === id) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  }
  function showSection(id, focus = false) {
    const s = doc.sections.find(x => x.id === id); if (!s) return;
    section = id; $('sectionTitle').textContent = s.title;
    $('sectionContent').innerHTML = StudyText.render(s.content);
    $('caseContext').hidden = false; $('caseAssessment').hidden = $('caseSummary').hidden = true; selectNav("section:" + id);
    window.StudyChat?.setQuestion(null);
    if (focus) $("caseContext").focus({ preventScroll: window.innerWidth > 760 });
  }
  function showQuestions() {
    $('caseContext').hidden = $('caseSummary').hidden = true; $('caseAssessment').hidden = false; selectNav('questions');
    syncTutor();
    $('questionHeading').focus({ preventScroll: window.innerWidth > 760 });
  }
  function selected() { return CaseInteractions.selected($('caseOptions'),doc.questions[index]); }
  function hasDraft() { return !!doc && (revising || !doc.questions[index].result) && CaseInteractions.nonempty(doc.questions[index],selected()); }
  function updateProgress() {
    const count = doc.questions.filter(q => q.result).length;
    $('caseProgress').max = doc.questions.length; $('caseProgress').value = count;
    $('caseProgressText').textContent = `${count} de ${doc.questions.length} respondidas`;
  }
  function syncTutor() {
    window.StudyChat?.setQuestion(() => {
      const q=doc?.questions[index];
      if(!q || $('caseAssessment').hidden || $('caseReader').hidden)return null;
      return {uid,exam,kind:'case',case_id:doc.id,question_id:q.id,label:exam+' · Questão '+(index+1)+' do caso',
        preview:doc.title,revealed:!!q.result&&!revising,selected:q.result?.selected,contextVersion:JSON.stringify([q.question,q.options,q.result?.correct,q.result?.explanation,doc.sections])};
    });
  }
  function renderQuestion() {
    const q = doc.questions[index]; const result = revising ? null : q.result; pending = null;
    $('questionPosition').textContent = `Questão ${index + 1} de ${doc.questions.length}`;
    $('questionType').textContent = q.type === 'multi_select' ? 'Múltipla seleção' : 'Escolha única';
    $('questionHeading').innerHTML = StudyText.render(q.question);
    $('answerHelp').textContent = q.type === 'multi_select' ? 'Selecione todas as alternativas corretas e confirme sua resposta.' : 'Selecione uma alternativa e confirme sua resposta.';
    $('caseOptions').replaceChildren(node('legend', 'Alternativas da questão', 'visually-hidden'));
    (CaseInteractions.rich(q) ? [] : q.options).forEach((o, i) => {
      const label = node('label', undefined, 'case-option'); const input = document.createElement('input');
      input.type = q.type === 'multi_select' ? 'checkbox' : 'radio'; input.name = 'case-answer'; input.value = o.id; input.id = 'case-option-' + i; input.checked = !!result?.selected.includes(o.id); input.disabled = !!result;
      const text = node('span'); text.innerHTML = StudyText.render(o.id + '. ' + o.text);
      label.htmlFor = input.id; label.append(input, text); $('caseOptions').append(label);
      if (result?.correct.includes(o.id)) label.classList.add('is-correct');
      else if (input.checked && result) label.classList.add('is-wrong');
    });
    if (CaseInteractions.rich(q)) CaseInteractions.mount($('caseOptions'),q,result);
    else AnswerElimination.mount($('caseOptions'),{key:JSON.stringify([uid,exam,doc.id,q.id]),selector:'.case-option',ids:q.options.map(o=>o.id),locked:!!result});
    $('questionType').textContent = CaseInteractions.labels[q.type];
    $('answerHelp').textContent = CaseInteractions.help[q.type] + ' Confirme sua resposta.';
    $('submitCaseAnswer').hidden = !!result; $('submitCaseAnswer').disabled = !result && !CaseInteractions.complete(q,selected());
    $('submitCaseAnswer').textContent = 'Confirmar resposta';
    $('answerStatus').textContent = ''; $('caseResult').hidden = !result;
    if (result) {
      $('resultTitle').textContent = result.is_correct ? 'Resposta correta' : 'Resposta incorreta';
      $('resultCorrect').textContent = CaseInteractions.rich(q) ? 'Confira o gabarito em cada campo acima.' : 'Gabarito: ' + result.correct.join(', ');
      $('resultExplanation').innerHTML = StudyText.render(result.explanation);
    }
    $('previousCaseQuestion').disabled = index === 0;
    $('nextCaseQuestion').textContent = index === doc.questions.length - 1 ? 'Ver resultado' : 'Próxima questão';
    positions.set(doc.id, index);
    syncTutor();
  }
  async function canLeaveDraft() {
    if (busy) return false;
    return !hasDraft() || await StudyUI.confirm('Esta alternativa ainda não foi confirmada. Sair descarta apenas esta seleção.', 'Descartar seleção');
  }
  async function navigate(delta) {
    if (!await canLeaveDraft()) return;
    if (index + delta >= doc.questions.length) { summary(); return; }
    index += delta; revising = false; renderQuestion(); showQuestions(); $('questionHeading').focus({ preventScroll: true });
  }
  function summary() {
    window.StudyChat?.setQuestion(null);
    $('caseContext').hidden = $('caseAssessment').hidden = true; $('caseSummary').hidden = false; selectNav('questions');
    const answered = doc.questions.filter(q => q.result), correct = answered.filter(q => q.result.is_correct).length;
    $('summaryText').textContent = `${answered.length} de ${doc.questions.length} respondidas · ${correct} corretas. Questões pendentes continuam disponíveis abaixo.`;
    $('summaryQuestions').replaceChildren(...doc.questions.map((q, i) => button(`${i + 1}. ${q.result ? q.result.is_correct ? 'Correta' : 'Incorreta' : 'Pendente'} · ${q.question}`, () => { index = i; revising = false; renderQuestion(); showQuestions(); $('questionHeading').focus(); })));
    $('caseSummary').focus({ preventScroll: true });
  }
  async function exit() {
    if (!await canLeaveDraft()) return;
    window.StudyChat?.setQuestion(null);
    doc = null; $('caseReader').hidden = true; $('caseCatalog').hidden = false;
    document.title = 'Estudos de caso · Revisão'; $('catalogTitle').tabIndex = -1; $('catalogTitle').focus({ preventScroll: true }); await loadCatalog();
  }
  $('answerForm').addEventListener('submit', async e => {
    e.preventDefault(); const q = doc?.questions[index]; const selection = selected();
    if (!q || (q.result && !revising) || busy || !CaseInteractions.complete(q,selection)) return;
    const signature = CaseInteractions.signature(q,selection);
    if (!pending || pending.signature !== signature) pending = { signature, op: 'answer', question_id: q.id, selected: selection, attempt_id: crypto.randomUUID() };
    busy = true; $('caseOptions').disabled = true; $('submitCaseAnswer').disabled = true;
    $('previousCaseQuestion').disabled = $('nextCaseQuestion').disabled = $('exitCase').disabled = true;
    $('answerStatus').textContent = 'Salvando resposta…';
    try {
      q.result = await api({ case_id: doc.id }, pending); revising = false; updateProgress(); renderQuestion();
      $('answerStatus').textContent = 'Resposta salva.';
    } catch (error) {
      $('answerStatus').textContent = errorText(error) + ' Sua seleção foi preservada. Confirme novamente para tentar salvar.';
      $('submitCaseAnswer').disabled = false;
    } finally {
      busy = false; $('caseOptions').disabled = false; $('exitCase').disabled = false;
      $('previousCaseQuestion').disabled = index === 0; $('nextCaseQuestion').disabled = false;
    }
  });
  $('redoCaseQuestion').addEventListener('click', () => { revising = true; renderQuestion(); $('questionHeading').focus(); });
  $('caseOptions').addEventListener('change', () => { $('submitCaseAnswer').disabled = !CaseInteractions.complete(doc.questions[index],selected()); });
  $('previousCaseQuestion').addEventListener('click', () => navigate(-1));
  $('nextCaseQuestion').addEventListener('click', () => navigate(1));
  $('contextQuestions').addEventListener('click', showQuestions);
  $('exitCase').addEventListener('click', exit); $('summaryBack').addEventListener('click', exit);
  $('importCase').addEventListener('click', () => $('caseFile').click());
  $('caseFile').addEventListener('change', async () => {
    const file = $('caseFile').files[0]; if (!file || importing) return;
    importing = true; $('importCase').disabled = true; $('importStatus').textContent = 'Validando e importando casos…';
    try {
      if (file.size > 2000000) throw new Error('O arquivo deve ter até 2 MB.');
      let body; try { body = JSON.parse(await file.text()); } catch { throw new Error('JSON inválido. Confira o Modelo JSON.'); }
      const result = await api({}, { ...body, op: 'import' });
      $('importStatus').textContent = `${result.total} caso(s) importado(s) para ${exam}.`; await loadCatalog();
    } catch (e) { $('importStatus').textContent = errorText(e); }
    finally { importing = false; $('importCase').disabled = false; $('caseFile').value = ''; }
  });
  window.addEventListener('beforeunload', e => { if (busy || importing || hasDraft()) { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('storage', e => { if (['review_lastUser', 'review_exam'].includes(e.key)) location.reload(); });
  ['importCase', 'exitCase', 'contextQuestions', 'previousCaseQuestion', 'nextCaseQuestion', 'summaryBack', 'redoCaseQuestion'].forEach(id => { $(id).disabled = false; });
  loadCatalog();
})();




