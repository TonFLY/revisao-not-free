'use strict';
(()=>{
 const $=id=>document.getElementById(id),E=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=String(text);if(cls)n.className=cls;return n;};
 const titles={overview:['Visão geral','Acompanhe o estado do catálogo e da operação comercial.'],users:['Alunos e acessos','Controle contas, concessões manuais e períodos de acesso.'],certifications:['Certificações','Organize o catálogo comercial e sua disponibilidade.'],materials:['Materiais e labs','Crie rascunhos individuais ou compartilhados e revise os direitos antes de publicar.'],questions:['Questões e revisão','Revise questões textuais existentes antes da publicação comercial.'],plans:['Planos e preços','Cadastre novas versões de planos mensais e controle a oferta.'],subscriptions:['Assinaturas','Consulte contratos e cobranças confirmadas pelo Mercado Pago.'],audit:['Auditoria','Histórico de alterações administrativas, sem edição ou exclusão.']};
 const statuses={active:'Ativo',suspended:'Suspenso',deleted:'Excluído',hidden:'Oculto',retired:'Retirado',draft:'Rascunho',review:'Em revisão',published:'Publicado',unreviewed:'Não revisado',authorized:'Autorizado',restricted:'Restrito',rejected:'Rejeitado',creating:'Criando',unknown:'Não confirmado',pending:'Pendente',paused:'Pausado',cancelled:'Cancelado',paid:'Pago',unpaid:'Não confirmado',refunded:'Reembolsado',chargeback:'Contestado',test:'Teste',live:'Produção'};
 const fmtDate=v=>v?new Date(v).toLocaleString('pt-BR',{dateStyle:'short',timeStyle:'short'}):'—',money=v=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(v||0)/100);
 const pill=v=>E('span',statuses[v]||v||'—','pill '+(['active','published','authorized','paid'].includes(v)?'good':['draft','review','pending','creating','paused','unknown','unreviewed','test'].includes(v)?'warn':['suspended','restricted','rejected','chargeback','refunded'].includes(v)?'bad':''));
 let account=null,section='overview',offset=0,search='',serial=0,detailSerial=0,busy=false,searching=false;
 function feedback(msg='',bad=false){$('feedback').textContent=msg;$('feedback').className='feedback'+(bad?' error':'');$('feedback').hidden=!msg;}
 function revokeUI(text){serial++;detailSerial++;account=null;$('app').hidden=true;$('content').replaceChildren();$('detail').replaceChildren();$('loading').hidden=false;$('loading').replaceChildren(E('p',text),Object.assign(E('a','Voltar ao login'),{href:'/'}));}
 async function rpc(action,data={},file=false){
  if(!account)throw Error('Sessão indisponível.');
  const r=await fetch('/api/admin',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json','X-Revisao-Account':account.public_id,Accept:file?'application/pdf':'application/json'},body:JSON.stringify({action,data})});
  if(r.status===401){revokeUI('Sua sessão expirou.');throw Error('Sessão expirada.');}
  if(!r.ok){let b={};try{b=await r.json();}catch{}throw Error(b.error||'Não foi possível concluir a operação.');}
  return file?r.blob():(await r.json()).data;
 }
 function action(text,fn,kind='secondary'){
  const b=E('button',text,kind);b.type='button';b.addEventListener('click',async()=>{if(busy||b.disabled)return;b.disabled=true;try{await fn();}catch(e){feedback(e.message,true);}finally{b.disabled=false;}});return b;
 }
 function closeDetail(){detailSerial++;const n=$('detail');n.replaceChildren();n.hidden=true;}
 function detail(title,reference=''){
  detailSerial++;
  const n=$('detail');n.replaceChildren();n.hidden=false;
  const h=E('div',null,'detail-head'),heading=E('div');
  const name=E('h2',title);name.id='detail-title';heading.append(name);
  if(reference)heading.append(E('p',reference,'detail-reference'));
  n.setAttribute('aria-labelledby',name.id);
  const opener=n.contains(document.activeElement)?null:document.activeElement;
  h.append(heading,action('Fechar',()=>{closeDetail();(opener?.isConnected?opener:$('nav').querySelector('[aria-current=page]'))?.focus();}));
  n.append(h);n.focus();n.scrollIntoView({block:'nearest'});return n;
 }
 function info(rows){const n=E('div',null,'details-data');for(const [label,value] of rows){const cell=E('div');cell.append(E('span',label),E('strong',value??'—'));n.append(cell);}return n;}
 function field(label,value='',opts={}){
  const l=E('label',null,'field'+(opts.wide?' wide':''));l.append(E('span',label));
  let input;
  if(opts.options){input=E('select');for(const [val,label] of opts.options){const o=E('option',label);o.value=val;input.append(o);}input.value=value;}
  else if(opts.textarea){input=E('textarea');input.value=value??'';input.rows=opts.rows||4;}
  else{input=E('input');input.type=opts.type||'text';if(input.type!=='file')input.value=value??'';}
  if(opts.required)input.required=true;if(opts.max)input.maxLength=opts.max;if(opts.min!=null)input.min=opts.min;if(opts.maxValue!=null)input.max=opts.maxValue;if(opts.step)input.step=opts.step;if(opts.placeholder)input.placeholder=opts.placeholder;if(opts.accept)input.accept=opts.accept;if(opts.readonly)input.readOnly=true;
  l.append(input);return {l,input,get:()=>input.value.trim()};
 }
 function reason(){return field('Motivo da alteração','',{required:true,max:500,wide:true,placeholder:'Descreva o motivo sem incluir segredos ou dados sensíveis'});}
 function check(label){const l=E('label',null,'field wide check'),input=E('input');input.type='checkbox';input.required=true;l.append(input,E('span',label));return {l,input};}
 function form(parent,fields,label,run,kind='primary'){
  const f=E('form',null,'form-grid');fields.forEach(x=>f.append(x.l||x));const a=E('div',null,'actions'),submit=E('button',label,kind);submit.type='submit';a.append(submit);f.append(a);
  const error=E('p',null,'feedback error form-error');error.tabIndex=-1;error.hidden=true;error.setAttribute('role','alert');
  f.setAttribute('aria-labelledby','detail-title');
  f.prepend(error);
  f.addEventListener('submit',async e=>{
   e.preventDefault();if(busy)return;
   busy=true;submit.disabled=true;error.hidden=true;feedback();
   submit.textContent='Aguarde…';f.setAttribute('aria-busy','true');
   try{await run();}
   catch(err){error.textContent=err.message;error.hidden=false;error.focus();}
   finally{busy=false;submit.disabled=false;submit.textContent=label;f.removeAttribute('aria-busy');}
  });
  parent.append(f);return f;
 }
 async function mutate(a,d,reopen){
  await rpc(a,d);await load(false);feedback('Alteração registrada com sucesso.');if(reopen)await reopen();
 }
 function table(cols,items,rows,host=$('content')){
  if(!items.length){host.append(E('div','Nenhum registro encontrado.','empty'));return;}
  const wrap=E('div',null,'table-wrap'),t=E('table'),head=E('thead'),tr=E('tr');
  wrap.tabIndex=0;wrap.setAttribute('role','region');wrap.setAttribute('aria-label','Tabela de '+titles[section][0].toLowerCase());
  cols.forEach(c=>{const th=E('th',c||'Ações');th.scope='col';tr.append(th);});head.append(tr);t.append(head);
  const body=E('tbody');t.setAttribute('role','table');head.setAttribute('role','rowgroup');body.setAttribute('role','rowgroup');tr.setAttribute('role','row');
  for(const th of tr.cells)th.setAttribute('role','columnheader');
  for(const item of items){
   const line=E('tr');line.setAttribute('role','row');
   for(const [i,val] of rows(item).entries()){
    const td=E('td');td.setAttribute('role','cell');
    const label=E('span',cols[i]||'Ações','mobile-cell-label');label.setAttribute('aria-hidden','true');
    const value=E('div',null,'table-value');
    if(val instanceof Node)value.append(val);else value.textContent=val==null?'—':String(val);
    td.append(label,value);line.append(td);
   }
   body.append(line);
  }
  t.append(body);wrap.append(t);host.append(wrap);
 }
 function nav(sectionName){section=sectionName;offset=0;search='';$('search').value='';for(const el of $('nav').querySelectorAll('button')){if(el.dataset.section===section)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');}void load();}
 function overview(d){
  const grid=E('div',null,'metrics');for(const [name,value,small] of [
   ['Alunos ativos',d.active_students,'Total de alunos: '+d.students],['Certificações ativas',d.active_certifications,'Catálogo disponível'],['Materiais publicados',d.published_materials,'Com direitos autorizados'],
   ['Questões aguardando revisão',d.questions_pending,'Casos pendentes: '+d.cases_pending],['Assinaturas autorizadas',d.subscriptions_authorized,'Pendentes: '+d.subscriptions_pending],['Cobranças pagas • 30 dias',money(d.paid_30d_live_cents),'Produção · valor bruto confirmado'],
   ['Cobranças de teste • 30 dias',money(d.paid_30d_test_cents),'Não constituem receita real']
  ]){const n=E('article',null,'metric');n.append(E('span',name),E('strong',value),E('small',small));grid.append(n);}$('content').append(grid);
  const n=E('section',null,'panel');n.append(E('h2','Operações frequentes'));const a=E('div',null,'quick-actions');a.append(action('Gerir acessos',()=>nav('users'), 'primary'),action('Publicar materiais',()=>nav('materials')),action('Cadastrar planos',()=>nav('plans')),action('Consultar cobranças',()=>nav('subscriptions')));n.append(a);$('content').append(n);
 }
 async function userDetail(id){
  const generation=++detailSerial,d=await rpc('user',{id});if(generation!==detailSerial||!account)return;const n=detail(d.display_name,d.email||d.public_id);n.append(info([['E-mail',d.email],['ID público',d.public_id],['Situação',statuses[d.status]||d.status],['Perfil',d.privileged?'Conta protegida':'Aluno']]));
  if(!d.privileged&&['active','suspended'].includes(d.status)){
   const r=reason();n.append(E('h3',d.status==='active'?'Suspender conta':'Reativar conta'));
   if(d.status==='active')n.append(E('p','A suspensão encerra sessões e bloqueia o estudo. Não cancela a renovação de uma assinatura.'));
   form(n,[r],d.status==='active'?'Suspender aluno':'Reativar aluno',async()=>{if(!confirm((d.status==='active'?'Suspender ':'Reativar ')+d.display_name+' ('+(d.email||d.public_id)+')?'))return;await mutate('user-status',{user_id:id,status:d.status==='active'?'suspended':'active',expected_status:d.status,reason:r.get()},()=>userDetail(id));},d.status==='active'?'danger':'primary');
  }
  n.append(E('h3','Acessos concedidos'));
  table(['Certificação','Origem','Início','Fim','Estado',''],d.grants,g=>[g.certification||'Todas',g.source,fmtDate(g.starts_at),g.ends_at?fmtDate(g.ends_at):'Sem prazo',g.revoked_at?pill('retired'):g.valid_period?pill('active'):E('span','Fora do período','pill'),!d.privileged&&g.revocable?action('Revogar manual',async()=>{
    const scopeLabel=g.certification||'todas as certificações';
    const why=prompt('Motivo para revogar o acesso de '+d.display_name+' a '+scopeLabel+'?');
    if(why===null)return;
    if(why.trim().length<3){feedback('Informe um motivo com pelo menos 3 caracteres.',true);return;}
    if(!confirm('Revogar o acesso manual de '+d.display_name+' a '+scopeLabel+'?'))return;
    await mutate('revoke',{user_id:id,grant_id:g.id,reason:why.trim()},()=>userDetail(id));
  },'danger'):'—'],n);
  if(!d.privileged&&d.status==='active'){
    n.append(E('h3','Conceder acesso manual'));
    const scope=field('Escopo','certification',{options:[['certification','Uma certificação'],['global','Todas as certificações']]}),cert=field('Código da certificação','',{placeholder:'DP-300',max:32}),days=field('Duração (dias)','30',{type:'number',min:1,maxValue:365,required:true}),r=reason();
    const sync=()=>{cert.l.hidden=scope.get()==='global';cert.input.required=scope.get()==='certification';};scope.input.addEventListener('change',sync);sync();
    form(n,[scope,cert,days,r],'Conceder acesso',async()=>{
      const code=scope.get()==='global'?null:cert.get().toUpperCase();
      if(!confirm('Conceder a '+d.display_name+' acesso a '+(code||'todas as certificações')+' por '+days.get()+' dias?'))return;
      await mutate('grant',{user_id:id,scope:scope.get(),certification:code,days:Number(days.get()),reason:r.get()},()=>userDetail(id));
    });
  }
 }
 function certForm(item){
  const n=detail(item?'Editar '+item.code:'Nova certificação'),code=field('Código',item?.code||'',{max:32,required:true,readonly:!!item}),name=field('Nome',item?.name||'',{max:180,required:true}),status=field('Disponibilidade',item?.status||'hidden',{options:[['hidden','Oculta'],['active','Ativa'],['retired','Retirada']]}),r=reason();
  n.append(E('p','Ocultar ou retirar uma certificação impede acesso; contratos individuais vigentes bloqueiam essa operação.'));
  form(n,[code,name,status,r],'Salvar certificação',()=>mutate('cert-save',{code:code.get().toUpperCase(),name:name.get(),status:status.get(),expected_status:item?.status||null,expected_name:item?.name||null,reason:r.get()}));
 }
 async function download(id){const blob=await rpc('material-file',{id},true),url=URL.createObjectURL(blob),a=E('a');a.href=url;a.download='material.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 function asBase64(file){return new Promise((resolve,reject)=>{if(file.size>3*1024*1024)return reject(Error('PDF de até 3 MB.'));const r=new FileReader();r.onload=()=>resolve(String(r.result).split(',')[1]);r.onerror=()=>reject(Error('Não foi possível ler o PDF.'));r.readAsDataURL(file);});}
 function materialForm(d=null){
  const n=detail(d?'Material: '+d.title:'Novo material');
  if(d)n.append(info([['Certificação',d.certification],['Situação',statuses[d.status]],['Direitos',statuses[d.license_status]],['Atribuído ao aluno',d.assigned_user||'Compartilhado']]));
  if(d?.body_text)n.append(E('pre',d.body_text));if(d?.has_file)n.append(action('Baixar PDF para revisão',()=>download(d.id)));
  if(!d||d.status==='draft'){
   n.append(E('h3','Dados do rascunho'));
   const title=field('Título',d?.title||'',{required:true,max:200}),cert=field('Código da certificação',d?.certification||'',{required:true,max:32}),kind=field('Tipo',d?.kind||'guide',{options:[['guide','Guia'],['reference','Referência'],['lesson','Aula'],['lab','Laboratório']]}),assigned=field('ID público do aluno (vazio = compartilhado)',d?.assigned_user||'',{max:36}),summary=field('Resumo',d?.summary||'',{textarea:true,max:2000,wide:true}),type=field('Formato',d?.has_file?'pdf':'text',{options:[['text','Texto'],['pdf','Arquivo PDF']]}),body=field('Conteúdo',d?.body_text||'',{textarea:true,rows:7,max:200000,wide:true}),file=field('PDF (até 3 MB)','',{type:'file',accept:'.pdf,application/pdf',wide:true}),r=reason();
   const sync=()=>{body.l.hidden=type.get()!=='text';body.input.required=type.get()==='text';file.l.hidden=type.get()!=='pdf';file.input.required=type.get()==='pdf'&&!d?.has_file;};type.input.addEventListener('change',sync);sync();
   form(n,[title,cert,kind,assigned,summary,type,body,file,r],'Salvar rascunho',async()=>{
    const data={id:d?.id||null,revision:d?.revision||null,title:title.get(),certification:cert.get().toUpperCase(),kind:kind.get(),assigned_user:assigned.get()||null,summary:summary.get(),reason:r.get()};
    if(type.get()==='text')data.body_text=body.input.value;else if(file.input.files[0])data.file_base64=await asBase64(file.input.files[0]);
    const saved=await rpc('mat-save',data);await load(false);feedback('Rascunho salvo. Revise direitos antes de publicar.');await openMaterial(saved.id);
   });
  }
  if(d&&d.status==='draft'){
   n.append(E('hr'),E('h3','Publicar material'));
   const proof=field('Evidência de autorização (autoria própria, licença ou permissão)',d.license_note||'',{required:true,max:1000,textarea:true,wide:true}),attest=check('Revisei o conteúdo e confirmo que há autorização para distribuição comercial.'),r=reason();
   form(n,[proof,attest,r],'Publicar material',()=>mutate('mat-publish',{id:d.id,revision:d.revision,license_note:proof.get(),attested:attest.input.checked,reason:r.get()},()=>openMaterial(d.id)));
  }
  if(d&&d.status!=='retired'){const r=reason();n.append(E('hr'),E('h3','Retirar material'));form(n,[r],'Retirar do catálogo',async()=>{if(!confirm('Retirar “'+d.title+'” de '+d.certification+'? O progresso permanece armazenado.'))return;await mutate('mat-retire',{id:d.id,revision:d.revision,reason:r.get()},()=>openMaterial(d.id));},'danger');}
 }
 async function openMaterial(id){const g=++detailSerial,d=await rpc('material',{id});if(g===detailSerial&&account)materialForm(d);}
 function planForm(){
  const n=detail('Novo plano mensal');n.append(E('p','Um plano novo começa inativo. O preço dos contratos já existentes nunca é alterado.'));
  const code=field('Código da versão','',{required:true,max:80,placeholder:'dp300-mensal-v1'}),name=field('Nome comercial','',{required:true,max:120}),scope=field('Escopo','certification',{options:[['certification','Uma certificação'],['global','Todas as certificações']]}),cert=field('Código da certificação','',{max:32,placeholder:'DP-300'}),price=field('Preço mensal (R$)','',{required:true,type:'number',min:.01,step:'.01',maxValue:100000}),r=reason();
  const sync=()=>{cert.l.hidden=scope.get()==='global';cert.input.required=scope.get()==='certification';};scope.input.addEventListener('change',sync);sync();
  form(n,[code,name,scope,cert,price,r],'Criar plano inativo',()=>{const v=price.get();if(!/^\d+(?:\.\d{1,2})?$/.test(v))throw Error('Informe preço com até duas casas decimais.');const [a,b='']=v.split('.');return mutate('plan-create',{code:code.get().toLowerCase(),name:name.get(),scope:scope.get(),certification:scope.get()==='global'?null:cert.get().toUpperCase(),price_cents:Number(a)*100+Number(b.padEnd(2,'0')),reason:r.get()});});
 }
 function planStatus(p){
  const n=detail(p.name);n.append(info([['Código',p.code],['Escopo',p.certification||'Global'],['Preço mensal',money(p.price_cents)],['Contratos não cancelados',p.recurring_contracts]]));
  n.append(E('p','Desativar impede novas vendas, mas não cancela nem modifica contratos existentes.'));
  if(!p.recurring_monthly){n.append(E('p','Plano legado: somente leitura.'));return;}
  const r=reason();form(n,[r],p.is_active?'Desativar oferta':'Ativar oferta',async()=>{if(!confirm('Confirma '+(p.is_active?'desativação':'ativação')+' do plano '+p.code+'?'))return;await mutate('plan-status',{code:p.code,active:!p.is_active,expected_active:p.is_active,reason:r.get()});});
 }
 async function subscriptionDetail(id){
  const generation=++detailSerial,d=await rpc('subscription',{id});if(generation!==detailSerial||!account)return;const n=detail(d.plan_name);
  n.append(info([['Aluno',d.student],['ID público do aluno',d.user_id],['Contrato',d.id],['Certificação',d.certification||'Global'],['Situação',statuses[d.status]||d.status],['Ambiente',statuses[d.mode]||d.mode],['Valor mensal',money(d.amount_cents)],['Última reconciliação',fmtDate(d.last_checked_at)]]));
  n.append(E('h3','Cobranças recentes'),E('p','O status vem exclusivamente do Mercado Pago. O painel não altera pagamentos, reembolsos ou a renovação.'));
  table(['Vencimento','Aprovação','Valor','Situação'],d.payments,p=>[fmtDate(p.debit_at),fmtDate(p.approved_at),money(p.amount_cents),pill(p.status)],n);
 }
 async function questionDetail(id){
  const generation=++detailSerial,d=await rpc('question',{id});if(generation!==detailSerial||!account)return;const n=detail('Revisão da questão',[d.certifications,'Versão '+d.version_id].filter(Boolean).join(' · '));
  n.append(info([['Certificações',d.certifications],['Tipo',d.question_type],['Versão',d.version_id],['Estado',statuses[d.status]],['Direitos',statuses[d.license_status]],['Anexos',d.asset_count]]));
  n.append(E('h3','Enunciado'),E('pre',d.stem),E('h3','Alternativas'));
  for(const o of d.options)n.append(E('p',o.option_key+' · '+o.body+(o.why_wrong?' — '+o.why_wrong:'')));
  n.append(E('h3','Gabarito'),E('pre',JSON.stringify(d.answer_key,null,2)),E('h3','Explicação'),E('pre',d.explanation||'—'),E('h3','Origem declarada'),E('p',[d.source_name,d.source_url].filter(Boolean).join(' · ')||'Não informada'));
  if(d.interaction){const x=E('details');x.append(E('summary','Estrutura de interação para revisão'),E('pre',JSON.stringify(d.interaction,null,2)));n.append(x);}
  const eligible=['draft','review'].includes(d.status)&&['single_choice','multi_select'].includes(d.question_type)&&!d.asset_count&&!d.case_linked;
  if(eligible){
   const proof=field('Evidência de autorização comercial','',{required:true,max:1000,textarea:true,wide:true}),attest=check('Revisei o enunciado, alternativas, gabarito e direitos de distribuição comercial.'),r=reason();
   form(n,[proof,attest,r],'Autorizar e publicar',()=>{
    if(!confirm('Publicar a versão '+d.version_id+' da questão para '+d.certifications+'?'))return;
    return mutate('question-review',{id,version_id:d.version_id,expected_status:d.status,expected_license:d.license_status,decision:'publish',license_note:proof.get(),attested:attest.input.checked,reason:r.get()},()=>questionDetail(id));
   });
  }else n.append(E('p','A publicação por este painel está disponível apenas para questões textuais de escolha única ou múltipla, sem anexos ou caso vinculado.'));
  const decision=field('Decisão editorial','restrict',{options:[['restrict','Restringir / enviar à revisão'],['retire','Retirar do catálogo']]}),r=reason();
  form(n,[decision,r],'Registrar decisão',()=>{
   const verb=decision.get()==='retire'?'Retirar do catálogo':'Restringir';
   if(!confirm(verb+' a questão, versão '+d.version_id+', para '+d.certifications+'?'))return;
   return mutate('question-review',{id,version_id:d.version_id,expected_status:d.status,expected_license:d.license_status,decision:decision.get(),reason:r.get()},()=>questionDetail(id));
  },'danger');
 }
 function renderList(items){
  const c=$('content');switch(section){
  case'users':table(['Aluno','E-mail','Situação','Perfil',''],items,u=>[u.display_name,u.email,pill(u.status),u.privileged?'Protegido':'Aluno',action('Detalhes',()=>userDetail(u.public_id))]);break;
  case'certifications':table(['Código','Nome','Situação','Questões','Materiais',''],items,x=>[x.code,x.name,pill(x.status),x.questions,x.materials,action('Editar',()=>certForm(x))]);break;
  case'materials':table(['Título','Certificação','Escopo','Situação','Direitos',''],items,x=>[x.title,x.certification,x.assigned_user?'Individual':'Compartilhado',pill(x.status),pill(x.license_status),action('Abrir',()=>openMaterial(x.id))]);break;
  case'questions':table(['Questão','Certificações','Tipo','Estado','Direitos',''],items,x=>[x.stem,x.certifications,x.question_type,pill(x.status),pill(x.license_status),action('Revisar',()=>questionDetail(x.public_id))]);break;
  case'plans':table(['Plano','Certificação','Mensalidade','Oferta','Contratos',''],items,x=>[x.name,x.certification||'Global',money(x.price_cents),x.recurring_monthly?pill(x.is_active?'active':'hidden'):'Legado',x.recurring_contracts,action('Detalhes',()=>planStatus(x))]);break;
  case'subscriptions':table(['Aluno','Plano','Mensalidade','Estado','Ambiente',''],items,x=>[x.student,x.plan_name,money(x.amount_cents),pill(x.status),pill(x.mode),action('Detalhes',()=>subscriptionDetail(x.id))]);break;
  case'audit':table(['Data','Ação','Registro','Motivo',''],items,x=>[fmtDate(x.created_at),x.action,x.target_type,x.reason,action('Detalhes',()=>{const n=detail('Registro de auditoria');n.append(info([['ID',x.id],['Administrador',x.actor],['Entidade',x.target_id],['Data',fmtDate(x.created_at)]]),E('p',x.reason),E('pre',JSON.stringify(x.detail,null,2)));})]);break;
  }
 }
 let searchEnhanced=false;
 async function enhanceSearch(){
  const kit=await import('/saas-glass.js');
  if(!account||!kit.hasGlass())return;
  await kit.loadStyles();
  if(!account)return;
  const native=$('search-native'),host=$('search-glass');
  const moveFocus=document.activeElement===native;
  const button=kit.mountSearch(host,native.textContent);
  native.remove();
  host.hidden=false;
  if(moveFocus)button.focus();
 }
 async function load(clear=true){
  const g=++serial,s=section;closeDetail();if(clear)feedback();
  $('section-title').textContent=titles[s][0];$('section-description').textContent=titles[s][1];$('header-actions').replaceChildren();$('search-form').hidden=s==='overview';$('pagination').hidden=true;
  $('content').setAttribute('aria-busy','true');
  if(s!=='overview'&&!searchEnhanced){
   searchEnhanced=true;
   void enhanceSearch().catch(()=>{/* O botão HTML continua disponível. */});
  }
  const create={certifications:['Nova certificação',()=>certForm(null)],materials:['Novo material',()=>materialForm()],plans:['Novo plano',()=>planForm()]};
  if(create[s])$('header-actions').append(action(create[s][0],create[s][1],'primary'));
  $('content').replaceChildren(E('div','Carregando…','empty'));
  try{const d=await rpc(s,s==='overview'?{}:{search,offset});if(g!==serial||s!==section)return;$('content').replaceChildren();
   if(s==='overview')overview(d);else{renderList(d);$('pagination').hidden=false;$('previous').disabled=offset===0;$('next').disabled=d.length<25;$('page-number').textContent='Página '+(offset/25+1);}
  }catch(e){if(g===serial){$('content').replaceChildren();feedback(e.message,true);}}
  finally{if(g===serial)$('content').removeAttribute('aria-busy');}
 }
 $('nav').addEventListener('click',e=>{const b=e.target.closest('button[data-section]');if(b&&!busy)nav(b.dataset.section);});
 $('search-form').addEventListener('submit',async e=>{
  e.preventDefault();if(busy||searching)return;
  searching=true;search=$('search').value.trim();offset=0;
  try{await load();}finally{searching=false;}
 });
 $('previous').addEventListener('click',()=>{if(!busy&&offset){offset-=25;void load();}});$('next').addEventListener('click',()=>{if(!busy){offset+=25;void load();}});
 $('logout-admin').addEventListener('click',async()=>{try{const r=await fetch('/api/auth/logout',{method:'POST',credentials:'same-origin',headers:{'X-Revisao-Account':account.public_id}});if(!r.ok)throw Error('Não foi possível sair.');revokeUI('Você saiu da conta.');location.replace('/');}catch(e){feedback(e.message,true);}});
 async function verify(initial=false){
  try{const r=await fetch('/api/auth/me',{credentials:'same-origin',cache:'no-store'});if(!r.ok)throw Error('Sessão inválida.');const {user}=await r.json();
   if(!user.admin_available||!user.roles.includes('admin')||(account&&account.public_id!==user.public_id))throw Error('Acesso administrativo encerrado.');
   account=user;if(initial){$('account-name').textContent=user.display_name;$('loading').hidden=true;$('app').hidden=false;await load();}
  }catch(e){revokeUI(e.message);}
 }
 window.addEventListener('pagehide',()=>{serial++;account=null;$('app').hidden=true;$('content').replaceChildren();closeDetail();});window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
 document.addEventListener('visibilitychange',()=>{if(!document.hidden&&account)void verify();});
 void verify(true);
})();
