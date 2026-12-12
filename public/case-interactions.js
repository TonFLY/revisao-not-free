'use strict';
window.CaseInteractions = (() => {
  const choice = q => ['single_choice','multi_select'].includes(q.type);
  const rich = q => !choice(q);
  const labels = {single_choice:'Escolha única',multi_select:'Múltipla seleção',yes_no_matrix:'Matriz',hotspot_dropdown:'Dropdowns',build_list:'Ordenação'};
  const help = {single_choice:'Selecione uma alternativa.',multi_select:'Selecione todas as alternativas corretas.',yes_no_matrix:'Responda cada afirmação.',hotspot_dropdown:'Selecione uma opção em cada campo.',build_list:'Adicione os itens na sequência correta. Pode haver itens que não serão usados.'};
  const element = (tag,text) => {const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
  const content = text => {const n=element('span');n.innerHTML=StudyText.render(text);return n;};
  function mount(container,q,result) {
    container._caseOrder = [...(result?.selected?.order || [])];
    const inputChange=()=>container.dispatchEvent(new Event('change',{bubbles:true}));
    if(q.type==='yes_no_matrix') {
      const table=element('table');table.className='case-matrix';const head=element('tr');head.append(element('th','Afirmação'));
      q.interaction.columns.forEach(c=>head.append(element('th',c.label)));table.append(head);
      q.interaction.rows.forEach((r,i)=>{
        const row=element('tr'),heading=element('th');heading.scope='row';heading.append(content(r.text));row.append(heading);
        q.interaction.columns.forEach((c,j)=>{const cell=element('td'),input=element('input');input.type='radio';input.name='case-row-'+i;input.value=c.id;input.dataset.row=r.id;input.disabled=!!result;input.checked=result?.selected[r.id]===c.id;input.setAttribute('aria-label',r.text+' — '+c.label);cell.append(input);if(result?.correct_payload[r.id]===c.id)cell.className='is-correct';row.append(cell);});table.append(row);
      });container.append(table);
    } else if(q.type==='hotspot_dropdown') {
      const makeSlot=s=>{
        const box=element('label');box.className='case-slot';box.append(content(s.label));const select=element('select');select.dataset.slot=s.id;select.setAttribute('aria-label',s.label);select.disabled=!!result;
        const empty=element('option','Selecione…');empty.value='';select.append(empty);
        s.options.forEach(o=>{const opt=element('option',o.text);opt.value=o.id;select.append(opt);});select.value=result?.selected[s.id] || '';box.append(select);
        if(result)box.append(element('small','Gabarito: '+(s.options.find(o=>o.id===result.correct_payload[s.id])?.text || '')));return box;
      };
      // Render the original code template in context; slot IDs are never translated.
      const template=q.interaction.code,slots=new Map(q.interaction.slots.map(s=>[s.id,s])),used=new Set();
      if(template){const block=element('div');block.className='case-slot-template';let start=0;for(const match of template.matchAll(/\{\{([^}]+)\}\}/g)){block.append(content(template.slice(start,match.index)));const s=slots.get(match[1]);if(s){block.append(makeSlot(s));used.add(s.id);}else block.append(content(match[0]));start=match.index+match[0].length;}block.append(content(template.slice(start)));container.append(block);}
      q.interaction.slots.filter(s=>!used.has(s.id)).forEach(s=>container.append(makeSlot(s)));
    } else if(q.type==='build_list') {
      const available=element('div'),ordered=element('ol');available.className='case-order-pool';ordered.className='case-order-answer';
      const button=(title,fn)=>{const b=element('button',title);b.type='button';b.disabled=!!result;b.addEventListener('click',fn);return b;};
      const refresh=()=>{
        available.replaceChildren();ordered.replaceChildren();const order=container._caseOrder;
        q.interaction.items.filter(i=>!order.includes(i.id)).forEach(i=>{const b=button('Adicionar: '+i.text,()=>{order.push(i.id);refresh();inputChange();});b.dataset.add=i.id;available.append(b);});
        order.forEach((id,index)=>{const item=q.interaction.items.find(i=>i.id===id),li=element('li');li.append(content(item.text));
          if(!result){const up=button('Subir',()=>{[order[index-1],order[index]]=[order[index],order[index-1]];refresh();inputChange();});up.disabled=index===0;const down=button('Descer',()=>{[order[index+1],order[index]]=[order[index],order[index+1]];refresh();inputChange();});down.disabled=index===order.length-1;li.append(up,down,button('Remover',()=>{order.splice(index,1);refresh();inputChange();}));}ordered.append(li);});
      };container.append(element('p','Itens disponíveis'),available,element('p','Sua sequência'),ordered);refresh();
      if(result)container.append(element('p','Sequência correta: '+result.correct_payload.order.map(id=>q.interaction.items.find(i=>i.id===id)?.text || id).join(' → ')));
    }
    (q.interaction?.images || []).forEach(image=>{const img=element('img');img.src=image.src ?? image.url;img.alt=image.alt || '';img.loading='lazy';img.className='case-question-image';container.append(img);});
  }
  function selected(container,q) {
    if(choice(q))return [...container.querySelectorAll('input:checked')].map(i=>i.value);
    if(q.type==='build_list')return {order:[...(container._caseOrder || [])]};
    if(q.type==='yes_no_matrix')return Object.fromEntries([...container.querySelectorAll('input:checked')].map(i=>[i.dataset.row,i.value]));
    return Object.fromEntries([...container.querySelectorAll('select[data-slot]')].filter(s=>s.value).map(s=>[s.dataset.slot,s.value]));
  }
  function complete(q,value) {if(choice(q))return value.length>0;if(q.type==='build_list')return value.order.length>0;return Object.keys(value).length===(q.interaction.rows || q.interaction.slots).length;}
  function nonempty(q,value) {return choice(q) ? value.length>0 : q.type==='build_list' ? value.order.length>0 : Object.keys(value).length>0;}
  function signature(q,value) {return JSON.stringify(choice(q)?[...value].sort():q.type==='build_list'?value:Object.fromEntries(Object.entries(value).sort()));}
  return {rich,labels,help,mount,selected,complete,nonempty,signature};
})();
