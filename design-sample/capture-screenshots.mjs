/**
 * HospitalityOS Design Sample — Screenshot Capture Script (ESM)
 * Run from project root: node design-sample/capture-screenshots.mjs
 * Uses puppeteer already in /node_modules
 * Server must be running at http://localhost:4321
 */

import puppeteer from 'puppeteer';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = 'http://localhost:4321';
const OUT_DIR = path.join(__dirname, 'screenshots');

const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1024', width: 1024, height: 768 },
  { name: '768',  width: 768,  height: 1024 },
  { name: '390',  width: 390,  height: 844  },
];

async function wait(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function capture(page, filename) {
  await wait(700);
  const fullPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: fullPath, fullPage: false });
  console.log(`  ✓ ${filename}`);
}

if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

const browser = await puppeteer.launch({
  headless: 'new',
  args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-web-security'],
});

for (const vp of VIEWPORTS) {
  console.log(`\n📐 Viewport ${vp.width}×${vp.height}`);
  const page = await browser.newPage();
  await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 1 });

  // ── MANAGER DASHBOARD ──────────────────────────────────────────────
  await page.goto(BASE_URL, { waitUntil: 'networkidle0', timeout: 30000 });
  await wait(1200);
  await capture(page, `ss-dashboard-${vp.name}.png`);

  // ── SIDEBAR DRAWER (tablet/mobile) ─────────────────────────────────
  if (vp.width <= 1100) {
    await page.evaluate(() => {
      const btn = document.querySelector('[data-action="toggle-sidebar"]');
      if (btn) btn.click();
    });
    await wait(500);
    await capture(page, `ss-dashboard-${vp.name}-drawer.png`);
    // close
    await page.evaluate(() => {
      const overlay = document.querySelector('.sidebar-overlay');
      if (overlay) overlay.click();
    });
    await wait(400);
  }

  // ── POS TERMINAL (light) ───────────────────────────────────────────
  await page.evaluate(() => {
    const posLink = document.querySelector('[data-nav="pos"]');
    if (posLink) posLink.click();
  });
  await wait(1000);
  await capture(page, `ss-pos-${vp.name}-light.png`);

  // ── ADD ITEM TO CART ───────────────────────────────────────────────
  await page.evaluate(() => {
    const card = document.querySelector('.dish-card');
    if (card) card.click();
  });
  await wait(500);
  // handle variant modal if visible
  const modalVisible = await page.evaluate(() =>
    !!document.querySelector('.modal-overlay:not([hidden])')
  );
  if (modalVisible) {
    await page.evaluate(() => {
      const r = document.querySelector('.variant-option input[type="radio"]');
      if (r) r.click();
    });
    await wait(200);
    await page.evaluate(() => {
      const btn = document.querySelector('[data-action="confirm-variant"]');
      if (btn) btn.click();
    });
    await wait(400);
  }
  await capture(page, `ss-pos-${vp.name}-cart.png`);

  // ── DARK / KITCHEN MODE ────────────────────────────────────────────
  await page.evaluate(() => {
    const btn = document.querySelector('[data-action="toggle-dark"]');
    if (btn) btn.click();
  });
  await wait(500);
  await capture(page, `ss-pos-${vp.name}-dark.png`);
  // reset
  await page.evaluate(() => {
    const btn = document.querySelector('[data-action="toggle-dark"]');
    if (btn) btn.click();
  });

  await page.close();
}

await browser.close();
console.log('\n✅ All screenshots saved to design-sample/screenshots/');
