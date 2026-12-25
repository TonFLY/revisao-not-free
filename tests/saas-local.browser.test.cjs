'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');

const base = process.env.SAAS_LOCAL_TEST_URL;
const noteText = 'Homologação local: valide a chave de negócio do lote.';
const digest = page => page.request.get(base + '/api/auth/me').then(r => r.json());
const button = (page, name) => page.getByRole('button', { name, exact: true });
const goto = (page, path) => page.goto(base + path);
const login = async (page, label) => {
  await goto(page, '/perfis');
  const reply = page.waitForResponse(r=>r.url()===base+'/perfis'&&r.request().method()==='POST');
  await button(page, 'Entrar como ' + label).click();
  const response=await reply;
  assert.ok(response.ok()||response.status()===403, 'Login HTTP '+response.status());
  if(response.ok()) await page.waitForURL(base+(label==='administrador'?'/admin':'/'));
};
const enter = async (page, exam='DP-700') => {
  await button(page, 'Estudar ' + exam).click();
  await page.locator('#workspace').waitFor({ state:'visible' });
};
function originHeaders(extra={}) {
  return { Origin: base, ...extra };
}
async function fit(page, width) {
  await page.setViewportSize({ width, height: 880 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
}

test('Homologação local no Chromium com sessões e banco reais', { skip: !base }, async () => {
  assert.equal(new URL(base).hostname, '127.0.0.1');
  const { chromium } = require(process.env.SAAS_BROWSER_MODULE || 'playwright');
  const browser = await chromium.launch({ executablePath: process.env.SAAS_BROWSER_EXECUTABLE, headless: true });
  const student = await browser.newPage({ viewport: { width:1440,height:900 } });
  const global = await browser.newPage();
  const denied = await browser.newPage();
  const admin = await browser.newPage();
  for (const page of [student, global, denied, admin]) page.setDefaultTimeout(15000);
  const externals = [];
  const pageErrors = [];
  const consoleErrors = [];
  for (const page of [student, global, denied, admin]) {
    page.on('pageerror', error => pageErrors.push(error.message));
    page.on('console', entry => {
      const text=entry.text();
      const expectedConflict=/409/.test(text)&&new URL(entry.location().url||base).pathname==='/api/notes';
      if(entry.type()==='error'&&!expectedConflict&&!/Failed to load resource.*(?:401|403|404|503)/.test(text))consoleErrors.push(text);
    });
    await page.route('**/*', route => {
      if (new URL(route.request().url()).origin === base) return route.continue();
      externals.push(new URL(route.request().url()).origin);
      return route.abort();
    });
  }

  try {
    const { createServer } = require('../server');
    const normal = createServer();
    normal.listen(0, '127.0.0.1');
    await once(normal, 'listening');
    try {
      const normalOrigin = 'http://127.0.0.1:' + normal.address().port;
      assert.equal((await fetch(normalOrigin + '/perfis')).status, 404);
      assert.equal((await fetch(normalOrigin + '/_local/stop')).status, 404);
    } finally { await new Promise(done => normal.close(done)); }

    // Test the actual profile selector, trusted origin and private cookie.
    await goto(student, '/');
    await student.getByRole('link', { name:'Escolher perfil de demonstração' }).waitFor();
    assert.equal((await student.request.get(base + '/admin', { maxRedirects:0 })).status(), 303);
    assert.equal((await student.request.post(base + '/perfis', { form:{ perfil:'admin' }, headers:{ Origin:'http://bad.example' } })).status(), 403);
    assert.equal((await student.request.post(base + '/perfis', { form:{ perfil:'custom' }, headers:originHeaders() })).status(), 400);
    await login(student, 'aluno DP-700');
    await button(student, 'Estudar DP-700').waitFor();
    const cookie = (await student.context().cookies()).find(c => c.name==='revisao_dev_sid');
    assert.ok(cookie.httpOnly && cookie.sameSite==='Lax');
    const { user } = await digest(student);
    assert.deepEqual(user.roles, ['student']);
    assert.equal((await student.request.get(base + '/admin')).status(),403);
    assert.equal((await student.request.post(base + '/api/admin', {
      headers:originHeaders({ 'X-Revisao-Account':user.public_id }),data:{ action:'overview',data:{} }
    })).status(),403);
    assert.equal((await student.request.get(base + '/api/questions?exam=DP-600')).status(),403);

    if(process.env.SAAS_LOCAL_CHECK==='persist') {
      await enter(student);
      await button(student, 'Anotações').click();
      assert.equal(await student.getByLabel('Anotações pessoais').inputValue(), noteText);
      await button(student, 'Simulados').click();
      await button(student, 'Revisar resultado').first().waitFor();
      await button(student, 'Materiais e labs').click();
      await student.getByText('Laboratório · Compartilhado · Concluído').waitFor();
      await login(denied, 'aluno sem acesso');
      await denied.getByText('Olá, Aluno sem acesso!').waitFor();
      assert.equal((await denied.request.get(base + '/api/questions?exam=DP-700')).status(),403);
      console.log('Persistência após restart: nota, simulado, laboratório e revogação.');
      return;
    }

    for(const width of [360,390,683,768,1366,1440])await fit(student,width);
    await fit(student,390);
    await student.getByRole('radio',{name:'Liberadas',exact:true}).click();
    assert.equal(await student.locator('#certs article:visible').count(), 1);
    await student.getByRole('radio',{name:'Indisponíveis',exact:true}).click();
    assert.equal(await student.locator('#certs article:visible .enter-study').count(), 0);
    await student.getByRole('radio',{name:'Todas',exact:true}).click();
    const catalog = await student.request.get(base + '/api/billing/catalog');
    const billing = await catalog.json();
    assert.equal(billing.enabled,false);
    assert.deepEqual(billing.subscriptions,[]);
    assert.equal((await student.request.post(base + '/api/billing/checkout', {
      headers:originHeaders({ 'X-Revisao-Account':user.public_id }), data:{}
    })).status(),503);
    assert.equal(await student.getByRole('button',{ name:/Assinar com Mercado Pago/ }).count(),0);
    await enter(student);
    const image=student.getByRole('img').first();
    for(let position=1;position<=5;position++){
      await student.getByText('Questão '+position+' de 5',{exact:true}).waitFor();
      if(await image.count()) break;
      if(position<5) await button(student,'Próxima →').click();
    }
    await image.waitFor();
    await student.waitForFunction(() => [...document.querySelectorAll('#study-content img')].some(img=>img.complete&&img.naturalWidth>100));
    const imageUrl=new URL(await image.getAttribute('src'),base).href;
    assert.match(await image.getAttribute('alt'), /Dados brutos/);
    await require('./saas-formats.browser.cjs')(student);
    assert.equal(await student.getByText(/Gabarito:/).count(),0);
    const questionList=await student.request.get(base+'/api/questions?exam=DP-700&limit=1');
    const [question]=await questionList.json();
    assert.ok(!('answer_key' in question) && !question.correct && !question.explanation);
    await student.getByRole('radio',{name:/MERGE com a chave estável/}).check();
    await button(student, 'Confirmar resposta').click();
    await student.getByText('Resposta correta!',{exact:true}).waitFor();
    await student.getByText(/MERGE usa uma chave estável/).waitFor();
    await button(student, '☆ Favoritar').click();
    await button(student, '★ Remover favorito').click();
    await button(student, '← Anterior').click();
    await student.getByText('Questão 4 de 5', {exact:true}).waitFor();

    await button(student, 'Flashcards').click();
    const flash=student.locator('.study-card').filter({has:button(student,'Revelar resposta')}).first();
    await flash.getByRole('button',{name:'Revelar resposta',exact:true}).click();
    await button(student,'Acertei').click();
    await student.getByText(/Próxima revisão:/).first().waitFor();
    await button(student, 'Estudos de caso').click();
    await button(student, 'Abrir caso').click();
    await student.getByRole('radio',{name:/MERGE com a chave estável/}).check();
    await button(student, 'Confirmar resposta').click();
    await student.getByText('Resposta correta!',{exact:true}).waitFor();

    await button(student,'Materiais e labs').click();
    const privateMaterial=student.getByRole('heading',{name:'Guia individual · aluno DP-700'});
    await privateMaterial.waitFor();
    const ownMaterials=await (await student.request.get(base+'/api/study-material?exam=DP-700')).json();
    const privateId=ownMaterials.materials.find(item=>item.title==='Guia individual · aluno DP-700').id;
    const lab=student.locator('.study-card').filter({has:student.getByRole('heading',{name:'Laboratório · DP-700'})});
    await lab.getByRole('button',{name:'Abrir material',exact:true}).click();
    await student.getByLabel('Minhas anotações sobre este material').fill(noteText);
    await student.getByLabel('Marcar como concluído').check();
    await button(student,'Salvar meu progresso').click();
    await student.getByText('Progresso salvo.',{exact:true}).waitFor();
    await button(student,'Planejamento').click();
    const date=student.getByLabel('Data da prova');
    const future=new Date(Date.now()+45*86400000).toISOString().slice(0,10);
    await date.fill(future);
    const savedPlan=student.waitForResponse(r=>r.url().includes('/api/study-plan')&&r.request().method()==='PUT');
    await button(student,'Salvar planejamento').click();
    assert.equal((await savedPlan).status(),200);
    await student.getByRole('heading',{name:'Hoje',exact:true}).waitFor();
    await button(student, 'Anotações').click();
    await student.getByLabel('Anotações pessoais').fill(noteText);
    await button(student,'Planejamento').click();
    await button(student,'Anotações').click();
    assert.equal(await student.getByLabel('Anotações pessoais').inputValue(),noteText);
    const loadedNote=await (await student.request.get(base+'/api/notes?exam=DP-700')).json();
    assert.equal((await student.request.put(base+'/api/notes?exam=DP-700',{
      headers:originHeaders({'X-Revisao-Account':user.public_id}),
      data:{text:'Edição concorrente para homologação',version:loadedNote.version}
    })).status(),200);
    await button(student,'Salvar anotações').click();
    await student.getByText('A anotação mudou em outra sessão. Seu rascunho foi mantido.',{exact:true}).waitFor();
    assert.equal(await student.getByLabel('Anotações pessoais').inputValue(),noteText);
    await student.getByText('Ver a versão salva em outra sessão',{exact:true}).click();
    await button(student,'Usar meu rascunho como próxima versão').click();
    await button(student,'Salvar anotações').click();
    await student.getByText('Anotações salvas.',{exact:true}).waitFor();

    student.on('dialog', d=>d.accept());
    await button(student,'Simulados').click();
    if(await button(student,'Abandonar simulado').isVisible()) await button(student,'Abandonar simulado').click();
    await student.getByLabel('Quantidade de questões').selectOption('5');
    await button(student,'Iniciar simulado').click();
    await student.getByRole('radio').first().check();
    const saveStatus=text=>student.getByText(text,{exact:true});
    await saveStatus('Alterações não salvas.').waitFor();
    let failSave;
    const slowFailure=new Promise(resolve=>{failSave=resolve;});
    await student.route('**/api/exam/answer',async route=>{
      await slowFailure;
      await route.fulfill({status:503,json:{error:'Falha de gravação de teste.'}});
    },{times:1});
    await button(student,'Salvar resposta').click();
    await saveStatus('Salvando resposta…').waitFor();
    failSave();
    await student.getByText('Falha de gravação de teste.',{exact:true}).waitFor();
    assert.equal(await student.getByRole('radio').first().isChecked(),true);
    await saveStatus('Alterações não salvas.').waitFor();
    await button(student,'Próxima →').click();
    await button(student,'← Anterior').click();
    assert.equal(await student.getByRole('radio').first().isChecked(),true);
    await button(student,'Salvar resposta').click();
    await student.getByText('Resposta salva.',{exact:true}).waitFor();
    await button(student, 'Marcar para revisar').click();
    await button(student, '← Voltar aos simulados').click();
    await button(student, 'Retomar simulado').click();
    await button(student,'Desmarcar revisão').waitFor();
    await button(student, 'Finalizar simulado').click();
    await student.getByRole('heading',{name:'Resultado do simulado'}).waitFor();
    await button(student, '← Voltar aos simulados').click();
    await button(student, 'Revisar resultado').first().click();
    await student.getByRole('heading',{name:'Resultado do simulado'}).waitFor();

    await login(global,'aluno com acesso global');
    for(const exam of ['DP-300','DP-600','DP-700']) {
      await enter(global,exam);
      await global.getByText('Questão 1 de 5',{exact:true}).waitFor();
      await button(global,'← Certificações').click();
    }
    assert.equal((await global.request.get(base+'/api/study-material?exam=DP-700&id='+privateId)).status(),404);
    const globalNote=await (await global.request.get(base+'/api/notes?exam=DP-700')).json();
    assert.notEqual(globalNote.text,noteText);
    const rotated=await digest(global);
    await login(global,'aluno sem acesso');
    await global.getByText('Olá, Aluno sem acesso!').waitFor();
    assert.notEqual((await digest(global)).user.public_id,rotated.user.public_id);

    await login(denied,'aluno sem acesso');
    await denied.getByText('Olá, Aluno sem acesso!').waitFor();
    assert.equal((await denied.request.get(imageUrl)).status(),403);
    assert.equal((await denied.request.get(base+'/api/questions?exam=DP-700')).status(),403);
    await login(admin,'administrador');
    await admin.getByText('Alunos ativos',{exact:true}).waitFor();
    await fit(admin,1440);
    for(const label of ['Certificações','Materiais e labs','Questões e revisão','Planos e preços','Assinaturas','Auditoria']){
      await button(admin,label).click();
      await admin.getByRole('heading',{name:label,exact:true}).waitFor();
      await admin.locator('#pagination').waitFor();
    }
    await button(admin,'Alunos e acessos').click();
    await admin.getByLabel('Buscar',{exact:true}).fill('Aluno sem acesso');
    await admin.getByLabel('Buscar',{exact:true}).press('Enter');
    await admin.getByRole('row').filter({hasText:'Aluno sem acesso'}).getByRole('button',{name:'Detalhes'}).click();
    await admin.getByRole('heading',{name:'Aluno sem acesso',exact:true}).waitFor();
    const revocationReason = 'Revogação na homologação local ' + Date.now();
    admin.on('dialog', d=>d.type()==='prompt'?d.accept(revocationReason):d.accept());
    const grantForm = admin.locator('form').filter({has:button(admin,'Conceder acesso')});
    const statusForm = label => admin.locator('form').filter({has:button(admin,label)});
    const feedback = () => admin.getByText('Alteração registrada com sucesso.',{exact:true}).waitFor();
    await grantForm.getByLabel('Código da certificação').fill('DP-700');
    await grantForm.getByLabel('Motivo da alteração').fill('Concessão na homologação local');
    await button(admin,'Conceder acesso').click();
    try {
      await feedback();
      await button(denied,'Atualizar meus acessos').click();
      await enter(denied);
      await denied.getByText('Questão 1 de 5',{exact:true}).waitFor();
    } finally {
      const revoke=button(admin,'Revogar manual');
      if(await revoke.isVisible()) { await revoke.click(); await feedback(); }
    }
    await goto(denied,'/');
    await denied.getByText('Olá, Aluno sem acesso!').waitFor();
    assert.equal((await denied.request.get(base+'/api/questions?exam=DP-700')).status(),403);

    await statusForm('Suspender aluno').getByLabel('Motivo da alteração').fill('Teste de suspensão local');
    await button(admin,'Suspender aluno').click();
    try {
      await feedback();
      await login(denied,'aluno sem acesso');
      await denied.getByRole('alert').getByText(/perfil está suspenso/).waitFor();
      assert.equal((await denied.request.get(base+'/api/auth/me')).status(),401);
    } finally {
      await statusForm('Reativar aluno').getByLabel('Motivo da alteração').fill('Restaurar perfil após o teste local');
      await button(admin,'Reativar aluno').click();
      await feedback();
    }
    await login(denied,'aluno sem acesso');
    await denied.getByText('Olá, Aluno sem acesso!').waitFor();
    await button(denied,'Sair da conta').click();
    await denied.getByRole('link',{name:'Escolher perfil de demonstração'}).waitFor();
    assert.equal((await denied.request.get(base+'/api/auth/me')).status(),401);
    await button(admin,'Auditoria').click();
    await admin.getByRole('cell',{name:revocationReason,exact:true}).waitFor();
    await fit(admin,390);
    assert.deepEqual(externals,[]);
    assert.deepEqual(pageErrors,[]);
    assert.deepEqual(consoleErrors,[]);
    console.log('Fluxos do aluno e administrador validados, incluindo isolamento e pagamentos indisponíveis.');
  } catch(error) {
    for(const page of [student,global,denied,admin]) {
      console.error('Página',page.url(),'cartões',await page.locator('#certs .cert h3').allTextContents(),
        'botões',await page.locator('#certs .enter-study').allTextContents(),
        'nenhuma falha de API?',pageErrors.length===0);
      const feedback=await page.locator('#dashboard-status, #study-status, #profile-status, #feedback').allTextContents();
      if(feedback.some(Boolean))console.error('Mensagens',feedback.filter(Boolean));
    }
    throw error;
  } finally { await browser.close(); }
});
