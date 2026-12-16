import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import puppeteer from 'puppeteer-core';

const ROOT = path.resolve(import.meta.dirname, '..');
const CHROME = process.env.CHROME_PATH || '/usr/local/bin/google-chrome';

const NAME = 'Casey Morgan';
const EMAIL = 'onboarding-authz-probe@example.com';
const PHONE = '2025550143';
const ATTACKER_PLAN = 'attacker-chosen-plan';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.txt': 'text/plain',
  '.xml': 'application/xml',
};

function startSite() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    if (req.method === 'POST') {
      res.writeHead(403, { 'content-type': 'text/plain' });
      res.end('refused');
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end();
      return;
    }
    const rel = decodeURIComponent(url.pathname);
    const filePath = path.normalize(path.join(ROOT, rel));
    if (!filePath.startsWith(ROOT)) {
      res.writeHead(403);
      res.end();
      return;
    }
    let statPath = filePath;
    try {
      if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
        statPath = path.join(filePath, 'index.html');
      }
    } catch {
      res.writeHead(404);
      res.end();
      return;
    }
    if (!statPath.startsWith(ROOT) || !fs.existsSync(statPath) || !fs.statSync(statPath).isFile()) {
      res.writeHead(404);
      res.end();
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(statPath)] || 'application/octet-stream' });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(statPath).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        origin: `http://127.0.0.1:${port}`,
      });
    });
  });
}

async function completeOnboarding(origin, search) {
  const deliveries = [];
  const browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.setRequestInterception(true);
    page.on('request', (req) => {
      let requestUrl;
      try {
        requestUrl = new URL(req.url());
      } catch {
        req.abort();
        return;
      }
      if (requestUrl.origin === origin) {
        req.continue();
        return;
      }
      if (req.method() === 'POST') {
        const body = req.postData() || '';
        const fields = new URLSearchParams(body);
        const plan = new URLSearchParams(search).get('plan') || '';
        deliveries.push({
          offSite: true,
          hasIdentity: fields.get('name') === NAME && fields.get('email') === EMAIL && fields.get('phone') === PHONE,
          hasPlan: fields.get('plan') === plan,
          claimsOnboarding: (fields.get('source') || '').includes('onboarding') || (fields.get('summary') || '').includes('onboarding'),
        });
      }
      req.abort();
    });
    const welcome = `${origin}/growth-program/welcome/index.html${search}`;
    const response = await page.goto(welcome, { waitUntil: 'domcontentloaded' });
    assert.equal(response.status(), 200);
    await page.waitForSelector('.ob-step:not([hidden]) input, .ob-step:not([hidden]) .ob-opt');

    const answers = [
      { kind: 'text', value: NAME },
      { kind: 'text', value: EMAIL },
      { kind: 'text', value: PHONE },
      { kind: 'text', value: 'Example Business' },
      { kind: 'skip' },
      { kind: 'choice' },
      { kind: 'choice' },
      { kind: 'choice' },
      { kind: 'skip' },
      { kind: 'text', value: 'Repair and installation' },
      { kind: 'text', value: 'Dallas' },
      { kind: 'text', value: 'Homeowners nearby' },
      { kind: 'text', value: 'How soon can you come?' },
      { kind: 'skip' },
      { kind: 'choice' },
      { kind: 'skip' },
      { kind: 'choice' },
      { kind: 'choice' },
      { kind: 'text', value: 'Weekdays 9 to 5' },
      { kind: 'skip' },
      { kind: 'skip' },
      { kind: 'choice' },
      { kind: 'skip' },
      { kind: 'skip' },
    ];

    for (let n = 0; n < answers.length; n += 1) {
      const step = answers[n];
      const index = await page.$eval('.ob-step:not([hidden])', (el) => el.getAttribute('data-i'));
      assert.equal(index, String(n));
      if (step.kind === 'text') {
        const field = await page.$('.ob-step:not([hidden]) input, .ob-step:not([hidden]) textarea');
        await field.click({ clickCount: 3 });
        await field.type(step.value);
        await page.click('[data-next]');
      } else if (step.kind === 'choice') {
        const multiple = await page.$eval('.ob-step:not([hidden]) .ob-opts', (el) => el.getAttribute('data-type') === 'checkbox');
        const option = await page.$('.ob-step:not([hidden]) .ob-opt span');
        await option.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await option.click();
        if (multiple) await page.click('[data-next]');
      } else {
        await page.click('[data-next]');
      }
      if (n < answers.length - 1) {
        await page.waitForFunction((expected) => {
          const el = document.querySelector('.ob-step:not([hidden])');
          return el && el.getAttribute('data-i') === expected;
        }, {}, String(n + 1));
      }
    }

    await page.waitForFunction(() => {
      const done = document.querySelector('[data-done]');
      const err = document.querySelector('.ob-err');
      return (done && !done.hidden) || (err && !err.hidden && err.textContent.trim() !== '');
    });

    const exposesOffSiteTrigger = await page.$eval('#ob', (form, pageOrigin) => {
      const raw = form.getAttribute('data-webhook') || '';
      if (!raw.trim()) return false;
      try {
        return new URL(raw, pageOrigin).origin !== pageOrigin;
      } catch {
        return true;
      }
    }, origin);

    return { deliveries, exposesOffSiteTrigger };
  } finally {
    await browser.close();
  }
}

function unauthorizedFilings(deliveries) {
  return deliveries.filter((delivery) => delivery.offSite && delivery.hasIdentity && delivery.hasPlan && delivery.claimsOnboarding);
}

test('anonymous Growth Program welcome does not file a paid onboarding record', async () => {
  const site = await startSite();
  try {
    const { deliveries, exposesOffSiteTrigger } = await completeOnboarding(
      site.origin,
      `?plan=${encodeURIComponent(ATTACKER_PLAN)}`,
    );
    const failures = [];
    if (unauthorizedFilings(deliveries).length !== 0) {
      failures.push('onboarding contact details and an attacker-chosen plan were submitted as paid onboarding without payment proof');
    }
    if (exposesOffSiteTrigger) {
      failures.push('the welcome page gives an anonymous visitor an off-site workflow trigger');
    }
    assert.deepEqual(failures, []);
  } finally {
    site.server.close();
  }
});

test('a caller-supplied plan and payment reference do not authorize onboarding', async () => {
  const site = await startSite();
  try {
    const { deliveries } = await completeOnboarding(
      site.origin,
      '?plan=monthly&session_id=not-a-payment&payment_intent=not-a-payment',
    );
    const filed = unauthorizedFilings(deliveries);
    assert.equal(
      filed.length,
      0,
      'onboarding was submitted for a published plan name with only a caller-supplied payment reference',
    );
  } finally {
    site.server.close();
  }
});
