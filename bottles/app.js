const cacheQuery = new URL(import.meta.url).search;
const [{ BarcodeScanner }, { fetchBottleMetadata, extractAvailableImages }] = await Promise.all([
  import(`./barcode.js${cacheQuery}`),
  import(`./openfoodfacts.js${cacheQuery}`)
]);

const STORAGE_KEY = 'bottle_vault_items_v1';
const $ = (id) => document.getElementById(id);

const el = {
  scanToggleBtn: $('scanToggleBtn'),
  stopScanBtn: $('stopScanBtn'),
  torchBtn: $('torchBtn'),
  photoInput: $('photoCaptureInput'),
  cameraBox: $('cameraBox'),
  video: $('videoEl'),
  badge: $('detectorBadge'),
  manualForm: $('manualForm'),
  barcodeInput: $('barcodeInput'),
  statusBar: $('statusBar'),
  tableBody: $('bottleTableBody'),
  summaryMeta: $('summaryMeta'),
  versionFooter: $('versionFooter'),
  exportBtn: $('exportBtn'),
  importBtn: $('importBtn'),
  importFile: $('importFile'),
  dialog: $('jsonDialog'),
  dialogTitle: $('dialogTitle'),
  dialogBody: $('dialogBody'),
  copyJsonBtn: $('copyJsonBtn')
};

let bottles = loadBottles();
let activeJsonText = '';

function loadBottles() {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function saveBottles() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(bottles));
  renderTable();
}

function setStatus(msg = '', type = '') {
  el.statusBar.textContent = msg;
  el.statusBar.className = msg ? `status-bar visible ${type}`.trim() : 'status-bar';
}

function beep() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const audio = new AudioCtx();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 1046.5;
    gain.gain.setValueAtTime(0.08, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.14);
    osc.connect(gain);
    gain.connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.15);
  } catch {}
}

// --- Display Server Last-Modified Timestamps ---
async function showLastModified() {
  const files = [
    ['html', window.location.href],
    ['css', `./style.css${cacheQuery}`],
    ['app.js', `./app.js${cacheQuery}`],
    ['barcode.js', `./barcode.js${cacheQuery}`],
    ['off.js', `./openfoodfacts.js${cacheQuery}`]
  ];

  const entries = await Promise.all(files.map(async ([label, url]) => {
    try {
      const res = await fetch(url, { method: 'HEAD', cache: 'no-store' });
      const raw = res.headers.get('Last-Modified');
      if (!raw) return `${label}: --`;
      const d = new Date(raw);
      const formatted = d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      return `${label}: ${formatted}`;
    } catch {
      return `${label}: --`;
    }
  }));

  el.versionFooter.textContent = `Modified · ${entries.join('  |  ')}`;
}

// --- Barcode Scanner Setup ---
const scanner = new BarcodeScanner({
  videoEl: el.video,
  onStateChange: ({ active, torchSupported, torchOn }) => {
    el.cameraBox.classList.toggle('active', active);
    el.scanToggleBtn.textContent = active ? '◉ Scanning…' : '⌖ Scan Barcode';
    if (active) {
      el.badge.textContent = 'Align barcode inside frame';
      setStatus();
    }
    el.torchBtn.hidden = !torchSupported;
    el.torchBtn.textContent = torchOn ? '⚡ Torch On' : '⚡ Torch';
  },
  onError: (msg) => {
    if (scanner.isActive) el.badge.textContent = msg;
    else setStatus(msg, 'error');
  },
  onDetected: async ({ code, format }) => {
    beep();
    await addOrIncrementBottle(code, format);
  }
});

el.scanToggleBtn.addEventListener('click', () => scanner.toggle());
el.stopScanBtn.addEventListener('click', () => scanner.stop());
el.torchBtn.addEventListener('click', () => scanner.toggleTorch());

el.photoInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;

  setStatus('Reading barcode from photo…');
  try {
    const hit = await scanner.decodeFile(file);
    if (!hit) {
      setStatus('No barcode found in photo. Try closer framing with good lighting.', 'error');
      return;
    }
    beep();
    await addOrIncrementBottle(hit.code, hit.format);
  } catch (err) {
    setStatus(`Photo decode failed: ${err.message}`, 'error');
  }
});

el.manualForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = el.barcodeInput.value.trim();
  if (!code) return;
  el.barcodeInput.value = '';
  await addOrIncrementBottle(code, 'manual');
});

// --- Inventory Operations ---
async function addOrIncrementBottle(barcode, symbology) {
  const existing = bottles.find((b) => b.barcode === barcode);
  if (existing) {
    existing.quantity += 1;
    existing.updatedAt = new Date().toISOString();
    saveBottles();
    setStatus(`Incremented "${existing.name}" (Qty: ${existing.quantity})`, 'success');
    return;
  }

  setStatus(`Fetching details for ${barcode}…`);
  const record = await fetchBottleMetadata(barcode, symbology);
  bottles.unshift(record);
  saveBottles();
  setStatus(`Added "${record.name}"`, 'success');
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"]/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'
  }[ch]));
}

function renderTable() {
  const totalQty = bottles.reduce((sum, b) => sum + (Number(b.quantity) || 0), 0);
  el.summaryMeta.textContent = `${bottles.length} ${bottles.length === 1 ? 'item' : 'items'} · ${totalQty} total`;

  if (!bottles.length) {
    el.tableBody.innerHTML = `<tr><td colspan="3" class="empty-state">No bottles scanned yet. Tap <strong>Scan Barcode</strong> or enter a UPC/EAN above.</td></tr>`;
    return;
  }

  el.tableBody.innerHTML = bottles.map((item, idx) => {
    const sub = [item.barcode, item.brand, item.volume].filter(Boolean).join(' · ');
    const hasImages = extractAvailableImages(item).length > 0;
    return `
      <tr data-index="${idx}">
        <td>
          <span class="bottle-name">${escapeHtml(item.name)}</span>
          <span class="bottle-sub">${escapeHtml(sub)}</span>
        </td>
        <td>
          <div class="row">
            <button type="button" class="icon-btn" data-action="dec" title="Decrease" ${item.quantity <= 1 ? 'disabled' : ''}>−</button>
            <span class="qty-pill">${item.quantity}</span>
            <button type="button" class="icon-btn" data-action="inc" title="Increase">+</button>
          </div>
        </td>
        <td>
          <div class="row end">
            <button type="button" class="icon-btn" data-action="photo" title="View Bottle Photos" ${hasImages ? '' : 'disabled'}>🖼</button>
            <button type="button" class="icon-btn info-btn" data-action="info" title="Bottle Info">ⓘ</button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

// --- Modals ---
function openPhotoModal(item) {
  const images = extractAvailableImages(item);
  if (!images.length) return;

  el.dialogTitle.textContent = item.name;
  el.copyJsonBtn.hidden = true;
  el.dialogBody.innerHTML = `
    <div class="tabs" role="tablist" id="photoTabBar">
      ${images.map((img, i) => `
        <button type="button" class="tab-btn ${i === 0 ? 'active' : ''}" data-img-idx="${i}" role="tab" aria-selected="${i === 0}">
          ${escapeHtml(img.label)}
        </button>
      `).join('')}
    </div>
    <div id="photoStage"></div>
  `;

  const stage = $('photoStage');
  const showImage = (index) => {
    const entry = images[index];
    if (!entry) return;
    stage.innerHTML = '';

    const img = document.createElement('img');
    img.src = entry.url;
    img.alt = `${item.name} -- ${entry.label}`;
    img.className = 'bottle-photo';
    img.onerror = () => {
      stage.innerHTML = `<p class="empty-state">Could not load "${escapeHtml(entry.label)}" image.</p>`;
    };
    stage.appendChild(img);
  };

  $('photoTabBar').addEventListener('click', (e) => {
    const tabBtn = e.target.closest('button[data-img-idx]');
    if (!tabBtn) return;
    $('photoTabBar').querySelectorAll('.tab-btn').forEach((b) => {
      const active = b === tabBtn;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    showImage(Number(tabBtn.dataset.imgIdx));
  });

  showImage(0);
  el.dialog.showModal();
}

function openInfoModal(idx) {
  const item = bottles[idx];
  if (!item) return;

  el.dialogTitle.textContent = item.name;
  el.copyJsonBtn.hidden = false;

  const { rawApiResponse, ...cleanItem } = item;
  const itemJson = JSON.stringify(cleanItem, null, 2);
  const rawJson = JSON.stringify(rawApiResponse ?? { note: 'No stored API response for this record.' }, null, 2);
  activeJsonText = itemJson;

  el.dialogBody.innerHTML = `
    <div class="grid-2">
      <button type="button" class="btn soft" id="refetchItemBtn">↻ Re-fetch API</button>
      <button type="button" class="btn danger" id="deleteItemBtn">🗑 Delete</button>
    </div>
    <div class="tabs" role="tablist">
      <button type="button" class="tab-btn active" data-tab="item" role="tab" aria-selected="true">Item JSON</button>
      <button type="button" class="tab-btn" data-tab="raw" role="tab" aria-selected="false">Raw API Response</button>
    </div>
    <pre class="json-view" id="modalJsonPre"></pre>
  `;

  const pre = $('modalJsonPre');
  pre.textContent = itemJson;

  el.dialogBody.querySelectorAll('.tab-btn').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      el.dialogBody.querySelectorAll('.tab-btn').forEach((b) => {
        const isSel = b === tabBtn;
        b.classList.toggle('active', isSel);
        b.setAttribute('aria-selected', String(isSel));
      });
      activeJsonText = tabBtn.dataset.tab === 'item' ? itemJson : rawJson;
      pre.textContent = activeJsonText;
    });
  });

  $('refetchItemBtn').addEventListener('click', async () => {
    if (!confirm(`Re-fetch API data for "${item.name}" (${item.barcode}) and replace current details?`)) return;
    const btn = $('refetchItemBtn');
    btn.disabled = true;
    btn.textContent = 'Fetching…';

    const updated = await fetchBottleMetadata(item.barcode, item.symbology, item);
    bottles[idx] = updated;
    saveBottles();
    setStatus(`Updated "${updated.name}" from API.`, 'success');
    openInfoModal(idx);
  });

  $('deleteItemBtn').addEventListener('click', () => {
    if (!confirm(`Delete "${item.name}" from your list?`)) return;
    bottles.splice(idx, 1);
    saveBottles();
    el.dialog.close();
    setStatus(`Deleted "${item.name}".`);
  });

  if (!el.dialog.open) el.dialog.showModal();
}

el.tableBody.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  const idx = Number(btn?.closest('tr[data-index]')?.dataset.index);
  const item = bottles[idx];
  if (!btn || !item) return;

  const action = btn.dataset.action;
  if (action === 'photo') openPhotoModal(item);
  else if (action === 'info') openInfoModal(idx);
  else if (action === 'inc') {
    item.quantity += 1;
    item.updatedAt = new Date().toISOString();
    saveBottles();
  } else if (action === 'dec' && item.quantity > 1) {
    item.quantity -= 1;
    item.updatedAt = new Date().toISOString();
    saveBottles();
  }
});

// --- Import / Export & Dialog ---
el.exportBtn.addEventListener('click', () => {
  const payload = { exportedAt: new Date().toISOString(), count: bottles.length, bottles };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), {
    href: url,
    download: `bottle-vault-${new Date().toISOString().slice(0, 10)}.json`
  });
  link.click();
  URL.revokeObjectURL(url);
  setStatus(`Exported ${bottles.length} records to JSON.`, 'success');
});

el.importBtn.addEventListener('click', () => el.importFile.click());

el.importFile.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;

  try {
    const parsed = JSON.parse(await file.text());
    const incoming = Array.isArray(parsed) ? parsed : parsed?.bottles;
    if (!Array.isArray(incoming)) throw new Error('Expected a JSON array or { "bottles": [...] }.');

    let added = 0;
    let merged = 0;
    for (const entry of incoming) {
      if (!entry?.barcode) continue;
      const code = String(entry.barcode).trim();
      const qty = Number(entry.quantity) || 1;
      const existing = bottles.find((b) => b.barcode === code);

      if (existing) {
        existing.quantity += qty;
        existing.updatedAt = new Date().toISOString();
        merged++;
      } else {
        bottles.push({ ...entry, barcode: code, name: entry.name || `Bottle (${code})`, quantity: qty });
        added++;
      }
    }

    saveBottles();
    setStatus(`Imported JSON: ${added} added, ${merged} merged.`, 'success');
  } catch (err) {
    setStatus(`Import failed: ${err.message}`, 'error');
  }
});

$('closeDialogTop').addEventListener('click', () => el.dialog.close());
$('closeDialogBottom').addEventListener('click', () => el.dialog.close());
el.dialog.addEventListener('click', (e) => { if (e.target === el.dialog) el.dialog.close(); });

el.copyJsonBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(activeJsonText);
    el.copyJsonBtn.textContent = 'Copied ✓';
    setTimeout(() => { el.copyJsonBtn.textContent = 'Copy JSON'; }, 1500);
  } catch {}
});

renderTable();
showLastModified();