// Colunas legadas de question_attempts podem manter CHECK A-D.
// A resposta completa (inclusive E/F e formatos interativos) permanece nos campos JSON.
function legacyAttemptLetter(value) {
  const letter = typeof value === 'string' ? value.trim().toUpperCase() : '';
  return /^[A-D]$/.test(letter) ? letter : null;
}

module.exports = { legacyAttemptLetter };
