// History page script – runs as extension page, has full chrome API access
let allDeals = [];
let sortMode = 'time';

function formatTime(ts) {
  const now = Date.now();
  const diff = now - ts;
  const mins = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return new Date(ts).toLocaleDateString();
}

function getPctClass(saving) {
  if (saving >= 30) return 'pct--fire';
  if (saving >= 20) return 'pct--good';
  return 'pct--ok';
}

function renderTable(deals) {
  const tbody = document.getElementById('historyBody');
  const empty = document.getElementById('emptyState');
  const table = document.getElementById('historyTable');

  if (!deals.length) {
    empty.style.display = 'block';
    table.style.display = 'none';
    return;
  }
  empty.style.display = 'none';
  table.style.display = '';

  tbody.innerHTML = deals.map(d => `
    <tr>
      <td class="td-name">${d.market_name}</td>
      <td class="td-time">${formatTime(d.ts)}</td>
      <td class="td-empire">$${Number(d.empireUSD).toFixed(2)}</td>
      <td class="td-ref">$${Number(d.refPrice).toFixed(2)}</td>
      <td class="td-source">${d.refSource || 'Buff'}</td>
      <td class="td-pct ${getPctClass(d.saving)}">-${Number(d.saving).toFixed(1)}%</td>
    </tr>
  `).join('');
}

function updateStats(deals) {
  const statsBar = document.getElementById('statsBar');
  if (!deals.length) { statsBar.style.display = 'none'; return; }
  statsBar.style.display = 'flex';

  const today = Date.now() - 86400000;
  const todayCount = deals.filter(d => d.ts > today).length;
  const avg = deals.reduce((s, d) => s + d.saving, 0) / deals.length;
  const best = Math.max(...deals.map(d => d.saving));

  document.getElementById('statTotal').textContent = deals.length;
  document.getElementById('statAvg').textContent = avg.toFixed(1) + '%';
  document.getElementById('statBest').textContent = best.toFixed(1) + '%';
  document.getElementById('statToday').textContent = todayCount;
  document.getElementById('countBadge').textContent = deals.length + ' deals';
}

function applyFilters() {
  const query = document.getElementById('searchInput').value.toLowerCase();
  let filtered = allDeals.filter(d => !query || d.market_name.toLowerCase().includes(query));
  if (sortMode === 'pct') filtered.sort((a, b) => b.saving - a.saving);
  renderTable(filtered);
}

// Load directly from chrome.storage.local
function loadHistory() {
  chrome.storage.local.get(['dealHistory'], result => {
    console.log('[NetherBlade] Storage result:', result);
    allDeals = result.dealHistory || [];
    console.log('[NetherBlade] Deals found:', allDeals.length);
    updateStats(allDeals);
    applyFilters();
  });
}

document.addEventListener('DOMContentLoaded', () => {
  loadHistory();

  document.getElementById('searchInput').addEventListener('input', applyFilters);

  document.getElementById('sortTime').addEventListener('click', function() {
    sortMode = 'time';
    this.classList.add('active');
    document.getElementById('sortPct').classList.remove('active');
    applyFilters();
  });

  document.getElementById('sortPct').addEventListener('click', function() {
    sortMode = 'pct';
    this.classList.add('active');
    document.getElementById('sortTime').classList.remove('active');
    applyFilters();
  });

  document.getElementById('clearBtn').addEventListener('click', () => {
    if (!confirm('Clear all deal history?')) return;
    chrome.storage.local.remove('dealHistory', () => {
      allDeals = [];
      updateStats([]);
      applyFilters();
    });
  });

  document.getElementById('refreshBtn').addEventListener('click', loadHistory);
});
