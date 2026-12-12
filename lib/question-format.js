// Preserve legacy A-D and captured A-L options in the existing interaction payload.
const LETTERS = 'ABCDEFGHIJKL'.split('');
function parseJSON(v) { if (typeof v !== 'string') return v; try { return JSON.parse(v); } catch { return null; } }
function answerLetters(q) {
  const raw = q.correct_answers ?? q.correctAnswers ?? q.correct ?? q.answers ?? q.correct_json ?? q.correct_payload;
  const value = parseJSON(raw) ?? raw;
  const selected = value && typeof value === 'object' && !Array.isArray(value) ? (value.selected ?? value.correct) : value;
  const tokens = Array.isArray(selected) ? selected : typeof selected === 'string' ? selected.split(/[,;|\s]+/) : [];
  return [...new Set(tokens.map(x=>String(x).trim().toUpperCase()).filter(x=>LETTERS.includes(x)))];
}
function normalizeCapturedQuestion(q) {
  const auditStatus = q.audit_status ?? q.audit?.status;
  if (auditStatus != null && !['validated', 'corrected'].includes(auditStatus)) {
    throw new Error('Questão pendente de auditoria: não pode entrar na importação principal.');
  }
  const out = { ...q };
  const rawInteraction = parseJSON(out.interaction_json) || out.interaction || {};
  if (rawInteraction.source?.audit_status != null && !['validated','corrected'].includes(rawInteraction.source.audit_status)) {
    throw new Error('Questão pendente de auditoria: não pode entrar na importação principal.');
  }
  const interaction = { ...rawInteraction };
  const inputOptions = Array.isArray(q.options) ? q.options : Array.isArray(interaction.options) ? interaction.options : null;
  const options = inputOptions
    ? inputOptions.map((o,i) => typeof o === 'string' ? {id:LETTERS[i],text:o} : { ...o, id:String(o.id ?? o.letter ?? LETTERS[i]).toUpperCase(),text:String(o.text ?? o.value ?? '')})
    : LETTERS.filter(l=>q['option_'+l.toLowerCase()] != null && String(q['option_'+l.toLowerCase()]).trim()).map(id=>({id,text:String(q['option_'+id.toLowerCase()])}));
  if (options.some(o=>!LETTERS.includes(o.id)) || new Set(options.map(o=>o.id)).size !== options.length || options.length > LETTERS.length) throw new Error('Alternativas inválidas (esperado A–L sem duplicatas).');
  if (options.length) interaction.options = options;
  for (const l of LETTERS.slice(0,4)) if (out['option_'+l.toLowerCase()] == null) out['option_'+l.toLowerCase()] = options.find(o=>o.id===l)?.text ?? null;
  const answers = answerLetters(q).length ? answerLetters(q) : (inputOptions || []).filter(o => o && typeof o === 'object' && o.correct === true).map(o => String(o.id ?? o.letter ?? '').toUpperCase());
  if (answers.some(l => !options.some(o => o.id === l))) throw new Error('Gabarito não corresponde às alternativas da questão.');
  if (q.correct_answers && !answers.length) throw new Error('Questão capturada sem gabarito válido.');
  if (q.id != null) { out.source_name = out.source_name || 'TestPrep #' + String(q.id); }
  if (q.reference_links || q.question_html || q.explanation_html || q.id != null) {
    const prior = interaction.source || {};
    interaction.source = {
      ...prior,
      id: q.id ?? prior.id ?? null,
      question_number: q.question_number ?? prior.question_number ?? null,
      reference_links: q.reference_links ?? prior.reference_links ?? [],
      question_html: q.question_html ?? prior.question_html ?? null,
      explanation_html: q.explanation_html ?? prior.explanation_html ?? null
    };
  }
  const declared = q.question_type;
  out.question_type = answers.length > 1 ? 'multi_select' : (declared || 'single_choice');
  if (out.question_type === 'multi_select') {
    if (answers.length) {
      const prior = parseJSON(out.correct_json) || out.correct_payload || {};
      out.correct_json = JSON.stringify({ ...prior, selected:answers });
      if (!interaction.min && !interaction.max) { interaction.min=answers.length; interaction.max=answers.length; }
    }
    out.correct = null;
  } else if (answers.length === 1) {
    out.correct = answers[0];
    out.correct_json = JSON.stringify({selected:answers[0]});
  }
  if (Object.keys(interaction).length) {
    out.interaction_json = JSON.stringify(interaction);
    if (q.interaction != null) out.interaction = interaction;
  }
  // Interactive rendering is available in Study for both single and multiple choice.
  // Preserve origin: answer count and interaction type do not prove authenticity.
  return out;
}
module.exports = {normalizeCapturedQuestion};
