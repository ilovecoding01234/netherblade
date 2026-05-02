// ============================================================
// Nether Blade – Content Script v2.0
// - Live-Feed Panel (immer sichtbar)
// - DOM Badges auf Item-Karten (withdraw Seite)
// - Sound + Toast bei Deals
// ============================================================

let discountThreshold = 20;
let alertSoundEnabled = true;
let audioCtx = null;

// item id → { empireUSD, buffUSD, saving }
const itemData = new Map();

chrome.storage.sync.get(
  { discountThreshold: 20, alertSoundEnabled: true },
  s => { discountThreshold = s.discountThreshold; alertSoundEnabled = s.alertSoundEnabled; }
);
chrome.storage.onChanged.addListener(changes => {
  if (changes.discountThreshold) discountThreshold = changes.discountThreshold.newValue;
  if (changes.alertSoundEnabled) alertSoundEnabled = changes.alertSoundEnabled.newValue;
});

// ─── Messages vom Background ──────────────────────────────────
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'NEW_ITEM') {
    itemData.set(String(msg.id), msg);
    addToFeed(msg);
    tryInjectBadge(msg);
  }
  if (msg.type === 'DEAL_ALERT') {
    showToast(msg);
    if (alertSoundEnabled) playSound(msg.saving);
  }
  if (msg.type === 'TEST_SOUND') {
    playSound(28.4);
    showToast({ market_name: 'AK-47 | Redline (FT)', empireUSD: 24.50, refPrice: 34.20, refSource: 'Buff', saving: 28.4 });
  }
});

// ─── DOM Badge Injection ──────────────────────────────────────
// Empire React-App – wir beobachten den DOM auf neue Karten
// und matchen sie über den Item-Namen im alt-Attribut oder Text

const observer = new MutationObserver(() => {
  // Für jedes Item das wir kennen, Badge einfügen falls noch nicht da
  itemData.forEach((data, id) => tryInjectBadge(data));
});
observer.observe(document.body, { childList: true, subtree: true });

function tryInjectBadge(data) {
  const { market_name, empireUSD, refPrice, refSource, saving, id } = data;
  const buffUSD = refPrice;
  if (!market_name) return;

  // Bereits gebadet?
  if (document.querySelector(`[data-es-id="${id}"]`)) return;

  // Empire Item-Karten haben ein <img> mit dem skin-Namen im alt-Attribut
  // Wir suchen nach dem Item-Namen im alt-Text oder in Textnodes
  const allImgs = document.querySelectorAll('img[alt]');
  for (const img of allImgs) {
    // Exakter Match oder enthält den Namen
    if (img.alt !== market_name && !img.alt.includes(market_name.split('|')[0]?.trim())) continue;

    // Die Karte ist meist 3-4 Ebenen über dem img
    const card = img.closest('[class*="item"]') || img.closest('[class*="card"]') ||
                 img.closest('[class*="market"]') || img.parentElement?.parentElement?.parentElement;
    if (!card || card.querySelector('[data-es-badge]')) continue;

    injectBadge(card, { id, market_name, empireUSD, buffUSD, saving });
    break;
  }
}

function injectBadge(card, { id, market_name, empireUSD, refPrice, refSource, saving }) {
  card.style.position = 'relative';
  card.setAttribute('data-es-id', id);

  const badge = document.createElement('div');
  badge.setAttribute('data-es-badge', '1');
  badge.className = 'es-badge ' + getBadgeClass(saving);

  const isDeal = saving >= discountThreshold;
  badge.innerHTML = isDeal
    ? `<span class="es-b-pct">-${saving.toFixed(1)}%</span><span class="es-b-label">CHEAP</span>`
    : saving > 0
    ? `<span class="es-b-pct">-${saving.toFixed(1)}%</span>`
    : `<span class="es-b-pct">+${Math.abs(saving).toFixed(1)}%</span>`;

  badge.title = `Empire: $${empireUSD.toFixed(2)} | ${refSource}: $${refPrice.toFixed(2)}`;
  card.appendChild(badge);
}

function getBadgeClass(saving) {
  if (saving >= 30) return 'es-badge--fire';
  if (saving >= 20) return 'es-badge--great';
  if (saving >= 10) return 'es-badge--good';
  if (saving > 0)   return 'es-badge--ok';
  return 'es-badge--expensive';
}

// ─── Live Feed Panel ──────────────────────────────────────────
let feedPanel = null;
let feedCount = 0;

function ensureFeed() {
  if (feedPanel) return;
  feedPanel = document.createElement('div');
  feedPanel.id = 'es-feed';
  feedPanel.innerHTML = `
    <div class="es-feed__header">
      <span>⚡ Nether Blade</span>
      <span id="es-feed-count" class="es-feed__count">0</span>
      <button id="es-feed-toggle" class="es-feed__btn">▼</button>
    </div>
    <div id="es-feed-body" class="es-feed__body">
      <div class="es-feed__empty">Waiting for items…</div>
    </div>
  `;
  document.body.appendChild(feedPanel);
  document.getElementById('es-feed-toggle').onclick = () => {
    const body = document.getElementById('es-feed-body');
    const collapsed = body.style.display === 'none';
    body.style.display = collapsed ? '' : 'none';
    document.getElementById('es-feed-toggle').textContent = collapsed ? '▼' : '▲';
  };
}

function addToFeed({ market_name, empireUSD, refPrice, refSource, saving, buffPrice, skinsPrice }) {
  const buffUSD = refPrice; // lowest price (used for % calc)
  ensureFeed();
  const body = document.getElementById('es-feed-body');
  body.querySelector('.es-feed__empty')?.remove();

  feedCount++;
  document.getElementById('es-feed-count').textContent = feedCount;

  const isDeal = saving >= discountThreshold;
  const row = document.createElement('div');
  row.className = 'es-feed__row' + (isDeal ? ' es-feed__row--deal' : '') + (saving <= -0.1 ? ' es-feed__row--cheap' : '');

  const sign = saving >= 0 ? '-' : '+';
  const pctClass = saving >= discountThreshold ? 'es-pct--deal' : saving > 0 ? 'es-pct--ok' : 'es-pct--over';

  // Build price comparison string showing both sources
  const buffStr  = buffPrice  ? `<span class="es-feed__price-tag">B $${buffPrice.toFixed(2)}</span>`  : '';
  const skinsStr = skinsPrice ? `<span class="es-feed__price-tag es-feed__price-tag--skins">S $${skinsPrice.toFixed(2)}</span>` : '';

  row.innerHTML = `
    <span class="es-feed__name" title="${market_name}">${truncate(market_name, 55)}</span>
    <span class="es-feed__nums">
      <span class="es-feed__price-tag es-feed__price-tag--empire">E $${empireUSD.toFixed(2)}</span>
      <span class="es-feed__sep">→</span>
      ${buffStr}${skinsStr}
    </span>
    <span class="es-feed__pct ${pctClass}">${sign}${Math.abs(saving).toFixed(1)}%${isDeal ? ' 🔥' : ''}</span>
    <button class="es-feed__profit-btn${isDeal ? '' : ' es-feed__profit-btn--hidden'}" data-name="${market_name}" data-empire="${empireUSD}" title="Check real profit">💰</button>
  `;
  // Wire profit button – only exists for deals above threshold
  row.querySelector('.es-feed__profit-btn')?.addEventListener('click', function() {
    const resultRow = document.createElement('div');
    resultRow.className = 'es-feed__profit-expand';
    row.after(resultRow);
    this.remove();
    checkRealProfit(this.dataset.name, parseFloat(this.dataset.empire), resultRow);
  });
  body.insertBefore(row, body.firstChild);
  while (body.children.length > 40) body.lastChild.remove();
}

// ─── Toast ────────────────────────────────────────────────────
// Toast Container – alle Toasts leben hier, werden untereinander gestacked
function getToastContainer() {
  let c = document.getElementById('es-toast-container');
  if (!c) {
    c = document.createElement('div');
    c.id = 'es-toast-container';
    document.body.appendChild(c);
  }
  return c;
}

function showToast({ market_name, empireUSD, refPrice, refSource, saving, buffPrice, skinsPrice }) {
  const container = getToastContainer();
  const t = document.createElement('div');
  t.className = 'es-toast';
  const isDeal = saving >= discountThreshold;
  const pctClass = isDeal ? 'es-toast__pct--deal' : saving > 0 ? 'es-toast__pct--ok' : '';
  t.innerHTML = `
    <div class="es-toast__icon">${saving >= 30 ? '🔥🔥' : '🔥'}</div>
    <div class="es-toast__body">
      <div class="es-toast__title">
        Deal! <span class="es-toast__pct ${pctClass}">-${saving.toFixed(1)}%</span> vs ${refSource||'Buff'}
      </div>
      <div class="es-toast__name">${market_name}</div>
      <div class="es-toast__prices">
        Empire <b>$${empireUSD.toFixed(2)}</b> · ${refSource||'Buff'} <b>$${(refPrice||0).toFixed(2)}</b>
      </div>
      <div class="es-toast__bar">
        <div class="es-toast__bar-fill" style="width:${Math.min(saving,60)/60*100}%"></div>
      </div>
      <button class="es-profit-btn" data-name="${market_name}" data-empire="${empireUSD}">💰 Check real profit</button>
    </div>
    <button class="es-toast__close">✕</button>
  `;
  container.appendChild(t);

  // Wire profit button
  t.querySelector('.es-profit-btn')?.addEventListener('click', function() {
    checkRealProfit(this.dataset.name, parseFloat(this.dataset.empire), this);
  });

  // No auto-dismiss – must be closed manually
  t.querySelector('.es-toast__close').addEventListener('click', () => {
    t.classList.add('es-toast--out');
    setTimeout(() => t.remove(), 400);
  });
}

// ─── Sound ────────────────────────────────────────────────────
function playSound(saving) {
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') audioCtx.resume();

    const now = audioCtx.currentTime;
    const freqs = saving >= 30 ? [880, 1108, 1320, 1760] : [880, 1108, 1320];

    freqs.forEach((freq, i) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0, now + i * 0.13);
      gain.gain.linearRampToValueAtTime(0.35, now + i * 0.13 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.13 + 0.28);
      osc.start(now + i * 0.13);
      osc.stop(now + i * 0.13 + 0.3);
    });
  } catch (e) {
    console.warn('[NetherBlade] Sound error:', e.message);
  }
}

function truncate(s, n) { return s.length > n ? s.slice(0, n) + '…' : s; }

// ─── Sales History HTML Builder ──────────────────────────────
function buildSalesHTML(recentSales, lowestUSD) {
  if (!recentSales || !recentSales.length) {
    return '<div class="es-sales-header es-sales-empty">No recent sales data available</div>';
  }
  const rows = recentSales.map((s, i) => {
    const daysText = s.daysAgo === 0 ? 'today' : s.daysAgo === 1 ? '1 day ago' : s.daysAgo + ' days ago';
    const isLow = s.price < lowestUSD * 0.85;
    const priceClass = isLow ? 'es-sale-price--low' : 'es-sale-price--ok';
    return '<div class="es-profit-row es-sale-row">' +
      '<span class="es-sale-num">#' + (i+1) + '</span>' +
      '<span class="es-sale-days">' + daysText + '</span>' +
      '<span class="es-sale-price ' + priceClass + '">$' + s.price.toFixed(2) + '</span>' +
      '</div>';
  }).join('');
  return '<div class="es-profit-divider"></div>' +
    '<div class="es-sales-header">📊 Last ' + recentSales.length + ' sales on CSFloat</div>' +
    rows;
}

// ─── Real Profit Checker ──────────────────────────────────────
// Sends request via background service worker (no CORS restrictions)
async function checkRealProfit(market_name, empireUSD, buttonEl) {
  buttonEl.textContent = '⏳ Checking…';
  buttonEl.disabled = true;

  const SALE_FEE   = 0.02;
  const DISCOUNT   = 0.02;
  const WITHDRAWAL = 0.025;

  try {
    // Ask background to fetch CSFloat (avoids CORS)
    const response = await new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(
        { type: 'FETCH_CSFLOAT_PRICE', market_name },
        res => {
          if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
          else resolve(res);
        }
      );
    });

    if (!response || response.error) {
      buttonEl.textContent = `✗ ${response?.error || 'No response'}`;
      buttonEl.style.color = 'var(--es-red)';
      buttonEl.disabled = false;
      return;
    }

    const { lowestUSD, listingCount, recentSales = [] } = response;

    const myListing       = lowestUSD * (1 - DISCOUNT);
    const afterSaleFee    = myListing * (1 - SALE_FEE);
    const afterWithdrawal = afterSaleFee * (1 - WITHDRAWAL);
    const netProfit       = afterWithdrawal - empireUSD;
    const netPct          = (netProfit / empireUSD) * 100;
    const profitable      = netProfit > 0;
    const color           = profitable ? 'var(--es-green)' : 'var(--es-red)';
    // Break-even: max you can pay on Empire and still make profit
    const breakEven       = lowestUSD * (1 - DISCOUNT) * (1 - SALE_FEE) * (1 - WITHDRAWAL);

    const result = document.createElement('div');
    result.className = 'es-profit-card';
    result.innerHTML = `
      <div class="es-profit-row">
        <span class="es-profit-label">CSFloat lowest</span>
        <span class="es-profit-val">$${lowestUSD.toFixed(2)} <span class="es-profit-count">(${listingCount} listings)</span></span>
      </div>
      <div class="es-profit-row">
        <span class="es-profit-label">My listing (-2%)</span>
        <span class="es-profit-val">$${myListing.toFixed(2)}</span>
      </div>
      <div class="es-profit-row es-profit-row--fee">
        <span class="es-profit-label">After CSFloat fee (2%)</span>
        <span class="es-profit-val">$${afterSaleFee.toFixed(2)}</span>
      </div>
      <div class="es-profit-row es-profit-row--fee">
        <span class="es-profit-label">After withdrawal (2.5%)</span>
        <span class="es-profit-val">$${afterWithdrawal.toFixed(2)}</span>
      </div>
      <div class="es-profit-row es-profit-row--total">
        <span class="es-profit-label">Empire cost</span>
        <span class="es-profit-val">$${empireUSD.toFixed(2)}</span>
      </div>
      <div class="es-profit-divider"></div>
      <div class="es-profit-row es-profit-row--result" style="color:${color}">
        <span class="es-profit-label">${profitable ? '✓ Net profit' : '✗ Net loss'}</span>
        <span class="es-profit-val es-profit-final">${profitable ? '+' : ''}$${netProfit.toFixed(2)} (${netPct.toFixed(1)}%)</span>
      </div>
      <div class="es-profit-row es-profit-row--breakeven">
        <span class="es-profit-label">Break-even bid price</span>
        <span class="es-profit-val es-profit-breakeven">≤ $${breakEven.toFixed(2)}</span>
      </div>
      ${buildSalesHTML(recentSales, lowestUSD)}
      <button class="es-empire-link" data-empirelink="1">⚡ Open Empire &amp; copy name to clipboard</button>
    `;
    buttonEl.replaceWith(result);

    // Wire empire link button
    result.querySelector('[data-empirelink]')?.addEventListener('click', function() {
      navigator.clipboard.writeText(market_name).then(() => {
        this.textContent = '✓ Copied! Now paste in Empire search bar';
        this.style.color = 'var(--es-green)';
        this.style.borderColor = 'var(--es-green)';
        window.open('https://csgoempire.com/withdraw/steam/market', '_blank');
      }).catch(() => {
        // Fallback if clipboard API fails
        window.open('https://csgoempire.com/withdraw/steam/market', '_blank');
        this.textContent = '⚡ Opened Empire (copy name manually)';
      });
    });

  } catch (e) {
    buttonEl.textContent = `✗ ${e.message.slice(0, 40)}`;
    buttonEl.style.color = 'var(--es-red)';
    buttonEl.disabled = false;
  }
}

// Panel beim Start anzeigen
ensureFeed();
