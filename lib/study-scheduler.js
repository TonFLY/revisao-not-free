'use strict';
// Deterministic projection: new questions and spaced repetitions until the day before the exam.
const dayString=d=>[d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const parseDay=s=>new Date(s+'T12:00:00');
const addDays=(s,n)=>{const d=parseDay(s);d.setDate(d.getDate()+n);return dayString(d)};
const intervals={errei:[1,2,4,7,10],revisar:[3,5,8,12],acertei:[7,12,18,25]};
// Até 3 dias antes da prova: revisão frequente, sem depender do status "revisar".
// Nunca inclui o dia da prova nem reabre respostas já dadas hoje.
const finalIntervals={errei:[1,1],revisar:[1,1],acertei:[2]};
const daysBetween=(a,b)=>Math.round((parseDay(b)-parseDay(a))/86400000);
function buildSchedule({questions,examDate,studyDays,today,answeredToday=[]}){
  const allowed=new Set(studyDays.map(Number)),done=new Set(answeredToday.map(Number));
  const finalSprint=daysBetween(today,examDate)>=1&&daysBetween(today,examDate)<=3;
  const activeIntervals=finalSprint?finalIntervals:intervals;
  const dates=[];for(let d=today,i=0;d<examDate&&i<370;d=addDays(d,1),i++){if(allowed.has(parseDay(d).getDay()))dates.push(d)}
  const schedule=Object.fromEntries(dates.map(d=>[d,{date:d,new:[],reviews:[]}]));
  const warning=[];
  if(!dates.length)return {days:[],today:{new:[],reviews:[]},warning:['Não existem dias de estudo disponíveis antes da prova.']};
  const futureDates=dates.filter(d=>d>today);
  const pending=[],studied=[];
  for(const q of questions){
    if(!q||!Number.isFinite(Number(q.id)))continue;
    if(!q.last_reviewed||q.status==='pendente')pending.push(q);
    else studied.push(q);
  }
  // Place new questions as early as practical, leaving at least one later study day for revision.
  const newDates=dates.length>1?dates.slice(0,-1):dates;
  // Limite de novas por dia na reta final: preservar tempo para corrigir erros.
  // Em vez de despejar centenas de questões no calendário, mostrar carga restante.
  let unscheduledNew=0;
  for(let i=0;i<pending.length;i++){
    const date=newDates[i%newDates.length];
    if(finalSprint&&schedule[date].new.length>=35){unscheduledNew++;continue}
    schedule[date].new.push(Number(pending[i].id));
  }
  const nextAvailable=(target,after)=>dates.find(d=>d>=target&&d>after);
  const putReview=(id,date)=>{const slot=schedule[date];if(slot&&!slot.new.includes(id)&&!slot.reviews.includes(id))slot.reviews.push(id)};
  const project=(id,first,status)=>{
    let previous=first;
    for(const interval of activeIntervals[status]||activeIntervals.revisar){
      const next=nextAvailable(addDays(previous,interval),previous);
      if(!next)break;
      putReview(id,next);previous=next;
    }
    // Ensure final consolidation if a question would otherwise be forgotten.
    const last=dates[dates.length-1];
    if(last>previous&&last>=addDays(previous,Math.min(7,activeIntervals[status]?.[0]||3)))putReview(id,last);
  };
  for(const q of pending){
    const id=Number(q.id),first=dates.find(d=>schedule[d].new.includes(id));
    if(first)project(id,first,'revisar');
  }
  for(const q of studied){
    const id=Number(q.id),status=activeIntervals[q.status]?q.status:'revisar';
    const last=dayString(new Date(q.last_reviewed));
    const due=addDays(last,activeIntervals[status][0]);
    const first=nextAvailable(due,addDays(today,-1));
    if(first){putReview(id,first);project(id,first,status)}
    else if(dates.length&&dates[dates.length-1]>today)putReview(id,dates[dates.length-1]);
  }
  // Today's already answered questions never reappear in today's queue.
  if(schedule[today]){
    schedule[today].new=schedule[today].new.filter(id=>!done.has(id));
    schedule[today].reviews=schedule[today].reviews.filter(id=>!done.has(id));
  }
  const days=dates.map(d=>schedule[d]);
  if(dates.length===1&&pending.length)warning.push('Há somente um dia disponível: não é possível garantir revisão em dias diferentes.');
  if(finalSprint){
    warning.push('Reta final: até 35 novas por dia, erros no próximo dia e acertos após 2 dias; dia da prova reservado para revisão leve.');
    if(unscheduledNew)warning.push(unscheduledNew+' questões novas ficaram fora da agenda para preservar o tempo de revisão. Use as coleções sob demanda se necessário.');
  } else if(pending.length>newDates.length*40){
    warning.push('Carga elevada de questões novas por dia. Considere ampliar os dias de estudo.');
  }
  return {days,today:schedule[today]||{date:today,new:[],reviews:[]},warning};
}
module.exports={buildSchedule,dayString,addDays};
