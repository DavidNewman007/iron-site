// Характеристики позиции мини-магазина поверх готового реестра
// window.IRON_SHOP_FILTERS[item.family]. Сам shop-filters.js не меняется:
// адаптер приводит названия складов и б/у к форме, которую реестр понимает,
// и компенсирует его известные пробелы. Возвращает плоские строковые значения
// по id из registry.facets в сыром формате registry.getTraits, item не мутирует.

const STORAGE_GB = new Set([64, 128, 256, 512, 1024, 2048]);

// Кабель/чехол с именем модели в названии не должен получить характеристики
// устройства. AirPods исключены: «Wireless case» — их штатный признак версии.
const DEVICE_FAMILIES = new Set([
  'iphone', 'ipad', 'macbook', 'mac', 'samsung', 'xiaomi',
  'android', 'laptops', 'watch', 'galaxy_watch',
]);
const ACCESSORY_NAME = /кабел|cable|чехол|стекл|заряд|адаптер|стилус|pencil|бумажник|\bcase\b|\bglass\b/i;

// Зеркало normalizeSamsungColor из shop-filters.js: цвет Samsung адаптер
// считает сам, потому что реестр теряет его при неполной модели и обрезает
// короткие слова (Gray, Blue) правилом «артикул в конце».
const SAMSUNG_COLOR_ALIASES = {
  graygreen: 'gray green',
  lightgray: 'light gray',
  icyblue: 'icy blue',
  jetblack: 'jet black',
  silvershadow: 'silver shadow',
  skyblue: 'sky blue',
};

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizeName(raw) {
  let name = String(raw || '').replace(/\s+/g, ' ').trim();
  name = name.replace(/[·•]/g, ' ').replace(/\s[-—–]\s/g, ' ');
  // Б/у и часть складов пишут единицы кириллицей. \b у кириллицы не работает
  // (обе стороны не-\w), поэтому единицы цепляются к предшествующей цифре.
  name = name.replace(/(\d)\s*ГБ/gi, '$1 GB').replace(/(\d)\s*ТБ/gi, '$1 TB');
  name = name.replace(/(\d)\s*["″]/g, '$1');
  // Региональные коды (LL/A, ZP/A) — не цвет. S/M и M/L — размеры ремешков
  // часов, их трогать нельзя.
  name = name.replace(/\b[A-Z]{1,2}\/[A-Z](?:\/A)?\b/gi, (code) =>
    (/^(?:S\/M|M\/L)$/i.test(code) ? code : ' '));
  // «8/512» — ОЗУ/накопитель, реестр понимает форму «8+512GB». «10/10 Core»
  // у MacBook — ядра CPU/GPU: без единиц и без «объёмного» второго числа
  // пару не разворачиваем, иначе накопителем станет 10.
  name = name.replace(/\b(\d{1,3})\s*\/\s*(\d{1,4})(?:\s*(TB|GB))?\b/gi, (whole, ram, storage, unit) => {
    if (!unit && !STORAGE_GB.has(Number(storage))) return whole;
    return `${ram}+${storage}${(unit || 'GB').toUpperCase()}`;
  });
  return name.replace(/\s+/g, ' ').trim();
}

function simSection(item) {
  const specs = Array.isArray(item.specs) ? item.specs : [];
  return specs
    .filter((spec) => spec && typeof spec.key === 'string' && typeof spec.value === 'string' && /sim/i.test(spec.key))
    .map((spec) => spec.value)
    .join(' ');
}

// Реестр MacBook знает только Air/Pro с размером экрана и M-чипом: «Air M2
// 8/256» и Intel-модели («Pro 13 2017 i5») иначе остаются без модели и цвета.
function fixMacbook(name, out) {
  if (!out.line) {
    const m = name.match(/^MacBook\s+(Air|Pro)\s+(?:(13|14|15|16)\s+)?(M\d+(?:\s+(?:Pro|Max|Ultra))?|20\d{2}(?:\s+i\d)?)\b/i);
    if (m) {
      const family = m[1].charAt(0).toUpperCase() + m[1].slice(1).toLowerCase();
      out.line = [family, m[2], m[3]].filter(Boolean).join(' ');
    }
  }
  if (!out.color) {
    const size = name.match(/\b\d+\+\s*\d+\s*(?:GB|TB)\b/i) || name.match(/\b\d+\s*(?:GB|TB)\b/i);
    if (size) {
      out.color = name.slice(size.index + size[0].length)
        .replace(/\([^)]*\)/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
    }
  }
}

function fixSamsung(name, out) {
  // Реестр обрезает буквенный суффикс («A07s» → «A07») и не знает Z Fold/Flip.
  const line = name.match(/^(?:Samsung\s+)?(Z\s+(?:Fold|Flip)\s*\d+(?:\s+Ultra)?|A\d+[A-Za-z]?|S\d+(?:\s+(?:Ultra|Plus|FE))?)\b/i);
  if (line) out.line = line[1].replace(/\s+/g, ' ').trim();

  // «16/1TB» после нормализации — «16+1TB»: накопитель 1 ТБ, а не 1 ГБ.
  // Сырый формат реестра: ГБ — число строкой, ТБ — «1tb».
  const pair = name.match(/\b\d+\+\s*(\d+)\s*(TB|GB)\b/i);
  const tb = name.match(/\b(\d+)\s*TB\b/i);
  if (pair) out.storage = /tb/i.test(pair[2]) ? `${pair[1]}tb` : pair[1];
  else if (tb) out.storage = `${tb[1]}tb`;

  if (out.line) {
    const tail = name
      .replace(/^Samsung\s+/i, '')
      .replace(new RegExp(`^${escapeRegExp(out.line)}\\s+`, 'i'), '')
      .replace(/\bSM-[A-Z0-9]+\b/gi, ' ')
      .replace(/\bB\/DS\b/gi, ' ')
      .replace(/\b\d+\+\s*\d+\s*(?:GB|TB)\b/gi, ' ')
      .replace(/\b\d+\s*(?:GB|TB)\b/gi, ' ')
      .replace(/\b5G\b/gi, ' ')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
    out.color = SAMSUNG_COLOR_ALIASES[tail] || tail;
  }
}

export function productTraits(item, registry) {
  if (!registry || typeof registry.getTraits !== 'function' || !Array.isArray(registry.facets)) return {};
  if (!item || typeof item !== 'object') return {};
  let name = normalizeName(item.name);
  if (!name) return {};
  if (DEVICE_FAMILIES.has(item.family) && ACCESSORY_NAME.test(name)) return {};

  if (item.family === 'watch') {
    name = name.replace(/^Apple Watch S(\d{1,2})\b/i, 'Series $1')
      .replace(/\b(38|40|41|42|44|45|46|49)\b(?=\s+(?!mm\b))/i, '$1mm');
  }
  const section = simSection(item);
  // SIM в мини-магазине приходит в specs, а реестр iPhone читает его из
  // section и скобок в названии. «2 SIM» реестр понимает только в скобках.
  if (/\b2\s*SIM\b/i.test(section) && !/\([^)]*sim[^)]*\)/i.test(name)) name += ' (2 SIM)';

  // getTraits кэширует разбор в _shopTraits — только на копии, item не трогаем.
  const traits = registry.getTraits({ name, section }) || {};
  const out = {};
  for (const facet of registry.facets) out[facet.id] = String(traits[facet.id] ?? '');

  if (item.family === 'macbook') fixMacbook(name, out);
  if (item.family === 'samsung') {
    fixSamsung(name, out);
    const wearable = name.match(/^(?:(?:Samsung|Galaxy)\s+)?(Watch\s+(?:Ultra(?:\s+2\b)?|\d+(?:\s+Classic)?)|Buds\s+(?:Core|\d+(?:\s+Pro)?))\b/i);
    if (wearable) out.line = wearable[1];
    const tracker = name.match(/\bSmartTag\d*/i);
    if (tracker) out.line = tracker[0];
  }
  if (item.family === 'dyson' && !out.model) {
    const model = name.match(/^(?:Dyson\s+)?(V\d+S?|Gen\d+|Pencil Wash|Spot\+Scrub AI|Wash G\d+)\b/i);
    if (model) out.model = model[1];
    if (/^(V\d|Gen\d)/i.test(out.model)) out.kind = 'Пылесосы';
  }
  if (item.family === 'gadgets' && !out.kind) {
    if (/Wayfarer|Skyler|Starfire|Oakley/i.test(name)) out.kind = 'Очки';
    if (/Osmo Mobile/i.test(name)) out.kind = 'Стабилизаторы';
  }
  // «Redmi Note 14 Pro+»: реестр обрезает «+» у суффикса Pro.
  if (item.family === 'xiaomi' && out.line && name.slice(out.line.length).startsWith('+')) out.line += '+';
  return out;
}
