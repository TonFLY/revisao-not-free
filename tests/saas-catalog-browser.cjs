const assert = require('node:assert/strict');

const selected = (page, name) => page.getByRole('radio', { name, exact: true });
const visibleCards = page => page.locator('#certs .cert:visible').count();

async function browserCatalog({ page, browser, base, tokenA, tokenB, admin, student, observed }) {
  const setCookie = (target, value) => target.context().addCookies([
    { name: 'revisao_dev_sid', value, url: base, httpOnly: true, sameSite: 'Lax' }
  ]);
  const refresh = async () => {
    const response = page.waitForResponse(r => new URL(r.url()).pathname === '/api/access');
    await page.locator('#refresh').click();
    assert.equal((await response).status(), 200);
  };
  const available = selected(page, 'Liberadas');
  const all = selected(page, 'Todas');
  const unavailable = selected(page, 'Indisponíveis');
  const lens = page.locator('#catalog-glass canvas');
  await lens.waitFor({ state: 'attached' });
  const fullCount=Number(await page.locator('#total').textContent());
  assert.ok(fullCount>1);
  assert.equal(await visibleCards(page), fullCount);
  assert.equal(await all.getAttribute('aria-checked'), 'true');

  for (const width of [360, 390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }

  const filterRequests = observed.requests.length;
  await all.focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-checked') === 'true'
    && document.activeElement.textContent === 'Liberadas');
  assert.equal(await available.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
  assert.equal(await visibleCards(page), 1);
  await page.waitForFunction(() => document.querySelector('#catalog-glass canvas')?.width > 1);
  await unavailable.click();
  assert.equal(await visibleCards(page), fullCount-1);
  assert.equal(await page.locator('#total').textContent(), String(fullCount));
  assert.equal(await page.locator('#accessible').textContent(), '1');
  assert.equal(observed.requests.length, filterRequests);

  await available.click();
  await admin.query("UPDATE user_certifications SET revoked_at=now() WHERE user_id=$1 AND source='manual'", [student]);
  try {
    await refresh();
    await page.getByText('Você ainda não tem certificações liberadas.').last().waitFor();
    assert.equal(await visibleCards(page), 0);
    assert.equal(await available.getAttribute('aria-checked'), 'true');
    await page.getByRole('button', { name: 'Mostrar todas' }).click();
    assert.equal(await visibleCards(page), fullCount);
    await page.waitForFunction(() => document.activeElement?.textContent === 'Todas');
  } finally {
    await admin.query("UPDATE user_certifications SET revoked_at=NULL WHERE user_id=$1 AND source='manual'", [student]);
  }
  await available.click();
  await refresh();
  await page.getByRole('button', { name: 'Estudar DP-300' }).waitFor();
  assert.equal(await available.getAttribute('aria-checked'), 'true');

  const plainAdmin = await page.request.get(base + '/admin', { maxRedirects: 0 });
  assert.equal(plainAdmin.status(), 404);

  await setCookie(page, tokenB);
  await refresh();
  await page.getByRole('heading', { name: 'Olá, B!' }).waitFor();
  await all.waitFor();
  assert.equal(await all.getAttribute('aria-checked'), 'true');
  assert.equal(await visibleCards(page), fullCount);
  await unavailable.click();
  await page.getByText('Todas as certificações estão liberadas para você.').last().waitFor();
  await page.getByRole('button', { name: 'Mostrar todas' }).click();

  for (const mode of ['bundle', 'no-webgl', 'reduced']) {
    const fallback = await browser.newPage({ reducedMotion: mode === 'reduced' ? 'reduce' : 'no-preference' });
    try {
      if (mode === 'bundle') await fallback.route('**/saas-glass.js', route => route.abort('failed'));
      if (mode === 'no-webgl') await fallback.addInitScript(() => {
        const getContext = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function(type, ...args) {
          return type === 'webgl2' ? null : getContext.call(this, type, ...args);
        };
      });
      await setCookie(fallback, tokenA);
      await fallback.goto(base);
      await fallback.waitForLoadState('networkidle');
      if (mode === 'reduced') {
        const reduced = selected(fallback, 'Liberadas');
        await reduced.click();
        assert.equal(await reduced.evaluate(el => getComputedStyle(el).transitionDuration), '0s');
        assert.equal(await fallback.locator('#catalog-glass').isVisible(), true);
      } else {
        assert.equal(await fallback.locator('#catalog-glass').isVisible(), false);
        const native = fallback.locator('#catalog-native');
        await native.locator(':checked').focus();
        await fallback.keyboard.press('ArrowRight');
        assert.equal(await native.locator(':checked').inputValue(), 'available');
        assert.equal(await native.locator(':checked + span').evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
      }
      assert.equal(await visibleCards(fallback), 1);
      await fallback.context().clearCookies();
      await fallback.locator('#refresh').click();
      await fallback.locator('#google').waitFor({ state: 'visible' });
      assert.equal(await fallback.locator('#certs .cert, #catalog-glass canvas').count(), 0);
    } finally {
      await fallback.close();
    }
  }
  assert.deepEqual(observed.errors, []);
  console.log('Chromium: filtros, lente, teclado, modo reduzido, queda do bundle, WebGL2 indisponível, revogação, troca de conta e expiração.');
}

module.exports = browserCatalog;
