const dates = ['2026-12-02', '2026-10-15'];
const snapshots = new Map();
const search = document.getElementById('search');
const count = document.getElementById('count');
const options = document.getElementById('options');
const tabs = [...document.querySelectorAll('#tabs a')];
const selected = () => { const date = new URL(location.href).searchParams.get('date'); return dates.includes(date) ? date : dates[0]; };
function group(products) {
  const merchants = new Map();
  for (const product of products) {
    if (!merchants.has(product.merchant)) merchants.set(product.merchant, []);
    merchants.get(product.merchant).push(product);
  }
  return merchants;
}
function render() {
  const date = selected();
  for (const tab of tabs) { if (tab.dataset.date === date) tab.setAttribute('aria-current','page'); else tab.removeAttribute('aria-current'); }
  const products = snapshots.get(date)?.products;
  options.replaceChildren();
  if (!products) { count.textContent = 'Catalog unavailable. Reload to retry.'; return; }
  const merchants = group(products);
  const query = search.value.trim().toLocaleLowerCase('en-CA');
  let visible = 0;
  for (const [name, items] of [...merchants].sort(([a],[b]) => a.localeCompare(b,'en-CA'))) {
    if (!name.toLocaleLowerCase('en-CA').includes(query)) continue;
    visible++;
    const row = options.insertRow();
    const cell = row.insertCell();
    const wrapper = document.createElement('span'); wrapper.className = 'merchant';
    const art = document.createElement('span'); art.className = 'art'; art.setAttribute('aria-hidden','true');
    const initials = name.normalize('NFKD').replace(/[^a-zA-Z0-9 ]/g, '').trim().split(/\s+/);
    art.textContent = (initials.length > 1 ? initials.map(w => w[0]).join('').slice(0, 3) : initials[0].slice(0, 3)).toUpperCase();
    const product = items.find(p => p.artwork);
    if (product && /^https:\/\/assets\.incomm\.com\/product\/\d+\/digital\/[\w./-]+\.png$/.test(product.artwork)) {
      const img = document.createElement('img'); img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => { img.remove(); }, {once:true}); img.src = product.artwork; art.append(img);
    }
    wrapper.append(art, document.createTextNode(name)); cell.append(wrapper);
    const amount = row.insertCell(); amount.className = 'amount'; amount.textContent = [...new Set(items.map(p=>p.denomination))].join(', ');
  }
  count.textContent = `${visible} of ${merchants.size} merchants · ${products.length} products`;
}
function compare() {
  const target = document.getElementById('comparison');
  if (!dates.every(d=>snapshots.has(d))) { target.textContent='Comparison unavailable.'; return; }
  const current = group(snapshots.get(dates[0]).products), previous = group(snapshots.get(dates[1]).products);
  const added = [...current.keys()].filter(k=>!previous.has(k)).sort(), removed = [...previous.keys()].filter(k=>!current.has(k)).sort();
  const amounts = items => [...new Set(items.map(p=>p.denomination))].sort().join(', ');
  const changed = [...current.keys()].filter(k=>previous.has(k)&&amounts(current.get(k))!==amounts(previous.get(k))).sort();
  target.replaceChildren();
  for (const [label, names] of [['Added',added],['Not listed in December',removed],['Denominations changed',changed]]) { const p=document.createElement('p'); p.textContent=`${label} (${names.length}): ${names.join(', ') || 'None'}`; target.append(p); }
}
for (const tab of tabs) tab.addEventListener('click', e=>{if(e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;e.preventDefault();history.pushState(null,'',tab.href);render();});
search.addEventListener('input',render);window.addEventListener('popstate',render);
await Promise.allSettled(dates.map(async date=>{const response=await fetch(new URL(`${date}.json`,import.meta.url));if(!response.ok)throw Error('Catalog fetch failed');const snapshot=await response.json();if(snapshot.date!==date||!Array.isArray(snapshot.products))throw Error('Invalid snapshot');snapshots.set(date,snapshot);}));
render();compare();
