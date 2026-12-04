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
test('Markdown and imported Imagem markers render HTTPS images with accessible text',()=>{
  const url='https://raw.githubusercontent.com/TonFLY/imagens/6e6805c6f04d754cb016973b577522cb2ee6d19b/images/00007.png';
  for(const value of ['![Alternativa A]('+url+')','[Imagem: '+url+']','[Imagem:\n'+url+']']) {
    const html=Text.render(value);assert.match(html,/<img class="study-text-image"/);assert.ok(html.includes('src="'+url+'"'));assert.match(html,/loading="lazy"/);assert.match(html,/referrerpolicy="no-referrer"/);
  }
  assert.match(Text.render('![Modelo dimensional](https://example.com/model_(1).png "Diagrama")'),/alt="Modelo dimensional" title="Diagrama"/);
  assert.match(Text.render('**Figura:** ![Imagem](<https://example.com/a_b.png>)'),/<strong>Figura:<\/strong> <img/);
});
test('image payloads cannot inject HTML attributes or executable protocols',()=>{
  const html=Text.render('![" onerror="alert(1)](https://example.com/a.png "onload=alert(2)")');
  assert.match(html,/alt="&quot; onerror=&quot;alert\(1\)"/);assert.doesNotMatch(html,/<img[^>]*\sonerror="/);
  for(const url of ['javascript:alert(1)','data:text/html;base64,PHNjcmlwdD4=','data:image/svg+xml;base64,PHN2Zz4=','http://example.com/a.png','//evil.test/a.png','https://user:pass@example.com/a.png']) {
    assert.doesNotMatch(Text.render('![Imagem]('+url+')'),/<img\b/);assert.doesNotMatch(Text.render('[Imagem: '+url+']'),/<img\b/);
  }
  assert.match(Text.render('![Pixel](data:image/png;base64,aGVsbG8=)'),/<img\b/);
});
test('image syntax stays literal in code, escaped text and incomplete Markdown',()=>{
  for(const value of ['`![img](https://example.com/a.png)`','```md\n![img](https://example.com/a.png)\n```','\\![img](https://example.com/a.png)','\\[Imagem: https://example.com/a.png]','![incompleta](https://example.com/a.png']) assert.doesNotMatch(Text.render(value),/<img\b/);
});
test('actual option answer key and explanation display imported images without changing stored data',()=>{
  const source=read('index.html'),from=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b));
  const helpers=from('  function richText(value)','  // ── init:');
  const learning=from('  function structuredLearningHTML(q)','  function isGradableQuestion(q)');
  const answer=from('  function answerKeyHTML(q, correct)','  function mountStudyElimination(q)');
  const q={question_type:'single_choice',correct:'A',option_a:'[Imagem: https://example.com/00007.png]',explanation:'Confira ![Resolução](https://example.com/solution.png)'};
  const before=JSON.stringify(q),ctx={window:{StudyText:Text},optionText:(q,id)=>q['option_'+id.toLowerCase()],optionsOf:q=>[{id:'A',text:q.option_a}],questionImagesHTML:()=>''};
  vm.createContext(ctx);vm.runInContext(helpers+'\n'+learning+'\n'+answer,ctx);
  assert.match(ctx.richText(q.option_a),/<img\b/);assert.match(ctx.answerKeyHTML(q,{selected:'A'}),/<img\b/);
  const html=ctx.structuredLearningHTML(q);assert.match(html,/<div class="learn-text">Confira <img/);assert.ok(html.includes('src="https://example.com/solution.png"'));assert.equal(JSON.stringify(q),before);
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
    const scriptPos = file==='cases.html' ? source.indexOf('/case-studies.js') : source.search(/<script>\r?\n/);
    assert.ok(scriptPos >= 0 && source.indexOf('/study-text.js') < scriptPos,file);
  }
});
test('GFM Markdown tables render semantic HTML tables with alignment, inline formatting and XSS safety',()=>{
  const sample = [
    'Considere o pipeline abaixo:',
    '',
    '| Estágio (Stage) | Workspace atribuído (Assigned workspace) | Ordem |',
    '| :--- | :---: | ---: |',
    '| Development | `Workspace1` | **1** |',
    '| Test | **Workspace2** | 2 |',
    '| Production | `a | b` & <script>alert(1)</script> | 3 |',
    '',
    'Qual ação executar?'
  ].join('\n');
  const html = Text.render(sample);
  assert.match(html, /<div class="study-text-table-wrap"><table class="study-text-table">/);
  assert.match(html, /<th style="text-align:left">Estágio \(Stage\)<\/th>/);
  assert.match(html, /<th style="text-align:center">Workspace atribuído \(Assigned workspace\)<\/th>/);
  assert.match(html, /<th style="text-align:right">Ordem<\/th>/);
  assert.match(html, /<td style="text-align:center"><code class="study-text-code">Workspace1<\/code><\/td>/);
  assert.match(html, /<td style="text-align:center"><strong>Workspace2<\/strong><\/td>/);
  assert.match(html, /<td style="text-align:center"><code class="study-text-code">a \| b<\/code> &amp; &lt;script&gt;alert\(1\)&lt;\/script&gt;<\/td>/);
  assert.doesNotMatch(html, /<script>/i);
  assert.ok(html.includes('Considere o pipeline abaixo:'));
  assert.ok(html.includes('Qual ação executar?'));
});
test('KQL pipes and fenced code blocks are never mistaken for Markdown tables',()=>{
  const kql = '```kql\nReadings\n| where Metric > 10\n| summarize avg(Metric) by DeviceId\n```';
  const html = Text.render(kql);
  assert.match(html, /<pre class="study-text-pre"><code>/);
  assert.doesNotMatch(html, /<table\b/);
  const plainPipes = 'Use A | B ou C | D na consulta.';
  assert.doesNotMatch(Text.render(plainPipes), /<table\b/);
});
test('formatQuestionStem preserves Markdown tables even when numbered text is present',()=>{
  const source=read('index.html');
  const helpers=source.slice(source.indexOf('  function richText(value)'),source.indexOf('  // ── init:'));
  const ctx={window:{StudyText:Text}};
  vm.createContext(ctx);vm.runInContext(helpers,ctx);
  const stem = 'Analise os itens:\n\n| Item | Regra |\n| :--- | :--- |\n| 1. Dev | 2. Prod |\n\nQual usar?';
  const html = ctx.formatQuestionStem(stem);
  assert.match(html, /<table class="study-text-table">/);
  assert.doesNotMatch(html, /stem-steps/);
});

