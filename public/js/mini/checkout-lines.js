(function (global) {
  'use strict';

  const USED_CODE_RE = /^[a-zA-Z0-9_-]{1,64}$/;
  const BAD_ID_RE = /[,\u0000-\u001F\u007F]/;
  const MAX_ITEMS = 50;
  const MAX_ID_LENGTH = 240;

  function fail(message) {
    throw new Error(message);
  }

  function isRubles(value) {
    return Number.isSafeInteger(value) && value >= 0;
  }

  function isPlainObject(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  function validateItems(items) {
    if (!Array.isArray(items) || items.length === 0) {
      fail('Корзина пуста');
    }
    if (items.length > MAX_ITEMS) {
      fail('В корзине больше 50 позиций');
    }

    const seen = new Set();
    const ids = [];

    for (const item of items) {
      if (!isPlainObject(item)) {
        fail('Некорректная позиция корзины');
      }
      const id = item.id;
      if (typeof id !== 'string' || id.length === 0) {
        fail('Некорректный идентификатор позиции');
      }
      if (typeof item.price !== 'number' || !Number.isFinite(item.price) || item.price < 0) {
        fail('Некорректная цена позиции');
      }
      if (item.used !== undefined && typeof item.used !== 'boolean') {
        fail('Некорректный признак б/у');
      }

      const hasCode = item.бу !== undefined && item.бу !== null;
      const isUsed = item.used === true;

      if (isUsed || hasCode) {
        if (!isUsed || !hasCode) {
          fail('Несовпадение признаков б/у');
        }
        if (typeof item.бу !== 'string' || !USED_CODE_RE.test(item.бу)) {
          fail('Некорректный код б/у');
        }
        if (id !== 'used-' + item.бу) {
          fail('Несовпадение признаков б/у');
        }
        if (item.orderQty !== undefined && item.orderQty !== 1) {
          fail('Б/у техника доступна в одном экземпляре');
        }
        if (item.offerToken !== undefined && item.offerToken !== null) {
          fail('Для б/у позиции недопустим offerToken');
        }
        if (item.extraWarranty) {
          fail('Для б/у позиции недопустима допгарантия');
        }
      } else {
        if (id.length > MAX_ID_LENGTH || BAD_ID_RE.test(id)) {
          fail('Некорректный идентификатор позиции');
        }
        if (id.startsWith('used-')) {
          fail('Несовпадение признаков б/у');
        }
        const qty = item.orderQty === undefined ? 1 : item.orderQty;
        if (!Number.isInteger(qty) || qty < 1 || qty > 99) {
          fail('Количество должно быть от 1 до 99');
        }
      }

      if (seen.has(id)) {
        fail('Дублирующиеся позиции в корзине');
      }
      seen.add(id);
      ids.push(id);
    }

    return ids;
  }

  function validateQuote(quote, itemCount) {
    if (!isPlainObject(quote)) {
      fail('Некорректный расчёт заказа');
    }
    if (!Array.isArray(quote.lines) || quote.lines.length !== itemCount) {
      fail('Расчёт не соответствует корзине');
    }

    let cashSum = 0;
    let totalSum = 0;
    for (const line of quote.lines) {
      if (!isPlainObject(line) || !isRubles(line.subtotal) || !isRubles(line.cash) || !isRubles(line.total)) {
        fail('Некорректные суммы в расчёте');
      }
      cashSum += line.cash;
      totalSum += line.total;
    }

    if (!isRubles(quote.cashTotal) || !isRubles(quote.total)) {
      fail('Некорректные суммы в расчёте');
    }
    if (quote.total <= 0) {
      fail('Нулевая сумма заказа');
    }
    if (!isPlainObject(quote.payments) || !isRubles(quote.payments.card) || !isRubles(quote.payments.cash)) {
      fail('Некорректные суммы оплаты');
    }
    if (cashSum !== quote.cashTotal || totalSum !== quote.total) {
      fail('Суммы строк не сходятся с расчётом');
    }
    if (quote.payments.cash !== quote.cashTotal || quote.payments.card < quote.cashTotal ||
        quote.payments[quote.method || 'card'] !== quote.total || quote.lines.some(line => !line.cash)) {
      fail('Суммы оплаты не сходятся с расчётом');
    }
  }

  function prepare(items, quote, method) {
    if (method !== 'card' && method !== 'sbp') {
      fail('Некорректный способ оплаты');
    }
    const ids = validateItems(items);
    validateQuote(quote, items.length);
    return {
      ids: ids.join(','),
      expectedCash: quote.cashTotal,
      expectedCard: quote.payments.card,
      paymentMethod: method
    };
  }

  global.IronCheckoutLines = Object.freeze({ prepare });
})(globalThis);
