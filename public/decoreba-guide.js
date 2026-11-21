(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DecorebaGuide = api;
})(typeof window !== 'undefined' ? window : this, function () {
  'use strict';

  function isDecoreba(q) {
    return !!q && /^decoreba/i.test(String(q.topic || '').trim()) &&
      (q.question_type || 'single_choice') === 'single_choice';
  }
  function topicOf(q) {
    return String(q && q.topic || '').replace(/^decoreba\s*[-–—:]?\s*/i, '').trim() || 'Sem assunto';
  }
  function sourceKey(q) {
    const direct = q && q.reinforcement && q.reinforcement.key;
    if (direct) return String(direct);
    return String(q && q.source_name || '').split('|').pop().trim();
  }
  function topics(questions) {
    return [...new Set((questions || []).filter(isDecoreba).map(topicOf))]
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }
  function collections(config, uid, exam) {
    if (!config || String(config.user_id).toLowerCase() !== String(uid).toLowerCase() ||
        String(config.exam).toUpperCase() !== String(exam).toUpperCase()) return [];
    return config.collections || [];
  }
  function select(questions, options) {
    const opts = options || {};
    const statuses = new Set(opts.statuses || []);
    const keys = opts.collection ? new Map(opts.collection.keys.map((key, i) => [key, i])) : null;
    const result = (questions || []).filter(q => isDecoreba(q) &&
      (!opts.topic || topicOf(q) === opts.topic) &&
      (!statuses.size || statuses.has(q.status || 'pendente')) &&
      (!keys || keys.has(sourceKey(q))));
    if (keys) result.sort((a, b) => keys.get(sourceKey(a)) - keys.get(sourceKey(b)) || Number(a.id) - Number(b.id));
    return result;
  }
  return { isDecoreba, topicOf, sourceKey, topics, collections, select };
});

