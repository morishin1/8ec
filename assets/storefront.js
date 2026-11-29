/* The same saved quote list is available from every public page. */
(function () {
  'use strict';
  const basket = window.EightQuoteList;
  const dialog = document.getElementById('list-dialog');
  if (!dialog || !basket) return;
  const opener = document.getElementById('open-list');
  const items = document.getElementById('saved-items');
  const request = document.getElementById('request-list');
  const count = document.getElementById('cart-count');

  function refresh() {
    const saved = basket.read();
    count.textContent = String(saved.length);
    opener.setAttribute('aria-label', `見積リスト（${saved.length}件）`);
    const hadFocus = dialog.open && items.contains(document.activeElement);
    const list = document.createElement(saved.length ? 'ul' : 'p');
    if (saved.length) list.className = 'saved-rows';
    if (!saved.length) {
      list.append('見積リストは空です。');
      const link = document.createElement('a');
      link.href = '/#recommend';
      link.textContent = '商品を選ぶ';
      list.append(' ', link);
    }
    for (const item of saved) {
      const row = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = item.name;
      const code = document.createElement('small');
      code.textContent = `${basket.label(item.mode)} ／ ${item.code}`;
      name.append(code);
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.remove = basket.id(item);
      button.textContent = '外す';
      button.setAttribute('aria-label', `${item.name}（${basket.label(item.mode)}）を外す`);
      row.append(name, button);
      list.append(row);
    }
    items.replaceChildren(list);
    request.hidden = !saved.length;
    request.href = saved.length ? basket.url(saved) : '/quote';
    if (hadFocus) (items.querySelector('button') || dialog.querySelector('.ec-close')).focus();
  }
  opener.addEventListener('click', () => { refresh(); dialog.showModal(); });
  items.addEventListener('click', event => {
    if (event.target.closest('a')) dialog.close();
    const button = event.target.closest('[data-remove]');
    if (button) basket.remove(basket.read().filter(item => basket.id(item) === button.dataset.remove));
  });
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const {left, right, top, bottom} = dialog.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) dialog.close();
  });
  window.addEventListener('eight-quote-list-change', refresh);
  window.addEventListener('pageshow', refresh);
  window.addEventListener('storage', event => { if (!event.key || event.key === basket.storageKey) refresh(); });
  refresh();
})();
