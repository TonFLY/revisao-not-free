'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');
const read=p=>fs.readFileSync(path.join(root,p),'utf8');

test('Pomodoro scripts load after the app inline script and before controller use',()=>{
 const html=read('public/index.html');
 const core=html.indexOf('<script src="/study-pomodoro.js"></script>');
 const mission=html.indexOf('<script src="/daily-mission.js"></script>');
 const controller=html.indexOf('<script src="/study-timer.js"></script>');
 assert.ok(core>0&&core<mission&&mission<controller);
 assert.match(html,/id="study-pomodoro-clock"/);
});
test('Mission uses daily goal and starts a break only after finishing a block',()=>{
 const mission=read('public/daily-mission.js');
 assert.match(mission,/StudyTimer\.target\(day\)/);
 assert.match(mission,/StudyTimer\.blockFinished\(\)/);
 assert.match(mission,/StudyTimer\.canStudy\(\)/);
 assert.match(mission,/StudyTimer\.mount\(day\)/);
 assert.ok(!mission.includes('.slice(0,25)'),'The 25 question cap must be replaced by the computed goal');
});
test('Timer is local-only; no new Vercel functions and no query writes',()=>{
 const timer=read('public/study-timer.js');
 assert.match(timer,/localStorage\.setItem/);
 assert.doesNotMatch(timer,/apiFetch\(|\.query\(|\.execute\(/);
 const routes=fs.readdirSync(path.join(root,'api')).filter(p=>p.endsWith('.js'));
 assert.ok(routes.length<=12);
});
