async function test() {
  try {
    const res = await fetch('http://localhost:4000/api/orders', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-staff-pin': '1234'
      },
      body: JSON.stringify({
        table_id: '63fd8d1e-f39a-4a14-b82f-ecb332159d4a',
        order_type: 'dine_in',
        terminal_id: 'pos-terminal-01',
      })
    });

    const data = await res.json();
    console.log('Response Status:', res.status);
    console.log('Response Data:', JSON.stringify(data, null, 2));
  } catch (err) {
    console.error('Fetch error:', err);
  }
}

test();
