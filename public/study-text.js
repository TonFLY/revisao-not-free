(function(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.StudyText = api;
})(typeof window === 'object' ? window : this, function() {
  'use strict';
  const escape = value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const delimiters = [['***','strong','em'], ['___','strong','em'], ['**','strong'], ['__','strong'], ['*','em'], ['_','em']];
  function safeImageURL(value) {
    let src=String(typeof value==='string'?value:(value?.url||value?.src||value?.image_url||'')).trim();
    if (!src && value && typeof value === 'object' && typeof value.base_url === 'string' && typeof value.key === 'string') {
      try { src = new URL(value.key, value.base_url.endsWith('/') ? value.base_url : value.base_url + '/').href; } catch { return ''; }
    }
    // CertiAce assets are served by our own authenticated API.
    if (/^\/api\/questions\/certiace\?asset=[a-f0-9]{64}$/.test(src)) return src;
    if(/^https:\/\/[^\s"'<>\\]+$/i.test(src)) {
      try { const url=new URL(src); if(url.hostname&&!url.username&&!url.password)return src; } catch {}
    }
    if(/^data:image\/(?:png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(src)&&src.length<600000)return src;
    return '';
  }
  const unescapeMarkdown = value => value.replace(/\\([\\`*_!\[\]()])/g,'$1');
  function imageAt(text,index) {
    const legacy=/^\[imagem:\s*([^\]\r\n]+)\]/i.exec(text.slice(index));
    let alt='Imagem da questão',url='',title='',end;
    if(legacy) { url=legacy[1].trim();end=index+legacy[0].length; }
    else {
      if(!text.startsWith('![',index))return null;
      let cursor=index+2,depth=0,label='';
      for(;cursor<text.length;cursor++) {
        const ch=text[cursor];
        if(ch==='\\'&&cursor+1<text.length){label+=ch+text[++cursor];continue;}
        if(ch==='[')depth++;
        if(ch===']'){if(!depth)break;depth--;}
        label+=ch;
      }
      if(text[cursor]!==']'||text[cursor+1]!=='(')return null;
      alt=unescapeMarkdown(label).replace(/\s+/g,' ');cursor+=2;
      while(/\s/.test(text[cursor]||'\0'))cursor++;
      if(text[cursor]==='<') {
        const close=text.indexOf('>',cursor+1);if(close<0)return null;
        url=text.slice(cursor+1,close);cursor=close+1;
      } else {
        depth=0;
        for(;cursor<text.length;cursor++) {
          const ch=text[cursor];
          if(ch==='\\'&&/[()\\]/.test(text[cursor+1]||'')){url+=text[++cursor];continue;}
          if(ch==='(')depth++;
          if(ch===')'){if(!depth)break;depth--;}
          if(/\s/.test(ch))break;
          url+=ch;
        }
      }
      while(/\s/.test(text[cursor]||'\0'))cursor++;
      if(text[cursor]==='"'||text[cursor]==="'") {
        const quote=text[cursor++];let closed=false;
        for(;cursor<text.length;cursor++) {
          if(text[cursor]==='\\'&&cursor+1<text.length){title+=text[++cursor];continue;}
          if(text[cursor]===quote){closed=true;cursor++;break;}
          title+=text[cursor];
        }
        if(!closed)return null;
        while(/\s/.test(text[cursor]||'\0'))cursor++;
      }
      if(text[cursor]!==')')return null;
      end=cursor+1;
    }
    const src=safeImageURL(url);
    return {end,html:src?'<img class="study-text-image" src="'+escape(src)+'" alt="'+escape(alt)+'"'+(title?' title="'+escape(title)+'"':'')+' loading="lazy" decoding="async" referrerpolicy="no-referrer">':escape(text.slice(index,end))};
  }
  function inline(text, depth = 0) {
    if (depth > 16) return escape(text).replace(/\n/g, '<br/>');
    let out = '', index = 0;
    while (index < text.length) {
      if (text[index] === '\\' && text[index + 1] === '\n') {
        out += '<br/>'; index += 2; continue;
      }
      if (text[index] === '\\' && /[\\`*_!\[\]()]/.test(text[index + 1] || '')) {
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
      if(text[index]==='!'||text[index]==='[') {
        const image=imageAt(text,index);
        if(image){out+=image.html;index=image.end;continue;}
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
  function splitTableRow(line) {
    let s = line.trim();
    if (!s.includes('|')) return null;
    if (s.startsWith('|')) s = s.slice(1);
    if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
    const cells = [];
    let cur = '', inCode = false, codeTicks = 0;
    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (!inCode && ch === '\\' && s[i + 1] === '|') { cur += '|'; i++; continue; }
      if (ch === '`') {
        let ticks = 1;
        while (s[i + ticks] === '`') ticks++;
        if (!inCode) { inCode = true; codeTicks = ticks; }
        else if (ticks === codeTicks) { inCode = false; codeTicks = 0; }
        cur += s.slice(i, i + ticks);
        i += ticks - 1;
        continue;
      }
      if (!inCode && ch === '|') { cells.push(cur.trim()); cur = ''; continue; }
      cur += ch;
    }
    cells.push(cur.trim());
    return cells.length >= 2 ? cells : null;
  }
  function parseTableAlignments(line, expectedCols) {
    const cells = splitTableRow(line);
    if (!cells || cells.length !== expectedCols) return null;
    const aligns = [];
    for (const cell of cells) {
      if (!/^:?-{2,}:?$/.test(cell)) return null;
      const left = cell.startsWith(':'), right = cell.endsWith(':');
      aligns.push(left && right ? 'center' : right ? 'right' : left ? 'left' : '');
    }
    return aligns;
  }
  function renderTable(header, aligns, rows) {
    const alignAttr = idx => aligns[idx] ? ' style="text-align:' + aligns[idx] + '"' : '';
    const head = '<thead><tr>' + header.map((cell, idx) => '<th' + alignAttr(idx) + '>' + inline(cell) + '</th>').join('') + '</tr></thead>';
    const body = rows.length
      ? '<tbody>' + rows.map(row => '<tr>' + header.map((_, idx) => '<td' + alignAttr(idx) + '>' + inline(row[idx] ?? '') + '</td>').join('') + '</tr>').join('') + '</tbody>'
      : '';
    return '<div class="study-text-table-wrap"><table class="study-text-table">' + head + body + '</table></div>';
  }
  function renderBlocks(text) {
    if (!text) return '';
    // Decode imported whitespace entities outside inline code; fenced code is handled separately.
    text = text.replace(/(`+)([^\n]*?)\1|&(?:#0*32|#x0*20|nbsp|#0*160|#x0*a0);/gi, (match, ticks) => ticks ? match : ' ');
    const lines = text.split('\n');
    let out = '', buf = [];
    const flushBuf = (trimTrailingBlank) => {
      if (!buf.length) return;
      if (trimTrailingBlank && buf[buf.length - 1] === '') buf.pop();
      if (buf.length) out += inline(buf.join('\n'));
      buf = [];
    };
    let i = 0;
    while (i < lines.length) {
      const header = i + 1 < lines.length ? splitTableRow(lines[i]) : null;
      const aligns = header ? parseTableAlignments(lines[i + 1], header.length) : null;
      if (header && aligns) {
        flushBuf(true);
        const rows = [];
        let j = i + 2;
        while (j < lines.length && lines[j].trim() !== '' && lines[j].includes('|')) {
          const row = splitTableRow(lines[j]);
          if (!row) break;
          rows.push(row);
          j++;
        }
        out += renderTable(header, aligns, rows);
        i = j;
        if (i < lines.length && lines[i] === '') i++;
        continue;
      }
      buf.push(lines[i]);
      i++;
    }
    flushBuf(false);
    return out;
  }
  function render(value) {
    const text = String(value ?? '').replace(/\r\n?/g, '\n');
    const fences = /^ {0,3}(`{3,})[^\n]*\n([\s\S]*?)^ {0,3}\1\s*$/gm;
    let out = '', from = 0;
    for (const match of text.matchAll(fences)) {
      out += renderBlocks(text.slice(from, match.index));
      out += '<pre class="study-text-pre"><code>' + escape(match[2].replace(/\n$/, '')) + '</code></pre>';
      from = match.index + match[0].length;
    }
    return out + renderBlocks(text.slice(from));
  }
  function imagesFor(interaction, optionId = null) {
    const source = interaction && typeof interaction === 'object' ? interaction : {};
    const existing = optionId == null ? (source.images || []) : [];
    const images = Array.isArray(existing) ? existing : [existing];
    const attachments = Array.isArray(source.attachments) ? source.attachments : [];
    for (const attachment of attachments) {
      if (!attachment || typeof attachment !== 'object') continue;
      const id = attachment.option_id == null ? null : String(attachment.option_id).toUpperCase();
      if (id === (optionId == null ? null : String(optionId).toUpperCase())) images.push(attachment);
    }
    const seen = new Set();
    return images.filter(pic => {
      const url = safeImageURL(pic);
      if (!url || seen.has(url)) return false;
      seen.add(url);
      return true;
    });
  }
  return { render, safeImageURL, imagesFor };
});

