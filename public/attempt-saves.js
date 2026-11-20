(function(root,factory){
 'use strict';
 const api=factory();
 if(typeof module==='object'&&module.exports)module.exports=api;
 else root.AttemptSaves=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(){
 'use strict';
 function create({storage,send,onChange=()=>{},onSaved=()=>{},key='review-attempt-saves-v1'}){
  let entries=[],active=false,storageError=false,sequence=0;
  const callbacks=new Map();
  try{
   const saved=JSON.parse(storage.getItem(key)||'[]');
   if(Array.isArray(saved))entries=saved.filter(e=>e&&typeof e.id==='string'&&typeof e.uid==='string'&&typeof e.exam==='string'&&e.body?.question_id)
    .map(e=>({...e,status:'failed',error:'Envio anterior sem confirmação. Confira o histórico antes de tentar novamente.'}));
  }catch(_){storageError=true}
  const matches=(e,uid,exam)=>e.uid===uid&&e.exam===exam;
  const snapshot=(uid,exam)=>entries.filter(e=>matches(e,uid,exam)).map(e=>({...e}));
  function notify(){try{onChange()}catch(error){console.error('[attempt-saves-ui]',error)}}
  function persist(){
   try{storage.setItem(key,JSON.stringify(entries));storageError=false}catch(_){storageError=true}
  }
  function safely(fn,...args){try{fn?.(...args)}catch(error){console.error('[attempt-saves-ui]',error)}}
  async function pump(){
   if(active)return;
   // Preserve order within each profile, including when an earlier write fails.
   const entry=entries.find((e,index)=>e.status==='queued'&&!entries.slice(0,index).some(earlier=>matches(earlier,e.uid,e.exam)));
   if(!entry)return;
   active=true;entry.status='sending';persist();notify();
   try{
    const result=await send(entry);
    entries=entries.filter(e=>e!==entry);persist();
    // A rendering failure must never retry a write the server already confirmed.
    safely(onSaved,entry,result);
    safely(callbacks.get(entry.id)?.saved,result);
    callbacks.delete(entry.id);
   }catch(error){
    entry.status='failed';entry.error=error.message||'Não foi possível confirmar a gravação.';persist();
    safely(callbacks.get(entry.id)?.failed,error);
   }finally{active=false;notify();void pump()}
  }
  function enqueue({uid,exam,body},hooks={}){
   const entry={id:Date.now().toString(36)+'-'+(++sequence)+'-'+Math.random().toString(36).slice(2),uid,exam,
    body:JSON.parse(JSON.stringify(body)),createdAt:Date.now(),status:'queued',error:''};
   entries.push(entry);callbacks.set(entry.id,hooks);persist();notify();
   Promise.resolve().then(pump);
   return entry.id;
  }
  function retry(uid,exam){
   entries.filter(e=>matches(e,uid,exam)&&e.status==='failed').forEach(e=>{e.status='queued';e.error=''});
   persist();notify();void pump();
  }
  return {enqueue,retry,snapshot,notify,watch:(id,hooks)=>callbacks.set(id,hooks),hasPending:(uid,exam)=>snapshot(uid,exam).length>0,
   hasAnyPending:()=>entries.length>0,hasStorageError:()=>storageError};
 }
 return {create};
});
