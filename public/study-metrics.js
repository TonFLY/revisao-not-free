(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.StudyMetrics=api;
})(typeof window!=='undefined'?window:this,function(){
  'use strict';
  function isReinforcement(q){return /^decoreba/i.test(String(q&&q.topic||'').trim());}
  function summarize(questions){
    const assessed=(questions||[]).filter(q=>!isReinforcement(q));
    const count=status=>assessed.filter(q=>q.status===status).length;
    const total=assessed.length,correct=count('acertei'),wrong=count('errei'),review=count('revisar');
    return {total,correct,wrong,review,pending:total-correct-wrong-review,
      accuracy_pct:total?Math.round(100*correct/total):0,
      reinforcement_total:(questions||[]).length-total};
  }
  return {isReinforcement,summarize};
});
