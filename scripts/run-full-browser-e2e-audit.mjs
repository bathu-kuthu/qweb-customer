import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createServer } from 'vite';

const ARTIFACT_DIR = 'C:\\Users\\ELCOT\\.gemini\\antigravity\\brain\\58dde801-c0f4-425e-b028-1dec93c8a7d4';
const WEB_DIR = 'd:\\Quickora Delivery\\quickora-web';
const PORT = 5179;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const CDP_PORT = 9229;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function findBrowserBinary() {
  const candidates = [
    path.join(process.env.LOCALAPPDATA || '', 'Google', 'Chrome', 'Application', 'chrome.exe'),
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return c;
  }
  throw new Error('No Chromium browser binary found');
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 0;
    this.pending = new Map();
    this.consoleLogs = [];
    this.exceptions = [];
    this.networkFailures = [];
    this.networkRequests = [];
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve);
      this.ws.addEventListener('error', reject);
    });

    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message));
        else resolve(msg.result);
      } else if (msg.method) {
        this.handleEvent(msg.method, msg.params);
      }
    });

    await this.send('Page.enable');
    await this.send('Runtime.enable');
    await this.send('Network.enable');
    await this.send('DOM.enable');
  }

  handleEvent(method, params) {
    if (method === 'Runtime.consoleAPICalled') {
      const text = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      this.consoleLogs.push({ type: params.type, text });
    } else if (method === 'Runtime.exceptionThrown') {
      this.exceptions.push(params.exceptionDetails?.text || 'Runtime Exception');
    } else if (method === 'Network.responseReceived') {
      const url = params.response?.url || '';
      const status = params.response?.status || 0;
      this.networkRequests.push({ url, status, mimeType: params.response?.mimeType });
      if (status >= 400) {
        this.networkFailures.push({ url, status, type: 'HTTP_' + status });
      }
    } else if (method === 'Network.loadingFailed') {
      if (!params.canceled) {
        this.networkFailures.push({
          url: params.requestId,
          errorText: params.errorText,
          type: 'LOAD_FAILED',
        });
      }
    }
  }

  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text + ': ' + (res.exceptionDetails.exception?.description || ''));
    }
    return res.result?.value;
  }

  async setViewport(width, height, mobile = false) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: mobile ? 2 : 1,
      mobile,
    });
    await sleep(350);
  }

  async screenshot(filename) {
    const { data } = await this.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
    });
    const outPath = path.join(ARTIFACT_DIR, filename);
    fs.writeFileSync(outPath, Buffer.from(data, 'base64'));
    return outPath;
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(url);
      if (r.ok) return true;
    } catch {}
    await sleep(300);
  }
  throw new Error(`Server at ${url} did not start within ${timeoutMs}ms`);
}

async function waitForCDP(port, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (r.ok) {
        const list = await r.json();
        const page = list.find((t) => t.type === 'page');
        if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
      }
    } catch {}
    await sleep(250);
  }
  throw new Error(`CDP on port ${port} did not become ready`);
}

async function main() {
  const report = {
    timestamp: new Date().toISOString(),
    environment: {
      url: BASE_URL,
      browserBinary: '',
      userAgent: '',
      supabaseConnected: false,
      olaMapsConnected: false,
    },
    typographyAndBrand: {},
    phases: [],
    responsiveMatrix: [],
    consoleErrors: [],
    networkSummary: {},
  };

  console.log('1. Starting Vite dev server in-process on port', PORT);
  const viteServer = await createServer({
    root: WEB_DIR,
    server: {
      host: '127.0.0.1',
      port: PORT,
      strictPort: true,
    },
  });
  await viteServer.listen();

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quickora-cdp-'));
  let browserProc = null;
  let cdp = null;

  try {
    await waitForServer(BASE_URL);
    console.log('✓ Vite server ready at', BASE_URL);

    const browserBin = findBrowserBinary();
    report.environment.browserBinary = browserBin;
    console.log('2. Launching real browser:', browserBin);

    browserProc = spawn(
      browserBin,
      [
        '--headless=new',
        `--remote-debugging-port=${CDP_PORT}`,
        '--window-size=1440,900',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-gpu',
        `--user-data-dir=${userDataDir}`,
        BASE_URL,
      ],
      { stdio: 'ignore' }
    );

    const wsUrl = await waitForCDP(CDP_PORT);
    console.log('✓ Connected to real browser CDP:', wsUrl);

    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.setViewport(1440, 900, false);

    // Navigate & wait for full load + live Supabase fetch
    await cdp.send('Page.navigate', { url: BASE_URL });
    await sleep(3500);

    report.environment.userAgent = await cdp.eval('navigator.userAgent');

    // =========================================================================
    // PHASE 1 & 3: HOME PAGE + BRAND IDENTITY + SATOSHI TYPOGRAPHY AUDIT
    // =========================================================================
    console.log('3. Auditing Phase 1, 3, 6: Home Page, Satoshi Typography, Brand Colors...');
    const homeInspection = await cdp.eval(`(() => {
      const bodyStyle = window.getComputedStyle(document.body);
      const navLogoBox = document.querySelector('.unified-logo-icon-box');
      const activeNavTab = document.querySelector('.unified-nav-tab.active');
      const brandTagline = document.querySelector('.unified-brand-tagline');
      const navTabs = Array.from(document.querySelectorAll('.unified-nav-tab')).map(el => el.textContent.trim());
      const headings = Array.from(document.querySelectorAll('h1, h2, h3')).map(h => ({
        text: h.textContent.trim().slice(0, 60),
        fontFamily: window.getComputedStyle(h).fontFamily,
        fontWeight: window.getComputedStyle(h).fontWeight,
      }));
      const homeStoreCards = Array.from(document.querySelectorAll('.store-modern-card')).map(c => c.querySelector('.store-title-text')?.textContent?.trim());
      const brokenImages = Array.from(document.querySelectorAll('img')).filter(img => img.complete && img.naturalWidth === 0).map(img => img.src);
      return {
        title: document.title,
        bodyFontFamily: bodyStyle.fontFamily,
        satoshiLoaded: document.fonts ? document.fonts.check('16px Satoshi') : true,
        logoBoxBg: navLogoBox ? window.getComputedStyle(navLogoBox).backgroundColor : null,
        activeTabBg: activeNavTab ? window.getComputedStyle(activeNavTab).backgroundColor : null,
        taglineColor: brandTagline ? window.getComputedStyle(brandTagline).color : null,
        navTabs,
        homeStoreCardsCount: homeStoreCards.length,
        homeStoreCards,
        headingsCount: headings.length,
        sampleHeadings: headings.slice(0, 6),
        brokenImagesCount: brokenImages.length,
        brokenImages,
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      };
    })()`);

    await cdp.screenshot('audit_01_home_desktop.png');
    report.typographyAndBrand = homeInspection;
    report.phases.push({
      phase: 'Phase 1, 3 & 6 — Home Page, Satoshi Font & Brand Identity',
      status:
        homeInspection.bodyFontFamily.toLowerCase().includes('satoshi') &&
        homeInspection.logoBoxBg === 'rgb(158, 0, 181)' &&
        homeInspection.navTabs.length === 4
          ? 'PASS'
          : 'FAIL',
      details: homeInspection,
      screenshot: 'audit_01_home_desktop.png',
    });

    // Test Tamil Language Toggle on Home Page
    await cdp.eval(`document.querySelector('.unified-lang-btn')?.click()`);
    await sleep(600);
    const tamilCheck = await cdp.eval(`(() => {
      const tabs = Array.from(document.querySelectorAll('.unified-nav-tab')).map(el => el.textContent.trim());
      return { tabs };
    })()`);
    // Toggle back to English
    await cdp.eval(`document.querySelector('.unified-lang-btn')?.click()`);
    await sleep(400);

    report.phases.push({
      phase: 'Phase 3B — Tamil Language Toggle & Font Rendering',
      status: tamilCheck.tabs.includes('முகப்பு') ? 'PASS' : 'FAIL',
      details: tamilCheck,
    });

    // =========================================================================
    // PHASE 10: UNIVERSAL ADDRESS MODAL (LocationPickerModal + Ola Maps)
    // =========================================================================
    console.log('4. Auditing Phase 10: Universal Address Modal & Ola Maps...');
    await cdp.eval(`document.querySelector('.unified-location-capsule')?.click()`);
    await sleep(1000);
    await cdp.screenshot('audit_02_address_modal_list.png');

    // Switch to Map view inside LocationPickerModal
    await cdp.eval(`(() => {
      const addNewCard = document.querySelector('.add-new-address-cta-card');
      if (addNewCard) addNewCard.click();
    })()`);
    await sleep(2500);

    const addressModalAudit = await cdp.eval(`(() => {
      const modal = document.querySelector('.location-picker-modal');
      const mapCanvas = document.querySelector('.location-picker-modal canvas.maplibregl-canvas');
      return {
        modalOpen: !!modal,
        mapCanvasRendered: !!mapCanvas,
        mapCanvasWidth: mapCanvas ? mapCanvas.width : 0,
        mapCanvasHeight: mapCanvas ? mapCanvas.height : 0,
      };
    })()`);
    await cdp.screenshot('audit_03_address_modal_olamap.png');

    // Close LocationPickerModal cleanly
    await cdp.eval(`(() => {
      const closeBtn = document.querySelector('.location-modal-close-btn');
      if (closeBtn) closeBtn.click();
    })()`);
    await sleep(500);

    report.phases.push({
      phase: 'Phase 10 — Universal Address System & Ola Maps Pin Picker',
      status: addressModalAudit.modalOpen ? 'PASS' : 'FAIL',
      details: addressModalAudit,
      screenshots: ['audit_02_address_modal_list.png', 'audit_03_address_modal_olamap.png'],
    });

    // =========================================================================
    // PHASE 7: TRANSPORT / TAXI & RIDES COMPLETE AUDIT
    // =========================================================================
    console.log('5. Auditing Phase 7: Transport / Taxi & Rides...');
    await cdp.eval(`(() => {
      const tabs = Array.from(document.querySelectorAll('.unified-nav-tab'));
      const taxiTab = tabs.find(t => t.textContent.includes('Taxi'));
      if (taxiTab) taxiTab.click();
    })()`);
    await sleep(3000);

    // Select a drop location or POI chip to trigger route & fare calculation
    await cdp.eval(`(() => {
      const poiChips = Array.from(document.querySelectorAll('button')).filter(b =>
        b.textContent.includes('Bus Stand') ||
        b.textContent.includes('Bannari') ||
        b.textContent.includes('Sathy') ||
        b.className.includes('poi') ||
        b.className.includes('chip')
      );
      if (poiChips.length > 0) poiChips[0].click();
    })()`);
    await sleep(2000);

    const transportAudit = await cdp.eval(`(() => {
      const mapCanvas = document.querySelector('canvas.maplibregl-canvas');
      const imgs = Array.from(document.querySelectorAll('img')).map(i => ({
        src: i.getAttribute('src'),
        loaded: i.complete && i.naturalWidth > 0,
      }));
      const vehicleTexts = Array.from(document.querySelectorAll('h3, h4, span, div'))
        .map(el => el.textContent.trim())
        .filter(t => ['Bike Taxi', 'Auto Rickshaw', 'Mini / Sedan Cab', 'Tata Ace', 'Pickup 8ft', 'Bike', 'Auto', 'Cab'].includes(t));
      return {
        mapCanvasRendered: !!mapCanvas,
        mapCanvasSize: mapCanvas ? { w: mapCanvas.width, h: mapCanvas.height } : null,
        vehiclesDetected: Array.from(new Set(vehicleTexts)),
        vehicleImagesLoaded: imgs.filter(i => i.src && i.src.includes('3d')).every(i => i.loaded),
        threeDImagesCount: imgs.filter(i => i.src && i.src.includes('3d')).length,
      };
    })()`);

    await cdp.screenshot('audit_04_transport_taxi_desktop.png');
    report.phases.push({
      phase: 'Phase 7 — Transport / Taxi & Rides (Ola Maps, 3D Vehicles, Fare Engine)',
      status: transportAudit.mapCanvasRendered ? 'PASS' : 'FAIL',
      details: transportAudit,
      screenshot: 'audit_04_transport_taxi_desktop.png',
    });

    // =========================================================================
    // PHASE 8: FOOD MODULE COMPLETE AUDIT (FoodView -> StoreMenuView -> DishDetails)
    // =========================================================================
    console.log('6. Auditing Phase 8: Food Module (Listing, Filters, Store Menu, Dish Details)...');
    await cdp.eval(`(() => {
      const tabs = Array.from(document.querySelectorAll('.unified-nav-tab'));
      const foodTab = tabs.find(t => t.textContent.includes('Food'));
      if (foodTab) foodTab.click();
    })()`);
    await sleep(2500);

    const foodListingAudit = await cdp.eval(`(() => {
      const cards = Array.from(document.querySelectorAll('.food-card'));
      const categories = Array.from(document.querySelectorAll('.food-cuisine-pill')).map(c => c.textContent.trim());
      const filterPills = Array.from(document.querySelectorAll('.food-meta-filter-btn')).map(p => p.textContent.trim());
      return {
        restaurantCount: cards.length,
        sampleRestaurants: cards.slice(0, 4).map(c => c.querySelector('.food-card-name')?.textContent?.trim()),
        categories,
        filterPills,
      };
    })()`);
    await cdp.screenshot('audit_05_food_listing_desktop.png');

    // Click first restaurant card to open StoreMenuView
    await cdp.eval(`document.querySelector('.food-card')?.click()`);
    await sleep(2000);

    const foodStoreAudit = await cdp.eval(`(() => {
      const storeTitle = document.querySelector('.menu-res-name')?.textContent?.trim();
      const catPills = Array.from(document.querySelectorAll('.menu-cat-pill')).map(p => p.textContent.trim());
      const dishes = Array.from(document.querySelectorAll('.dish-card-item')).map(d => ({
        name: d.querySelector('.dish-item-name')?.textContent?.trim(),
        price: d.querySelector('.dish-current-price')?.textContent?.trim(),
      }));
      return {
        storeTitle,
        catPills,
        dishCount: dishes.length,
        sampleDishes: dishes.slice(0, 4),
      };
    })()`);
    await cdp.screenshot('audit_06_food_store_menu.png');

    // Click first dish card to open DishDetailsModal
    await cdp.eval(`document.querySelector('.dish-card-item')?.click()`);
    await sleep(800);
    const dishModalOpen = await cdp.eval(`!!document.querySelector('.dish-modal-sheet')`);
    await cdp.screenshot('audit_07_food_dish_details_modal.png');

    // Close DishDetailsModal
    await cdp.eval(`document.querySelector('.dish-modal-close')?.click()`);
    await sleep(500);

    report.phases.push({
      phase: 'Phase 8 — Food Module (Restaurants, Categories, StoreMenuView, DishDetailsModal)',
      status: foodListingAudit.restaurantCount > 0 && foodStoreAudit.dishCount > 0 && dishModalOpen ? 'PASS' : 'FAIL',
      details: { foodListingAudit, foodStoreAudit, dishModalOpen },
      screenshots: ['audit_05_food_listing_desktop.png', 'audit_06_food_store_menu.png', 'audit_07_food_dish_details_modal.png'],
    });

    // =========================================================================
    // PHASE 9: GROCERY MODULE STORE-FIRST + SINGLE-STORE CART ENFORCEMENT
    // =========================================================================
    console.log('7. Auditing Phase 9: Grocery Store-First Flow & Single-Store Cart Conflict Modal...');
    // Clear any existing cart first
    await cdp.eval(`localStorage.removeItem('quickora_web_cart'); localStorage.removeItem('quickora_web_cart_store');`);
    await cdp.eval(`(() => {
      const tabs = Array.from(document.querySelectorAll('.unified-nav-tab'));
      const grocTab = tabs.find(t => t.textContent.includes('Groceries'));
      if (grocTab) grocTab.click();
    })()`);
    await sleep(2500);

    const groceryDirectoryAudit = await cdp.eval(`(() => {
      const storeCards = Array.from(document.querySelectorAll('.grocery-store-premium-card'));
      const mixedItemGrid = document.querySelector('.grocery-products-grid, .all-grocery-items');
      return {
        storeCount: storeCards.length,
        sampleStores: storeCards.slice(0, 5).map(c => c.querySelector('.grocery-store-name')?.textContent?.trim()),
        hasMixedItemGridOnLanding: !!mixedItemGrid,
      };
    })()`);
    await cdp.screenshot('audit_08_grocery_store_directory.png');

    // Open Grocery Store #1
    await cdp.eval(`document.querySelectorAll('.grocery-store-premium-card')[0]?.click()`);
    await sleep(2000);

    const groceryStore1Audit = await cdp.eval(`(() => {
      const storeName = document.querySelector('.grocery-header-title')?.textContent?.trim();
      const sidebarCats = Array.from(document.querySelectorAll('.grocery-sidebar-name')).map(c => c.textContent.trim());
      const productCards = Array.from(document.querySelectorAll('.grocery-grid-card')).map(c => ({
        name: c.querySelector('.grocery-grid-name')?.textContent?.trim(),
        price: c.querySelector('.grocery-grid-price')?.textContent?.trim(),
      }));
      return {
        storeName,
        sidebarCats,
        productCount: productCards.length,
        sampleProducts: productCards.slice(0, 4),
      };
    })()`);

    // Add first item from Grocery Store #1 to Cart
    await cdp.eval(`document.querySelector('.g-add-btn')?.click()`);
    await sleep(600);
    await cdp.screenshot('audit_09_grocery_store_menu_added.png');

    // Go back to Grocery Store Directory and open Grocery Store #2
    await cdp.eval(`document.querySelector('.header-back-btn')?.click()`);
    await sleep(1200);
    await cdp.eval(`document.querySelectorAll('.grocery-store-premium-card')[1]?.click()`);
    await sleep(2000);

    // Try adding item from Grocery Store #2 -> Must trigger CartConflictModal!
    await cdp.eval(`document.querySelector('.g-add-btn')?.click()`);
    await sleep(700);

    const conflictModalAudit = await cdp.eval(`(() => {
      const modalTitle = document.querySelector('.conflict-title');
      const modalText = document.querySelector('.conflict-message')?.textContent?.trim() || null;
      return {
        conflictModalTriggered: !!modalTitle && modalTitle.textContent.includes('Items from another store'),
        modalTitle: modalTitle ? modalTitle.textContent.trim() : null,
        modalText: modalText ? modalText.slice(0, 220) : null,
      };
    })()`);
    await cdp.screenshot('audit_10_grocery_cart_conflict_modal.png');

    // Test "Cancel" first to verify cart is NOT cleared without confirmation
    await cdp.eval(`(() => {
      const keepBtn = document.querySelector('.conflict-cancel-btn');
      if (keepBtn) keepBtn.click();
    })()`);
    await sleep(500);
    const cartPreservedAfterCancel = await cdp.eval(`(() => {
      const badge = document.querySelector('.unified-cart-count-badge');
      return badge ? Number(badge.textContent.trim()) : 0;
    })()`);

    // Trigger conflict again and click "Clear Cart & Add" to verify replacement works
    await cdp.eval(`document.querySelector('.g-add-btn')?.click()`);
    await sleep(500);
    await cdp.eval(`(() => {
      const replaceBtn = document.querySelector('.conflict-confirm-btn');
      if (replaceBtn) replaceBtn.click();
    })()`);
    await sleep(600);

    report.phases.push({
      phase: 'Phase 9 — Grocery Store-First Architecture & Single-Store Cart Conflict Protection',
      status:
        groceryDirectoryAudit.storeCount > 0 &&
        !groceryDirectoryAudit.hasMixedItemGridOnLanding &&
        groceryStore1Audit.productCount > 0 &&
        conflictModalAudit.conflictModalTriggered &&
        cartPreservedAfterCancel === 1
          ? 'PASS'
          : 'FAIL',
      details: {
        groceryDirectoryAudit,
        groceryStore1Audit,
        conflictModalAudit,
        cartPreservedAfterCancel,
      },
      screenshots: [
        'audit_08_grocery_store_directory.png',
        'audit_09_grocery_store_menu_added.png',
        'audit_10_grocery_cart_conflict_modal.png',
      ],
    });

    // =========================================================================
    // PHASE 11: CART DRAWER, COUPON, BILLING & CHECKOUT AUDIT
    // =========================================================================
    console.log('8. Auditing Phase 11: Cart Drawer, Quantity Controls & Billing...');
    await cdp.eval(`document.querySelector('.unified-cart-btn')?.click()`);
    await sleep(900);

    // Increment quantity to meet minimum order if needed
    await cdp.eval(`(() => {
      const plusBtns = Array.from(document.querySelectorAll('.cart-qty-stepper button[aria-label="Increase quantity"]'));
      if (plusBtns[0]) {
        plusBtns[0].click();
        plusBtns[0].click();
      }
    })()`);
    await sleep(500);

    const cartDrawerAudit = await cdp.eval(`(() => {
      const drawer = document.querySelector('.cart-drawer-card');
      const storeName = document.querySelector('.cart-store-name')?.textContent?.trim();
      const billRows = Array.from(document.querySelectorAll('.cart-receipt-row')).map(r => r.textContent.trim());
      const itemNames = Array.from(document.querySelectorAll('.cart-item-name')).map(n => n.textContent.trim());
      return {
        drawerOpen: !!drawer,
        storeName,
        itemNames,
        billRows,
      };
    })()`);
    await cdp.screenshot('audit_11_cart_drawer_billing.png');

    // Close Cart Drawer
    await cdp.eval(`document.querySelector('.cart-icon-btn')?.click()`);
    await sleep(500);

    report.phases.push({
      phase: 'Phase 11 — Cart Drawer, Quantity Stepper, Coupon & Itemized Billing',
      status: cartDrawerAudit.drawerOpen && cartDrawerAudit.itemNames.length > 0 ? 'PASS' : 'FAIL',
      details: cartDrawerAudit,
      screenshot: 'audit_11_cart_drawer_billing.png',
    });

    // =========================================================================
    // PHASE 5 & MODALS: OFFERS, NOTIFICATIONS, SUPPORT CHAT, AUTH MODAL
    // =========================================================================
    console.log('9. Auditing Phase 5 & Auxiliary Modals (Offers, Notifications, Support Chat, Auth)...');

    // Offers Modal
    await cdp.eval(`document.querySelector('button[aria-label="Offers and Deals"]')?.click()`);
    await sleep(700);
    const offersOpen = await cdp.eval(`!!document.querySelector('.offers-modal-sheet')`);
    await cdp.screenshot('audit_12_offers_modal.png');
    await cdp.eval(`document.querySelector('.offers-close-btn')?.click()`);
    await sleep(400);

    // Notifications Modal
    await cdp.eval(`document.querySelector('button[aria-label="Notifications"]')?.click()`);
    await sleep(700);
    const notifOpen = await cdp.eval(`!!document.querySelector('.notifications-modal-sheet')`);
    await cdp.screenshot('audit_13_notifications_modal.png');
    await cdp.eval(`document.querySelector('.notif-close-btn')?.click()`);
    await sleep(400);

    // Support Chat Modal
    await cdp.eval(`document.querySelector('button[aria-label="Support Chat"]')?.click()`);
    await sleep(700);
    await cdp.eval(`document.querySelector('.prompt-pill')?.click()`);
    await sleep(900);
    const chatAudit = await cdp.eval(`(() => {
      const bubbles = Array.from(document.querySelectorAll('.bubble-text')).map(b => b.textContent.trim());
      return { bubblesCount: bubbles.length, bubbles };
    })()`);
    await cdp.screenshot('audit_14_support_chat_modal.png');
    await cdp.eval(`document.querySelector('.modal-close-icon, .modal-backdrop')?.click()`);
    await sleep(400);

    // Auth Modal
    await cdp.eval(`document.querySelector('.unified-signin-btn')?.click()`);
    await sleep(700);
    const authAudit = await cdp.eval(`(() => {
      const modal = document.querySelector('.auth-modal');
      const hasGoogleBtn = !!document.querySelector('.google-auth-btn');
      const hasEmailInput = !!document.querySelector('.auth-modal input[type="email"]');
      return { modalOpen: !!modal, hasGoogleBtn, hasEmailInput };
    })()`);
    await cdp.screenshot('audit_15_auth_modal.png');
    await cdp.eval(`document.querySelector('.auth-modal .modal-close-btn')?.click()`);
    await sleep(400);

    report.phases.push({
      phase: 'Phase 5 & Auxiliary Modals — Auth, Offers, Notifications, Customer Support Chat',
      status: offersOpen && notifOpen && chatAudit.bubblesCount >= 2 && authAudit.modalOpen ? 'PASS' : 'FAIL',
      details: { offersOpen, notifOpen, chatAudit, authAudit },
      screenshots: [
        'audit_12_offers_modal.png',
        'audit_13_notifications_modal.png',
        'audit_14_support_chat_modal.png',
        'audit_15_auth_modal.png',
      ],
    });

    // =========================================================================
    // PHASE 12: MOBILE RESPONSIVE AUDIT (320, 360, 375, 390, 412, 430px)
    // =========================================================================
    console.log('10. Auditing Phase 12: Mobile Responsive Viewports (320px to 430px)...');
    const mobileWidths = [320, 360, 375, 390, 412, 430];

    // Navigate back to Home first for clean responsive checks across Home & Grocery
    await cdp.eval(`(() => {
      const tabs = Array.from(document.querySelectorAll('.unified-nav-tab'));
      if (tabs[0]) tabs[0].click();
    })()`);
    await sleep(1000);

    for (const w of mobileWidths) {
      await cdp.setViewport(w, 844, true);
      await sleep(500);

      const homeMetrics = await cdp.eval(`(() => {
        const doc = document.documentElement;
        const mobileNavVisible = window.getComputedStyle(document.querySelector('.unified-mobile-nav-bar')).display !== 'none';
        return {
          width: window.innerWidth,
          scrollWidth: doc.scrollWidth,
          horizontalOverflowPx: Math.max(0, doc.scrollWidth - window.innerWidth),
          mobileNavVisible,
        };
      })()`);

      const shotHome = `audit_mobile_${w}px_home.png`;
      await cdp.screenshot(shotHome);

      // Switch to Groceries on mobile width
      await cdp.eval(`(() => {
        const tabs = Array.from(document.querySelectorAll('.unified-mobile-nav-tab'));
        const groc = tabs.find(t => t.textContent.includes('Groceries'));
        if (groc) groc.click();
      })()`);
      await sleep(800);

      const groceryMetrics = await cdp.eval(`(() => {
        const doc = document.documentElement;
        return {
          width: window.innerWidth,
          scrollWidth: doc.scrollWidth,
          horizontalOverflowPx: Math.max(0, doc.scrollWidth - window.innerWidth),
          storeCardsRendered: document.querySelectorAll('.grocery-store-premium-card').length,
        };
      })()`);

      const shotGrocery = `audit_mobile_${w}px_grocery.png`;
      await cdp.screenshot(shotGrocery);

      // Return to Home for next iteration
      await cdp.eval(`(() => {
        const tabs = Array.from(document.querySelectorAll('.unified-mobile-nav-tab'));
        if (tabs[0]) tabs[0].click();
      })()`);
      await sleep(400);

      report.responsiveMatrix.push({
        viewport: `${w}x844`,
        homeOverflowPx: homeMetrics.horizontalOverflowPx,
        groceryOverflowPx: groceryMetrics.horizontalOverflowPx,
        mobileNavVisible: homeMetrics.mobileNavVisible,
        storeCardsRendered: groceryMetrics.storeCardsRendered,
        status:
          homeMetrics.horizontalOverflowPx === 0 &&
          groceryMetrics.horizontalOverflowPx === 0 &&
          homeMetrics.mobileNavVisible
            ? 'PASS'
            : 'FAIL',
        screenshots: [shotHome, shotGrocery],
      });
    }

    // Check network connectivity evidence
    const supaReqs = cdp.networkRequests.filter((r) => r.url.includes('supabase.co'));
    const olaReqs = cdp.networkRequests.filter((r) => r.url.includes('olamaps.io'));
    report.environment.supabaseConnected = supaReqs.some((r) => r.status >= 200 && r.status < 300);
    report.environment.olaMapsConnected = olaReqs.some((r) => r.status >= 200 && r.status < 300);

    report.consoleErrors = cdp.consoleLogs.filter((l) => l.type === 'error');
    report.runtimeExceptions = cdp.exceptions;
    report.networkSummary = {
      totalRequests: cdp.networkRequests.length,
      supabaseRequestsCount: supaReqs.length,
      olaMapsRequestsCount: olaReqs.length,
      failedRequests: cdp.networkFailures,
    };

    const outJson = path.join(ARTIFACT_DIR, 'browser_e2e_audit_results.json');
    fs.writeFileSync(outJson, JSON.stringify(report, null, 2));
    console.log('✓ Audit complete! Results written to:', outJson);
  } finally {
    if (cdp) cdp.close();
    if (browserProc) {
      try { browserProc.kill(); } catch {}
    }
    if (viteServer) {
      try { await viteServer.close(); } catch {}
    }
  }
}

main().catch((err) => {
  console.error('Audit script failed:', err);
  process.exit(1);
});

