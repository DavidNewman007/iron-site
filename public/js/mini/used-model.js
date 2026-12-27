(function (g) {
  'use strict';

  var R2_BASE = 'https://channel-bot.4489530.workers.dev/r2/';
  var USED_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
  var PHOTO_EXT_RE = /\.(jpg|jpeg|png|webp)$/i;
  var MAX_PHOTOS = 24;
  var MAX_SPECS = 40;
  var MAX_PHOTO_KEY_LENGTH = 300;
  var LIMITS = {
    name: 200,
    category: 80,
    warranty: 120,
    details: 2000,
    condition: 300,
    kit: 300,
    specKey: 64,
    specValue: 256
  };

  function plainText(value, max) {
    if (typeof value !== 'string') return '';
    var s = value.replace(/<[^>]*>/g, ' ');
    s = s.replace(/[<>]/g, '');
    s = s.replace(/[\u0000-\u001f\u007f]/g, ' ');
    s = s.replace(/\s+/g, ' ');
    s = s.trim();
    return s.length > max ? s.slice(0, max) : s;
  }

  function safePrice(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : 0;
  }

  function priceLabel(price) {
    if (price <= 0) return 'Уточнить цену';
    return String(price).replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0') + ' ₽';
  }

  function photoUrl(key) {
    if (typeof key !== 'string' || key.length === 0 || key.length > MAX_PHOTO_KEY_LENGTH) return '';
    if (key.indexOf('used/') !== 0) return '';
    if (/[\\%?#:]/.test(key)) return '';
    if (key.indexOf('..') !== -1) return '';
    if (!PHOTO_EXT_RE.test(key)) return '';
    var segments = key.split('/');
    if (segments.length < 2) return '';
    for (var i = 0; i < segments.length; i++) {
      var seg = segments[i];
      if (seg === '' || seg === '.') return '';
      if (/[\u0000-\u001f\u007f]/.test(seg)) return '';
    }
    return R2_BASE + segments.map(encodeURIComponent).join('/');
  }

  function mapRows(rows) {
    if (!Array.isArray(rows)) return [];
    var out = [];
    var seen = Object.create(null);
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
      if (row.used !== true) continue;
      var usedId = row.usedId;
      if (typeof usedId !== 'string' || !USED_ID_RE.test(usedId)) continue;
      if (seen[usedId]) continue;
      var name = plainText(row.name, LIMITS.name);
      if (!name) continue;
      seen[usedId] = true;

      var price = safePrice(row.price);

      var images = [];
      if (Array.isArray(row.photos)) {
        for (var j = 0; j < row.photos.length && images.length < MAX_PHOTOS; j++) {
          var url = photoUrl(row.photos[j]);
          if (url && images.indexOf(url) === -1) images.push(url);
        }
      }

      var specs = [];
      if (Array.isArray(row.specs)) {
        for (var k = 0; k < row.specs.length && specs.length < MAX_SPECS; k++) {
          var item = row.specs[k];
          if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
          var key = plainText(item.key, LIMITS.specKey);
          var value = plainText(item.value, LIMITS.specValue);
          if (!key || !value) continue;
          specs.push({ key: key, value: value });
        }
      }

      out.push({
        id: 'used-' + usedId,
        'бу': usedId,
        used: true,
        name: name,
        price: price,
        priceLabel: priceLabel(price),
        category: plainText(row.category, LIMITS.category),
        warranty: plainText(row.warranty, LIMITS.warranty),
        details: plainText(row.description ?? row.details, LIMITS.details),
        condition: plainText(row.condition, LIMITS.condition),
        kit: plainText(row.kit, LIMITS.kit),
        specs: specs,
        images: images,
        cover: images.length > 0 ? images[0] : '',
        country: '',
        warehouse: '',
        preorder: false,
        orderQty: 1
      });
    }
    return out;
  }

  function cartLine(product) {
    if (!product || typeof product !== 'object' || Array.isArray(product)) return null;
    if (product.used !== true) return null;
    var usedId = product['бу'];
    if (typeof usedId !== 'string' || !USED_ID_RE.test(usedId)) return null;
    if (product.id !== 'used-' + usedId) return null;
    var name = plainText(product.name, LIMITS.name);
    if (!name) return null;
    var price = safePrice(product.price);
    if (price <= 0) return null;
    return {
      id: product.id,
      'бу': usedId,
      used: true,
      name: name,
      price: price,
      priceLabel: priceLabel(price),
      orderQty: 1,
      warehouse: '',
      country: '',
      preorder: false
    };
  }

  async function fetchRows() {
    const response=await fetch('https://order-bot.4489530.workers.dev/mini-catalog?used=1',{
      credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(14000)
    });
    if(!response.ok)throw Error('CATALOG_OFFLINE');
    const data=await response.json();
    if(!data.ok||!data.usedOk||!Array.isArray(data.rows))throw Error('CATALOG_UNAVAILABLE');
    return mapRows(data.rows);
  }
  g.IronUsedModel = Object.freeze({ mapRows, cartLine, fetchRows });
})(globalThis);
