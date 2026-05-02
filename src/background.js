// ============================================================
// Nether Blade – Background Service Worker v2.0
// PricEmpire API – einmal täglich alle Preise laden
// Buff163 als Referenzpreis
// ============================================================

const EMPIRE_API = 'https://csgoempire.com/api/v2';
const PRICEMPIRE_API = 'https://api.pricempire.com/v4/trader/items/prices';
const PRICES_CACHE_KEY = 'pricempire_prices';
const PRICES_TS_KEY = 'pricempire_ts';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 Stunden

// Lokaler In-Memory Preis-Lookup: market_hash_name → price (USD)
let priceMap = new Map();
let pricesLoadedAt = 0;

let empireApiKey = '';
let pricempireApiKey = '';
let csfloatApiKey = '';
let discountThreshold = 10;
let scanningEnabled = false;
// Show filters: true = show item, false = hide item
let showStickers = false;
let showGraffiti = false;
let showPackages = false;
let showPins = false;
let showMusicKits = false;
let showPatches = false;
let showCharms = false;
let showCases = true;           // show cases by default
let showStatTrakKnives = false;
let connected = false;
let socket = null;
let reconnectTimer = null;
let heartbeatTimer = null;

// ─── Settings ─────────────────────────────────────────────────
async function loadSettings() {
  return new Promise(resolve => {
    chrome.storage.sync.get(
      {
        empireApiKey: '',
        pricempireApiKey: '',
        csfloatApiKey: '',
        discountThreshold: 10,
        scanningEnabled: false,
        filterStickers: false,
        filterGraffiti: false,
        filterPackages: false,
        filterPins: false,
        filterMusicKits: false,
        filterPatches: false,
        filterCharms: false,
        filterCases: true,
        filterStatTrakKnives: false
      },
      items => {
        empireApiKey = items.empireApiKey;
        pricempireApiKey = items.pricempireApiKey;
        csfloatApiKey = items.csfloatApiKey;
        discountThreshold = items.discountThreshold;
        scanningEnabled = items.scanningEnabled;
        // filterX = true means "show this item type"
        showStickers      = items.filterStickers      === true;
        showGraffiti      = items.filterGraffiti      === true;
        showPackages      = items.filterPackages      === true;
        showPins          = items.filterPins          === true;
        showMusicKits     = items.filterMusicKits     === true;
        showPatches       = items.filterPatches       === true;
        showCharms        = items.filterCharms        === true;
        showCases         = items.filterCases         !== false; // default true
        showStatTrakKnives = items.filterStatTrakKnives === true;
        console.log('[NetherBlade] Filters loaded:', {showStickers, showGraffiti, showPackages, showPins, showMusicKits, showPatches, showCharms, showCases, showStatTrakKnives});
        resolve();
      }
    );
  });
}

chrome.storage.onChanged.addListener(changes => {
  if (changes.empireApiKey) empireApiKey = changes.empireApiKey.newValue;
  if (changes.pricempireApiKey) pricempireApiKey = changes.pricempireApiKey.newValue;
  if (changes.csfloatApiKey) csfloatApiKey = changes.csfloatApiKey.newValue;
  if (changes.filterStickers) showStickers = changes.filterStickers.newValue;
  if (changes.filterGraffiti) showGraffiti = changes.filterGraffiti.newValue;
  if (changes.filterPackages) showPackages = changes.filterPackages.newValue;
  if (changes.filterPins) showPins = changes.filterPins.newValue;
  if (changes.filterMusicKits) showMusicKits = changes.filterMusicKits.newValue;
  if (changes.filterPatches) showPatches = changes.filterPatches.newValue;
  if (changes.filterCharms) showCharms = changes.filterCharms.newValue;
  if (changes.filterCases) showCases = changes.filterCases.newValue;
  if (changes.filterStatTrakKnives) showStatTrakKnives = changes.filterStatTrakKnives.newValue;
  if (changes.discountThreshold) discountThreshold = changes.discountThreshold.newValue;
  if (changes.scanningEnabled) {
    scanningEnabled = changes.scanningEnabled.newValue;
    broadcastStatus({ connected, scanningEnabled });
  }
  if (changes.empireApiKey) { disconnectSocket(); connectToEmpire(); }
  // Bei neuem PricEmpire Key → Preise neu laden
  if (changes.pricempireApiKey) {
    pricempireApiKey = changes.pricempireApiKey.newValue;
    loadPrices(true);
  }
});

// ─── PricEmpire Preise laden ───────────────────────────────────
async function loadPrices(forceRefresh = false) {
  // Prüfe ob Cache noch gültig ist (24h)
  const now = Date.now();
  if (!forceRefresh && priceMap.size > 0 && (now - pricesLoadedAt) < CACHE_TTL_MS) {
    console.log(`[NetherBlade] Prices still fresh (${priceMap.size} Items, ${Math.round((now - pricesLoadedAt) / 60000)}min old)`);
    return;
  }

  // Aus chrome.storage.local laden (überlebt Service Worker Restarts)
  if (!forceRefresh) {
    const stored = await new Promise(resolve => {
      chrome.storage.local.get([PRICES_CACHE_KEY, PRICES_TS_KEY], resolve);
    });
    if (stored[PRICES_CACHE_KEY] && stored[PRICES_TS_KEY]) {
      const age = now - stored[PRICES_TS_KEY];
      if (age < CACHE_TTL_MS) {
        const entries = Object.entries(stored[PRICES_CACHE_KEY]);
        priceMap = new Map(entries);
        pricesLoadedAt = stored[PRICES_TS_KEY];
        console.log(`[NetherBlade] ✓ Prices loaded from storage: ${priceMap.size} Items (${Math.round(age / 3600000)}h old)`);
        broadcastStatus({ connected, scanningEnabled, pricesLoaded: true, pricesCount: priceMap.size });
        return;
      }
    }
  }

  if (!pricempireApiKey) {
    console.warn('[NetherBlade] No PricEmpire API key – prices cannot be loaded');
    broadcastStatus({ connected, scanningEnabled, pricesLoaded: false, pricesError: 'No PricEmpire API key' });
    return;
  }

  console.log('[NetherBlade] Loading prices from PricEmpire...');
  broadcastStatus({ connected, scanningEnabled, pricesLoading: true });

  try {
    const params = new URLSearchParams({
      app_id: '730',
      sources: 'buff163,skins',
      currency: 'USD',
      avg: 'false',
      median: 'false',
      inflation_threshold: '-1'
    });

    const res = await fetch(`${PRICEMPIRE_API}?${params}`, {
      headers: {
        'Authorization': `Bearer ${pricempireApiKey}`,
        'Accept': 'application/json'
      }
    });

    if (!res.ok) {
      const text = await res.text();
      throw new Error(`PricEmpire ${res.status}: ${text.slice(0, 120)}`);
    }

    const data = await res.json();

    if (!Array.isArray(data)) {
      throw new Error(`Unexpected response format: ${JSON.stringify(data).slice(0, 100)}`);
    }

    // Response: [{ market_hash_name, prices: [{ price, provider_key, ... }] }]
    // price ist in Cents (3800 = $38.00)
    const newMap = new Map();
    for (const item of data) {
      if (!item.market_hash_name || !item.prices?.length) continue;

      const buff  = item.prices.find(p => p.provider_key === 'buff163');
      const skins = item.prices.find(p => p.provider_key === 'skins');

      // Use lowest as reference price, but store both
      let lowestPrice = null;
      let lowestSource = null;
      for (const p of item.prices) {
        if (p.price > 0 && (lowestPrice === null || p.price < lowestPrice)) {
          lowestPrice = p.price;
          lowestSource = p.provider_key;
        }
      }
      if (lowestPrice) {
        newMap.set(item.market_hash_name, {
          price: lowestPrice / 100,
          source: lowestSource,
          buff:  buff  ? buff.price  / 100 : null,
          skins: skins ? skins.price / 100 : null,
        });
      }
    }

    priceMap = newMap;
    pricesLoadedAt = Date.now();

    // In chrome.storage.local persistieren (als plain Object)
    const plainObj = Object.fromEntries(priceMap);
    chrome.storage.local.set({
      [PRICES_CACHE_KEY]: plainObj,
      [PRICES_TS_KEY]: pricesLoadedAt
    });

    console.log(`[NetherBlade] ✓ ${priceMap.size} prices loaded and saved`);
    broadcastStatus({
      connected,
      scanningEnabled,
      pricesLoaded: true,
      pricesLoading: false,
      pricesCount: priceMap.size,
      pricesAge: 0
    });

  } catch (err) {
    console.error('[NetherBlade] PricEmpire Error:', err.message);
    broadcastStatus({
      connected,
      scanningEnabled,
      pricesLoaded: false,
      pricesLoading: false,
      pricesError: err.message
    });
  }
}

function getRefPrice(marketName) {
  return priceMap.get(marketName) || null; // { price, source, buff, skins }
}

// ─── Empire Auth ──────────────────────────────────────────────
async function getMetadata() {
  if (!empireApiKey) throw new Error('No Empire API key set');
  const res = await fetch(`${EMPIRE_API}/metadata/socket`, {
    headers: { Authorization: `Bearer ${empireApiKey}` }
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Metadata ${res.status}: ${text.slice(0, 120)}`);
  }
  return res.json();
}

// ─── Disconnect ───────────────────────────────────────────────
function disconnectSocket() {
  if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
  if (socket) { try { socket.close(); } catch (_) {} socket = null; }
  if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  connected = false;
  broadcastStatus({ connected: false, scanningEnabled });
}

// ─── Connect ──────────────────────────────────────────────────
async function connectToEmpire() {
  if (!empireApiKey) {
    broadcastStatus({ connected: false, scanningEnabled, error: 'No Empire API key' });
    return;
  }
  try {
    const meta = await getMetadata();
    const uid = meta.user?.id;
    const socket_token = meta.socket_token;
    const socket_signature = meta.socket_signature || meta.token_signature;
    if (!uid) throw new Error('user.id fehlt');
    if (!socket_token) throw new Error('socket_token fehlt');

    console.log(`[NetherBlade] Connecting uid=${uid}...`);
    const wsUrl = `wss://trade.csgoempire.com/s/?EIO=3&transport=websocket&uid=${uid}&token=${encodeURIComponent(socket_token)}`;
    socket = new WebSocket(wsUrl);

    socket.onopen = () => console.log('[NetherBlade] WS open');

    socket.onmessage = (event) => {
      const raw = event.data;
      if (!raw.startsWith('42')) console.log('[NetherBlade] <-', raw.slice(0, 100));

      if (raw.startsWith('0')) {
        try {
          const hs = JSON.parse(raw.slice(1));
          if (heartbeatTimer) clearInterval(heartbeatTimer);
          heartbeatTimer = setInterval(() => {
            if (socket?.readyState === 1) socket.send('2');
          }, hs.pingInterval || 25000);
        } catch (_) {}
        socket.send('40/trade,');
        return;
      }

      if (raw === '3') return;
      if (raw === '2') { socket.send('3'); return; }
      if (raw.startsWith('40/trade')) { console.log('[NetherBlade] Namespace joined'); return; }
      if (raw.startsWith('44/trade')) {
        broadcastStatus({ connected: false, scanningEnabled, error: raw.slice('44/trade,'.length) });
        return;
      }

      if (raw.startsWith('42/trade,')) {
        try {
          const [eventName, data] = JSON.parse(raw.slice('42/trade,'.length));

          if (eventName === 'init') {
            if (data?.authenticated) {
              console.log(`[NetherBlade] ✓ Auth als ${data.name || data.steam_name}`);
              connected = true;
              broadcastStatus({ connected: true, scanningEnabled, pricesLoaded: priceMap.size > 0, pricesCount: priceMap.size });
              socket.send('42/trade,' + JSON.stringify(['filters', { price_max: 9999999 }]));
            } else {
              socket.send('42/trade,' + JSON.stringify(['identify', {
                uid, model: { ...meta.user },
                authorizationToken: socket_token,
                signature: socket_signature,
              }]));
            }
            return;
          }

          if (eventName === 'new_item') {
            const items = Array.isArray(data) ? data : [data];
            console.log(`[NetherBlade] new_item: ${items.length} Item(s)`);
            if (!scanningEnabled) return;
            if (priceMap.size === 0) {
              console.warn('[NetherBlade] Prices not yet loaded – item ignored');
              return;
            }
            items.forEach(item => { if (item?.market_name) handleNewItem(item); });
          }

        } catch (e) {
          console.error('[NetherBlade] Parse error:', e.message);
        }
      }
    };

    socket.onerror = () => console.error('[NetherBlade] WS error');
    socket.onclose = (e) => {
      console.log(`[NetherBlade] WS closed code=${e.code}`);
      if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
      connected = false;
      broadcastStatus({ connected: false, scanningEnabled });
      reconnectTimer = setTimeout(connectToEmpire, 5000);
    };

  } catch (err) {
    console.error('[NetherBlade] Error:', err.message);
    broadcastStatus({ connected: false, scanningEnabled, error: err.message });
    reconnectTimer = setTimeout(connectToEmpire, 10000);
  }
}

// ─── Item Handler ──────────────────────────────────────────────
async function handleNewItem(item) {
  const { market_name, market_value, id } = item;
  if (!market_name || market_value == null) return;

  // market_value ist in Coincents (100 coincents = 1 Coin, 1 Coin = $0.614)
  const COIN_TO_USD = 0.614;
  const empireUSD = (market_value / 100) * COIN_TO_USD;

  // ── Individual Filters: show=true means allow, show=false means block ──
  if (!showStickers  && market_name.includes('Sticker |'))   return;
  if (!showGraffiti  && market_name.includes('Graffiti |'))  return;
  if (!showPackages  && market_name.includes('Package'))     return;
  if (!showPins      && market_name.includes('Pin |'))       return;
  if (!showMusicKits && market_name.includes('Music Kit |')) return;
  if (!showPatches   && market_name.includes('Patch |'))     return;
  if (!showCharms    && market_name.includes('Charm |'))     return;
  if (!showCases     && market_name.includes(' Case'))       return;
  const KNIFE_KEYWORDS = ['Knife', 'Karambit', 'Bayonet', 'Daggers', 'Talon', 'Ursus', 'Falchion', 'Gut ', 'Flip ', 'Huntsman', 'Stiletto', 'Navaja', 'Paracord', 'Survival', 'Nomad', 'Skeleton', 'Classic Knife', 'Shadow'];
  if (!showStatTrakKnives && market_name.includes('StatTrak™') && KNIFE_KEYWORDS.some(k => market_name.includes(k))) return;

  const ref = getRefPrice(market_name);
  if (!ref) return;

  // Kaputte Einträge ignorieren (unter $0.50 unrealistisch)
  if (ref.price < 0.50) return;

  // Wie viel % günstiger ist Empire vs Referenzpreis?
  // Positiv = Empire günstiger (DEAL), Negativ = Empire teurer
  const saving = ((ref.price - empireUSD) / ref.price) * 100;
  const rounded = Math.round(saving * 10) / 10;
  const sourceLabel = ref.source === 'buff163' ? 'Buff' : 'Skins.com';

  const isDeal = saving >= discountThreshold;
  const emoji = saving >= 30 ? '🔥🔥' : isDeal ? '🔥' : saving > 0 ? '📉' : '📈';
  const sign = saving >= 0 ? '-' : '+';
  console.log(`[NetherBlade] ${emoji} ${market_name}: Empire $${empireUSD.toFixed(2)} | ${sourceLabel} $${ref.price.toFixed(2)} | ${sign}${Math.abs(rounded)}%`);

  broadcastItem({ id, market_name, empireUSD, refPrice: ref.price, refSource: sourceLabel, saving: rounded, buffPrice: ref.buff, skinsPrice: ref.skins });

  if (isDeal) {
    triggerAlert({ market_name, empireUSD, refPrice: ref.price, refSource: sourceLabel, saving: rounded, buffPrice: ref.buff, skinsPrice: ref.skins });
    saveDealToHistory({ market_name, empireUSD, refPrice: ref.price, refSource: sourceLabel, saving: rounded });
  }
}

// ─── Alerts ────────────────────────────────────────────────────
function triggerAlert({ market_name, empireUSD, refPrice, refSource, saving, buffPrice, skinsPrice }) {
  chrome.notifications.create(`deal-${Date.now()}`, {
    type: 'basic',
    iconUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwADhQGAWjR9awAAAABJRU5ErkJggg==',
    title: `🔥 DEAL! -${saving.toFixed(1)}% vs ${refSource}`,
    message: `${market_name}\nEmpire: $${empireUSD.toFixed(2)} | ${refSource}: $${refPrice.toFixed(2)}`,
    priority: 2,
    requireInteraction: true
  });
  broadcastAlert({ market_name, empireUSD, refPrice, refSource, saving, buffPrice, skinsPrice });
}

// ─── Deal History ─────────────────────────────────────────────
async function saveDealToHistory(deal) {
  try {
    const result = await chrome.storage.local.get(['dealHistory']);
    const history = result.dealHistory || [];
    history.unshift({
      ...deal,
      ts: Date.now()
    });
    // Keep last 200 deals
    if (history.length > 200) history.splice(200);
    await chrome.storage.local.set({ dealHistory: history });
    console.log(`[NetherBlade] Deal saved to history (${history.length} total): ${deal.market_name}`);
  } catch (e) {
    console.error('[NetherBlade] Failed to save deal history:', e.message);
  }
}

function broadcastStatus(data) {
  chrome.runtime.sendMessage({ type: 'STATUS_UPDATE', ...data }).catch(() => {});
}
function broadcastItem(data) {
  chrome.runtime.sendMessage({ type: 'NEW_ITEM', ...data }).catch(() => {});
  chrome.tabs.query({ url: 'https://csgoempire.com/*' }, tabs => {
    tabs.forEach(tab => chrome.tabs.sendMessage(tab.id, { type: 'NEW_ITEM', ...data }).catch(() => {}));
  });
}
function broadcastAlert(data) {
  chrome.tabs.query({ url: 'https://csgoempire.com/*' }, tabs => {
    tabs.forEach(tab => chrome.tabs.sendMessage(tab.id, { type: 'DEAL_ALERT', ...data }).catch(() => {}));
  });
}

function broadcastItem(data) {
  chrome.runtime.sendMessage({ type: 'NEW_ITEM', ...data }).catch(() => {});
  chrome.tabs.query({ url: 'https://csgoempire.com/*' }, tabs => {
    tabs.forEach(tab => chrome.tabs.sendMessage(tab.id, { type: 'NEW_ITEM', ...data }).catch(() => {}));
  });
}

// ─── Messages ──────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type === 'GET_STATUS') {
    const pricesAge = pricesLoadedAt ? Math.round((Date.now() - pricesLoadedAt) / 60000) : null;
    sendResponse({
      connected, scanningEnabled,
      empireApiKey: !!empireApiKey,
      pricempireApiKey: !!pricempireApiKey,
      csfloatApiKey: !!csfloatApiKey,
      pricesLoaded: priceMap.size > 0,
      pricesCount: priceMap.size,
      pricesAge
    });
    return true;
  }
  if (msg.type === 'RECONNECT') {
    disconnectSocket(); loadSettings().then(connectToEmpire);
    sendResponse({ ok: true }); return true;
  }
  if (msg.type === 'RELOAD_PRICES') {
    loadPrices(true).then(() => sendResponse({ ok: true, count: priceMap.size }));
    return true;
  }
  if (msg.type === 'TOGGLE_SCANNING') {
    scanningEnabled = !scanningEnabled;
    chrome.storage.sync.set({ scanningEnabled });
    broadcastStatus({ connected, scanningEnabled });
    sendResponse({ scanningEnabled }); return true;
  }
  if (msg.type === 'TEST_SOUND') {
    broadcastAlert({ market_name: 'AK-47 | Redline (Field-Tested)', empireUSD: 24.50, refPrice: 34.20, refSource: 'Buff', saving: 28.4 });
    sendResponse({ ok: true }); return true;
  }
  if (msg.type === 'GET_DEAL_HISTORY') {
    chrome.storage.local.get(['dealHistory'], res => {
      sendResponse({ history: res.dealHistory || [] });
    });
    return true;
  }
  if (msg.type === 'CLEAR_DEAL_HISTORY') {
    chrome.storage.local.remove('dealHistory', () => sendResponse({ ok: true }));
    return true;
  }
  if (msg.type === 'FETCH_CSFLOAT_PRICE') {
    const fetchCSFloat = async () => {
      if (!csfloatApiKey) return { error: 'No CSFloat API key – add it in settings' };

      const headers = { 'Authorization': csfloatApiKey, 'Accept': 'application/json' };

      // Fetch listings + sales history in parallel
      const [listingsRes, salesRes] = await Promise.all([
        fetch(`https://csfloat.com/api/v1/listings?${new URLSearchParams({
          market_hash_name: msg.market_name,
          sort_by: 'lowest_price',
          type: 'buy_now',
          limit: '5'
        })}`, { headers }),
        fetch(`https://csfloat.com/api/v1/history/${encodeURIComponent(msg.market_name)}/sales`, { headers })
      ]);

      if (listingsRes.status === 401) return { error: 'CSFloat API key invalid' };
      if (listingsRes.status === 403) return { error: 'CSFloat blocked – disable VPN' };
      if (listingsRes.status === 429) return { error: 'Rate limited, wait a moment' };
      if (!listingsRes.ok) return { error: `CSFloat ${listingsRes.status}` };

      const listingsData = await listingsRes.json();
      const listings = Array.isArray(listingsData) ? listingsData : (listingsData.data || listingsData.listings || []);
      if (!listings.length) return { error: 'No listings found on CSFloat' };

      // Parse last 5 sales
      let recentSales = [];
      if (salesRes.ok) {
        try {
          const salesData = await salesRes.json();
          const salesArr = Array.isArray(salesData) ? salesData : (salesData.data || salesData.sales || []);
          const now = Date.now();
          recentSales = salesArr.slice(0, 5).map(s => {
            // sold_at can be unix timestamp (ms or s) or ISO string
            let ts;
            if (typeof s.sold_at === 'number') {
              ts = s.sold_at > 1e12 ? s.sold_at : s.sold_at * 1000;
            } else {
              ts = new Date(s.sold_at || s.created_at).getTime();
            }
            const daysAgo = Math.round((now - ts) / 86400000);
            const price = (s.price || s.sale_price || 0) / 100;
            return { daysAgo, price };
          }).filter(s => s.price > 0);
        } catch (_) {}
      }

      return {
        lowestUSD: listings[0].price / 100,
        listingCount: listings.length,
        recentSales
      };
    };
    fetchCSFloat().then(sendResponse).catch(e => sendResponse({ error: e.message }));
    return true;
  }
});

// ─── Start ─────────────────────────────────────────────────────
loadSettings().then(async () => {
  await loadPrices();   // Preise laden (aus Cache oder API)
  connectToEmpire();    // WS verbinden
});
