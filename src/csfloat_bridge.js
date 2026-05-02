// ============================================================
// Nether Blade – CSFloat Bridge
// Runs on csfloat.com – fetches prices from same origin
// (no CORS issues since we ARE on csfloat.com)
// Background service worker routes FETCH_CSFLOAT_PRICE
// requests here via chrome.tabs.sendMessage
// ============================================================

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg.type !== 'FETCH_CSFLOAT_PRICE_BRIDGE') return;

  const params = new URLSearchParams({
    market_hash_name: msg.market_name,
    sort_by: 'lowest_price',
    type: 'buy_now',
    limit: '5'
  });

  fetch(`/api/v1/listings?${params}`, {
    headers: { 'Accept': 'application/json' },
    credentials: 'include'
  })
    .then(res => {
      if (!res.ok) return sendResponse({ error: `CSFloat ${res.status}` });
      return res.json();
    })
    .then(data => {
      if (!data) return;
      const listings = Array.isArray(data) ? data : (data.data || []);
      if (!listings.length) return sendResponse({ error: 'No listings found' });
      sendResponse({
        lowestUSD: listings[0].price / 100,
        listingCount: listings.length
      });
    })
    .catch(e => sendResponse({ error: e.message }));

  return true; // async
});

console.log('[NetherBlade] CSFloat bridge active ✓');
