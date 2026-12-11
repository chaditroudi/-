/** Client demo video: the whole factory flow, recorded from the real app on a private test stack.
 *
 * Owns everything it starts: a loopback replica set, the API (server-dist) and a Vite dev server on private
 * ports, with APP_ENV=test and NUMERIC_SIGNATURE_GATE=enforce. Never touches :8080, :4000 or Atlas.
 * Sample data is fictional and created through the real domain endpoints; nothing is faked in the UI.
 *
 *   npm run server:build
 *   FFMPEG_PATH=/path/to/ffmpeg DEMO_OUT=.local/demo-video node scripts/e2e/demo-video.mjs
 * Optional: DEMO_ONLY=reception (substring of a scene key)
 */
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import puppeteer from 'puppeteer-core';
import { assertSafeDbTarget } from '../lib/db-target-guard.mjs';
import { assertTestStack } from '../lib/api-target-guard.mjs';
import { syntheticIntakeFields } from '../lib/intake-contract.mjs';
import { releaseThroughQc } from '../lib/qc-release.mjs';

const MONGO_PORT = 27353;
const API = 'http://127.0.0.1:4183';
const APP = 'http://127.0.0.1:8183';
const DB = 'demo_video_' + Date.now().toString(36);
const MONGO = `mongodb://127.0.0.1:${MONGO_PORT}/?replicaSet=rs-demo`;
const OUT = path.resolve(process.env.DEMO_OUT || '.local/demo-video');
const CLIPS = path.join(OUT, 'clips');
const ONLY = process.env.DEMO_ONLY || '';
const FFMPEG = process.env.FFMPEG_PATH;
const MONGOD = process.env.MONGOD_BIN || 'C:/Program Files/MongoDB/Server/8.3/bin/mongod.exe';
const CHROME = process.env.E2E_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const PASSWORD = 'Test123!';
const PIN = '482915';
const W = 1280, H = 800;
if (!FFMPEG || !existsSync(FFMPEG)) throw Error('Set FFMPEG_PATH to an ffmpeg binary.');
if (!assertSafeDbTarget({ uri: MONGO, dbName: DB, argv: [] }).isLocal) throw Error('A loopback database is required.');
mkdirSync(CLIPS, { recursive: true });

const env = { ...process.env, APP_ENV: 'test', NODE_ENV: 'development', API_HOST: '127.0.0.1', PORT: '4183',
  MONGODB_URI: MONGO, MONGODB_DB_NAME: DB, JWT_SECRET: 'demo-video-test-key-not-secret', NUMERIC_SIGNATURE_GATE: 'enforce',
  WEIGHBRIDGE_SIMULATOR_SECRET: 'demo-video-sim', AI_GUIDE_ENABLED: 'false', AI_GUIDE_PROVIDER: 'disabled', CORS_ORIGINS: APP,
  VITE_BUILD_TARGET: 'test', VITE_API_URL: '/api', VITE_API_PROXY_TARGET: API, VITE_DEV_PORT: '8183',
  VITE_CACHE_DIR: path.join(os.tmpdir(), 'dhh-demo-video-vite-cache') };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (probe, timeout = 60_000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await probe().catch(() => false)) return true; await sleep(200); } return false; };

const report = { database: DB, startedAt: new Date().toISOString(), seed: [], scenes: [], clips: [] };
const persist = () => writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(report, null, 2));
const owned = [];
const start = (cmd, args, logName) => {
  const log = openSync(path.join(OUT, logName), 'w');
  const child = spawn(cmd, args, { env, stdio: ['ignore', log, log], windowsHide: true });
  closeSync(log);
  owned.push(child);
  return child;
};

// ---------- API helpers ----------
const request = async (method, url, token, body) => {
  const response = await fetch(API + '/api' + url, { method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await response.text();
  let parsed = null; try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text.slice(0, 300) }; }
  return { ok: response.ok, status: response.status, body: parsed };
};
const sessions = {};
const session = async (role) => {
  if (sessions[role]) return sessions[role];
  const res = await request('POST', '/auth/signin', null, { email: role.replaceAll('_', '.') + '@test.local', password: PASSWORD });
  if (!res.ok || !res.body?.data?.access_token) throw Error('Missing test actor ' + role);
  return (sessions[role] = res.body.data);
};
const tok = async (role) => (await session(role)).access_token;
const seedStep = async (name, fn) => {
  try { const detail = await fn(); report.seed.push({ name, ok: true, ...(detail ? { detail } : {}) }); console.log('SEED ok   ' + name); return detail; }
  catch (error) { report.seed.push({ name, ok: false, error: String(error.message).slice(0, 400) }); console.log('SEED FAIL ' + name + ': ' + error.message.slice(0, 200)); return null; }
  finally { persist(); }
};
const must = (res, what) => { if (!res.ok) throw Error(`${what} ${res.status} ${JSON.stringify(res.body).slice(0, 300)}`); return res.body?.data; };

// ---------- Sample data (fictional) ----------
const data = {};
async function seed() {
  const director = await tok('directeur_usine');
  for (const role of ['inspecteur_qualite', 'responsable_qualite', 'operateur_fumigation', 'directeur_usine']) {
    await seedStep('signature PIN ' + role, async () => must(await request('POST', '/auth/signature-pin', await tok(role), { pin: PIN, password: PASSWORD }), 'pin') && null);
  }
  const today = new Date().toISOString().slice(0, 10);
  data.suppliers = {};
  for (const [code, name, price] of [['OAS-NEF', 'Domaine Oasis Nefta', 9.5], ['COOP-HAM', 'Coopérative El Hamma', 8.8], ['FRM-DEG', 'Ferme Degache', 7.2], ['GDA-KEB', 'GDA Kebili Sud', 8.1]]) {
    data.suppliers[code] = await seedStep('supplier ' + name, async () => must(await request('POST', '/suppliers', director, {
      code, name, supplier_status: 'active', is_active: true, country: 'TN', city: 'Tozeur', agreed_price_tnd_per_kg: price,
      contract_start_date: today, contract_end_date: '2099-12-31' }), 'supplier'));
  }
  for (const [code, name, family, temp] of [['ZR-01', 'Réception tampon', 'raw', [12, 18]], ['CF-01', 'Chambre froide matière première', 'raw', [0, 4]], ['CF-02', 'Chambre froide produits finis', 'finished', [0, 4]], ['QR-01', 'Quarantaine', 'raw', [0, 6]]]) {
    await seedStep('zone ' + code, async () => must(await request('POST', '/storage/module3/zones', director, {
      code, name, storage_family: family, zone_type: code.startsWith('QR') ? 'quarantine' : 'standard', capacity_kg: 60000,
      temperature_min: temp[0], temperature_max: temp[1], is_active: true }), 'zone') && null);
  }
  const operator = await tok('operateur_reception');
  const quality = await tok('inspecteur_qualite');
  const deliveries = [
    ['dn1', 'OAS-NEF', 'Deglet Nour', 2480, 180, true],
    ['dn2', 'COOP-HAM', 'Deglet Nour', 1650, 150, true],
    ['alig', 'FRM-DEG', 'Alig', 1320, 120, true],
    ['kenti', 'GDA-KEB', 'Kentichi', 960, 110, true],
    ['dn3', 'COOP-HAM', 'Deglet Nour', 1190, 140, false],
  ];
  data.lots = {};
  let n = 410;
  for (const [key, sup, variety, gross, tare, release] of deliveries) {
    const supplier = data.suppliers[sup]; if (!supplier) continue;
    const ref = `2026-${n++}`;
    const intake = await seedStep(`reception ${key} ${variety}`, async () => must(await request('POST', '/receptions/intake', operator, {
      client_request_id: randomUUID(), supplier_id: supplier.id, ...syntheticIntakeFields(ref), vehicle_number: `${100 + n} TU ${4000 + n * 3}`,
      weighing_manual_reason: 'Pesée manuelle de démonstration', storage_zone_code: 'ZR-01', spontaneous_delivery: true, unit: 'kg',
      quantity_total: gross - tare, gross_weight_kg: gross, tare_weight_kg: tare, variety,
      lots: [{ lot_supplier: `${sup}-${ref}`, variety, quantity: gross - tare, unit: 'kg' }] }), 'intake'));
    if (!intake) continue;
    data.lots[key] = { reception: intake.reception, lot: intake.lots[0], kg: gross - tare, variety };
    if (release) await seedStep(`QC release ${key}`, async () => { await releaseThroughQc((m, p, b) => request(m, '/' + p.replace(/^\/api\//, ''), quality, b), intake.reception.id, { pin: PIN }); });
  }
  const ref = (key, kg) => { const l = data.lots[key]; return l && { reception_id: l.reception.id, lot_number: l.lot.lot_internal, variety: l.variety, weight_kg: kg ?? l.kg, is_bio: false }; };
  const cleaner = await tok('operateur_nettoyage');
  for (const [key, outPct] of [['dn1', 0.965], ['alig', 0.95], ['kenti', 0.955]]) {
    const l = data.lots[key]; if (!l) continue;
    await seedStep('cleaning ' + key, async () => {
      const cycle = must(await request('POST', '/phase2/cleaning/cycles', cleaner, { program: 'STANDARD', lot_number: l.lot.lot_internal, reception_id: l.reception.id, variety: l.variety, operator_name: 'Équipe nettoyage A' }), 'cycle');
      if (key === 'kenti') return { open: cycle.id };
      const out = Math.round(l.kg * outPct);
      must(await request('POST', `/phase2/cleaning/cycles/${cycle.id}/close`, cleaner, { weight_in_kg: l.kg, weight_out_kg: out, waste_weight_kg: l.kg - out, waste_category: 'IMPURETES' }), 'close');
      l.kg = out;
    });
  }
  const fumigator = await tok('operateur_fumigation');
  if (data.lots.dn1) await seedStep('fumigation dn1 in progress', async () => {
    const cycle = must(await request('POST', '/phase2/fumigation/cycles', fumigator, { chamber: 'FU-01', protocol: 'FUM-PH3-72', lot_refs: [ref('dn1')], total_weight_kg: data.lots.dn1.kg, fill_rate_percent: 78, created_by: 'Opérateur fumigation' }), 'create');
    must(await request('PATCH', `/phase2/fumigation/cycles/${cycle.id}`, fumigator, { status: 'CHARGEMENT', dose_calculated_g: 420, dose_applied_g: 425, dose_variance_percent: 1.2, product_lot_number: 'PH3-2611-07', product_expiry_date: '2027-06-30', photo_disposition_urls: ['data:image/jpeg;base64,/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z'] }), 'load');
    must(await request('POST', `/phase2/fumigation/cycles/${cycle.id}/start`, fumigator, {}), 'start');
    for (const [i, c] of [[0, 1.9], [1, 2.1], [2, 2.0]]) {
      await request('POST', '/phase2/fumigation/readings', fumigator, { cycle_id: cycle.id, read_at: new Date(Date.now() + i * 60_000).toISOString(), concentration_gm3: c, temperature_c: 26 + i * 0.4, humidity_percent: 52, external_leak_ppm: 0.05 });
    }
    return { cycle: cycle.cycle_number };
  });
  if (data.lots.alig) await seedStep('hydration alig', async () => must(await request('POST', '/phase2/hydration/cycles', await tok('responsable_production'), {
    chamber: 'HY-01', lot_refs: [ref('alig', 400)], humidity_in_percent: 14, created_by: 'Responsable production' }), 'hydration') && null);
  const triager = await tok('operateur_triage_ia');
  if (data.lots.alig) await seedStep('triage alig', async () => {
    const l = data.lots.alig;
    const s = must(await request('POST', '/phase2/triage/sessions', triager, { line: 'L2', parent_lot_number: l.lot.lot_internal, parent_reception_id: l.reception.id, parent_weight_kg: 600, variety: 'Alig', worker_count: 6, chef_ligne: 'Chef de ligne L2', created_by: 'Opérateur triage' }), 'session');
    must(await request('PATCH', `/phase2/triage/sessions/${s.id}/weights`, triager, { weight_extra_kg: 0, weight_cat1_kg: 410, weight_cat2_kg: 160, weight_reject_kg: 30 }), 'weights');
    must(await request('POST', `/phase2/triage/sessions/${s.id}/close`, triager, {}), 'close');
    data.triageSession = s.id;
  });
  if (data.lots.kenti) await seedStep('triage kentichi running', async () => {
    const l = data.lots.kenti;
    must(await request('POST', '/phase2/triage/sessions', triager, { line: 'L3', parent_lot_number: l.lot.lot_internal, parent_reception_id: l.reception.id, parent_weight_kg: 300, variety: 'Kentichi', worker_count: 4, created_by: 'Opérateur triage' }), 'session');
  });
  const stockRows = await seedStep('triage sub-lots in stock', async () => {
    const rows = must(await request('GET', '/stock/lots', director), 'stock') ?? [];
    const sub = rows.filter((r) => r.source_stage === 'TRIAGE');
    if (!sub.length) throw Error('no triage sub-lot in stock');
    return sub.map((r) => ({ id: r.id, lot_number: r.lot_number, grade: r.grade, kg: r.current_quantity }));
  });
  const packer = await tok('responsable_production');
  const sublot = stockRows?.find((r) => /CAT|I/.test(String(r.grade))) ?? stockRows?.[0];
  if (sublot) await seedStep('packaging order', async () => {
    const order = must(await request('POST', '/packaging/orders', packer, { client_request_id: randomUUID(), source_sublot_id: sublot.id, source_lot_number: sublot.lot_number, source_weight_kg: 120, grade: sublot.grade || 'CATEGORIE_I',
      bom_id: 'BOM-ALIG-500', bom_name: 'Alig barquette 500 g', bom_format: '500g', bom_net_weight_g: 500, line: 'L1', planned_at: new Date().toISOString(), operator_name: 'Équipe conditionnement', worker_count: 3 }), 'order');
    data.packagingOrder = order;
    return { order: order.order_number || order.id };
  });
  await seedStep('customer', async () => { data.customer = must(await request('POST', '/customers', director, { name: 'Maison des Dattes Lyon', code: 'CLI-LYON', country: 'FR', city: 'Lyon', customer_type: 'export', is_active: true }), 'customer'); });
  await seedStep('production order', async () => must(await request('POST', '/production/orders', packer, { product_name: 'Deglet Nour branchée Extra 1 kg', variety: 'Deglet Nour', planned_quantity_kg: 1500, priority: 'HAUTE', planned_start: new Date().toISOString(), due_date: new Date(Date.now() + 5 * 86400_000).toISOString().slice(0, 10), customer_name: 'Maison des Dattes Lyon' }), 'po') && null);
  const passportLot = data.lots.alig ?? data.lots.dn1;
  data.passport = passportLot?.lot.lot_internal ?? null;
}

// ---------- Recording helpers ----------
let browser, page;
const OVERLAY = () => {
  const install = () => {
    if (document.getElementById('demo-style')) return;
    const style = document.createElement('style');
    style.id = 'demo-style';
    style.textContent = `
      div[role=status].above-dock{display:none!important}
      #demo-cursor{position:fixed;z-index:2147483647;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(92,110,44,.35);border:2px solid rgba(92,110,44,.9);pointer-events:none;transition:transform .12s, left .02s linear, top .02s linear;left:-50px;top:-50px}
      #demo-cursor.down{transform:scale(.7);background:rgba(92,110,44,.6)}
      #demo-caption{position:fixed;z-index:2147483646;inset-inline-start:24px;bottom:24px;max-width:min(640px,calc(100vw - 48px));padding:14px 20px;border-radius:16px;background:rgba(38,45,22,.92);color:#fbf8ef;font:500 15px/1.45 system-ui,'Segoe UI',sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25);pointer-events:none;opacity:0;transform:translateY(10px);transition:opacity .4s, transform .4s}
      #demo-caption.on{opacity:1;transform:none}
      #demo-caption b{display:block;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#d8c58a;margin-bottom:4px}
      #demo-card{position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:#f6f2e7;color:#2f3a17;font-family:system-ui,'Segoe UI',sans-serif;text-align:center;opacity:0;transition:opacity .5s;pointer-events:none}
      #demo-card.on{opacity:1}
      #demo-card .k{font-size:14px;letter-spacing:.2em;text-transform:uppercase;color:#8a7a3e}
      #demo-card .t{font-size:44px;font-weight:700;max-width:80vw}
      #demo-card .s{font-size:19px;color:#5b6440;max-width:70vw;line-height:1.5}
      #demo-card .bar{width:72px;height:4px;border-radius:2px;background:#5c6e2c}`;
    document.head.appendChild(style);
    for (const id of ['demo-cursor', 'demo-caption', 'demo-card']) { const d = document.createElement('div'); d.id = id; document.body.appendChild(d); }
    addEventListener('mousemove', (e) => { const c = document.getElementById('demo-cursor'); c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, true);
    addEventListener('mousedown', () => document.getElementById('demo-cursor')?.classList.add('down'), true);
    addEventListener('mouseup', () => document.getElementById('demo-cursor')?.classList.remove('down'), true);
  };
  window.__demoCaption = (title, text) => { install(); const c = document.getElementById('demo-caption'); if (!title) { c.classList.remove('on'); return; } c.innerHTML = `<b>${title}</b>${text}`; c.classList.add('on'); };
  window.__demoCard = (k, t, s) => { install(); const c = document.getElementById('demo-card'); if (!t) { c.classList.remove('on'); return; } c.innerHTML = `<div class="k">${k}</div><div class="bar"></div><div class="t">${t}</div><div class="s">${s || ''}</div>`; c.classList.add('on'); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
};

const settle = async () => {
  await until(() => page.evaluate(() => Boolean(document.querySelector('main')) && document.fonts.status === 'loaded'
    && !document.querySelector('main .animate-spin, main [aria-busy="true"]')), 30_000);
  await sleep(700);
};
const caption = (title, text) => page.evaluate((a, b) => window.__demoCaption?.(a, b), title, text);
const card = (k, t, s) => page.evaluate((a, b, c) => window.__demoCard?.(a, b, c), k, t, s);
const hasText = (value) => page.evaluate((v) => document.body.innerText.toLowerCase().includes(v.toLowerCase()), value);
const waitText = (value, timeout = 20_000) => until(() => hasText(value), timeout);

async function signInAs(role, { locale = 'fr', hash = '/?tab=home', viewport = { width: W, height: H } } = {}) {
  const s = await session(role);
  await page.setViewport({ ...viewport, deviceScaleFactor: 1, hasTouch: viewport.width < 1100, isMobile: viewport.width < 800 });
  await page.goto(APP + '/#/auth', { waitUntil: 'domcontentloaded' });
  await page.evaluate((value, lng) => { localStorage.clear(); localStorage.setItem('date-harvest-hub-session', JSON.stringify(value)); localStorage.setItem('i18nextLng', lng); }, s, locale);
  await page.goto(APP + '/#' + hash, { waitUntil: 'domcontentloaded' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await settle();
}
const go = async (hash, hold = 0) => { await page.evaluate((h) => { window.location.hash = '#' + h; }, hash); await settle(); if (hold) await sleep(hold); };

/** Smoothly scroll the main content down and back, the way a person reads a page. */
async function browse(ms) {
  const steps = Math.max(1, Math.round(ms / 60));
  const max = await page.evaluate(() => Math.max(0, document.scrollingElement.scrollHeight - innerHeight));
  if (max < 40) { await sleep(ms); return; }
  const depth = Math.min(max, 1400);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; const y = depth * (t < 0.5 ? (1 - Math.cos(t * 2 * Math.PI)) / 2 : (1 - Math.cos(t * 2 * Math.PI)) / 2);
    await page.evaluate((v) => window.scrollTo(0, v), y);
    await sleep(60);
  }
  await page.evaluate(() => window.scrollTo(0, 0));
}

async function pointAt(handle) {
  await handle.evaluate((n) => n.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const box = await handle.boundingBox();
  if (!box) return false;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 });
  await sleep(350);
  return true;
}
async function findByText(label, selector = 'button, [role="tab"], a', exact = false) {
  const handle = await page.evaluateHandle((target, css, whole) => [...document.querySelectorAll(css)].find((el) => {
    const v = el.innerText?.trim().toLowerCase() ?? ''; const w = target.toLowerCase();
    return el.getClientRects().length > 0 && !el.disabled && (whole ? v === w : v.includes(w));
  }) ?? null, label, selector, exact);
  return handle.asElement();
}
async function click(label, opts = {}) {
  const el = await findByText(label, opts.selector, opts.exact);
  if (!el) throw Error(`"${label}" not on screen`);
  await pointAt(el);
  await el.click();
  await sleep(opts.after ?? 900);
}
const tryClick = async (label, opts) => { try { await click(label, opts); return true; } catch { return false; } };
/** Type into a labelled input visibly, one key at a time. */
async function typeInto(label, value) {
  const handle = await page.evaluateHandle((target) => {
    const node = [...document.querySelectorAll('label')].find((l) => l.innerText.trim().replace(/\s*\*$/, '').startsWith(target));
    return node && document.getElementById(node.getAttribute('for'));
  }, label);
  const el = handle.asElement();
  if (!el) throw Error(`field "${label}" not on screen`);
  await pointAt(el);
  await el.click({ clickCount: 3 });
  await el.type(String(value), { delay: 70 });
  await sleep(300);
}

let recorder = null, clipIndex = 0;
async function record(key) {
  const file = path.join(CLIPS, `${String(++clipIndex).padStart(2, '0')}-${key}.webm`);
  recorder = await page.screencast({ path: file, ffmpegPath: FFMPEG, fps: 25, quality: 24 });
  report.clips.push(file);
  await sleep(300);
}
async function stop() { if (recorder) { await sleep(300); await recorder.stop(); recorder = null; } }

// ---------- Scenes ----------
const SCENES = [
  { key: 'intro', role: 'directeur_usine', hash: '/?tab=home', run: async () => {
    await card('Démonstration produit', 'Date Harvest Hub', "Le système d'exploitation de l'usine de dattes : de la réception du fournisseur jusqu'à l'expédition client.");
    await sleep(6500);
    await card('Le fil d\'une journée', 'Un lot, toute l\'usine', 'Réception · Qualité · Stockage · Nettoyage · Fumigation · Triage · Conditionnement · Expédition');
    await sleep(5500); await card(); await sleep(800);
  } },
  { key: 'reception-home', role: 'operateur_reception', hash: '/?tab=home', run: async () => {
    await card('Étape 1 · Réception', 'Le poste de réception', "L'opérateur voit d'abord ce qu'il doit faire maintenant."); await sleep(3500); await card(); await sleep(600);
    await caption('Opérateur réception · tablette', "Accueil orienté tâche : la prochaine action, les livraisons du jour et ce qui bloque, sans menu ERP.");
    await browse(9000);
    await go('/?tab=receptions', 1500);
    await caption('Réceptions du jour', 'Chaque camion du jour, son poids net et son statut qualité, en un coup d\'œil.');
    await browse(8000);
  } },
  { key: 'reception-live', role: 'operateur_reception', hash: '/?tab=receptions', run: async () => {
    await caption('Nouvelle réception · en direct', 'Saisie guidée en trois étapes : fournisseur, pesée, vérification.');
    await page.mouse.move(900, 300); await sleep(1200);
    await click('Nouvelle réception', { exact: true, after: 1500 });
    await waitText('Fournisseur & livraison');
    const supplierBtn = await page.$('[aria-label="Fournisseur"]');
    await pointAt(supplierBtn); await supplierBtn.click(); await page.waitForSelector('[cmdk-input]'); await sleep(500);
    await page.type('[cmdk-input]', 'Oasis Nefta', { delay: 90 }); await sleep(700);
    await click('Domaine Oasis Nefta', { selector: '[cmdk-item]' });
    await typeInto('N° bon de livraison', 'BL-2026-0431');
    await typeInto('Immatriculation', '214 TU 7781');
    await click('Deglet Nour', { selector: '[role="radio"]', after: 500 });
    await click('Tamar', { selector: '[role="radio"]', after: 500 });
    await click('Manuelle traditionnelle', { selector: '[role="radio"]', after: 700 });
    await caption('Étape 1 · Fournisseur', 'Variété, maturité et mode de récolte en grands boutons tactiles.');
    await sleep(1500);
    await click('Continuer', { after: 1500 });
    await until(() => page.$('[aria-label="Mode de pesée"]'), 15_000);
    await caption('Étape 2 · Pesée', 'Brut, tare et net calculé. La provenance du poids reste visible : bascule ou saisie manuelle.');
    await typeInto('Poids brut', '2140');
    await typeInto('Tare', '160');
    await typeInto('Poids annoncé', '1990');
    await typeInto('Nombre de supports', '6');
    await typeInto("Température à l'arrivée", '23');
    await until(async () => (await page.evaluate(() => document.querySelector('[aria-label="Zone de stockage temporaire"]')?.innerText ?? '')).length > 1, 10_000);
    const input = await page.$('input[type="file"]');
    const file = path.join(os.tmpdir(), `demo-${randomUUID()}.jpg`);
    writeFileSync(file, Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z', 'base64'));
    await input.uploadFile(file); await sleep(600); await input.uploadFile(file);
    await caption('Photos obligatoires', 'Le bon de livraison est photographié depuis la tablette. Sans photo, pas de validation.');
    await until(() => hasText('Photos obligatoires ajoutées'), 10_000);
    await browse(4000);
    await click('Continuer', { after: 1500 });
    await waitText('Provenance du poids');
    await caption('Étape 3 · Vérification', "Tout est relu avant d'engager le stock.");
    await browse(5000);
    await click('Confirmer la réception', { after: 1500 });
    await until(() => page.$('[data-testid="reception-number"]'), 20_000);
    data.liveReception = await page.$eval('[data-testid="reception-number"]', (n) => n.innerText.trim()).catch(() => null);
    await caption('Réception confirmée par le serveur', 'Le lot est créé et part en quarantaine : il ne compte pas comme stock disponible avant la décision qualité.');
    await sleep(6000);
  } },
  { key: 'qc', role: 'inspecteur_qualite', hash: '/?tab=receptions', run: async () => {
    await card('Étape 2 · Contrôle qualité', 'Seule la qualité libère le stock', 'Mesures, défauts, échantillon labo, puis signature par code PIN.'); await sleep(4000); await card(); await sleep(600);
    await caption('File de contrôle qualité', "L'inspecteur voit les livraisons en attente, la plus ancienne en premier.");
    await click('Contrôle QC', { after: 2000 });
    const number = data.liveReception;
    if (number) await until(() => hasText(number), 20_000);
    const action = await page.evaluateHandle((num) => [...document.querySelectorAll('button')].filter((b) => b.getClientRects().length > 0)
      .find((b) => /Lancer QC|Reprendre/.test(b.innerText) && (!num || b.parentElement.innerText.includes(num))) ?? null, number);
    if (!action.asElement()) throw Error('QC action not found');
    await pointAt(action.asElement()); await action.asElement().click(); await sleep(1500);
    if (await page.evaluate(() => [...document.querySelectorAll('[role="dialog"] button')].some((b) => b.innerText.includes('Démarrer')))) {
      const name = await page.evaluateHandle(() => [...document.querySelectorAll('label')].find((l) => l.innerText.startsWith('Inspecteur principal'))?.parentElement.querySelector('input'));
      if (name.asElement()) { await pointAt(name.asElement()); await name.asElement().type('S. Gharbi', { delay: 80 }); }
      await click('Démarrer', { after: 1500 });
    }
    await page.waitForSelector('input[placeholder="%"]', { timeout: 20_000 });
    await caption('Mesures', 'Humidité et calibre saisis une fois, appliqués à tous les lots de la livraison.');
    for (const el of await page.$$('input[placeholder="%"]')) {
      if (await el.evaluate((n) => !n.value && !n.readOnly && n.getClientRects().length > 0)) { await pointAt(el); await el.type('21', { delay: 120 }); }
    }
    const [caliber] = await page.$$('input[placeholder="mm"]');
    if (caliber) { await pointAt(caliber); await caliber.type('45', { delay: 120 }); }
    await tryClick('Appliquer à tous');
    await sleep(1200);
    if (await tryClick('3 · Labo', { after: 1200 })) {
      await caption('Laboratoire', 'Premier lot de ce fournisseur : un échantillon aflatoxines est demandé.');
      const analysis = await findByText('Aflatoxines', '[role="dialog"] button', true);
      if (analysis) {
        await pointAt(analysis); await analysis.click(); await sleep(600);
        const loc = await page.evaluateHandle(() => [...document.querySelectorAll('label')].find((l) => l.innerText.startsWith('Emplacement de l'))?.parentElement.querySelector('input'));
        if (loc.asElement()) { await pointAt(loc.asElement()); await loc.asElement().type('Frigo labo', { delay: 70 }); }
      }
      await sleep(1500);
    }
    await page.waitForSelector('[data-testid="qc-checklist"]', { timeout: 15_000 });
    await caption('Grille qualité', 'Chaque point de la grille publiée est répondu. Une grille incomplète bloque la décision.');
    for (const b of await page.$$('[data-testid="qc-checklist"] button[aria-label$=": conforme"]')) { await pointAt(b); await b.click(); await sleep(250); }
    await sleep(800);
    await click('Valider la décision', { after: 1500 });
    await caption('Signature', "La libération exige le code PIN personnel de l'inspecteur. Le serveur vérifie aussi la séparation des tâches.");
    await until(() => page.evaluate(() => [...document.querySelectorAll('button')].some((b) => b.innerText.includes('Signer et libérer'))), 15_000);
    for (const digit of PIN) {
      const key = await page.evaluateHandle((d) => {
        const confirm = [...document.querySelectorAll('button')].find((b) => b.innerText.includes('Signer et libérer'));
        const pad = confirm.closest('.rounded-lg.border') ?? confirm.parentElement.parentElement;
        return [...pad.querySelectorAll('button')].find((b) => b.innerText.trim() === d) ?? null;
      }, digit);
      if (key.asElement()) { await pointAt(key.asElement()); await key.asElement().click(); await sleep(200); }
    }
    await sleep(600);
    await click('Signer et libérer', { after: 2500 });
    await caption('Lot libéré', 'Le stock devient disponible seulement maintenant, après confirmation du serveur.');
    await sleep(5000);
  } },
  { key: 'storage', role: 'magasinier_wms', hash: '/?tab=storage', run: async () => {
    await card('Étape 3 · Stockage', 'Zones, températures, quarantaine', 'Le stock bloqué ou en quarantaine n\'est jamais compté comme disponible.'); await sleep(4000); await card(); await sleep(600);
    await caption('Magasinier · zones de stockage', 'Capacité, température et occupation de chaque chambre froide.');
    await browse(12000);
    await go('/?tab=stock-lots', 800);
    await caption('Lots en stock', 'Chaque lot avec son statut qualité, sa zone et sa quantité réelle.');
    await browse(10000);
  } },
  { key: 'cleaning', role: 'operateur_nettoyage', hash: '/?tab=production&view=nettoyage', run: async () => {
    await card('Étape 4 · Transformation', 'Nettoyage', 'Poids entrée, poids sortie, déchets : la balance matière reste juste.'); await sleep(3800); await card(); await sleep(600);
    await caption('Opérateur nettoyage', 'Les cycles en cours et terminés, avec le rendement de chaque lot.');
    await browse(14000);
  } },
  { key: 'fumigation', role: 'operateur_fumigation', hash: '/?tab=production&view=fumigation', run: async () => {
    await caption('Fumigation · point critique (CCP)', 'Chambre, protocole, dose appliquée, photo de disposition et relevés capteurs.');
    await browse(9000);
    const cycle = await findByText('FU-01', 'button, [role="button"], tr, [data-cycle-id], .cursor-pointer');
    if (cycle) { await pointAt(cycle); await cycle.click(); await sleep(1800); }
    await caption('Cycle en cours', "Le cycle ne peut être signé qu'après la durée minimale du protocole : le Deglet Nour premium attend ce CCP avant le triage.");
    await browse(9000);
    await page.keyboard.press('Escape'); await sleep(500);
  } },
  { key: 'hydration-triage', role: 'operateur_triage_ia', hash: '/?tab=production&view=triage', run: async () => {
    await caption('Triage en catégories', 'Extra, Catégorie I, Catégorie II et rebut : chaque kilo est pesé et crée un sous-lot traçable.');
    await browse(13000);
    await go('/?tab=production&view=hydratation', 600);
    await caption('Hydratation', "Programme proposé selon l'humidité mesurée à l'entrée ; toute dérogation doit être justifiée.");
    await browse(8000);
  } },
  { key: 'production', role: 'responsable_production', hash: '/?tab=production', run: async () => {
    await card('Supervision', 'Responsable production', 'Files de travail, exceptions et ordres de fabrication.'); await sleep(3500); await card(); await sleep(600);
    await caption('Aujourd\'hui en production', 'Ce qui tourne, ce qui attend, ce qui bloque, par étape.');
    await browse(9000);
    await go('/?tab=production&view=orders', 600);
    await caption('Ordres de fabrication', 'Planification, allocation des lots libérés et suivi des quantités.');
    await browse(7000);
    await go('/?tab=production&view=balance', 600);
    await caption('Balance matière', 'Entrées, sorties et pertes par étape : aucune quantité ne disparaît.');
    await browse(7000);
  } },
  { key: 'packaging', role: 'responsable_production', hash: '/?tab=packaging', run: async () => {
    await card('Étape 5 · Conditionnement', 'Ordres, étiquettes, palettes', 'Chaque palette porte un SSCC et remonte au lot fournisseur.'); await sleep(3800); await card(); await sleep(600);
    await caption('Conditionnement', 'Ordres de conditionnement issus des sous-lots triés, avec format, ligne et équipe.');
    await browse(10000);
    for (const label of ['Palettes', 'Étiquettes']) {
      if (await tryClick(label, { selector: '[role="tab"], button', after: 1500 })) { await caption('Conditionnement · ' + label, label === 'Palettes' ? 'Palettes scellées et stock de produits finis.' : 'Étiquettes validées avant tout démarrage de ligne.'); await browse(6000); }
    }
  } },
  { key: 'logistics', role: 'responsable_logistique', hash: '/?tab=logistics', run: async () => {
    await card('Étape 6 · Expédition & export', 'Du quai au client', "Bons d'expédition, contrats export et certificats d'analyse."); await sleep(3800); await card(); await sleep(600);
    await caption('Logistique', 'Expéditions préparées, chargées et livrées, avec leurs documents.');
    await browse(10000);
    await go('/?tab=export', 600);
    await caption('Export', 'Contrats, commandes export et certificats COA liés aux lots expédiés.');
    await browse(9000);
  } },
  { key: 'quality', role: 'responsable_qualite', hash: '/?tab=quality', run: async () => {
    await caption('Responsable qualité', 'Non-conformités, HACCP et décisions qualité au même endroit.');
    await browse(12000);
    await go('/?tab=alerts', 600);
    await caption('Alertes', "Les alertes de l'usine avec leur cause, pour agir vite.");
    await browse(7000);
  } },
  { key: 'director', role: 'directeur_usine', hash: '/?tab=home', run: async () => {
    await card('Direction', 'Des chiffres fiables, avec leur source', 'Chaque indicateur indique sa période et permet de descendre jusqu\'au lot.'); await sleep(4000); await card(); await sleep(600);
    await caption('Directeur d\'usine', "La vue d'ensemble : volumes reçus, stock libéré, production et alertes.");
    await browse(11000);
    await go('/?tab=live', 600);
    await caption('Usine en direct', 'Ce qui se passe maintenant, poste par poste.');
    await browse(8000);
    await go('/?tab=analytics', 600);
    await caption('Analyses', 'Rendements, qualité fournisseurs et coûts sur la période choisie.');
    await browse(10000);
  } },
  { key: 'passport', role: 'directeur_usine', hash: '/?tab=home', run: async () => {
    if (!data.passport) throw Error('no lot for the passport');
    await go('/passport/' + encodeURIComponent(data.passport), 800);
    await caption('Passeport du lot', 'La traçabilité complète d\'un lot : fournisseur, contrôles, transformations, jusqu\'au client.');
    await browse(14000);
  } },
  { key: 'arabic', role: 'directeur_usine', hash: '/?tab=home', locale: 'ar', run: async () => {
    await caption('العربية · واجهة من اليمين إلى اليسار', "L'application complète en arabe, mise en page inversée automatiquement. Aussi en anglais.");
    await browse(9000);
    await go('/?tab=storage', 600);
    await browse(7000);
  } },
  { key: 'phone', role: 'operateur_reception', hash: '/?tab=home', viewport: { width: 400, height: 800 }, run: async () => {
    await caption('Sur téléphone', 'Le même poste sur un téléphone, avec la barre du bas.');
    await browse(9000);
    await go('/?tab=receptions', 600);
    await browse(7000);
  } },
  { key: 'outro', role: 'directeur_usine', hash: '/?tab=home', run: async () => {
    await card('Date Harvest Hub', 'Une usine, un fil, une vérité', 'Multi-sites · Français, arabe, anglais · Tablette, téléphone et bureau');
    await sleep(7000);
  } },
].filter((s) => !ONLY || ONLY.split(',').some((o) => s.key.includes(o)));

async function runScene(scene) {
  const started = Date.now();
  try {
    await signInAs(scene.role, { locale: scene.locale || 'fr', hash: scene.hash, viewport: scene.viewport });
    await page.evaluate(OVERLAY);
    await page.mouse.move((scene.viewport?.width ?? W) - 80, 120);
    await record(scene.key);
    await scene.run();
    await caption(); await sleep(400);
    report.scenes.push({ key: scene.key, ok: true, seconds: Math.round((Date.now() - started) / 1000) });
    console.log('SCENE ok   ' + scene.key);
  } catch (error) {
    report.scenes.push({ key: scene.key, ok: false, error: String(error.message).slice(0, 300) });
    console.log('SCENE FAIL ' + scene.key + ': ' + error.message.slice(0, 200));
    await page.screenshot({ path: path.join(OUT, `fail-${scene.key}.png`) }).catch(() => undefined);
  } finally {
    await stop().catch(() => undefined);
    persist();
  }
}

const dbPath = path.join(os.tmpdir(), 'dhh-demo-video-' + process.pid);
try {
  for (const url of [API + '/api/health', APP]) if (await fetch(url).then(() => true).catch(() => false)) throw Error('Private port is occupied: ' + url);
  if (!existsSync('server-dist/index.js')) throw Error('Run npm run server:build first.');
  mkdirSync(dbPath, { recursive: true });
  start(MONGOD, ['--replSet', 'rs-demo', '--port', String(MONGO_PORT), '--bind_ip', '127.0.0.1', '--dbpath', dbPath], 'mongod.log');
  const mongoose = (await import('mongoose')).default;
  if (!await until(async () => {
    const c = await mongoose.createConnection(`mongodb://127.0.0.1:${MONGO_PORT}/?directConnection=true`, { serverSelectionTimeoutMS: 1000 }).asPromise();
    try {
      await c.db.admin().command({ replSetInitiate: { _id: 'rs-demo', members: [{ _id: 0, host: `127.0.0.1:${MONGO_PORT}` }] } }).catch((e) => { if (!/already/.test(e.message)) throw e; });
      return (await c.db.admin().command({ replSetGetStatus: 1 }).catch(() => null))?.myState === 1;
    } finally { await c.close(); }
  }, 60_000)) throw Error('Replica set did not start.');
  start(process.execPath, ['server-dist/index.js'], 'api.log');
  start(process.execPath, [path.join(path.dirname(createRequire(import.meta.url).resolve('vite/package.json')), 'bin/vite.js'), '--host', '127.0.0.1', '--port', '8183', '--strictPort'], 'vite.log');
  for (const url of [API + '/api/health', APP]) if (!await until(() => fetch(url).then((r) => r.ok), 90_000)) throw Error('Private stack unavailable: ' + url);
  await assertTestStack(API);
  if (spawnSync(process.execPath, ['scripts/seed-test-actors.mjs'], { env, stdio: 'ignore', windowsHide: true }).status) throw Error('Seeding test actors failed.');
  await seed();
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', `--window-size=${W},${H}`, '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost, EXCLUDE 127.0.0.1'] });
  page = await browser.newPage();
  page.setDefaultNavigationTimeout(120_000);
  page.on('dialog', (d) => void d.accept());
  // Warm Vite so no scene records a cold compile.
  await signInAs('directeur_usine', { hash: '/?tab=home' });
  for (const h of ['/?tab=receptions', '/?tab=production', '/?tab=packaging', '/?tab=logistics', '/?tab=storage', '/?tab=analytics', '/?tab=export', '/?tab=quality']) await go(h);
  for (const scene of SCENES) { console.log('SCENE ' + scene.key); await runScene(scene); }
} catch (error) {
  report.fatal = error.message; console.error(error);
} finally {
  await browser?.close().catch(() => undefined);
  for (const child of owned.reverse()) child.kill();
  await sleep(1500);
  try { rmSync(dbPath, { recursive: true, force: true }); } catch { /* mongod may still hold files briefly */ }
  report.finishedAt = new Date().toISOString();
  persist();
}
console.log(`${report.scenes.filter((s) => s.ok).length}/${report.scenes.length} scenes recorded; seed failures: ${report.seed.filter((s) => !s.ok).length}. See ${OUT}/report.json`);
