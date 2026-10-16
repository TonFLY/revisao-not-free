'use strict';
// Resumo por assunto a partir dos IDs das filas já salvas; não altera filas, respostas ou status.
(function(root,create){
  const api=create();
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.StudyTopicGuide=api;
})(typeof window==='undefined'?null:window,function(){
  const FALLBACK='Sem assunto definido';
  function topicOf(question){
    const value=String(question?.topic||'').trim();
    return value||FALLBACK;
  }
  function normalizeIds(values){
    if(!Array.isArray(values))return [];
    return [...new Set(values.map(Number).filter(id=>Number.isSafeInteger(id)&&id>0))];
  }
  function breakdown(day,questions,answeredIds=[],today=false){
    const questionsById=new Map((questions||[]).map(q=>[Number(q.id),q]));
    const answered=new Set(Array.from(answeredIds||[]).map(Number));
    // Revisões prevalecem em caso de sobreposição, para não contabilizar a mesma questão duas vezes.
    const reviewIds=normalizeIds(day?.reviews||day?.review_ids);
    const reviewSet=new Set(reviewIds);
    const newIds=normalizeIds(day?.new||day?.new_ids).filter(id=>!reviewSet.has(id));
    const groups=new Map();
    const add=(id,kind)=>{
      const subject=topicOf(questionsById.get(id));
      if(!groups.has(subject))groups.set(subject,{topic:subject,newCount:0,reviewCount:0,completed:0,pending:0,total:0});
      const row=groups.get(subject);
      row[kind==='new'?'newCount':'reviewCount']++;
      row.total++;
      if(today&&answered.has(id))row.completed++;else row.pending++;
    };
    for(const id of newIds)add(id,'new');
    for(const id of reviewIds)add(id,'review');
    const focus=String(day?.topic||'').trim();
    const subjects=[...groups.values()].sort((a,b)=>
      Number(b.topic===focus)-Number(a.topic===focus)||b.total-a.total||a.topic.localeCompare(b.topic,'pt-BR')
    );
    return {
      date:String(day?.date||''),
      focus:focus||null,
      hasSpecificFocus:Boolean(focus),
      newCount:newIds.length,
      reviewCount:reviewIds.length,
      total:newIds.length+reviewIds.length,
      completed:subjects.reduce((sum,g)=>sum+g.completed,0),
      pending:subjects.reduce((sum,g)=>sum+g.pending,0),
      subjects,
      focusCount:subjects.find(g=>g.topic===focus)?.total||0
    };
  }
  function roadmap(days,questions,today,answeredIds=[]){
    return (days||[]).map(day=>breakdown(day,questions,answeredIds,day.date===today));
  }
  return {breakdown,roadmap,topicOf};
});
