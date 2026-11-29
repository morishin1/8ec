/* 見積リストには公開商品コードと希望区分だけが必要。表示名はこの端末で補う。 */
window.EightQuoteList = (() => {
  'use strict';
  const storageKey = '8ec.quote-list.v1';
  const codePattern = /^[A-Z]{1,4}-[A-Z0-9-]{1,20}$/;
  let memory = [];
  let memoryOnly = false;

  const id = item => item.mode + ':' + item.code;
  const label = mode => mode === 'buy' ? '購入' : 'レンタル';

  function unique(items) {
    const byId = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      if (!item || !['rent', 'buy'].includes(item.mode) || typeof item.code !== 'string' || !codePattern.test(item.code)) continue;
      byId.set(id(item), { mode: item.mode, code: item.code, name: String(item.name || item.code).slice(0, 160) });
    }
    return [...byId.values()];
  }

  function read() {
    if (memoryOnly) return memory;
    try { memory = unique(JSON.parse(localStorage.getItem(storageKey) || '[]')); }
    catch (_) { /* 保存領域を利用できない場合はこのページ内で保持する */ }
    return memory;
  }

  function write(items) {
    memory = unique(items);
    try { localStorage.setItem(storageKey, JSON.stringify(memory)); }
    catch (_) { memoryOnly = true; /* URLの商品コードで診断にも引き継ぐ */ }
    window.dispatchEvent(new Event('eight-quote-list-change'));
  }

  function remove(items) {
    const removed = new Set(items.map(id));
    write(read().filter(item => !removed.has(id(item))));
  }

  function toggle(item) {
    const items = read();
    if (items.some(x => id(x) === id(item))) remove([item]);
    else write([...items, item]);
  }

  function url(items) {
    const q = new URLSearchParams({ from: 'top-list' });
    for (const item of items) q.append('item', id(item));
    if (items.length === 1) {
      q.set('code', items[0].code);
      q.set('mode', items[0].mode);
    }
    return '/quote?' + q;
  }

  function fromUrl(search) {
    const q = new URLSearchParams(search);
    if (q.get('from') !== 'top-list') return [];
    const names = new Map(read().map(item => [id(item), item.name]));
    return unique(q.getAll('item').map(value => {
      const [mode, code, extra] = value.split(':');
      return extra === undefined ? { mode, code, name: names.get(value) } : null;
    }));
  }

  return { read, id, label, remove, toggle, url, fromUrl, storageKey };
})();
