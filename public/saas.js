'use strict';
const $=id=>document.getElementById(id);
const show=(id,on)=>{$(id).hidden=!on;};
let generation=0,loading=false,authenticated=false,currentUser=null;
let catalogView='all', glassTabs=null, glassPending=null, refreshAfterBilling=false;
async function api(path,method='GET',account){
  const headers={Accept:'application/json'};
  if(account)headers['X-Revisao-Account']=account;
  const r=await fetch(path,{method,credentials:'same-origin',cache:'no-store',headers});
  if(!r.ok)throw Object.assign(new Error('Não foi possível completar a solicitação.'),{status:r.status});
  return r.json();
}
function message(id,text){$(id).textContent=text;show(id,Boolean(text));}
function clearAccount(){
  window.SaasStudy.destroy();
  window.SaasBilling.destroy();
  show('workspace',false);
  glassPending=null;
  glassTabs?.destroy();
  glassTabs=null;
  catalogView='all';
  $('catalog-native').querySelector('[value="all"]').checked=true;
  show('catalog-glass',false);
  show('catalog-native',true);
  show('catalog-filter',false);
  show('catalog-empty',false);
  show('certs',false);
  $('catalog-result').textContent='';
  $('certs').replaceChildren();
  $('accessible').textContent='—';
  $('total').textContent='—';
  message('dashboard-status','');
}
function signedOut(text=''){
  generation++;authenticated=false;currentUser=null;refreshAfterBilling=false;clearAccount();$('greeting').textContent='Olá!';
  show('loading',false);show('dashboard',false);show('logout',false);show('admin-link',false);show('login',true);message('login-status',text);
}
function renderCerts(data){
  const items=Array.isArray(data.certifications)?data.certifications:[];
  $('total').textContent=String(items.length);
  $('accessible').textContent=String(items.filter(c=>c.accessible===true).length);
  $('certs').replaceChildren(...items.map(c=>{
    const card=document.createElement('article');card.className='cert';
    card.dataset.accessible=String(c.accessible===true);
    const title=document.createElement('h3');title.textContent=c.code;
    const name=document.createElement('p');name.textContent=c.name;
    const status=document.createElement('span');status.className='pill'+(c.accessible===true?'':' locked');
    status.textContent=c.accessible===true?'Acesso liberado':'Acesso indisponível';
    card.append(title,name,status);
    if(c.accessible===true){const b=document.createElement('button');b.type='button';b.className='primary enter-study';b.textContent='Estudar '+c.code;
      b.addEventListener('click',()=>{if(!currentUser)return;show('dashboard',false);show('workspace',true);window.SaasStudy.mount(c,currentUser,exitStudy,()=>signedOut('Sua sessão mudou ou expirou. Entre novamente.'));});card.append(b);}
    return card;
  }));
  show('catalog-filter',true);
  applyCatalogView();
  enhanceCatalog();
}
function applyCatalogView(){
  let visible=0;
  for(const card of $('certs').children){
    const allowed=card.dataset.accessible==='true';
    card.hidden=catalogView!=='all'&&allowed!==(catalogView==='available');
    if(!card.hidden)visible++;
  }
  show('certs',visible>0);
  show('catalog-empty',visible===0);
  show('catalog-show-all',catalogView!=='all');
  const emptyText={
    all:'Nenhuma certificação disponível no momento.',
    available:'Você ainda não tem certificações liberadas.',
    unavailable:'Todas as certificações estão liberadas para você.'
  }[catalogView];
  $('catalog-empty-text').textContent=emptyText;
  $('catalog-result').textContent=visible
    ? (visible===1?'1 certificação exibida.':visible+' certificações exibidas.')
    : emptyText;
}
function selectCatalogView(value){
  catalogView=value;
  $('catalog-native').querySelector('[value="'+value+'"]').checked=true;
  glassTabs?.update(value);
  applyCatalogView();
}
function enhanceCatalog(){
  if(glassPending)return;
  const pending=import('/saas-glass.js').then(async kit=>{
    if(glassPending!==pending||!kit.hasGlass())return;
    await kit.loadStyles();
    if(glassPending!==pending)return;
    const native=$('catalog-native');
    const moveFocus=native.contains(document.activeElement);
    const options=Array.from(native.querySelectorAll('input'),input=>({
      value:input.value,label:input.nextElementSibling.textContent
    }));
    glassTabs=kit.mountCatalog($('catalog-glass'),native.querySelector('legend').textContent,options,catalogView,selectCatalogView);
    show('catalog-glass',true);
    show('catalog-native',false);
    if(moveFocus)glassTabs.focus();
  }).catch(()=>{/* O filtro HTML continua disponível. */});
  glassPending=pending;
}
$('catalog-native').addEventListener('change',event=>selectCatalogView(event.target.value));
$('catalog-show-all').addEventListener('click',()=>{
  selectCatalogView('all');
  if(glassTabs)glassTabs.focus();
  else $('catalog-native').querySelector(':checked').focus();
});
function exitStudy(reason=''){
  window.SaasStudy.destroy();show('workspace',false);if(authenticated){show('dashboard',true);message('dashboard-status',reason);void refresh();}
}
async function refresh(){
  if(loading)return;loading=true;
  const g=++generation;
  try{
    const {user}=await api('/api/auth/me');
    if(g!==generation)return;
    if(currentUser&&currentUser.public_id!==user.public_id)clearAccount();
    currentUser=user;authenticated=true;show('loading',false);show('login',false);show('dashboard',!window.SaasStudy.current);show('logout',true);show('admin-link',user.admin_available===true);
    $('greeting').textContent='Olá, '+(user.display_name||'estudante')+'!';
    const data=await api('/api/access','GET',user.public_id);
    if(g!==generation)return;
    renderCerts(data);
    void window.SaasBilling.mount(user);
    if(window.SaasStudy.current&&!data.certifications.some(c=>c.code===window.SaasStudy.current.exam&&c.accessible===true)){
      window.SaasStudy.destroy();show('workspace',false);show('dashboard',true);message('dashboard-status','Seu acesso à certificação foi encerrado.');
    }else message('dashboard-status','');
  }catch(e){
    if(g!==generation)return;
    if(e.status===401)signedOut(authenticated?'Sua sessão terminou. Entre novamente.':loginFeedback);
    else if(authenticated)message('dashboard-status','Não foi possível atualizar seus acessos. Tente novamente.');
    else signedOut('Não foi possível verificar a sessão. Tente novamente.');
  }finally{
    loading=false;
    if(refreshAfterBilling&&authenticated){
      refreshAfterBilling=false;
      void refresh();
    }
  }
}
const loginResult=new URLSearchParams(location.search).get('login');
const feedback={cancelled:'Login cancelado. Você pode tentar novamente.',invalid:'A solicitação expirou ou é inválida. Inicie o login novamente.',account:'Não foi possível acessar esta conta. Procure o suporte.',failed:'A autenticação não foi concluída. Tente novamente.'};
const loginFeedback=feedback[loginResult]||'';
if(loginResult)history.replaceState(null,'','/');
$('google').addEventListener('click',async()=>{
  $('google').disabled=true;message('login-status','Redirecionando para o Google…');
  try{
    const data=await api('/api/auth/google/start','POST');
    const target=new URL(data.url);
    if(target.origin!=='https://accounts.google.com'||target.pathname!=='/o/oauth2/v2/auth')throw Error('Destino inválido');
    location.assign(target.href);
  }catch(e){message('login-status',e.status===429?'Muitas tentativas. Aguarde um minuto.':'Não foi possível iniciar o login. Tente novamente.');$('google').disabled=false;}
});
$('logout').addEventListener('click',async()=>{
  $('logout').disabled=true;generation++;
  try{await api('/api/auth/logout','POST');signedOut('Você saiu da sua conta.');}
  catch{if(window.SaasStudy.current)exitStudy('Não foi possível sair. Tente novamente.');else message('dashboard-status','Não foi possível sair. Tente novamente.');}
  finally{$('logout').disabled=false;}
});
$('refresh').addEventListener('click',refresh);
window.addEventListener('pagehide',()=>{if(window.SaasStudy.current){window.SaasStudy.destroy();show('workspace',false);show('dashboard',true);}});
window.addEventListener('pageshow',e=>{if(e.persisted)refresh();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&authenticated)refresh();});
refresh();
window.addEventListener('revisao-billing-updated',()=>{
  if(!authenticated)return;
  if(loading)refreshAfterBilling=true;
  else void refresh();
});
