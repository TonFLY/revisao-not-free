const test=require('node:test'),assert=require('node:assert/strict');
const {buildSchedule,addDays}=require('../lib/study-scheduler');
const plan=(questions,extra={})=>buildSchedule({questions,examDate:'2026-11-15',studyDays:[0,1,2,3,4,5,6],today:'2026-10-15',...extra});
test('all new questions are scheduled once and reviews before exam',()=>{
 const s=plan(Array.from({length:30},(_,i)=>({id:i+1,status:'pendente'})));
 assert.equal(s.days.flatMap(d=>d.new).length,30);
 assert.ok(s.days.flatMap(d=>d.reviews).length>0);
 assert.ok(s.days.every(d=>d.date<'2026-11-15'));
});
test('today completed questions are removed',()=>{
 const s=plan([{id:1,status:'pendente'}],{answeredToday:[1]});
 assert.ok(!s.today.new.includes(1));
});
test('past-due reviews are scheduled',()=>{
 const s=plan([{id:7,status:'errei',last_reviewed:'2026-10-01T12:00:00'}]);
 assert.ok(s.today.reviews.includes(7));
});
test('no eligible days returns warning',()=>{
 const s=plan([{id:1,status:'pendente'}],{examDate:'2026-10-16',studyDays:[0]});
 assert.equal(s.days.length,0);assert.ok(s.warning.length);
});
test('no duplicate review on same day',()=>{
 const s=plan([{id:1,status:'acertei',last_reviewed:'2026-10-01T12:00:00'}]);
 assert.ok(s.days.every(d=>new Set(d.reviews).size===d.reviews.length));
});
test('calendar day math crosses month boundaries',()=>assert.equal(addDays('2026-10-31',1),'2026-11-01'));
