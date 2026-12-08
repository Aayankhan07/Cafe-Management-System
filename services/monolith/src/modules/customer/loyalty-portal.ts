// Self-service loyalty portal page served at /loyalty.
// All dynamic values are rendered with textContent (no innerHTML) to prevent stored XSS.
export const loyaltyPortalHtml = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>CaféOS Customer Loyalty Portal</title>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;800&family=Inter:wght@400;500;600&display=swap" rel="stylesheet">
  <style>
    :root {
      --bg-base: #1A1D24;
      --surface-card: #252830;
      --accent-primary: #D15741;
      --accent-gold: #D4AF37;
      --accent-silver: #C0C0C0;
      --accent-bronze: #CD7F32;
      --text-primary: #EDEFF3;
      --text-secondary: #9CA3AF;
      --border-color: rgba(255, 255, 255, 0.08);
    }
    body {
      margin: 0;
      font-family: 'Inter', sans-serif;
      background-color: var(--bg-base);
      color: var(--text-primary);
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 20px;
      box-sizing: border-box;
    }
    .container {
      width: 100%;
      max-width: 480px;
      display: flex;
      flex-direction: column;
      gap: 24px;
    }
    .header {
      text-align: center;
    }
    .header h1 {
      font-family: 'Outfit', sans-serif;
      font-size: 32px;
      font-weight: 800;
      color: var(--accent-primary);
      margin: 0;
      letter-spacing: -0.5px;
    }
    .header p {
      color: var(--text-secondary);
      margin: 8px 0 0 0;
      font-size: 14px;
    }
    .card {
      background-color: var(--surface-card);
      border: 1px solid var(--border-color);
      border-radius: 20px;
      padding: 24px;
      box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25);
    }
    .search-box {
      display: flex;
      gap: 12px;
      margin-top: 8px;
    }
    input {
      flex: 1;
      height: 48px;
      border-radius: 12px;
      border: 1px solid var(--border-color);
      background-color: #1F2229;
      color: var(--text-primary);
      padding: 0 16px;
      font-size: 15px;
      outline: none;
      box-shadow: inset 0 2px 4px rgba(0, 0, 0, 0.2);
    }
    button {
      height: 48px;
      padding: 0 24px;
      border-radius: 12px;
      border: none;
      background-color: var(--accent-primary);
      color: #FFFFFF;
      font-weight: 700;
      font-size: 15px;
      cursor: pointer;
      transition: opacity 0.2s ease;
    }
    button:hover {
      opacity: 0.9;
    }
    .loyalty-info {
      display: flex;
      flex-direction: column;
      gap: 20px;
      margin-top: 12px;
    }
    .points-badge {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 16px;
      background-color: #1F2229;
      border-radius: 14px;
      border: 1px solid var(--border-color);
    }
    .points-number {
      font-family: 'Outfit', sans-serif;
      font-size: 36px;
      font-weight: 800;
      color: var(--accent-primary);
    }
    .tier-badge {
      padding: 4px 12px;
      border-radius: 20px;
      font-weight: 700;
      text-transform: uppercase;
      font-size: 11px;
      letter-spacing: 0.5px;
    }
    .tier-bronze { background-color: rgba(205, 127, 50, 0.2); color: #CD7F32; }
    .tier-silver { background-color: rgba(192, 192, 192, 0.2); color: #C0C0C0; }
    .tier-gold { background-color: rgba(212, 175, 55, 0.2); color: #D4AF37; }
    .history-title {
      font-size: 14px;
      color: var(--text-secondary);
      font-weight: 600;
      margin: 12px 0 8px 0;
    }
    .order-row {
      display: flex;
      justify-content: space-between;
      align-items: center;
      padding: 12px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.04);
    }
    .order-row:last-child {
      border: none;
    }
    .order-items {
      font-size: 13px;
      font-weight: 500;
      color: var(--text-primary);
    }
    .order-meta {
      font-size: 11px;
      color: var(--text-secondary);
      margin-top: 4px;
    }
    .order-price {
      font-weight: 700;
      font-size: 14px;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <h1>CaféOS Loyalty</h1>
      <p>Enter your phone number or email to check your rewards</p>
    </div>
    
    <div class="card">
      <div class="search-box">
        <input type="text" id="queryInput" placeholder="Phone number or email" autocomplete="tel">
        <button onclick="lookupLoyalty()">Check</button>
      </div>
      <div id="errorArea" style="color: #EF4444; font-size: 13px; text-align: center; margin-top: 16px; display: none;"></div>
    </div>
    
    <div id="resultCard" class="card" style="display: none;">
      <div class="loyalty-info">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <h2 id="custName" style="margin: 0; font-family: 'Outfit', sans-serif; font-size: 22px;"></h2>
          <span id="custTier" class="tier-badge"></span>
        </div>
        
        <div class="points-badge">
          <div>
            <div style="font-size: 12px; color: var(--text-secondary); font-weight: 600; text-transform: uppercase;">Points Balance</div>
            <div id="custPoints" class="points-number">0</div>
          </div>
          <svg style="width: 42px; height: 42px; fill: var(--accent-primary);" viewBox="0 0 24 24"><path d="M12,17.27L18.18,21L16.54,13.97L22,9.24L14.81,8.62L12,2L9.19,8.62L2,9.24L7.45,13.97L5.82,21L12,17.27Z"/></svg>
        </div>
        
        <div>
          <div class="history-title">Recent Purchase History</div>
          <div id="orderList" style="background-color: #1F2229; border-radius: 14px; border: 1px solid var(--border-color); display: flex; flex-direction: column; overflow: hidden;">
          </div>
        </div>
      </div>
    </div>
  </div>

  <script>
    function el(tag, className, text) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    }

    async function lookupLoyalty() {
      const query = document.getElementById('queryInput').value;
      const errorArea = document.getElementById('errorArea');
      const resultCard = document.getElementById('resultCard');
      
      errorArea.style.display = 'none';
      resultCard.style.display = 'none';
      
      if (!query) return;
      
      try {
        const res = await fetch('/api/loyalty/lookup?contact=' + encodeURIComponent(query));
        const data = await res.json();
        
        if (!res.ok) {
          errorArea.textContent = data.error?.message || 'Loyalty account lookup failed.';
          errorArea.style.display = 'block';
          return;
        }
        
        const customer = data.customer;
        document.getElementById('custName').textContent = customer.name;
        
        const tier = customer.loyalty_account?.tier || 'bronze';
        const tierBadge = document.getElementById('custTier');
        tierBadge.textContent = tier;
        tierBadge.className = 'tier-badge tier-' + (['bronze', 'silver', 'gold'].includes(tier) ? tier : 'bronze');
        
        document.getElementById('custPoints').textContent = customer.loyalty_account?.points_balance || 0;
        
        const orderList = document.getElementById('orderList');
        orderList.replaceChildren();
        
        const orders = customer.orders || [];
        if (orders.length === 0) {
          const empty = el('div', '', 'No recent orders found.');
          empty.style.cssText = 'padding: 16px; text-align: center; font-size: 13px; color: var(--text-secondary);';
          orderList.appendChild(empty);
        } else {
          orders.forEach(order => {
            const itemsText = order.items.map(i => (i.menu_item && i.menu_item.name) || 'Item').join(', ');
            const created = new Date(order.created_at);
            const dateStr = created.toLocaleDateString() + ' ' + created.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'});

            // Built with textContent only: names come from the database and must never be parsed as HTML.
            const row = el('div', 'order-row');
            const left = el('div');
            left.style.cssText = 'flex: 1; min-width: 0; padding-right: 12px;';
            const items = el('div', 'order-items', itemsText);
            items.style.cssText = 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap;';
            const meta = el('div', 'order-meta', dateStr + ' • ');
            const status = el('span', '', String(order.status));
            status.style.cssText = 'text-transform: uppercase; font-weight: 600;';
            meta.appendChild(status);
            left.appendChild(items);
            left.appendChild(meta);
            row.appendChild(left);
            row.appendChild(el('div', 'order-price', '$' + (Number(order.total_minor) / 100).toFixed(2)));
            orderList.appendChild(row);
          });
        }
        
        resultCard.style.display = 'block';
      } catch (err) {
        console.error(err);
        errorArea.textContent = 'Connection error.';
        errorArea.style.display = 'block';
      }
    }
    
    document.getElementById('queryInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') lookupLoyalty();
    });
  </script>
</body>
</html>`;
