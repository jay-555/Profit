/**
 * HospitalityOS Design Sample — Screenshot Capture Script
 * Run: node capture-screenshots.js
 * Requires: puppeteer (npm install puppeteer --save-dev)
 * Server must be running at http://localhost:4321
 */

const puppeteer = require('puppeteer');
const path = require('path');
const fs = require('fs');

const BASE_URL = 'http://localhost:4321';
const OUT_DIR = path.join(__dirname, 'screenshots');

const VIEWPORTS = [
  { name: '1440', width: 1440, height: 900 },
  { name: '1024', width: 1024, height: 768 },
  { name: '768',  width: 768,  height: 1024 },
  { name: '390',  width: 390,  height: 844 },
];

async function wait(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function capture(page, filename) {
  await wait(600); // let fonts/images settle
  const fullPath = path.join(OUT_DIR, filename);
  await page.screenshot({ path: fullPath, fullPage: false });
  console.log(`  ✓ ${filename}`);
  return fullPath;
}

(async () => {
  if (!fs.existsSync(OUT_DIR)) fs.mkdirSync(OUT_DIR, { recursive: true });

  const browser = await puppeteer.launch({
    headless: 'new',
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    for (const vp of VIEWPORTS) {
      console.log(`\n📐 Viewport ${vp.width}×${vp.height}`);
      const page = await browser.newPage();
      await page.setViewport({ width: vp.width, height: vp.height, deviceScaleFactor: 1 });

      // ── MANAGER DASHBOARD (default view) ──────────────────────────────
      await page.goto(BASE_URL, { waitUntil: 'networkidle0', timeout: 30000 });
      await wait(800);
      await capture(page, `ss-dashboard-${vp.name}.png`);

      // ── OPEN SIDEBAR DRAWER (tablet/mobile only) ─────────────────────
      if (vp.width <= 1100) {
        const menuBtn = await page.$('[data-action="toggle-sidebar"]');
        if (menuBtn) {
          await menuBtn.click();
          await wait(500);
          await capture(page, `ss-dashboard-${vp.name}-drawer.png`);
          // close drawer
          const overlay = await page.$('.sidebar-overlay');
          if (overlay) await overlay.click();
          await wait(300);
        }
      }

      // ── POS TERMINAL (light mode) ─────────────────────────────────────
      const posLink = await page.$('[data-nav="pos"]');
      if (posLink) {
        await posLink.click();
        await wait(800);
      } else {
        // fallback: click POS in sidebar
        await page.evaluate(() => {
          document.querySelectorAll('[data-nav]').forEach(el => {
            if (el.dataset.nav === 'pos') el.click();
          });
        });
        await wait(800);
      }
      await capture(page, `ss-pos-${vp.name}-light.png`);

      // ── ADD AN ITEM TO CART ───────────────────────────────────────────
      const dishBtn = await page.$('.dish-card');
      if (dishBtn) {
        await dishBtn.click();
        await wait(400);
        // If variant modal opened, pick first option and confirm
        const variantConfirm = await page.$('[data-action="confirm-variant"]');
        if (variantConfirm) {
          // select first radio
          const firstRadio = await page.$('.variant-option input[type="radio"]');
          if (firstRadio) await firstRadio.click();
          await wait(200);
          await variantConfirm.click();
          await wait(400);
        }
        await capture(page, `ss-pos-${vp.name}-cart.png`);
      }

      // ── POS DARK MODE (kitchen mode) ─────────────────────────────────
      const darkToggle = await page.$('[data-action="toggle-dark"]');
      if (darkToggle) {
        await darkToggle.click();
        await wait(500);
        await capture(page, `ss-pos-${vp.name}-dark.png`);
        // reset dark mode
        await darkToggle.click();
        await wait(300);
      }

      await page.close();
    }

    console.log('\n✅ All screenshots saved to design-sample/screenshots/');
  } finally {
    await browser.close();
  }
})();
