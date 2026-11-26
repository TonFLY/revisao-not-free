'use strict';
const ID = /^[a-zA-Z0-9_-]{1,80}$/;
function fail(message) { throw Object.assign(new Error(message), { status: 400 }); }
function text(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) fail(label + ' inválido.');
  return value.trim();
}
function object(value, label) { if (!value || typeof value !== 'object' || Array.isArray(value)) fail(label + ' inválido.'); return value; }
function id(value) { if (typeof value !== 'string' || !ID.test(value)) fail('ID inválido: use letras, números, hífen ou sublinhado.'); return value; }
function unique(items) { if (new Set(items.map(x => x.id)).size !== items.length) fail('IDs duplicados.'); return items; }
function normalizeCase(input) {
  if (!input || typeof input !== 'object') fail('Caso inválido.');
  if (!Array.isArray(input.sections) || !input.sections.length || input.sections.length > 20) fail('Informe de 1 a 20 seções.');
  if (!Array.isArray(input.questions) || !input.questions.length || input.questions.length > 200) fail('Informe de 1 a 200 questões.');
  const sections = unique(input.sections.map(raw => { const s = object(raw, 'Seção'); return ({ id: id(s.id), title: text(s.title, 'Título da seção', 200), content: text(s.content, 'Conteúdo da seção', 100000) }); }));
  const questions = unique(input.questions.map(raw => {
    const q = object(raw, 'Questão');
    if (!['single_choice', 'multi_select'].includes(q.type)) fail('Formato aceito: single_choice ou multi_select.');
    if (!Array.isArray(q.options) || q.options.length < 2 || q.options.length > 12) fail('Informe de 2 a 12 alternativas.');
    const options = unique(q.options.map(raw => { const o = object(raw, 'Alternativa'); return ({ id: id(o.id), text: text(o.text, 'Alternativa', 10000) }); }));
    if (!Array.isArray(q.correct) || !q.correct.length || new Set(q.correct).size !== q.correct.length || q.correct.some(a => !options.some(o => o.id === a))) fail('Gabarito inválido.');
    if (q.type === 'single_choice' && q.correct.length !== 1) fail('Escolha única deve ter um gabarito.');
    return { id: id(q.id), question: text(q.question, 'Enunciado', 20000), type: q.type, options, correct: q.correct, explanation: text(q.explanation, 'Explicação', 30000) };
  }));
  return { id: id(input.id), title: text(input.title, 'Título do caso', 300), sections, questions };
}
function normalizeImport(body) {
  if (body?.version !== '1.0' || !Array.isArray(body.cases) || !body.cases.length || body.cases.length > 20) fail('Envie version 1.0 e cases com 1 a 20 casos.');
  if (JSON.stringify(body).length > 2000000) fail('O arquivo excede 2 MB de texto.');
  return unique(body.cases.map(normalizeCase));
}
function evaluate(question, selected) {
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length || selected.some(a => !question.options.some(o => o.id === a))) fail('Selecione alternativas válidas.');
  if (question.type === 'single_choice' && selected.length !== 1) fail('Selecione uma alternativa.');
  return selected.length === question.correct.length && selected.every(a => question.correct.includes(a));
}
function publicCase(doc, answers) {
  return { ...doc, questions: doc.questions.map(({ correct, explanation, ...q }) => ({ ...q, result: answers[q.id] ? { ...answers[q.id], correct, explanation } : null })) };
}
module.exports = { normalizeCase, normalizeImport, evaluate, publicCase, ID };
