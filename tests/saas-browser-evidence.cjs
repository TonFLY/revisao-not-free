const fs = require('node:fs/promises');
const path = require('node:path');

function observe(page) {
  const requests = [];
  const errors = [];
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', entry => {
    if (entry.type() === 'error') errors.push(entry.text());
  });
  return { requests, errors };
}

async function capture(page, observed) {
  const directory = process.env.SAAS_BROWSER_EVIDENCE_DIR;
  const phase = process.env.SAAS_BROWSER_EVIDENCE_PHASE;
  if (!directory || !['antes', 'depois'].includes(phase)) return;
  await fs.mkdir(directory, { recursive: true });
  for (const width of [1440, 390, 360]) {
    await page.setViewportSize({ width, height: width === 1440 ? 1000 : 844 });
    await page.screenshot({ fullPage: true, path: path.join(directory, phase + '-' + width + '.png') });
  }
  await fs.writeFile(path.join(directory, phase + '.json'), JSON.stringify(observed, null, 2));
}

module.exports = { observe, capture };
