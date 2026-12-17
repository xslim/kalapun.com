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

function getProductImageBaseUrl(product, barcode) {
  // Reuse the exact CDN folder path from any existing product image URL if present
  const existingUrl = [
    product?.image_front_url,
    product?.image_url,
    ...Object.values(product?.selected_images?.front?.display || {})
  ].find((u) => typeof u === 'string' && u.includes('/images/products/'));

  if (existingUrl) {
    return existingUrl.replace(/\/[^/]+$/, '');
  }

  // Fallback: Open Food Facts folder structure (9-digit split or raw barcode)
  const digits = String(barcode || '').replace(/\D/g, '');
  if (!digits) return null;
  const folder = digits.length > 8
    ? digits.replace(/^(\d{3})(\d{3})(\d{3})(.*)$/, '$1/$2/$3/$4').replace(/\/$/, '')
    : digits;
  return `https://images.openfoodfacts.org/images/products/${folder}`;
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
    // 1. Structured selected_images (e.g., front, ingredients, nutrition, packaging)
    if (p.selected_images && typeof p.selected_images === 'object') {
      for (const [key, variants] of Object.entries(p.selected_images)) {
        const displayMap = variants?.display || variants?.small || variants?.thumb;
        if (displayMap && typeof displayMap === 'object') {
          for (const [lang, url] of Object.entries(displayMap)) {
            const tabKey = Object.keys(displayMap).length > 1 ? `${key}.${lang}` : key;
            add(tabKey, url);
          }
        }
      }
    }

    // 2. Top-level image_*_url fields (skip small/thumb variants)
    for (const [key, val] of Object.entries(p)) {
      if (/^image_.*url$/.test(key) && !/_(small|thumb)_url$/.test(key)) {
        add(key, val);
      }
    }

    // 3. Raw uploaded images dictionary (p.images: { "1": {...}, "2": {...}, "front_en": {...} })
    const baseUrl = getProductImageBaseUrl(p, item.barcode);
    if (baseUrl && p.images && typeof p.images === 'object') {
      for (const [key, meta] of Object.entries(p.images)) {
        if (!meta || typeof meta !== 'object') continue;
        // Numbered keys ("1", "2") are raw uploads; named keys ("front_en") use .rev.400.jpg
        const url = /^\d+$/.test(key)
          ? `${baseUrl}/${key}.400.jpg`
          : (meta.rev ? `${baseUrl}/${key}.${meta.rev}.400.jpg` : null);
        add(key, url);
      }
    }
  }

  // 4. Fallback for older records saved before rawApiResponse was stored
  if (!images.length && item?.imageUrl) {
    add('imageUrl', item.imageUrl);
  }

  return images;
}