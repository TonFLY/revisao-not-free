(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StudyText = api;
})(typeof window === 'object' ? window : this, function() {
  'use strict';
  const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const delimiters = [['***','strong','em'], ['___','strong','em'], ['**','strong'], ['__','strong'], ['*','em'], ['_','em']];
  function inline(text, depth = 0) {
    if (depth > 16) return escape(text).replace(/\n/g, '<br/>');
    let out = '', index = 0;
    while (index < text.length) {
      if (text[index] === '\\' && /[\\`*_]/.test(text[index + 1] || '')) {
        out += escape(text[index + 1]); index += 2; continue;
      }
      if (text[index] === '`') {
        const marker = text.slice(index).match(/^`+/)[0];
        const end = text.indexOf(marker, index + marker.length);
        if (end > index + marker.length) {
          out += '<code class="study-text-code">' + escape(text.slice(index + marker.length, end)) + '</code>';
          index = end + marker.length; continue;
        }
      }
      let matched = false;
      for (const [marker, tag, innerTag] of delimiters) {
        if (!text.startsWith(marker, index) || /\s/.test(text[index + marker.length] || ' ')) continue;
        if (marker[0] === '_' && /[\p{L}\p{N}]/u.test(text[index - 1] || '')) continue;
        let end = text.indexOf(marker, index + marker.length);
        while (end !== -1 && (/\s/.test(text[end - 1]) || (marker[0] === '_' && /[\p{L}\p{N}]/u.test(text[end + marker.length] || '')))) end = text.indexOf(marker, end + marker.length);
        if (end <= index + marker.length) continue;
        const content = inline(text.slice(index + marker.length, end), depth + 1);
        out += '<' + tag + '>' + (innerTag ? '<' + innerTag + '>' : '') + content + (innerTag ? '</' + innerTag + '>' : '') + '</' + tag + '>';
        index = end + marker.length; matched = true; break;
      }
      if (!matched) { out += text[index] === '\n' ? '<br/>' : escape(text[index]); index++; }
    }
    return out;
  }
  function render(value) {
    const text = String(value ?? '').replace(/\r\n?/g, '\n');
    const fences = /^ {0,3}(`{3,})[^\n]*\n([\s\S]*?)^ {0,3}\1\s*$/gm;
    let out = '', from = 0;
    for (const match of text.matchAll(fences)) {
      out += inline(text.slice(from, match.index));
      out += '<pre class="study-text-pre"><code>' + escape(match[2].replace(/\n$/, '')) + '</code></pre>';
      from = match.index + match[0].length;
    }
    return out + inline(text.slice(from));
  }
  return { render };
});
