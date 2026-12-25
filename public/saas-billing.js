'use strict';
window.SaasBilling=(()=>{
  const $=id=>document.getElementById(id);
  const E=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
  const money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
  const date=v=>new Date(v).toLocaleDateString('pt-BR',{timeZone:'America/Sao_Paulo'});
  let seq=0,account=null,busy=false;
  const states={creating:'Criação em andamento',unknown:'Criação não confirmada',pending:'Checkout pendente',authorized:'Renovação autorizada',paused:'Cobrança pausada',cancelled:'Renovação cancelada'};
  function message(s){$('billing-status').textContent=s||'';$('billing-status').hidden=!s;}
  function destroy(){seq++;account=null;busy=false;$('billing').hidden=true;$('billing-plans').replaceChildren();$('billing-subscriptions').replaceChildren();message('');$('billing-mode').hidden=true;$('billing-mode').textContent='';}
  async function api(action,body,token){
    const method=body?'POST':'GET';
    const r=await fetch('/api/billing/'+action,{method,credentials:'same-origin',cache:'no-store',headers:{Accept:'application/json','X-Revisao-Account':account,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined});
    const data=await r.json();
    if(token!==seq)throw Error('Sessão alterada.');
    if(!r.ok)throw Error(data.error||'Não foi possível consultar a assinatura.');return data;
  }
  function redirect(raw){
    const u=new URL(raw);
    if(u.origin!=='https://www.mercadopago.com.br'||u.pathname!=='/subscriptions/checkout'||!u.searchParams.get('preapproval_id')||u.username||u.password||u.hash)throw Error('Destino de checkout inválido.');
    location.assign(u.href);
  }
  function button(label,handler,primary=false){
    const b=E('button',label,primary?'primary':'secondary');b.type='button';b.addEventListener('click',async()=>{
      if(busy)return;busy=true;b.disabled=true;message('');const token=seq;
      try{await handler(token);}
      catch(e){if(token===seq)message(e.message);}
      finally{if(token===seq){busy=false;b.disabled=false;}}
    });return b;
  }
  async function render(token){
    const data=await api('catalog',null,token);
    const plans=$('billing-plans'),subs=$('billing-subscriptions');plans.replaceChildren();subs.replaceChildren();
    $('billing').hidden=!data.enabled&&!data.subscriptions.length;
    if($('billing').hidden)return;
    const modeText=!data.enabled?'Novas assinaturas temporariamente indisponíveis.':data.mode==='test'?'Ambiente de teste: não use um meio de pagamento real.':'';
    $('billing-mode').textContent=modeText;$('billing-mode').hidden=!modeText;
    if(data.enabled&&!data.plans.length)plans.append(E('p','Em breve, novos planos de assinatura.'));
    for(const p of data.plans){
      const c=E('article',null,'cert billing-plan');
      c.append(E('h3',p.name),E('p',p.kind==='all_access_subscription'?'Todas as certificações ativas':p.certification),E('strong',money(p.price_cents)+' por mês','billing-price'),E('p','Renovação automática mensal. Você pode cancelar as próximas cobranças.'));
      c.append(button('Assinar com Mercado Pago',async t=>{
        if(!confirm('Contratar '+p.name+' por '+money(p.price_cents)+' por mês, com renovação automática?'))return;
        const r=await api('checkout',{plan:p.code,expected_price_cents:p.price_cents},t);
        if(r.checkout_url)redirect(r.checkout_url);
        else {await render(t);message('A assinatura está '+(states[r.status]||r.status)+'. Confira o status abaixo.');}
      },true));plans.append(c);
    }
    if(data.subscriptions.length)subs.append(E('h2','Minhas assinaturas'));
    for(const s of data.subscriptions){
      const n=E('article',null,'study-card subscription');n.append(E('h3',s.plan_name),
        E('p',s.certification||'Todas as certificações ativas','muted'),
        E('p',money(s.amount_cents)+' por mês · '+(states[s.status]||s.status)),
        E('p',s.paid_until?'Período pago até '+date(s.paid_until):'Nenhuma mensalidade confirmada.'));
      if(s.payments?.length){
        const history=E('details'),label=E('summary','Histórico de cobranças'),states={paid:'Pago',unpaid:'Não confirmado',refunded:'Reembolsado',chargeback:'Contestado'};
        history.append(label);
        for(const p of s.payments)history.append(E('p',date(p.debit_at)+' · '+money(p.amount_cents)+' · '+(states[p.status]||p.status)));
        n.append(history);
      }
      if(data.enabled&&s.mode===data.mode){
        const actions=E('div',null,'study-actions');
        actions.append(button('Atualizar pagamento',async t=>{await api('refresh',{id:s.id},t);await render(t);window.dispatchEvent(new Event('revisao-billing-updated'));}));
        if(s.status==='pending')actions.append(button('Continuar checkout',async t=>{
          const r=await api('refresh',{id:s.id},t);
          if(r.checkout_url)redirect(r.checkout_url);else await render(t);
        },true));
        if(['pending','authorized','paused'].includes(s.status))actions.append(button('Cancelar renovação',async t=>{
          if(!confirm('Cancelar cobranças futuras? Você conserva o período já pago, salvo reembolso ou contestação.'))return;
          await api('cancel',{id:s.id},t);await render(t);message('Renovação cancelada; o período pago permanece disponível.');window.dispatchEvent(new Event('revisao-billing-updated'));
        }));
        n.append(actions);
      }
      subs.append(n);
    }
  }
  async function mount(user){
    if(account!==user.public_id){destroy();account=user.public_id;}
    if(busy)return;
    const token=++seq;
    try{
      await render(token);
      if(new URLSearchParams(location.search).get('billing')==='return'){
        history.replaceState(null,'','/');
        if(token===seq&&!$('billing').hidden)message('Checkout encerrado. O acesso só será liberado após a confirmação do pagamento. Use Atualizar pagamento.');
      }
    }catch(e){if(token===seq){$('billing').hidden=false;message('Não foi possível carregar os planos.');}}
  }
  return {mount,destroy};
})();
