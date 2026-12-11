// Browser checks for the read-only "View as rider" admin flow.
// The portal has no test runner. Needs Chrome and puppeteer-core:
//   npm install --no-save puppeteer-core
//   node scripts/view-as-rider-check.mjs
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const puppeteer = require('puppeteer-core');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src');
const chrome = process.env.CHROME_PATH || '/usr/local/bin/google-chrome';
const VIEW_TOKEN = 'view-token-xyz';
const ADMIN_TOKEN = 'admin-own-token';
const ADMIN_USER = { firstName: 'Quinn', lastName: 'Admin', email: 'quinn@example.com' };

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.pdf': 'application/pdf',
  '.vtt': 'text/vtt',
  '.mp4': 'video/mp4'
};

function startServer() {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let rel = decodeURIComponent(url.pathname);
    if (rel === '/') rel = '/index.html';
    const file = path.join(root, path.normalize(rel));
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end('not found'); return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function installMock() {
  window.__fetches = [];
  window.__lsWrites = [];
  const origSet = Storage.prototype.setItem;
  Storage.prototype.setItem = function (key, value) {
    try {
      if (this === window.localStorage && (key === 'mtiq_token' || key === 'mtiq_user')) {
        window.__lsWrites.push(String(key) + '=' + String(value));
      }
    } catch (e) {}
    return origSet.call(this, key, value);
  };
  const json = (status, data) => new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
  const realFetch = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input && input.url ? input.url : input);
    if (!url.includes('/api/')) return realFetch(input, init);
    const method = ((init && init.method) || 'GET').toUpperCase();
    const headers = (init && init.headers) || {};
    const auth = headers.Authorization || headers.authorization || '';
    const adminKey = headers['X-Admin-Key'] || headers['x-admin-key'] || '';
    window.__fetches.push({ url, method, auth, adminKey });
    const path = new URL(url, window.location.origin).pathname;
    if (path === '/api/admin/riders' && method === 'GET') {
      return json(200, {
        riders: [{
          id: 'r1', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com',
          experience: 'intermediate', createdAt: '2026-06-01T12:00:00.000Z'
        }]
      });
    }
    if (/^\/api\/admin\/riders\/[^/]+\/impersonate$/.test(path) && method === 'POST') {
      return json(200, {
        token: 'view-token-xyz',
        expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        rider: { id: 'r1', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' }
      });
    }
    if (path === '/api/auth/oauth/providers') return json(200, { providers: [] });
    if (path === '/api/sessions/entitlement') {
      if (auth === 'Bearer view-token-xyz' || auth === 'Bearer admin-own-token') {
        return json(200, { canGenerate: true, reportCredits: auth.indexOf('view-token') !== -1 ? 4 : 1 });
      }
      return json(401, { error: 'unauthorized' });
    }
    if (path === '/api/sessions' && method === 'GET') {
      if (auth === 'Bearer view-token-xyz') {
        return json(200, {
          sessions: [{ id: 's1', track: 'Shannonville', date: '2026-06-01', lapCount: 8, bestLap: 98.2, topSpeed: 180 }]
        });
      }
      return json(401, { error: 'unauthorized' });
    }
    if (method !== 'GET' && auth === 'Bearer view-token-xyz') {
      return json(403, { error: 'Read-only admin view' });
    }
    return json(404, { error: 'not mocked' });
  };
}

async function prepare(page) {
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = req.url();
    if (url.includes('chart.js')) {
      req.respond({
        status: 200,
        contentType: 'application/javascript',
        body: 'window.Chart=function Chart(){this.destroy=function(){}};window.Chart.getChart=function(){return null};'
      });
      return;
    }
    if (url.includes('fonts.googleapis') || url.includes('fonts.gstatic') || url.includes('/_vercel/')) {
      const type = req.resourceType() === 'stylesheet' ? 'text/css' : 'text/plain';
      req.respond({ status: 200, contentType: type, body: '' });
      return;
    }
    req.continue();
  });
  await page.evaluateOnNewDocument(installMock);
  page.on('pageerror', (err) => { page.__errors = page.__errors || []; page.__errors.push(String(err)); });
}

const server = await startServer();
const base = 'http://127.0.0.1:' + server.address().port + '/index.html';
const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage']
});

try {
  const page = await browser.newPage();
  await prepare(page);
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  const demoHiddenLoggedOut = await page.$eval('#navDemo', (el) => {
    return el.hidden === true && getComputedStyle(el).display === 'none';
  });
  assert.equal(demoHiddenLoggedOut, true, 'Demo nav link stays hidden when logged out');
  assert.equal(await page.$eval('#viewAsBanner', (el) => el.hidden), true);

  await page.evaluate((user) => {
    localStorage.setItem('mtiq_token', 'admin-own-token');
    localStorage.setItem('mtiq_user', JSON.stringify(user));
  }, ADMIN_USER);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => document.getElementById('authBtn').textContent.includes('Quinn'));
  const demoHiddenLoggedIn = await page.$eval('#navDemo', (el) => el.hidden === true && getComputedStyle(el).display === 'none');
  assert.equal(demoHiddenLoggedIn, true, 'Demo nav link stays hidden when signed in');

  await page.evaluate(() => {
    document.getElementById('adminModal').classList.add('open');
    document.getElementById('adminPin').value = 'secret-admin';
  });
  await page.click('#adminLock button');
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'View as rider'));

  await page.evaluate(() => {
    window.__opened = '';
    window.open = () => ({
      document: { open() {}, write() {}, close() {} },
      close() {},
      location: { replace(url) { window.__opened = String(url); } }
    });
  });
  await page.click('button[data-action="view-as-rider"]');
  await page.waitForFunction(() => window.__opened && window.__opened.indexOf('#mtiq-view=') !== -1);
  const opened = await page.evaluate(() => window.__opened);
  const openedUrl = new URL(opened);
  assert.equal(openedUrl.search, '', 'token must not be in the query string');
  assert.equal(openedUrl.hash.startsWith('#mtiq-view='), true);
  assert.equal(opened.split('#')[0].includes(VIEW_TOKEN), false);
  assert.equal(opened.includes('secret-admin'), false);
  const payload = JSON.parse(decodeURIComponent(openedUrl.hash.slice('#mtiq-view='.length)));
  assert.equal(payload.token, VIEW_TOKEN);
  assert.equal(payload.rider.email, 'ada@example.com');
  assert.equal(payload.rider.firstName, 'Ada');
  assert.ok(Date.parse(payload.expiresAt) > Date.now());

  const impersonate = await page.evaluate(() => window.__fetches.find((f) => f.url.includes('/impersonate')));
  assert.equal(impersonate.method, 'POST');
  assert.equal(impersonate.adminKey, 'secret-admin');
  assert.equal(impersonate.url.endsWith('/api/admin/riders/r1/impersonate'), true);
  const parentStorage = await page.evaluate(() => ({
    token: localStorage.getItem('mtiq_token'),
    user: localStorage.getItem('mtiq_user'),
    view: sessionStorage.getItem('mtiq_view_as')
  }));
  assert.equal(parentStorage.token, ADMIN_TOKEN);
  assert.equal(JSON.parse(parentStorage.user).email, 'quinn@example.com');
  assert.equal(parentStorage.view, null, 'admin tab must not keep the view token');

  const view = await browser.newPage();
  await prepare(view);
  await view.goto(opened, { waitUntil: 'domcontentloaded' });
  await view.waitForFunction(() => document.body.innerText.includes('Shannonville'));
  const viewState = await view.evaluate(() => ({
    href: location.href,
    hash: location.hash,
    search: location.search,
    banner: document.getElementById('viewAsBannerText').textContent,
    bannerHidden: document.getElementById('viewAsBanner').hidden,
    nav: document.getElementById('authBtn').textContent,
    token: localStorage.getItem('mtiq_token'),
    user: JSON.parse(localStorage.getItem('mtiq_user')),
    session: JSON.parse(sessionStorage.getItem('mtiq_view_as')),
    hidden: [...document.querySelectorAll('[data-view-as-hide]')].every((el) => el.hidden && getComputedStyle(el).display === 'none'),
    checkoutDisabled: [...document.querySelectorAll('[data-checkout]')].every((el) => el.disabled),
    promoHidden: document.getElementById('ddPromo').hidden && getComputedStyle(document.getElementById('ddPromo')).display === 'none',
    editHidden: document.getElementById('ddEditName').hidden && getComputedStyle(document.getElementById('ddEditName')).display === 'none',
    uploadHidden: getComputedStyle(document.querySelector('#page-sessions button[data-view-as-hide]')).display === 'none',
    feedbackHidden: getComputedStyle(document.getElementById('reviewSubmitBtn')).display === 'none',
    demoHidden: document.getElementById('navDemo').hidden && getComputedStyle(document.getElementById('navDemo')).display === 'none',
    writes: window.__lsWrites.slice(),
    auths: window.__fetches.map((f) => f.auth)
  }));
  assert.equal(viewState.hash, '');
  assert.equal(viewState.search, '');
  assert.equal(viewState.href.includes(VIEW_TOKEN), false, 'address bar must not keep the token');
  assert.match(viewState.banner, /^Viewing as Ada Lovelace \(ada@example.com\), read-only\. Expires .+\.$/);
  assert.equal(viewState.bannerHidden, false);
  assert.equal(viewState.nav.includes('Ada'), true);
  assert.equal(viewState.nav.includes('Quinn'), false);
  assert.equal(viewState.token, ADMIN_TOKEN, 'impersonation must not replace localStorage token');
  assert.equal(viewState.user.email, 'quinn@example.com');
  assert.equal(viewState.session.token, VIEW_TOKEN);
  assert.equal(viewState.hidden, true);
  assert.equal(viewState.checkoutDisabled, true);
  assert.equal(viewState.promoHidden, true);
  assert.equal(viewState.editHidden, true);
  assert.equal(viewState.uploadHidden, true);
  assert.equal(viewState.feedbackHidden, true);
  assert.equal(viewState.demoHidden, true);
  assert.equal(viewState.writes.some((w) => w.includes(VIEW_TOKEN)), false, JSON.stringify(viewState.writes));
  assert.equal(viewState.auths.includes('Bearer ' + ADMIN_TOKEN), false, 'view tab must not send the stored token');
  assert.equal(viewState.auths.includes('Bearer ' + VIEW_TOKEN), true);

  await view.evaluate(async () => {
    const token = JSON.parse(sessionStorage.getItem('mtiq_view_as')).token;
    await fetch(window.MTIQ_API_BASE + '/api/sessions', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: '{}'
    });
  });
  const toast403 = await view.$eval('#toast', (el) => el.textContent);
  assert.match(toast403, /read-only view/i);
  assert.equal(/Read-only admin view/.test(toast403), false);

  await view.evaluate(() => { buyPlan('season'); redeemPromo(); saveSession(); submitReview(); openEditName(); });
  const afterGuards = await view.evaluate(() => ({
    token: localStorage.getItem('mtiq_token'),
    user: JSON.parse(localStorage.getItem('mtiq_user')).email,
    checkoutPosts: window.__fetches.filter((f) => f.url.includes('/api/checkout') || f.url.includes('/api/promo') || f.url.includes('/api/feedback') || f.url.includes('/api/auth/profile')).length,
    toast: document.getElementById('toast').textContent
  }));
  assert.equal(afterGuards.token, ADMIN_TOKEN);
  assert.equal(afterGuards.user, 'quinn@example.com');
  assert.equal(afterGuards.checkoutPosts, 0);
  assert.match(afterGuards.toast, /read-only view/i);

  await view.evaluate(() => persistAuth('hack-token', { firstName: 'Hack', lastName: 'Er', email: 'hack@example.com' }));
  assert.equal(await view.evaluate(() => localStorage.getItem('mtiq_token')), ADMIN_TOKEN);

  await view.click('#viewAsExit');
  await view.waitForFunction(() => document.getElementById('viewAsEndedTitle').textContent.includes('ended'));
  const exited = await view.evaluate(() => ({
    token: localStorage.getItem('mtiq_token'),
    user: JSON.parse(localStorage.getItem('mtiq_user')).email,
    session: sessionStorage.getItem('mtiq_view_as'),
    title: document.getElementById('viewAsEndedTitle').textContent
  }));
  assert.equal(exited.token, ADMIN_TOKEN);
  assert.equal(exited.user, 'quinn@example.com');
  assert.equal(JSON.parse(exited.session).token, undefined);
  assert.match(exited.title, /ended/);
  assert.equal(exited.session.includes(VIEW_TOKEN), false);

  const expiredAt = '2000-01-01T00:00:00.000Z';
  const expiredUrl = base + '#mtiq-view=' + encodeURIComponent(JSON.stringify({
    token: 'expired-view-token',
    expiresAt: expiredAt,
    rider: { id: 'r1', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' }
  }));
  const expired = await browser.newPage();
  await prepare(expired);
  await expired.goto(expiredUrl, { waitUntil: 'domcontentloaded' });
  await expired.waitForFunction(() => document.getElementById('viewAsEndedTitle').textContent === 'Session expired');
  const expiredState = await expired.evaluate(() => ({
    title: document.getElementById('viewAsEndedTitle').textContent,
    href: location.href,
    token: localStorage.getItem('mtiq_token'),
    user: JSON.parse(localStorage.getItem('mtiq_user')).email,
    session: sessionStorage.getItem('mtiq_view_as'),
    shannonville: document.body.innerText.includes('Shannonville'),
    auths: window.__fetches.map((f) => f.auth),
    writes: window.__lsWrites.slice()
  }));
  assert.equal(expiredState.title, 'Session expired');
  assert.equal(expiredState.href.includes('expired-view-token'), false);
  assert.equal(expiredState.token, ADMIN_TOKEN);
  assert.equal(expiredState.user, 'quinn@example.com');
  assert.equal(expiredState.session.includes('expired-view-token'), false);
  assert.equal(JSON.parse(expiredState.session).stopped, true);
  assert.equal(expiredState.shannonville, false);
  assert.equal(expiredState.auths.includes('Bearer ' + ADMIN_TOKEN), false);
  assert.equal(expiredState.auths.includes('Bearer expired-view-token'), false);
  assert.equal(expiredState.writes.some((w) => w.includes('expired-view-token') || w.includes(VIEW_TOKEN)), false);

  const soon = new Date(Date.now() + 1200).toISOString();
  const soonUrl = base + '#mtiq-view=' + encodeURIComponent(JSON.stringify({
    token: 'soon-view-token',
    expiresAt: soon,
    rider: { id: 'r1', firstName: 'Ada', lastName: 'Lovelace', email: 'ada@example.com' }
  }));
  const ticking = await browser.newPage();
  await prepare(ticking);
  await ticking.goto(soonUrl, { waitUntil: 'domcontentloaded' });
  await ticking.waitForFunction(() => document.getElementById('viewAsBannerText').textContent.includes('Ada Lovelace'));
  await ticking.waitForFunction(() => document.getElementById('viewAsEndedTitle').textContent === 'Session expired', { timeout: 8000 });
  const ticked = await ticking.evaluate(() => ({
    title: document.getElementById('viewAsEndedTitle').textContent,
    token: localStorage.getItem('mtiq_token'),
    session: sessionStorage.getItem('mtiq_view_as')
  }));
  assert.equal(ticked.title, 'Session expired');
  assert.equal(ticked.token, ADMIN_TOKEN);
  assert.equal(ticked.session.includes('soon-view-token'), false);

  if (page.__errors && page.__errors.length) throw new Error(page.__errors.join('\n'));
  if (view.__errors && view.__errors.length) throw new Error(view.__errors.join('\n'));
  console.log('view-as rider checks passed');
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
