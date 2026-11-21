'use strict';
const DAYS=['2026-11-20','2026-11-21','2026-11-22'];
const EXAM_DATE='2026-11-23';
const domainOrder=['security','automation','performance','platform','hadr','other'];
const domainLabels={
 security:'Segurança, identidades e redes',
 automation:'Automação e administração',
 performance:'Monitoramento e desempenho',
 platform:'Implantação, migração e plataforma',
 hadr:'Alta disponibilidade e recuperação',
 other:'Outros assuntos da DP-300'
};
function groupFor(id) {
 const n=Number(id);
 // Independent of insertion order, so newly imported questions do not reshuffle old assignments.
 return ((n*2654435761)>>>0)%3;
}
function assignedDays(id,passes) {
 if(passes===3)return [DAYS[0],DAYS[1],DAYS[2]];
 // Each question has exactly two different, chronologically ordered days.
 return [[DAYS[0],DAYS[1]],[DAYS[0],DAYS[2]],[DAYS[1],DAYS[2]]][groupFor(id)];
}
function urgency(item) {
 if(item.done)return 4;
 if(item.status==='errei')return 0;
 if(item.status==='revisar')return 1;
 if(item.status==='pendente'||!item.status)return 2;
 return 3;
}
function interleave(items) {
 const bins=new Map();
 for(const item of items){
  const key=domainOrder.includes(item.domain)?item.domain:'other';
  if(!bins.has(key))bins.set(key,[]);
  bins.get(key).push(item);
 }
 for(const bin of bins.values())bin.sort((a,b)=>urgency(a)-urgency(b)||a.id-b.id);
 const ordered=[];
 let more=true;
 while(more){
  more=false;
  for(const domain of domainOrder){
   const bin=bins.get(domain);
   if(bin?.length){ordered.push(bin.shift());more=true;}
  }
 }
 return ordered;
}
function buildDailyMission({questions,attempts=[],passes=2}){
 if(passes!==2&&passes!==3)throw new Error('Número de voltas inválido.');
 const doneMap=new Map(attempts.map(a=>[String(a.question_id)+':'+String(a.study_mode),a]));
 const byDay=Object.fromEntries(DAYS.map(date=>[date,[]]));
 const unique=new Set();
 for(const q of questions){
  // Decorebas are reviewed separately; never count them toward the daily mission.
  if(/^decoreba(?:\s|[-–—:]|$)/i.test(String(q.topic||'').trim()))continue;
  const id=Number(q.id);
  if(!Number.isSafeInteger(id)||id<1||unique.has(id))continue;
  unique.add(id);
  for(let pass=1;pass<=passes;pass++){
   const day=assignedDays(id,passes)[pass-1];
   const row=doneMap.get(id+':daily23-p'+pass);
   byDay[day].push({
    id,pass,domain:domainOrder.includes(q.domain)?q.domain:'other',
    topic:String(q.topic||'Sem tópico'),category:String(q.category||q.topic||'Outros'),
    status:String(q.status||'pendente'),
    done:!!row,correct:row?!!row.is_correct:null
   });
  }
 }
 const days=DAYS.map(date=>{
  const items=interleave(byDay[date]);
  const completed=items.filter(x=>x.done).length;
  const correct=items.filter(x=>x.done&&x.correct).length;
  const groups=domainOrder.map(domain=>{
   const subset=items.filter(x=>x.domain===domain);
   return {domain,label:domainLabels[domain],total:subset.length,completed:subset.filter(x=>x.done).length};
  }).filter(x=>x.total>0);
  return {date,items,total:items.length,completed,correct,groups};
 });
 const total=days.reduce((sum,day)=>sum+day.total,0);
 const completed=days.reduce((sum,day)=>sum+day.completed,0);
 return {examDate:EXAM_DATE,passes,questions:unique.size,total,completed,remaining:total-completed,days};
}
module.exports={DAYS,EXAM_DATE,domainOrder,domainLabels,assignedDays,buildDailyMission};
