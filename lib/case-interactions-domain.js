'use strict';
const { evaluateQuestion } = require('./evaluator');
const ID = /^(?!__proto__$|constructor$|prototype$)[a-zA-Z0-9_-]{1,80}$/;
const TYPES = ['single_choice', 'multi_select', 'yes_no_matrix', 'hotspot_dropdown', 'build_list'];
function fail(message) { throw Object.assign(new Error(message), { status: 400 }); }
function text(v, label, max) { if (typeof v !== 'string' || !v.trim() || v.length > max) fail(label + ' inválido.'); return v.trim(); }
function object(v) { if (!v || typeof v !== 'object' || Array.isArray(v)) fail('Objeto inválido.'); return v; }
function id(v) { if (typeof v !== 'string' || !ID.test(v)) fail('ID inválido.'); return v; }
function unique(items) { if (new Set(items.map(x => x.id)).size !== items.length) fail('IDs duplicados.'); return items; }
function list(v, min = 1, max = 200) { if (!Array.isArray(v) || v.length < min || v.length > max) fail('Lista inválida.'); return v; }
function options(v, min = 2, max = 24) { return unique(list(v,min,max).map(o => ({ id:id(object(o).id), text:text(o.text,'Alternativa',20000) }))); }
function normalizeInteraction(q) {
  const input = object(q.interaction), out = {};
  if (q.type === 'yes_no_matrix') {
    out.columns = unique(list(input.columns,2,24).map(c => ({ id:id(c.id), label:text(c.label ?? c.text,'Coluna',2000) })));
    out.rows = unique(list(input.rows).map(r => ({ id:id(r.id), text:text(r.text ?? r.label,'Linha',20000) })));
  } else if (q.type === 'hotspot_dropdown') {
    out.slots = unique(list(input.slots).map(s => ({ id:id(s.id), label:text(s.label || s.id,'Dropdown',20000), options:options(s.options) })));
    if (input.code != null) out.code = text(input.code,'Template',100000);
  } else if (q.type === 'build_list') out.items = options(input.items,1,200);
  if (input.options?.length) out.options = options(input.options,1,24);
  if (input.images?.length) out.images = list(input.images,1,100).map(image => {
    const src = text(image.src ?? image.url,'URL da imagem',6000);
    if (!/^https:\/\//i.test(src)) fail('A imagem deve ter uma URL HTTPS.');
    return {src,alt:typeof image.alt === 'string' ? image.alt : ''};
  });
  return out;
}
function normalizeSelection(q, selected) {
  if (['single_choice','multi_select'].includes(q.type)) {
    list(selected,1,q.options.length);
    if (new Set(selected).size !== selected.length || selected.some(a => !q.options.some(o => o.id === a))) fail('Selecione alternativas válidas.');
    if (q.type === 'single_choice' && selected.length !== 1) fail('Selecione uma alternativa.');
    return [...selected].sort();
  }
  const value = object(selected);
  if (q.type === 'build_list') {
    if (Object.keys(value).length !== 1 || !Object.hasOwn(value,'order')) fail('Sequência inválida.');
    const order = list(value.order,1,q.interaction.items.length);
    if (new Set(order).size !== order.length || order.some(a => !q.interaction.items.some(i => i.id === a))) fail('Sequência inválida.');
    return {order:[...order]};
  }
  const rows = q.type === 'yes_no_matrix' ? q.interaction.rows : q.interaction.slots;
  if (Object.keys(value).length !== rows.length || rows.some(r => !Object.hasOwn(value,r.id))) fail('Responda todas as linhas.');
  const entries = rows.map(r => {
    const opts = q.type === 'yes_no_matrix' ? q.interaction.columns : r.options;
    if (!opts.some(o => o.id === value[r.id])) fail('Opção inválida para a linha.');
    return [r.id,value[r.id]];
  });
  return Object.fromEntries(entries.sort(([a],[b]) => a.localeCompare(b)));
}
function normalizeCase(input) {
  object(input);
  const sections = unique(list(input.sections,1,20).map(s => ({id:id(object(s).id),title:text(s.title,'Título da seção',200),content:text(s.content,'Conteúdo da seção',100000)})));
  const questions = unique(list(input.questions,1,200).map(q => {
    object(q); if (!TYPES.includes(q.type)) fail('Tipo de interação não suportado.');
    const out = {id:id(q.id),question:text(q.question,'Enunciado',20000),type:q.type,options:[],correct:[],explanation:text(q.explanation,'Explicação',30000)};
    if (['single_choice','multi_select'].includes(q.type)) {
      out.options = options(q.options); normalizeSelection(out,q.correct); out.correct = [...q.correct];
    } else {
      out.options = q.options?.length ? options(q.options,1,24) : [];
      out.interaction = normalizeInteraction(q); out.correct_payload = normalizeSelection(out,q.correct_payload);
    }
    return out;
  }));
  return {id:id(input.id),title:text(input.title,'Título do caso',300),sections,questions};
}
function normalizeImport(body) {
  if (body?.version !== '1.0' || !Array.isArray(body.cases) || !body.cases.length || body.cases.length > 20) fail('Envie version 1.0 e cases com 1 a 20 casos.');
  if (JSON.stringify(body).length > 2000000) fail('O arquivo excede 2 MB de texto.');
  return unique(body.cases.map(normalizeCase));
}
function evaluate(q, selected) {
  const value = normalizeSelection(q,selected), choices = ['single_choice','multi_select'].includes(q.type);
  const correct = choices ? {selected:q.type === 'single_choice' ? q.correct[0] : q.correct} : q.correct_payload;
  const answer = choices ? {selected:q.type === 'single_choice' ? value[0] : value} : value;
  return evaluateQuestion({question_type:q.type,correct_json:correct},answer).isCorrect;
}
function feedback(q, selected, isCorrect) { return {selected:normalizeSelection(q,selected),is_correct:Boolean(isCorrect),correct:q.correct,...(q.correct_payload ? {correct_payload:q.correct_payload} : {}),explanation:q.explanation}; }
function publicCase(doc, answers) {
  const safe=normalizeCase(doc);
  return {...safe,questions:safe.questions.map(({correct,correct_payload,explanation,...q}) => ({
    ...q,interaction:require('./public-interaction').publicInteraction(q.interaction,q.options),
    result:answers[q.id] ? feedback({...q,correct,correct_payload,explanation},answers[q.id].selected,answers[q.id].is_correct) : null
  }))};
}
module.exports = {normalizeCase,normalizeImport,normalizeSelection,evaluate,feedback,publicCase,ID,TYPES};
