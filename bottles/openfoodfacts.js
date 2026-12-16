const OFF_API = 'https://world.openfoodfacts.org/api/v2/product/';

export async function fetchBottleMetadata(barcode, symbology, existing = null) {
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

function formatImageLabel(key) {
  return key
    .replace(/^image_/, '')
    .replace(/_url$/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase()) || 'Image';
}

export function extractAvailableImages(item) {
  const images = [];
  const seenUrls = new Set();
  const p = item?.rawApiResponse?.product;

  const add = (label, url) => {
    if (typeof url === 'string' && url.startsWith('http') && !seenUrls.has(url)) {
      seenUrls.add(url);
      images.push({ label, url });
    }
  };

  if (p && typeof p === 'object') {
    if (p.selected_images && typeof p.selected_images === 'object') {
      for (const [category, variants] of Object.entries(p.selected_images)) {
        const displayMap = variants?.display || variants?.small || variants?.thumb;
        if (displayMap && typeof displayMap === 'object') {
          const firstLangUrl = Object.values(displayMap).find((u) => typeof u === 'string');
          add(formatImageLabel(category), firstLangUrl);
        }
      }
    }

    for (const [key, val] of Object.entries(p)) {
      if (/^image_.*url$/.test(key) && !/_(small|thumb)_url$/.test(key)) {
        add(formatImageLabel(key), val);
      }
    }
  }

  if (item?.imageUrl) {
    add('Front', item.imageUrl);
  }

  return images;
}
