'use strict';
(function(){
  const E=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=String(text);if(cls)n.className=cls;return n;};
  function textBlock(content){
    const n=E('div',null,'study-text');
    // Plain text and fenced code: never interpret imported HTML or remote image URLs.
    for(const [i,part] of String(content||'').split(/```/g).entries()){
      if(!part)continue;
      if(i%2){const code=E('pre',part.replace(/^[a-zA-Z0-9_-]+\n/,''));n.append(code);}
      else n.append(E('div',part.replace(/!\[[^\]]*\]\([^)]+\)/g,'[Imagem abaixo]'),'text-chunk'));
    }
    return n;
  }
  const labels={single_choice:'Escolha única',multi_select:'Múltipla seleção',yes_no_matrix:'Matriz Sim/Não',hotspot_dropdown:'Completar lacunas',build_list:'Ordenar etapas',drag_drop:'Associação',hot_area:'Área de imagem',image_hotspot:'Área de imagem'};
  function options(q){return q.options?.length?q.options:(q.interaction?.options||[]);}
  const itemId=o=>String(o.id??o.key);
  const itemText=o=>String(o.text??o.body??o.label??o.id);
  let groupId=0;
  function render(q,saved={}){
    const type=q.question_type||q.type,inter=q.interaction||{},root=E('fieldset',null,'interaction');
    root.append(E('legend',labels[type]||'Resposta','catalog-sr-only'));
    let read=()=>null,snapshot=()=>read();
    const select=(values,label,initial)=>{
      const container=E('label',null,'field'),caption=E('span',label),input=E('select');
      const blank=E('option','Selecione…');blank.value='';input.append(blank);
      for(const v of values){const opt=E('option',itemText(v));opt.value=itemId(v);input.append(opt);}
      input.value=initial||'';container.append(caption,input);return {container,input};
    };
    const choices=(values,multi,initial,withLetters=true)=>{
      const inputs=[],name='question-choice-'+(++groupId);
      for(const o of values){
        const l=E('label',null,'choice'),input=E('input');input.type=multi?'checkbox':'radio';input.name=name;input.value=itemId(o);
        input.checked=multi?Array.isArray(initial)&&initial.includes(input.value):initial===input.value;
        const answer=E('span',itemText(o),'choice-text');
        if(withLetters){
          input.setAttribute('aria-label',itemId(o)+' · '+itemText(o));
          l.append(input,E('span',itemId(o),'choice-letter'),answer);
        }else l.append(input,answer);
        root.append(l);inputs.push(input);
      }
      return ()=>multi?inputs.filter(x=>x.checked).map(x=>x.value):inputs.find(x=>x.checked)?.value||null;
    };
    if(type==='single_choice'||type==='multi_select'){
      const multi=type==='multi_select',get=choices(options(q),multi,saved?.selected);
      read=()=>{const v=get();return v&&(!multi||v.length)?{selected:v}:null;};
    }else if(['yes_no_matrix','hotspot_dropdown','drag_drop'].includes(type)){
      if(inter.code)root.append(E('pre',inter.code));
      const rows=type==='yes_no_matrix'?(inter.rows||[]).map(r=>({...r,options:inter.columns||[]})):type==='drag_drop'?(inter.targets||[]).map(r=>({...r,options:inter.items||[]})):(inter.slots||[]);
      const controls=rows.map(r=>{const x=select(r.options||[],r.label||r.text||r.id,saved?.[r.id]);root.append(x.container);return [r.id,x.input];});
      snapshot=()=>{
        const entries=controls.filter(([,input])=>input.value).map(([id,input])=>[id,input.value]);
        return entries.length?Object.fromEntries(entries):null;
      };
      read=()=>controls.every(([,input])=>input.value)?snapshot():null;
    }else if(type==='build_list'){
      const items=inter.items||[],valid=new Set(items.map(itemId));let order=(saved?.order||[]).filter(id=>valid.has(id));
      const available=E('div'),chosen=E('div');root.append(E('h4','Opções disponíveis'),available,E('h4','Sua sequência'),chosen);
      const draw=(focusId)=>{available.replaceChildren();chosen.replaceChildren();
        for(const item of items.filter(o=>!order.includes(itemId(o)))){const b=E('button','+ '+itemText(item),'secondary mini-action');b.type='button';b.dataset.orderItem=itemId(item);b.addEventListener('click',()=>{order.push(itemId(item));draw(itemId(item));});available.append(b);}
        order.forEach((id,i)=>{const line=E('div',null,'order-row');line.append(E('span',(i+1)+'. '+itemText(items.find(o=>itemId(o)===id))));
          for(const [txt,fn,disabled] of [['↑',()=>{[order[i-1],order[i]]=[order[i],order[i-1]];},i===0],['↓',()=>{[order[i+1],order[i]]=[order[i],order[i+1]];},i===order.length-1],['Remover',()=>order.splice(i,1),false]]){
            const b=E('button',txt,'secondary mini-action');b.type='button';b.setAttribute('aria-label',(txt==='↑'?'Subir':txt==='↓'?'Descer':'Remover')+' '+itemText(items.find(o=>itemId(o)===id)));b.disabled=disabled;b.dataset.orderItem=id;b.addEventListener('click',()=>{fn();draw(id);});line.append(b);}
          chosen.append(line);});
        if(focusId)[...root.querySelectorAll('button[data-order-item]')].find(b=>b.dataset.orderItem===focusId&&!b.disabled)?.focus();
      };
      draw();read=()=>order.length?{order:[...order]}:null;
    }else if(type==='hot_area'||type==='image_hotspot'){
      const hotspots=inter.hotspots||[],multi=inter.multi!==false;let chosen=new Set(saved?.selected||[]);
      const src=inter.image_url;
      if(src&&/^\/api\/question-assets\?/.test(src)){
        const wrap=E('div',null,'hotspot-wrap'),img=E('img');img.src=src;img.alt='Imagem interativa';wrap.append(img);
        const marks=[];
        for(const h of hotspots){
          if(!['x','y','w','h'].every(k=>Number.isFinite(h[k])))continue;
          const b=E('button',h.label||h.id,'hotspot-mark');b.type='button';b.style.left=(h.x*100)+'%';b.style.top=(h.y*100)+'%';b.style.width=(h.w*100)+'%';b.style.height=(h.h*100)+'%';
          b.addEventListener('click',()=>{const wasSelected=chosen.has(h.id);if(!multi)chosen.clear();if(wasSelected)chosen.delete(h.id);else chosen.add(h.id);draw();});wrap.append(b);marks.push([h.id,b]);
        }
        const draw=()=>{for(const [id,b] of marks)b.setAttribute('aria-pressed',String(chosen.has(id)));};draw();root.append(wrap);
        if(marks.length===hotspots.length&&marks.length)read=()=>chosen.size?{selected:[...chosen]}:null;
        else for(const [,b] of marks)b.remove();
      }
      if(!root.querySelector('button')){
        const get=choices(hotspots,multi,multi?[...chosen]:[...chosen][0],false);
        read=()=>{const x=get();const values=multi?x:x?[x]:[];return values.length?{selected:values}:null;};
      }
    }
    if(root.children.length===1)root.append(E('p','Este formato precisa de revisão editorial antes de ser respondido.','message'));
    return {root,read,snapshot};
  }
  function images(q){
    const group=E('div',null,'question-images');const inter=q.interaction||{};
    for(const a of inter.images||[]){
      if(!/^\/api\/question-assets\?/.test(a.url)||a.url===inter.image_url&&['hot_area','image_hotspot'].includes(q.question_type||q.type))continue;
      const img=E('img');img.alt=a.alt||'Imagem da questão';img.src=a.url;img.loading='lazy';group.append(img);
    }return group;
  }
  function describe(answer){if(answer==null)return 'Não respondida';if(typeof answer==='string')return answer;
    if(Array.isArray(answer))return answer.join(', ');
    if(answer.selected!=null)return describe(answer.selected);if(answer.order!=null)return answer.order.join(' → ');
    return Object.entries(answer).map(([k,v])=>k+': '+String(v)).join(' · ');}
  window.SaasInteractions={E,textBlock,render,images,describe,labels};
})();
