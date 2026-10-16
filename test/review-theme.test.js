'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
function luminance(hex) {
 const rgb=hex.match(/[0-9a-f]{2}/gi).map(c=>parseInt(c,16)/255);
 const linear=rgb.map(c=>c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4);
 return linear[0]*.2126+linear[1]*.7152+linear[2]*.0722;
}
function contrast(a,b) {
 const x=luminance(a),y=luminance(b);
 return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
}

test('review panel uses CSS theme instead of a white inline background',()=>{
 const section=html.match(/<section\s+id="reviewPanel"[^>]*>/);
 assert.ok(section,'review panel exists');
 assert.doesNotMatch(section[0],/style=/,'no inline style can override the dark theme');
 assert.match(html,/#studyPlanPanel,#reviewPanel\{background:var\(--surface/);
 assert.match(html,/#reviewPanel \.review-compact-body\{background:var\(--surface\)/);
});

test('review explanation uses dark theme classes rather than hard-coded light colors',()=>{
 const begin=html.indexOf('function reviewInfoHTML(q)');
 const end=html.indexOf('// Plano por usuário/certificação.',begin);
 const fn=html.slice(begin,end);
 assert.ok(begin>0&&end>begin);
 assert.match(fn,/class="review-next-info"/);
 assert.match(fn,/class="review-next-reason"/);
 assert.doesNotMatch(fn,/#f6f8fa|#d8dee4|#57606a/);
 assert.match(html,/\.review-next-info\{[^}]*background:var\(--surface-raised\)/);
});

test('dark review text and muted labels pass WCAG AA contrast',()=>{
 const surface='#101f34',raised='#162a45';
 assert.ok(contrast('#f2f7ff',surface)>=4.5);
 assert.ok(contrast('#b8cbe4',surface)>=4.5);
 assert.ok(contrast('#f2f7ff',raised)>=4.5);
 assert.ok(contrast('#b8cbe4',raised)>=4.5);
});
