const cacheQuery = new URL(import.meta.url).search;
const [{ BarcodeScanner }, { fetchBottleMetadata, extractAvailableImages }] = await Promise.all([
  import(`./barcode.js${cacheQuery}`),
  import(`./openfoodfacts.js${cacheQuery}`)
]);

const STORAGE_KEY = 'bottle_vault_items_v1';
const $ = (id) => document.getElementById(id);
const cloneTpl = (id) => $(id).content.cloneNode(true);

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
    const audio = new (window.AudioContext || window.webkitAudioContext)();
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.frequency.value = 1046.5;
    gain.gain.setValueAtTime(0.08, audio.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.14);
    osc.connect(gain).connect(audio.destination);
    osc.start();
    osc.stop(audio.currentTime + 0.15);
  } catch {}
}

function bindTabs(container, onSelect) {
  const buttons = [...container.querySelectorAll('.tab-btn')];
  container.addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (!btn) return;
    buttons.forEach((b) => {
      const active = b === btn;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    onSelect(btn);
  });
}

// --- Version Footer ---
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
      return `${label}: ${new Date(raw).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}`;
    } catch {
      return `${label}: --`;
    }
  }));

  el.versionFooter.textContent = `Modified · ${entries.join('  |  ')}`;
}

// --- Scanner Setup & Handlers ---
const scanner = new BarcodeScanner({
  videoEl: el.video,
  onStateChange: handleScannerState,
  onError: handleScannerError,
  onDetected: handleDetectedBarcode
});

function handleScannerState({ active, torchSupported, torchOn }) {
  el.cameraBox.classList.toggle('active', active);
  el.scanToggleBtn.textContent = active ? '◉ Scanning…' : '⌖ Scan Barcode';
  if (active) {
    el.badge.textContent = 'Align barcode inside frame';
    setStatus();
  }
  el.torchBtn.hidden = !torchSupported;
  el.torchBtn.textContent = torchOn ? '⚡ Torch On' : '⚡ Torch';
}

function handleScannerError(msg) {
  if (scanner.isActive) el.badge.textContent = msg;
  else setStatus(msg, 'error');
}

async function handleDetectedBarcode({ code, format }) {
  beep();
  await addOrIncrementBottle(code, format);
}

async function handlePhotoInput(e) {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;

  setStatus('Reading barcode from photo…');
  try {
    const hit = await scanner.decodeFile(file);
    if (!hit) return setStatus('No barcode found in photo. Try closer framing with good lighting.', 'error');
    await handleDetectedBarcode(hit);
  } catch (err) {
    setStatus(`Photo decode failed: ${err.message}`, 'error');
  }
}

async function handleManualSubmit(e) {
  e.preventDefault();
  const code = el.barcodeInput.value.trim();
  if (!code) return;
  el.barcodeInput.value = '';
  await addOrIncrementBottle(code, 'manual');
}

// --- Inventory Operations ---
async function addOrIncrementBottle(barcode, symbology) {
  const existing = bottles.find((b) => b.barcode === barcode);
  if (existing) {
    existing.quantity += 1;
    existing.updatedAt = new Date().toISOString();
    saveBottles();
    return setStatus(`Incremented "${existing.name}" (Qty: ${existing.quantity})`, 'success');
  }

  setStatus(`Fetching details for ${barcode}…`);
  const record = await fetchBottleMetadata(barcode, symbology);
  bottles.unshift(record);
  saveBottles();
  setStatus(`Added "${record.name}"`, 'success');
}

function renderTable() {
  const totalQty = bottles.reduce((sum, b) => sum + (Number(b.quantity) || 0), 0);
  el.summaryMeta.textContent = `${bottles.length} ${bottles.length === 1 ? 'item' : 'items'} · ${totalQty} total`;

  if (!bottles.length) {
    el.tableBody.replaceChildren(cloneTpl('emptyRowTpl'));
    return;
  }

  const rows = bottles.map((item, idx) => {
    const frag = cloneTpl('bottleRowTpl');
    const tr = frag.querySelector('tr');
    tr.dataset.index = idx;
    tr.querySelector('.bottle-name').textContent = item.name;
    tr.querySelector('.bottle-sub').textContent = [item.barcode, item.brand, item.volume].filter(Boolean).join(' · ');
    tr.querySelector('.qty-pill').textContent = item.quantity;
    tr.querySelector('[data-action="dec"]').disabled = item.quantity <= 1;
    tr.querySelector('[data-action="photo"]').disabled = extractAvailableImages(item).length === 0;
    return frag;
  });

  el.tableBody.replaceChildren(...rows);
}

function handleTableClick(e) {
  const btn = e.target.closest('button[data-action]');
  const idx = Number(btn?.closest('tr[data-index]')?.dataset.index);
  const item = bottles[idx];
  if (!btn || !item) return;

  const { action } = btn.dataset;
  if (action === 'photo') return openPhotoModal(item);
  if (action === 'info') return openInfoModal(idx);
  if (action === 'inc') item.quantity += 1;
  else if (action === 'dec' && item.quantity > 1) item.quantity -= 1;
  else return;

  item.updatedAt = new Date().toISOString();
  saveBottles();
}

// --- Modals ---
function openPhotoModal(item) {
  const images = extractAvailableImages(item);
  if (!images.length) return;

  el.dialogTitle.textContent = item.name;
  el.copyJsonBtn.hidden = true;
  el.dialogBody.replaceChildren(cloneTpl('photoModalTpl'));

  const tabBar = $('photoTabBar');
  const stage = $('photoStage');

  images.forEach((img, i) => {
    const btn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: `tab-btn${i === 0 ? ' active' : ''}`,
      textContent: img.label
    });
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(i === 0));
    btn.dataset.imgIdx = i;
    tabBar.appendChild(btn);
  });

  const showImage = (index) => {
    const entry = images[index];
    const img = Object.assign(document.createElement('img'), {
      src: entry.url,
      alt: `${item.name} -- ${entry.label}`,
      className: 'bottle-photo',
      onerror: () => {
        const msg = Object.assign(document.createElement('p'), {
          className: 'empty-state',
          textContent: `Could not load "${entry.label}" image.`
        });
        stage.replaceChildren(msg);
      }
    });
    stage.replaceChildren(img);
  };

  bindTabs(tabBar, (btn) => showImage(Number(btn.dataset.imgIdx)));
  showImage(0);
  el.dialog.showModal();
}

function openInfoModal(idx) {
  const item = bottles[idx];
  if (!item) return;

  const { rawApiResponse, ...cleanItem } = item;
  const itemJson = JSON.stringify(cleanItem, null, 2);
  const rawJson = JSON.stringify(rawApiResponse ?? { note: 'No stored API response for this record.' }, null, 2);
  activeJsonText = itemJson;

  el.dialogTitle.textContent = item.name;
  el.copyJsonBtn.hidden = false;
  el.dialogBody.replaceChildren(cloneTpl('infoModalTpl'));

  const pre = $('modalJsonPre');
  pre.textContent = itemJson;

  bindTabs($('infoTabBar'), (btn) => {
    activeJsonText = btn.dataset.tab === 'item' ? itemJson : rawJson;
    pre.textContent = activeJsonText;
  });

  $('refetchItemBtn').addEventListener('click', () => handleRefetchItem(idx));
  $('deleteItemBtn').addEventListener('click', () => handleDeleteItem(idx));
  if (!el.dialog.open) el.dialog.showModal();
}

async function handleRefetchItem(idx) {
  const item = bottles[idx];
  if (!item || !confirm(`Re-fetch API data for "${item.name}" (${item.barcode}) and replace current details?`)) return;

  const btn = $('refetchItemBtn');
  btn.disabled = true;
  btn.textContent = 'Fetching…';

  const updated = await fetchBottleMetadata(item.barcode, item.symbology, item);
  bottles[idx] = updated;
  saveBottles();
  setStatus(`Updated "${updated.name}" from API.`, 'success');
  openInfoModal(idx);
}

function handleDeleteItem(idx) {
  const item = bottles[idx];
  if (!item || !confirm(`Delete "${item.name}" from your list?`)) return;

  bottles.splice(idx, 1);
  saveBottles();
  el.dialog.close();
  setStatus(`Deleted "${item.name}".`);
}

// --- Import / Export & Dialog ---
function handleExport() {
  const payload = { exportedAt: new Date().toISOString(), count: bottles.length, bottles };
  const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));
  Object.assign(document.createElement('a'), { href: url, download: `bottle-vault-${new Date().toISOString().slice(0, 10)}.json` }).click();
  URL.revokeObjectURL(url);
  setStatus(`Exported ${bottles.length} records to JSON.`, 'success');
}

async function handleImport(e) {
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
}

async function handleCopyJson() {
  try {
    await navigator.clipboard.writeText(activeJsonText);
    el.copyJsonBtn.textContent = 'Copied ✓';
    setTimeout(() => { el.copyJsonBtn.textContent = 'Copy JSON'; }, 1500);
  } catch {}
}

// --- Event Bindings ---
el.scanToggleBtn.addEventListener('click', () => scanner.toggle());
el.stopScanBtn.addEventListener('click', () => scanner.stop());
el.torchBtn.addEventListener('click', () => scanner.toggleTorch());
el.photoInput.addEventListener('change', handlePhotoInput);
el.manualForm.addEventListener('submit', handleManualSubmit);
el.tableBody.addEventListener('click', handleTableClick);
el.exportBtn.addEventListener('click', handleExport);
el.importBtn.addEventListener('click', () => el.importFile.click());
el.importFile.addEventListener('change', handleImport);
el.copyJsonBtn.addEventListener('click', handleCopyJson);

renderTable();
showLastModified();