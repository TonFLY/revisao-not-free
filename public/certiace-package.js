(function(root){
 'use strict';
 const MAX_TOTAL=128*1024*1024,MAX_FILE=16*1024*1024;
 const text=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes);
 function safePath(path){
  path=String(path).replace(/\\/g,'/');
  if(!path || path.startsWith('/') || path.includes(':') || path.includes('\0') || path.split('/').some(x=>x==='..' || x==='.' || !x))throw Error('Caminho inválido no pacote: '+path);
  return path;
 }
 function crc32(bytes){let crc=-1;for(const b of bytes){crc^=b;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}return (crc^-1)>>>0;}
 async function inflate(bytes,limit){
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(),chunks=[];let size=0;
  try{while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit)throw Error('Arquivo ZIP excede o tamanho declarado.');chunks.push(value);}}
  finally{await reader.cancel().catch(()=>{});}
  const out=new Uint8Array(size);let at=0;for(const chunk of chunks){out.set(chunk,at);at+=chunk.length;}return out;
 }
 async function unzip(buffer,decode=inflate){
  const bytes=buffer instanceof Uint8Array?buffer:new Uint8Array(buffer),view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  if(bytes.length>MAX_TOTAL)throw Error('ZIP excede 128 MiB.');
  let end=-1;
  for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(view.getUint32(i,true)===0x06054b50 && i+22+view.getUint16(i+20,true)===bytes.length){end=i;break;}
  if(end<0)throw Error('Diretório ZIP não encontrado.');
  const count=view.getUint16(end+10,true),centralSize=view.getUint32(end+12,true);let at=view.getUint32(end+16,true),total=0;
  if(view.getUint16(end+4,true) || view.getUint16(end+6,true) || count>4000 || at+centralSize>end)throw Error('ZIP multi-volume, ZIP64 ou quantidade de arquivos não suportada.');
  const files=new Map();
  for(let i=0;i<count;i++){
   if(at+46>end || view.getUint32(at,true)!==0x02014b50)throw Error('Entrada ZIP inválida.');
   const flags=view.getUint16(at+8,true),method=view.getUint16(at+10,true),crc=view.getUint32(at+16,true),compressed=view.getUint32(at+20,true),size=view.getUint32(at+24,true),nameLength=view.getUint16(at+28,true),extra=view.getUint16(at+30,true),comment=view.getUint16(at+32,true),local=view.getUint32(at+42,true),mode=view.getUint32(at+38,true)>>>16;
   const next=at+46+nameLength+extra+comment;if(next>end)throw Error('Diretório ZIP truncado.');
   const name=text(bytes.subarray(at+46,at+46+nameLength));at=next;
   if(name.endsWith('/')){safePath(name.slice(0,-1));continue;}
   const path=safePath(name);total+=size;
   if(flags&1 || (mode&0xf000)===0xa000 || ![0,8].includes(method) || size>MAX_FILE || total>MAX_TOTAL || files.has(path))throw Error('ZIP contém entrada duplicada, encriptada, link ou tamanho não suportado.');
   if(local+30>bytes.length || view.getUint32(local,true)!==0x04034b50)throw Error('Cabeçalho ZIP inválido.');
   const start=local+30+view.getUint16(local+26,true)+view.getUint16(local+28,true);
   if(start+compressed>bytes.length)throw Error('Dados ZIP truncados.');
   const packed=bytes.subarray(start,start+compressed),data=method===0?packed:await decode(packed,size);
   if(data.length!==size || crc32(data)!==crc)throw Error('Arquivo ZIP corrompido: '+path);
   files.set(path,data);
  }
  return files;
 }
 async function folder(files){
  if(files.length>4000)throw Error('Máximo de 4000 arquivos por pacote.');
  const entries=new Map();let total=0;
  for(const file of files){const path=safePath(file.webkitRelativePath || file.name);total+=file.size;if(file.size>MAX_FILE || total>MAX_TOTAL || entries.has(path))throw Error('Pasta excede limites ou tem nomes duplicados.');entries.set(path,new Uint8Array(await file.arrayBuffer()));}
  return entries;
 }
 function packages(entries){
  const result=[];
  for(const [path,bytes] of entries)if(path==='questoes_importacao.json' || path.endsWith('/questoes_importacao.json')){
   const directory=path.slice(0,-'questoes_importacao.json'.length),manifest=entries.get(directory+'imagens.json');
   if(!manifest)throw Error('imagens.json ausente em '+directory);
   const questions=JSON.parse(text(bytes)),images=JSON.parse(text(manifest));
   if(!Array.isArray(questions) || !Array.isArray(images))throw Error('Questões e manifesto devem ser arrays.');
   result.push({directory,questions,images});
  }
  if(!result.length)throw Error('Nenhum questoes_importacao.json encontrado.');
  return result;
 }
 const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))).map(x=>x.toString(16).padStart(2,'0')).join('');
 function base64(bytes){let s='';for(let i=0;i<bytes.length;i+=8192)s+=String.fromCharCode(...bytes.subarray(i,i+8192));return btoa(s);}
 async function importEntries(entries,{api,state={media:{},questions:{}},persist=()=>{},progress=()=>{},cancelled=()=>false}={}){
  state.media ||= {};state.questions ||= {};
  const report={imported:0,reused:0,uploaded:0,failed:[],cancelled:false};
  for(const pack of packages(entries))for(const q of pack.questions){
   if(cancelled()){report.cancelled=true;return report;}
   const questionId=String(q.interaction?.source?.question_id ?? q.interaction?.source?.id ?? ''),exam=q.exam,key=JSON.stringify([exam,questionId]);
   try{
    if(!exam || !questionId)throw Error('Questão sem exam/questionId.');
    const fingerprint=await sha(new TextEncoder().encode(JSON.stringify(q)));
    const images=pack.images.filter(x=>String(x.questionId)===questionId),receipts=[],refs=new Set();
    for(const m of images){
     if(cancelled()){report.cancelled=true;return report;}
     if(refs.has(m.reference))throw Error('Referência duplicada no manifesto: '+m.reference);refs.add(m.reference);
     if(m.status!=='complete' || !m.localPath || m.ambiguity)throw Error('Imagem pendente/ambígua: '+m.reference);
     const path=safePath(m.localPath),bytes=entries.get(pack.directory+path);
     if(!bytes)throw Error('Arquivo de imagem ausente: '+path);
     const sha256=await sha(bytes),mediaKey=JSON.stringify([exam,questionId,m.reference,sha256]);
     // Always confirm through the server: retries use deterministic asset keys.
     const receipt=await api({op:'upload',exam,questionId,reference:m.reference,sha256,base64:base64(bytes)});
     state.media[mediaKey]=receipt;await persist(state);report.uploaded++;
     receipts.push({...m,asset:receipt.asset});
    }
    if((q.interaction?.images || []).some(m=>!refs.has(m.reference)))throw Error('Imagem declarada sem entrada correspondente em imagens.json.');
    const result=await api({op:'import',exam,questionId,question:q,images:receipts});
    state.questions[key]={status:'imported',fingerprint,result};await persist(state);if(result.reused_existing)report.reused++;else report.imported++;
   }catch(e){state.questions[key]={status:'failed',error:e.message};await persist(state);report.failed.push({exam,questionId,error:e.message});if([401,403,429].includes(e.status)){report.paused=true;progress(report);return report;}}
   progress(report);
  }
  return report;
 }
 const api={safePath,crc32,unzip,folder,packages,importEntries};
 if(typeof module!=='undefined' && module.exports)module.exports=api;else root.CertiAcePackage=api;
})(globalThis);
