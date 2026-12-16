const STORAGE_KEY = 'bottle_vault_items_v1';
const API_SOURCES = [
  ['Open Food Facts', 'https://world.openfoodfacts.org/api/v2/product/'],
  ['Open Beauty Facts', 'https://world.openbeautyfacts.org/api/v2/product/'],
  ['Open Products Facts', 'https://world.openproductsfacts.org/api/v2/product/']
];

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
  exportBtn: $('exportBtn'),
  importBtn: $('importBtn'),
  importFile: $('importFile'),
  dialog: $('jsonDialog'),
  dialogTitle: $('dialogTitle'),
  jsonOutput: $('jsonOutput'),
  copyJsonBtn: $('copyJsonBtn')
};

let bottles = loadBottles();
let stream = null;
let scanTimer = null;
let torchOn = false;

// Offscreen canvas fixes iOS WebKit BarcodeDetector failing on raw <video> streams
const canvas = document.createElement('canvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });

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

function getDetector() {
  if (!('BarcodeDetector' in window)) {
    setStatus('BarcodeDetector unavailable. Enable Safari → Advanced → Feature Flags → Shape Detection API, or enter manually.', 'error');
    return null;
  }
  return new window.BarcodeDetector();
}

// --- Camera & Photo Scanning ---
async function startCamera() {
  const detector = getDetector();
  if (!detector) return;

  stopCamera();
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: 'environment' },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        advanced: [{ focusMode: 'continuous' }]
      }
    });

    el.video.srcObject = stream;
    await el.video.play();
    el.cameraBox.classList.add('active');
    el.scanToggleBtn.textContent = '◉ Scanning…';
    el.badge.textContent = 'Hold 6–10 in from barcode';
    setStatus();

    const caps = stream.getVideoTracks()[0]?.getCapabilities?.() || {};
    el.torchBtn.hidden = !caps.torch;

    scanLoop(detector);
  } catch (err) {
    setStatus(`Camera error: ${err.message || err.name}`, 'error');
  }
}

function stopCamera() {
  clearTimeout(scanTimer);
  scanTimer = null;
  torchOn = false;
  el.torchBtn.textContent = '⚡ Torch';
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  el.video.srcObject = null;
  el.cameraBox.classList.remove('active');
  el.scanToggleBtn.textContent = '⌖ Scan Barcode';
}

function scanLoop(detector) {
  const tick = async () => {
    if (!stream) return;

    const { videoWidth: w, videoHeight: h, readyState, HAVE_ENOUGH_DATA } = el.video;
    if (readyState >= HAVE_ENOUGH_DATA && w > 0) {
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      ctx.drawImage(el.video, 0, 0, w, h);

      try {
        const [hit] = await detector.detect(canvas);
        if (hit?.rawValue) {
          const code = hit.rawValue.trim();
          beep();
          stopCamera();
          await addOrIncrementBottle(code, hit.format);
          return;
        }
      } catch (err) {
        el.badge.textContent = `Scan error: ${err.message}`;
      }
    }
    scanTimer = setTimeout(tick, 180);
  };
  tick();
}

el.photoInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  const detector = file && getDetector();
  if (!detector) return;

  setStatus('Reading barcode from photo…');
  try {
    const bitmap = await createImageBitmap(file);
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    ctx.drawImage(bitmap, 0, 0);

    const [hit] = await detector.detect(canvas);
    if (!hit?.rawValue) {
      setStatus('No barcode found in photo. Try closer framing with good lighting.', 'error');
      return;
    }
    beep();
    await addOrIncrementBottle(hit.rawValue.trim(), hit.format);
  } catch (err) {
    setStatus(`Photo decode failed: ${err.message}`, 'error');
  }
});

el.torchBtn.addEventListener('click', async () => {
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  try {
    torchOn = !torchOn;
    await track.applyConstraints({ advanced: [{ torch: torchOn }] });
    el.torchBtn.textContent = torchOn ? '⚡ Torch On' : '⚡ Torch';
  } catch {
    setStatus('Torch unavailable on this camera.', 'error');
  }
});

el.scanToggleBtn.addEventListener('click', () => (stream ? stopCamera() : startCamera()));
el.stopScanBtn.addEventListener('click', stopCamera);

el.manualForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = el.barcodeInput.value.trim();
  if (!code) return;
  el.barcodeInput.value = '';
  await addOrIncrementBottle(code, 'manual');
});

// --- Metadata Lookup & Inventory ---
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

async function fetchBottleMetadata(barcode, symbology) {
  const now = new Date().toISOString();

  for (const [source, baseUrl] of API_SOURCES) {
    try {
      const res = await fetch(`${baseUrl}${encodeURIComponent(barcode)}.json`);
      if (!res.ok) continue;
      const data = await res.json();
      if (data?.status !== 1 || !data.product) continue;

      const p = data.product;
      const lastTag = Array.isArray(p.categories_tags) && p.categories_tags.at(-1);

      return {
        id: crypto.randomUUID?.() || String(Date.now()),
        barcode,
        symbology,
        quantity: 1,
        name: p.product_name || p.product_name_en || p.generic_name || `Bottle (${barcode})`,
        brand: p.brands || null,
        volume: p.quantity || null,
        category: lastTag ? lastTag.replace(/^en:/, '') : (p.categories || null),
        packaging: p.packaging || null,
        ingredients: p.ingredients_text_en || p.ingredients_text || null,
        nutritionPer100ml: p.nutriments ? {
          energyKcal: p.nutriments['energy-kcal_100g'] ?? null,
          sugarsG: p.nutriments.sugars_100g ?? null,
          alcoholAbv: p.nutriments.alcohol_100g ?? null
        } : null,
        origin: p.countries || null,
        source,
        scannedAt: now,
        updatedAt: now
      };
    } catch {}
  }

  return {
    id: crypto.randomUUID?.() || String(Date.now()),
    barcode,
    symbology,
    quantity: 1,
    name: `Unlisted Bottle (${barcode})`,
    brand: null,
    volume: null,
    category: null,
    packaging: null,
    ingredients: null,
    nutritionPer100ml: null,
    origin: null,
    source: 'Local Scan',
    scannedAt: now,
    updatedAt: now
  };
}

// --- Table Rendering & Row Actions ---
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"]/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;'
  }[ch]));
}

function renderTable() {
  const totalQty = bottles.reduce((sum, b) => sum + (Number(b.quantity) || 0), 0);
  el.summaryMeta.textContent = `${bottles.length} ${bottles.length === 1 ? 'item' : 'items'} · ${totalQty} total`;

  if (!bottles.length) {
    el.tableBody.innerHTML = `
      <tr>
        <td colspan="3" class="empty-state">
          No bottles scanned yet. Tap <strong>Scan Barcode</strong> or enter a UPC/EAN above.
        </td>
      </tr>`;
    return;
  }

  el.tableBody.innerHTML = bottles.map((item, idx) => {
    const sub = [item.barcode, item.brand, item.volume].filter(Boolean).join(' · ');
    return `
      <tr data-index="${idx}">
        <td>
          <span class="bottle-name">${escapeHtml(item.name)}</span>
          <span class="bottle-sub">${escapeHtml(sub)}</span>
        </td>
        <td><span class="qty-pill">${item.quantity}</span></td>
        <td>
          <div class="row-actions">
            <button type="button" class="icon-btn json-btn" data-action="details" title="View JSON">{ }</button>
            <button type="button" class="icon-btn" data-action="dec" title="Decrease">−</button>
            <button type="button" class="icon-btn" data-action="inc" title="Increase">+</button>
            <button type="button" class="icon-btn del-btn" data-action="remove" title="Remove">✕</button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

el.tableBody.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  const idx = Number(btn?.closest('tr[data-index]')?.dataset.index);
  const item = bottles[idx];
  if (!btn || !item) return;

  const action = btn.dataset.action;
  if (action === 'details') {
    el.dialogTitle.textContent = item.name;
    el.jsonOutput.textContent = JSON.stringify(item, null, 2);
    el.dialog.showModal();
  } else if (action === 'inc') {
    item.quantity += 1;
    item.updatedAt = new Date().toISOString();
    saveBottles();
  } else if (action === 'dec') {
    item.quantity > 1 ? (item.quantity -= 1, item.updatedAt = new Date().toISOString()) : bottles.splice(idx, 1);
    saveBottles();
  } else if (action === 'remove') {
    bottles.splice(idx, 1);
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
    await navigator.clipboard.writeText(el.jsonOutput.textContent);
    el.copyJsonBtn.textContent = 'Copied ✓';
    setTimeout(() => { el.copyJsonBtn.textContent = 'Copy JSON'; }, 1500);
  } catch {}
});

renderTable();