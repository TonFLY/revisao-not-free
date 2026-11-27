'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Text = require('../public/study-text');
const read = name => fs.readFileSync(path.join(__dirname, '../public', name), 'utf8');

test('Warehouse example displays bold, italic and SQL identifiers instead of Markdown markers',()=>{
  const value = 'Um **Fabric Warehouse** contém `dbo.Partners`, com `PartnerID`, `PartnerName` e `BankAccount`. Membros da *Database Role* `OperationsReaders` devem executar **duas instruções**.';
  const html = Text.render(value);
  assert.match(html, /<strong>Fabric Warehouse<\/strong>/);
  assert.match(html, /<em>Database Role<\/em>/);
  assert.match(html, /<code class="study-text-code">dbo.Partners<\/code>/);
  assert.match(html, /<strong>duas instruções<\/strong>/);
  assert.doesNotMatch(html, /\*\*|`/);
});
test('nested emphasis, escaped punctuation, underscores and code remain coherent',()=>{
  assert.equal(Text.render('**Um *modelo* seguro**'),'<strong>Um <em>modelo</em> seguro</strong>');
  assert.equal(Text.render('***atenção***'),'<strong><em>atenção</em></strong>');
  assert.equal(Text.render('__forte__ e _ênfase_'),'<strong>forte</strong> e <em>ênfase</em>');
  assert.equal(Text.render('dbo.partner_name e SELECT * FROM dbo.Partners'), 'dbo.partner_name e SELECT * FROM dbo.Partners');
  assert.equal(Text.render('\\*literal\\*'), '*literal*');
  assert.equal(Text.render('`a_b **literal**`'), '<code class="study-text-code">a_b **literal**</code>');
});
test('SQL fences keep newlines and operators; ordinary newlines remain visible',()=>{
  assert.equal(Text.render('linha 1\r\nlinha 2'), 'linha 1<br/>linha 2');
  assert.equal(Text.render('```sql\nSELECT *\nFROM dbo.Partners\nWHERE PartnerID > 1;\n```'), '<pre class="study-text-pre"><code>SELECT *\nFROM dbo.Partners\nWHERE PartnerID &gt; 1;</code></pre>');
});
test('imported HTML, scripts, URLs and handlers stay inert in every permitted format',()=>{
  for (const value of ['<img src=x onerror=alert(1)>','**<script>alert(1)</script>**','*<svg onload=alert(1)>*','`<iframe src=javascript:alert(1)>`','```html\n<img src=x onerror=alert(1)>\n```','[clique](javascript:alert(1))']) {
    const html = Text.render(value);
    assert.doesNotMatch(html, /<(?:script|img|svg|iframe|a)\b/i);
    assert.doesNotMatch(html, /<[^>]+(?:onerror|onload|href)=/i);
  }
  assert.match(Text.render('<img src=x>'), /&lt;img src=x&gt;/);
});
test('empty values and unmatched markers preserve readable text',()=>{
  assert.equal(Text.render(null), '');
  assert.equal(Text.render('texto **incompleto'), 'texto **incompleto');
  assert.equal(Text.render('0'), '0');
});
test('actual study stem and explanation share the safe renderer and keep numbered rows',()=>{
  const source=read('index.html');
  const helpers=source.slice(source.indexOf('  function richText(value)'),source.indexOf('  // ── init:'));
  const learning=source.slice(source.indexOf('  function structuredLearningHTML(q)'),source.indexOf('  function isGradableQuestion(q)'));
  const ctx={window:{StudyText:Text},optionText:()=> 'opção',questionImagesHTML:()=>''};
  vm.createContext(ctx);vm.runInContext(helpers+'\n'+learning,ctx);
  assert.match(ctx.formatQuestionStem('**Warehouse** com `dbo.Partners`'), /<strong>Warehouse<\/strong>/);
  const numbered=ctx.formatQuestionStem('Escolha: 1. **Ler** 2. `SELECT`');
  assert.match(numbered, /stem-step/); assert.match(numbered, /<strong>Ler<\/strong>/); assert.match(numbered, /study-text-code/);
  const q={correct:'A',explanation:'**Correto**: use `GRANT` e *DENY*.'},before=JSON.stringify(q);
  const html=ctx.structuredLearningHTML(q);
  assert.match(html, /<strong>Correto<\/strong>/); assert.match(html, /<em>DENY<\/em>/);
  assert.equal(JSON.stringify(q),before);
});
test('renderer loads before study, simulation and case readers',()=>{
  for (const file of ['index.html','real.html','cases.html']) {
    const source=read(file);
    assert.ok(source.includes('/study-text.js'),file);
    assert.ok(source.indexOf('/study-text.js') < source.indexOf(file==='cases.html'?'/case-studies.js':'<script>\n'),file);
  }
});
