// Popup v2.0 – PricEmpire

// Einstellungen laden – setTimeout wegen Browser-Autofill der die Felder überschreibt
setTimeout(() => {
  chrome.storage.sync.get(
    { empireApiKey: '', pricempireApiKey: '', csfloatApiKey: '', discountThreshold: 10, alertSoundEnabled: true, filterStickers: false, filterGraffiti: false, filterPackages: false, filterPins: false, filterMusicKits: false, filterPatches: false, filterCharms: false, filterCases: true, filterStatTrakKnives: false },
    items => {
      const empireEl = document.getElementById('empireKey');
      const pricempireEl = document.getElementById('pricempireKey');
      const csfloatEl = document.getElementById('csfloatKey');
      // Temporarily set to text so browser autofill doesn't block value setting
      empireEl.type = 'text';
      pricempireEl.type = 'text';
      csfloatEl.type = 'text';
      empireEl.value = items.empireApiKey;
      pricempireEl.value = items.pricempireApiKey;
      csfloatEl.value = items.csfloatApiKey;
      setTimeout(() => {
        empireEl.type = 'password';
        pricempireEl.type = 'password';
        csfloatEl.type = 'password';
      }, 50);
      document.getElementById('threshold').value = items.discountThreshold;
      document.getElementById('thresholdVal').textContent = items.discountThreshold;
      document.getElementById('soundToggle').checked = items.alertSoundEnabled;
      // Load individual filters
      // Load filter states - filterX=true means show, filterX=false means hide
      // filterCases defaults to true (show), all others default to false (hide)
      const filterIds = ['filterStickers','filterGraffiti','filterPackages','filterPins',
                         'filterMusicKits','filterPatches','filterCharms','filterStatTrakKnives'];
      filterIds.forEach(key => {
        const el = document.getElementById(key);
        if (el) el.checked = items[key] === true; // only true = checked
      });
      // Cases: default true
      const casesEl = document.getElementById('filterCases');
      if (casesEl) casesEl.checked = items.filterCases !== false;
    }
  );
}, 100);

document.getElementById('threshold').addEventListener('input', e => {
  document.getElementById('thresholdVal').textContent = e.target.value;
});

function showMsg(text, color = 'var(--green)') {
  const el = document.getElementById('saveMsg');
  el.style.color = color;
  el.textContent = text;
  el.style.opacity = '1';
  setTimeout(() => { el.style.opacity = '0'; }, 2500);
}

function setScanUI(scanning) {
  const btn = document.getElementById('scanToggleBtn');
  btn.className = 'scan-toggle ' + (scanning ? 'scan-toggle--on' : 'scan-toggle--off');
  document.getElementById('scanIcon').textContent = scanning ? '■' : '▶';
  document.getElementById('scanLabel').textContent = scanning ? 'Scanning active…' : 'Start scanning';
}

function setPricesBar(state, text) {
  const bar = document.getElementById('pricesBar');
  bar.className = 'prices-bar prices-bar--' + state;
  bar.querySelector('.prices-bar__text').textContent = text;
}

function refreshStatus() {
  chrome.runtime.sendMessage({ type: 'GET_STATUS' }, res => {
    if (chrome.runtime.lastError || !res) return;

    // WS Status – show ALL missing keys at once
    const statusEl = document.getElementById('status');
    const missing = [];
    if (!res.empireApiKey) missing.push('Empire');
    if (!res.pricempireApiKey) missing.push('PricEmpire');
    if (!res.csfloatApiKey) missing.push('CSFloat (profit check)');

    if (missing.length > 0) {
      statusEl.className = 'status';
      statusEl.querySelector('.status__text').textContent = '⚠ Missing: ' + missing.join(' · ');
    } else if (!res.connected) {
      statusEl.className = 'status';
      statusEl.querySelector('.status__text').textContent = '✗ Not connected';
    } else {
      statusEl.className = 'status status--connected';
      statusEl.querySelector('.status__text').textContent = res.scanningEnabled ? '✓ Connected – scanning active' : '✓ Connected – paused';
    }

    // Prices Status
    if (res.pricesLoaded && res.pricesCount > 0) {
      const age = res.pricesAge;
      const ageText = age < 60 ? `${age}min old` : `${Math.round(age/60)}h old`;
      setPricesBar('ok', `✓ ${res.pricesCount.toLocaleString()} prices loaded (${ageText})`);
      document.getElementById('stat-prices').textContent = res.pricesCount.toLocaleString();
      document.getElementById('stat-age').textContent = age < 60 ? `${age}m` : `${Math.round(age/60)}h`;
    } else if (res.pricesLoading) {
      setPricesBar('loading', 'Loading prices from PricEmpire…');
    } else {
      setPricesBar('error', !res.pricempireApiKey ? '⚠ No PricEmpire API key' : '✗ Prices not loaded');
    }

    document.getElementById('stat-conn').textContent =
      res.connected ? (res.scanningEnabled ? '🟢' : '⏸') : '✗';

    setScanUI(res.scanningEnabled);
  });
}

refreshStatus();
setInterval(refreshStatus, 3000);

// Save
document.getElementById('saveBtn').addEventListener('click', () => {
  chrome.storage.sync.set({
    empireApiKey: document.getElementById('empireKey').value.trim(),
    pricempireApiKey: document.getElementById('pricempireKey').value.trim(),
    csfloatApiKey: document.getElementById('csfloatKey').value.trim(),
    discountThreshold: parseInt(document.getElementById('threshold').value, 10),
    alertSoundEnabled: document.getElementById('soundToggle').checked,
    // filters are saved live via live-filter listeners below
  }, () => {
    showMsg('✓ Saved!');
    setTimeout(refreshStatus, 500);
  });
});

// Reconnect
document.getElementById('reconnectBtn').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'RECONNECT' }, () => setTimeout(refreshStatus, 1500));
});

// Preise neu laden
document.getElementById('reloadPricesBtn').addEventListener('click', () => {
  setPricesBar('loading', 'Loading prices…');
  showMsg('⏳ Reloading prices…');
  chrome.runtime.sendMessage({ type: 'RELOAD_PRICES' }, res => {
    if (res?.ok) showMsg(`✓ ${res.count.toLocaleString()} prices loaded!`);
    else showMsg('✗ Error loading prices', 'var(--red)');
    setTimeout(refreshStatus, 500);
  });
});

// Scan Toggle — also saves keys before starting
document.getElementById('scanToggleBtn').addEventListener('click', () => {
  // Save keys first so scanner has them
  chrome.storage.sync.set({
    empireApiKey: document.getElementById('empireKey').value.trim(),
    pricempireApiKey: document.getElementById('pricempireKey').value.trim(),
    csfloatApiKey: document.getElementById('csfloatKey').value.trim(),
    discountThreshold: parseInt(document.getElementById('threshold').value, 10),
    alertSoundEnabled: document.getElementById('soundToggle').checked,
  }, () => {
    chrome.runtime.sendMessage({ type: 'TOGGLE_SCANNING' }, res => {
      if (res) setScanUI(res.scanningEnabled);
      setTimeout(refreshStatus, 200);
    });
  });
});

// Sound Test
// Live filter toggles – save instantly without pressing Save
document.querySelectorAll('.live-filter').forEach(el => {
  el.addEventListener('change', function() {
    chrome.storage.sync.set({ [this.dataset.key]: this.checked }, () => {
      showMsg(`✓ ${this.dataset.key.replace('filter', '')} filter updated`);
    });
  });
});

document.getElementById('historyBtn').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/history.html') });
});

document.getElementById('testSoundBtn').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'TEST_SOUND' }, () => showMsg('🔊 Test sent!'));
});

// Tab switching
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('tab-' + tab.dataset.tab).classList.add('active');
  });
});
