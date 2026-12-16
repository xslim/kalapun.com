import { readBarcodesFromImageData } from 'https://cdn.jsdelivr.net/npm/zxing-wasm@2.1.0/dist/es/reader/index.js';

const STORAGE_KEY = 'bottle_vault_items_v1';
const OFF_API = 'https://world.openfoodfacts.org/api/v2/product/';

const READER_OPTIONS = {
  tryHarder: true,
  formats: ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E'],
  maxNumberOfSymbols: 1
};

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
  dialogBody: $('dialogBody'),
  copyJsonBtn: $('copyJsonBtn')
};

let bottles = loadBottles();
let stream = null;
let scanTimer = null;
let torchOn = false;
let activeJsonText = '';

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

// --- Camera & Photo Scanning (ZXing WASM) ---
async function startCamera() {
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
    el.badge.textContent = 'Align barcode inside frame';
    setStatus();

    const caps = stream.getVideoTracks()[0]?.getCapabilities?.() || {};
    el.torchBtn.hidden = !caps.torch;

    scanLoop();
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

function scanLoop() {
  const tick = async () => {
    if (!stream) return;

    const { videoWidth: vw, videoHeight: vh, readyState, HAVE_ENOUGH_DATA } = el.video;
    if (readyState >= HAVE_ENOUGH_DATA && vw > 0) {
      const sx = Math.floor(vw * 0.12);
      const sy = Math.floor(vh * 0.30);
      const sw = Math.floor(vw * 0.76);
      const sh = Math.floor(vh * 0.40);

      if (canvas.width !== sw || canvas.height !== sh) {
        canvas.width = sw;
        canvas.height = sh;
      }

      ctx.drawImage(el.video, sx, sy, sw, sh, 0, 0, sw, sh);

      try {
        const imageData = ctx.getImageData(0, 0, sw, sh);
        const [hit] = await readBarcodesFromImageData(imageData, READER_OPTIONS);
        if (hit?.text) {
          const code = hit.text.trim();
          beep();
          stopCamera();
          await addOrIncrementBottle(code, hit.format);
          return;
        }
      } catch (err) {
        el.badge.textContent = `Decoder error: ${err.message}`;
      }
    }

    scanTimer = setTimeout(tick, 150);
  };
  tick();
}

el.photoInput.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;

  setStatus('Reading barcode from photo…');
  try {
    const bitmap = await createImageBitmap(file);
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    ctx.drawImage(bitmap, 0, 0);

    const imageData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    const [hit] = await readBarcodesFromImageData(imageData, READER_OPTIONS);
    if (!hit?.text) {
      setStatus('No barcode found in photo. Try closer framing with good lighting.', 'error');
      return;
    }

    beep();
    await addOrIncrementBottle(hit.text.trim(), hit.format);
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

async function fetchBottleMetadata(barcode, symbology, existing = null) {
  const now = new Date().toISOString();
  const base = {
    id: existing?.id || crypto.randomUUID?.() || String(Date.now()),
    barcode,
    symbology: symbology || existing?.symbology || 'unknown',
    quantity: existing?.quantity ?? 1,
    scannedAt: existing?.scannedAt || now,
    updatedAt: now
  };

  let rawResponse = null;

  try {
    const res = await fetch(`${OFF_API}${encodeURIComponent(barcode)}.json`);
    if (res.ok) {
      rawResponse = await res.json();
      if (rawResponse?.status === 1 && rawResponse.product) {
        const p = rawResponse.product;
        const lastTag = Array.isArray(p.categories_tags) && p.categories_tags.at(-1);

        return {
          ...base,
          name: p.product_name || p.product_name_en || p.generic_name || `Bottle (${barcode})`,
          brand: p.brands || null,
          volume: p.quantity || null,
          category: lastTag ? lastTag.replace(/^en:/, '') : (p.categories || null),
          alcoholAbv: p.nutriments?.alcohol_100g ?? null,
          origin: p.countries || null,
          imageUrl: p.image_front_url || p.image_url || p.image_front_small_url || null,
          source: 'Open Food Facts',
          rawApiResponse: rawResponse
        };
      }
    }
  } catch (err) {
    rawResponse = { error: err.message };
  }

  return {
    ...base,
    name: `Unlisted Bottle (${barcode})`,
    brand: null,
    volume: null,
    category: null,
    alcoholAbv: null,
    origin: null,
    imageUrl: null,
    source: 'Local Scan',
    rawApiResponse: rawResponse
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
        <td>
          <div class="qty-control">
            <button type="button" class="icon-btn" data-action="dec" title="Decrease" ${item.quantity <= 1 ? 'disabled' : ''}>−</button>
            <span class="qty-pill">${item.quantity}</span>
            <button type="button" class="icon-btn" data-action="inc" title="Increase">+</button>
          </div>
        </td>
        <td>
          <div class="row-actions">
            <button type="button" class="icon-btn" data-action="photo" title="View Bottle Photo" ${item.imageUrl ? '' : 'disabled'}>🖼</button>
            <button type="button" class="icon-btn info-btn" data-action="info" title="Bottle Info">ⓘ</button>
          </div>
        </td>
      </tr>`;
  }).join('');
}

function openPhotoModal(item) {
  el.dialogTitle.textContent = item.name;
  el.dialogBody.innerHTML = '';

  const img = document.createElement('img');
  img.src = item.imageUrl;
  img.alt = item.name;
  img.className = 'bottle-photo';
  img.onerror = () => {
    el.dialogBody.innerHTML = `<p class="empty-state">Photo could not be loaded from Open Food Facts.</p>`;
  };
  el.dialogBody.appendChild(img);
  el.copyJsonBtn.hidden = true;
  el.dialog.showModal();
}

function openInfoModal(idx) {
  const item = bottles[idx];
  if (!item) return;

  let activeTab = 'item';
  el.dialogTitle.textContent = item.name;
  el.copyJsonBtn.hidden = false;

  const { rawApiResponse, ...cleanItem } = item;
  const itemJson = JSON.stringify(cleanItem, null, 2);
  const rawJson = JSON.stringify(rawApiResponse ?? { note: 'No stored API response for this record.' }, null, 2);
  activeJsonText = itemJson;

  el.dialogBody.innerHTML = `
    <div class="modal-actions">
      <button type="button" class="btn btn-secondary" id="refetchItemBtn">↻ Re-fetch API</button>
      <button type="button" class="btn btn-danger" id="deleteItemBtn">🗑 Delete</button>
    </div>
    <div class="segmented-tabs" role="tablist">
      <button type="button" class="tab-btn active" data-tab="item" role="tab" aria-selected="true">Item JSON</button>
      <button type="button" class="tab-btn" data-tab="raw" role="tab" aria-selected="false">Raw API Response</button>
    </div>
    <pre class="json-view" id="modalJsonPre"></pre>
  `;

  const pre = $('modalJsonPre');
  pre.textContent = itemJson;

  el.dialogBody.querySelectorAll('.tab-btn').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      activeTab = tabBtn.dataset.tab;
      el.dialogBody.querySelectorAll('.tab-btn').forEach((b) => {
        const isSel = b === tabBtn;
        b.classList.toggle('active', isSel);
        b.setAttribute('aria-selected', String(isSel));
      });
      activeJsonText = activeTab === 'item' ? itemJson : rawJson;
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
  if (action === 'photo' && item.imageUrl) {
    openPhotoModal(item);
  } else if (action === 'info') {
    openInfoModal(idx);
  } else if (action === 'inc') {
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