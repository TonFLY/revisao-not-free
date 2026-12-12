'use strict';
const $=id=>document.getElementById(id),KEY='certiace_package_import_v1';
let entries,paused=false,lastReport;
function show(report){lastReport=report;$('result').textContent=JSON.stringify(report,null,2);$('report').disabled=false;}
async function select(input,isZip){
 $('start').disabled=true;entries=null;
 try{entries=isZip?await CertiAcePackage.unzip(await input.files[0].arrayBuffer()):await CertiAcePackage.folder([...input.files]);const packs=CertiAcePackage.packages(entries);$('summary').textContent=`${packs.length} pasta(s) · ${packs.reduce((n,p)=>n+p.questions.length,0)} questões · ${packs.reduce((n,p)=>n+p.images.length,0)} referências de imagens`;$('start').disabled=false;}
 catch(e){$('summary').textContent=e.message;}
}
$('folder').addEventListener('change',e=>select(e.target,false));$('zip').addEventListener('change',e=>select(e.target,true));
$('start').addEventListener('click',async()=>{
 paused=false;$('start').disabled=true;$('cancel').disabled=false;$('folder').disabled=true;$('zip').disabled=true;
 try{
  const session=globalThis.ReviewSession?.get();
  const url='/api/questions/certiace'+(session?.uid?'?uid='+encodeURIComponent(session.uid):'');
  const api=async body=>{const response=await fetch(url,{method:'POST',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const result=await response.json();if(!response.ok || !result.ok)throw Object.assign(Error(result.error || 'HTTP '+response.status),{status:response.status});return result;};
  let state;try{state=JSON.parse(localStorage.getItem(KEY) || '{}');}catch{state={};}
  show(await CertiAcePackage.importEntries(entries,{api,state,persist:s=>localStorage.setItem(KEY,JSON.stringify(s)),progress:show,cancelled:()=>paused}));
 }catch(e){show({error:e.message});}finally{$('start').disabled=false;$('cancel').disabled=true;$('folder').disabled=false;$('zip').disabled=false;}
});
$('cancel').addEventListener('click',()=>{paused=true;$('summary').textContent='Pausando após a operação atual; recibos preservados para retomar.';});
$('report').addEventListener('click',()=>{const blob=new Blob([JSON.stringify(lastReport,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='relatorio_importacao_certiace.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
