'use strict';
const assert=require('node:assert/strict');

module.exports=async function exerciseFormats(page){
  const image=await page.locator('#study-content img').first().getAttribute('src');
  const result=await page.evaluate(imageUrl=>{
    const {render,textBlock}=window.SaasInteractions;
    const fixture=document.createElement('section');
    document.getElementById('study-content').append(fixture);
    const options=[{id:'A',text:'Alternativa A'},{id:'B',text:'Alternativa B'}];
    const fixtures=[
      ['single_choice',{options},{selected:'A'}],
      ['single_choice',{options},{selected:'B'}],
      ['multi_select',{options},{selected:['A','B']}],
      ['yes_no_matrix',{rows:[{id:'one'}],columns:options},{one:'A'}],
      ['hotspot_dropdown',{slots:[{id:'slot',options}]},{slot:'B'}],
      ['build_list',{items:options},{order:['B','A']}],
      ['drag_drop',{targets:[{id:'target'}],items:options},{target:'A'}],
      ['hot_area',{image_url:imageUrl,hotspots:[{id:'H',label:'Área de teste',x:.1,y:.2,w:.3,h:.3}]},{selected:['H']}],
      ['image_hotspot',{hotspots:[{id:'H',label:'Área de teste'}]},{selected:['H']}],
    ];
    const rendered=fixtures.map(([type,interaction,saved])=>render({type,interaction},saved));
    const partial=render({type:'yes_no_matrix',interaction:{rows:[{id:'one'},{id:'two'}],columns:options}},{one:'A'});
    fixture.id='formats-fixture';fixture.append(...rendered.map(item=>item.root));
    const sql=textBlock('```sql\nSELECT\n    1;\n```');
    fixture.append(sql);
    return {answers:rendered.map(item=>item.read()),radioNames:rendered.slice(0,2).map(item=>item.root.querySelector('input').name),
      code:sql.querySelector('pre').textContent,partial:partial.snapshot(),partialAnswer:partial.read()};
  },image);
  assert.deepEqual(result.answers,[{selected:'A'},{selected:'B'},{selected:['A','B']},{one:'A'},{slot:'B'},
    {order:['B','A']},{target:'A'},{selected:['H']},{selected:['H']}]);
  assert.notEqual(...result.radioNames);
  assert.equal(result.code,'SELECT\n    1;\n');
  assert.deepEqual(result.partial,{one:'A'});
  assert.equal(result.partialAnswer,null);
  const area=page.locator('#formats-fixture .hotspot-mark');
  await area.focus();
  await page.keyboard.press('Space');
  assert.equal(await area.getAttribute('aria-pressed'),'false');
  await page.keyboard.press('Space');
  assert.equal(await area.getAttribute('aria-pressed'),'true');
  await page.locator('#formats-fixture').evaluate(node=>node.remove());
};
