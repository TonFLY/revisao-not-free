'use strict';
// An explicit presentation allowlist, never copy the stored interaction object to a client.
// Text content itself still requires editorial review (a stem can contain an answer).
const ID=/^(?!__proto__$|constructor$|prototype$)[^\u0000-\u001f]{1,1000}$/;
const list=(arr)=>Array.isArray(arr)?arr.slice(0,200):[];
const str=(v,n=20000)=>typeof v==='string'?v.slice(0,n):'';
function label(v){return typeof v==='string'?v:v?.text??v?.body??v?.label??v?.statement??v?.title??v?.value;}
function id(v){return typeof v==='string'&&ID.test(v)?v:null;}
function options(values){
  const out=[],seen=new Set();
  for(const o of list(values)){
    const key=id(typeof o==='string'?o:o?.id??o?.key??o?.option_key);
    const text=str(label(o));
    if(key&&text&&!seen.has(key)){out.push({id:key,text});seen.add(key);}
  }
  return out;
}
function assetsForApi(rows,exam){
  return list(rows).filter(a=>['image/png','image/jpeg','image/webp','image/gif'].includes(a.mime_type)&&a.byte_size>0&&a.byte_size<=3145728)
    .map(a=>({id:String(a.id),url:'/api/question-assets?id='+encodeURIComponent(a.id)+'&exam='+encodeURIComponent(exam),alt:str(a.alt_text,300)||'Imagem da questão',storageUri:a.storage_uri||null}));
}
function publicInteraction(raw,opts=[],assets=[]){
  raw=raw&&typeof raw==='object'&&!Array.isArray(raw)?raw:{};
  const result={};
  const choices=options(opts.map(o=>({id:o.option_key??o.id??o.key,text:o.body??o.text})));
  if(choices.length)result.options=choices;
  else if(options(raw.options).length)result.options=options(raw.options);
  const rows=options(raw.rows);if(rows.length)result.rows=rows;
  const columns=options(raw.columns).map(c=>({id:c.id,label:c.text}));if(columns.length)result.columns=columns;
  const slots=list(raw.slots).map(s=>({id:id(s?.id),label:str(s?.label??s?.id),options:options(s?.options)})).filter(s=>s.id&&s.options.length);
  if(slots.length)result.slots=slots;
  const items=options(raw.items);if(items.length)result.items=items;
  const targets=options(raw.targets).map(t=>({id:t.id,label:t.text}));if(targets.length)result.targets=targets;
  if(typeof raw.code==='string')result.code=str(raw.code,100000);
  if(typeof raw.multi==='boolean')result.multi=raw.multi;
  // Only explicit count constraints; never copy nested solutions, metadata, sources, defaults or selected flags.
  for(const k of ['min','max'])if(Number.isInteger(raw[k])&&raw[k]>=1&&raw[k]<=200)result[k]=raw[k];
  const areas=list(raw.hotspots??raw.areas??raw.regions).map(h=>{
    const keys=['x','y','w','h'];const geo={};for(const k of keys)if(typeof h?.[k]==='number'&&Number.isFinite(h[k])&&h[k]>=0&&h[k]<=1)geo[k]=h[k];
    return {id:id(h?.id),label:str(h?.label??h?.text,300)||str(h?.id,100),...geo};
  }).filter(h=>h.id);
  if(areas.length)result.hotspots=areas;
  const safeAssets=assets.map(({storageUri,...a})=>a);
  if(safeAssets.length){
    result.images=safeAssets;
    const selected=assets.find(a=>a.storageUri&&(a.storageUri===raw.image_url||a.storageUri===raw.image));
    if(selected)result.image_url=selected.url;
    else if(areas.length&&safeAssets.length===1)result.image_url=safeAssets[0].url;
  }
  return Object.keys(result).length?result:null;
}
function validateAnswer(type,answer,inter){
  const fail=()=>{throw Object.assign(new Error('Resposta incompleta ou inválida.'),{status:400});};
  if(!answer||typeof answer!=='object'||Array.isArray(answer))fail();
  const only=(k)=>Object.keys(answer).length===1&&Object.hasOwn(answer,k);
  const selected=(key,values,multi)=>{
    if(!only(key))fail();
    const actual=multi?answer[key]:[answer[key]];
    const ids=new Set(values.map(o=>o.id));
    if(!Array.isArray(actual)||!actual.length||new Set(actual).size!==actual.length||actual.some(v=>typeof v!=='string'||!ids.has(v)))fail();
    return multi?actual:actual[0];
  };
  inter=inter||{};
  if(type==='single_choice'||type==='multi_select')return {selected:selected('selected',inter.options||[],type==='multi_select')};
  if(type==='build_list')return {order:selected('order',inter.items||[],true)};
  if(type==='hot_area'||type==='image_hotspot'){
    const v=selected('selected',inter.hotspots||[],true);if(inter.multi===false&&v.length!==1)fail();return {selected:v};
  }
  let rows;
  if(type==='yes_no_matrix')rows=(inter.rows||[]).map(r=>({...r,options:inter.columns||[]}));
  if(type==='hotspot_dropdown')rows=inter.slots||[];
  if(type==='drag_drop')rows=(inter.targets||[]).map(t=>({...t,options:inter.items||[]}));
  if(!rows?.length||Object.keys(answer).length!==rows.length||rows.some(r=>!Object.hasOwn(answer,r.id)||!r.options.some(o=>o.id===answer[r.id])))fail();
  return Object.fromEntries(rows.map(r=>[r.id,answer[r.id]]));
}
module.exports={publicInteraction,assetsForApi,validateAnswer};
