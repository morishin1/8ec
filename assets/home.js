(function home() {
  'use strict';
  const C = window.EightCatalog;
  const basket = window.EightQuoteList;
  const el = id => document.getElementById(id);
  const all = selector => [...document.querySelectorAll(selector)];
  const { esc } = C;
  const icon = name => `<span class="ms" aria-hidden="true">${name}</span>`;
  const params = new URLSearchParams(location.search);
  const query = (params.get('q') || '').trim();
  const normalize = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[\s‐‑–ー-]+/g, '');
  const groups = {
    notebook: { label: 'ノートPC', ids: ['notebook-pc'], form: 'notebook', words: /ノート|laptop|notebook|thinkpad|latitude|elitebook|probook|macbook|zbook|letsnote|レッツノート/ },
    desktop: { label: 'デスクトップPC', ids: ['desktop-pc'], form: 'desktop', words: /デスクトップ|desktop|elitedesk|optiplex|thinkcentre/ },
    monitor: { label: 'モニター', ids: ['monitor'], form: 'monitor', words: /ディスプレイ|モニタ|monitor|^lcd|液晶ディスプレイ/ },
    network: { label: 'ネットワーク', ids: ['network'], aliases: 'Wi-Fi 無線LAN ルーター アクセスポイント', words: /ル[ー]?タ|無線lan|ネットワ[ー]?ク|アクセスポイント|イ[ー]?サネット|poeスイッチ/ },
    server: { label: 'サーバー・NAS', ids: ['server', 'storage'], words: /サ[ー]?バ|ファイル共有|nas|poweredge|proliant/ },
    meeting: { label: '会議室機器', ids: ['meeting'], words: /webカメラ|webcam|ウェブカメラ|会議用|スピ[ー]?カ[ー]?フォン/ },
    projector: { label: 'プロジェクター', ids: ['projector'], words: /プロジェクタ|projector/ },
    accessories: { label: '周辺機器', ids: ['input', 'parts', 'consume', 'mobile-acc'], form: 'peripheral', words: /周辺機器|キ[ー]?ボ[ー]?ド|マウス|ドッキング|ワイヤ[ー]?セット|usbハブ/ },
    tablet: { label: 'タブレット', ids: ['tablet'], aliases: 'tablet', words: /タブレット|tablet|ipad|galaxytab|lenovotab|mediapad/ },
    smartphone: { label: 'スマートフォン', ids: ['phone'], aliases: 'スマホ 社用携帯 smartphone', words: /スマトフォン|スマホ|smartphone|iphone|galaxy(?:s\d|zfold|zflip)|xperia|pixel(?:\d|fold)|aquos(?:sense|wish)/ },
    printer: { label: 'プリンター・複合機', ids: ['printer'], aliases: 'プリンタ 印刷 スキャナー', words: /プリンタ|複合機|printer|laserjet|bizhub/ },
    ups: { label: 'UPS（無停電電源装置）', ids: ['ups'], aliases: 'バックアップ電源', words: /無停電電源|^ups|smartups|backups(?:pro|\d)|uninterruptiblepower/ }
  };
  const category = Object.hasOwn(groups, params.get('category')) ? params.get('category') : '';
  const tokens = query.split(/[\s　]+/).map(normalize).filter(Boolean);
  const guides = all('#browse-use a, #browse-pack a');
  const relevantGuides = tokens.length ? guides.filter(link => tokens.every(t => normalize(link.textContent).includes(t))) : [];
  // 用途名で検索したときは、該当するパックと、その用途で扱う機器も候補にする。
  const purposeGroups = new Set(relevantGuides
    .filter(link => tokens.every(t => normalize(link.querySelector('strong').textContent).includes(t)))
    .flatMap(link => (link.dataset.groups || '').split(' ')));
  let catalogue = [];
  let loaded = false;
  let loadFailed = false;
  let mode = params.get('mode') === 'buy' ? 'buy' : 'rent';
  let pageSize = 8;

  function initCarousel() {
    const frame = document.querySelector('.carousel');
    const track = frame.querySelector('.slides');
    const slides = [...track.children];
    const dots = all('.dot');
    const button = el('rotation');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let enabled = !motion.matches;
    let index = 0;
    let timer;

    function go(next) {
      index = next;
      track.style.transform = `translateX(-${index * 100}%)`;
      slides.forEach((slide, n) => {
        slide.inert = n !== index;
        slide.setAttribute('aria-hidden', String(n !== index));
        dots[n].setAttribute('aria-pressed', String(n === index));
      });
    }
    function schedule() {
      clearInterval(timer);
      if (enabled && !document.hidden && !frame.matches(':hover, :focus-within')) {
        timer = setInterval(() => go((index + 1) % slides.length), 6000);
      }
      button.setAttribute('aria-label', enabled ? '自動切り替えを停止' : '自動切り替えを再生');
      button.innerHTML = icon(enabled ? 'pause' : 'play_arrow');
    }
    dots.forEach((dot, i) => dot.addEventListener('click', () => { go(i); schedule(); }));
    button.addEventListener('click', () => { enabled = !enabled; schedule(); });
    for (const event of ['mouseenter', 'mouseleave', 'focusin']) frame.addEventListener(event, schedule);
    frame.addEventListener('focusout', () => requestAnimationFrame(schedule));
    document.addEventListener('visibilitychange', schedule);
    motion.addEventListener('change', () => { enabled = !motion.matches; schedule(); });
    schedule();
  }

  const tabs = all('.browse-tabs [role=tab]');
  function showTab(active) {
    tabs.forEach(tab => {
      const selected = tab === active;
      tab.setAttribute('aria-selected', String(selected));
      tab.tabIndex = selected ? 0 : -1;
      el(tab.getAttribute('aria-controls')).hidden = !selected;
    });
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => showTab(tab));
    tab.addEventListener('keydown', event => {
      const next = { ArrowRight: (index + 1) % tabs.length, ArrowLeft: (index + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      showTab(tabs[next]);
      tabs[next].focus();
    });
  });
  function followFragment() {
    if (location.hash === '#packs') showTab(el('tab-pack'));
    if (location.hash === '#usecase') showTab(el('tab-use'));
    if (location.hash === '#contact') el('direct-contact').open = true;
  }
  window.addEventListener('hashchange', followFragment);
  document.querySelector('a[href="#packs"]').addEventListener('click', () => showTab(el('tab-pack')));
  all('a[href="#contact"]').forEach(a => a.addEventListener('click', () => { el('direct-contact').open = true; }));
  followFragment();
  initCarousel();

  // Prefer the published category and form. Older parent-only records may identify the device in its public model name.
  function inGroup(m, key) {
    const g = groups[key];
    const publicName = normalize([m.model, m.title].filter(Boolean).join(' '));
    // マスターではプリンターとプロジェクターが同じ親カテゴリを使っている。
    if (key === 'printer' && (C.tree('projector').includes(m.category_id) || groups.projector.words.test(publicName))) return false;
    if (g.ids.some(id => C.tree(id).includes(m.category_id))) return true;
    if ((key === 'tablet' || key === 'smartphone') && C.tree('mobile-acc').includes(m.category_id)) return false;
    const form = m.rep.rental_form;
    if (form && g.form === form) return true;
    if (form && form !== 'other' && form !== 'peripheral') return false;
    return g.words.test(publicName);
  }
  function labelOf(m) {
    return m.model || m.title || m.code;
  }
  function picture(item, selectedMode) {
    return C.mediaHtml(item, selectedMode === 'rent' ? 'rental' : 'sale', item.model || item.name);
  }
  function offer(m, selectedMode) {
    const rent = selectedMode === 'rent';
    const amount = row => Number(rent ? row.rental_price_month : row.sale_price) || Infinity;
    const variants = m.variants.filter(row => rent ? row.rental_enabled : row.sale_enabled);
    variants.sort((a, b) => amount(a) - amount(b) || Number(b === m.rep) - Number(a === m.rep));
    const row = variants[0];
    return { row, price: rent ? m.price : m.salePrice };
  }
  function matches(m) {
    if (category && !inGroup(m, category)) return false;
    if (!tokens.length) return true;
    const keys = Object.keys(groups).filter(key => inGroup(m, key));
    if (keys.some(key => purposeGroups.has(key))) return true;
    const terms = [m.maker, m.title, m.model, m.category_name, ...keys.map(k => [groups[k].label, groups[k].aliases].filter(Boolean).join(' ')),
      ...m.variants.flatMap(v => [v.code, v.model, v.name, C.specLine(v), v.wifi ? 'Wi-Fi 無線LAN' : '', v.office_supported ? 'Office' : ''])];
    const haystack = terms.map(normalize).join(' ');
    return tokens.every(t => haystack.includes(t));
  }
  function card(m, savedIds) {
    const { row, price } = offer(m, mode);
    const name = labelOf(m);
    const detail = esc(C.productUrl(m));
    const tag = mode === 'buy' ? row.sale_condition : (row.rental_tags || []).map(t => C.TAG_LABEL[t]).find(Boolean);
    const condition = tag || (/ジャンク/.test(row.name || '') ? 'ジャンク' : '');
    const categoryLabel = m.category_name || C.catLabel(m.category_id);
    const specs = [['memory', row.cpu], ['developer_board', row.memory_size], ['hard_drive', [row.storage_capacity, row.storage_type].filter(Boolean).join(' ')], ['aspect_ratio', row.screen_size]].filter(([,v]) => v).slice(0,3);
    const added = savedIds.has(basket.id({ mode, code: row.code }));
    return `<article class="product">
      <a class="product-shot" href="${detail}" aria-label="${esc(name)}の詳細">${picture(C.mainImage(row, mode === 'rent' ? 'rental' : 'sale') ? row : m.imageOf, mode)}
        ${condition ? `<span class="badge tag">${esc(condition)}</span>` : ''}${categoryLabel ? `<span class="badge kind">${esc(categoryLabel)}</span>` : ''}</a>
      <div class="product-copy"><span class="product-maker">${esc(m.maker || '')}</span><h3><a href="${detail}">${esc(name)}</a></h3>
        <ul class="spec-list">${specs.map(([ic,v]) => `<li>${icon(ic)}${esc(v)}</li>`).join('')}</ul>
        <div class="price"><span>${basket.label(mode)}</span><b>${price ? '¥' + C.yen(price) : '要見積もり'}</b>${price ? `<small>${mode === 'rent' ? '／月・税別〜' : '税別〜'}</small>` : ''}</div>
        <button class="list-toggle" type="button" data-add="${esc(row.code)}" data-name="${esc([m.maker,name].filter(Boolean).join(' '))}" aria-pressed="${added}">${toggleText(added)}</button>
      </div></article>`;
  }
  function toggleText(added) {
    return icon(added ? 'check' : 'add') + (added ? '見積リストに追加済み' : '見積リストに追加');
  }
  function renderProducts() {
    const grid = el('product-grid');
    const filtered = Boolean(query || category);
    el('products-heading').firstElementChild.textContent = filtered ? 'SEARCH' : 'RECOMMEND';
    el('products-heading').lastElementChild.textContent = filtered ? '商品検索結果' : 'おすすめ商品';
    all('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    const list = catalogue.filter(m => (mode === 'rent' ? m.rental : m.sale) && matches(m));
    const summary = el('filter-summary');
    summary.hidden = !filtered;
    if (filtered) {
      const savedGuideUrls = new Set();
      const links = relevantGuides.filter(a => {
        if (savedGuideUrls.has(a.href)) return false;
        savedGuideUrls.add(a.href);
        return true;
      }).slice(0, 3);
      summary.innerHTML = `<strong>${[category ? groups[category].label : '', query ? '「' + esc(query) + '」' : ''].filter(Boolean).join(' ／ ')}${loaded ? ' · ' + list.length + '件' : ''}</strong>
        <a href="/#recommend">条件を解除</a>${links.map(a => `<a href="${esc(a.getAttribute('href'))}">${esc(a.querySelector('strong').textContent)}のご案内</a>`).join('')}`;
    }
    el('more-products').hidden = list.length <= pageSize;
    if (loadFailed) {
      grid.innerHTML = '<div class="state"><p>商品を読み込めませんでした。通信状況をご確認ください。</p><button type="button" class="button outline" id="retry-catalog">もう一度読み込む</button></div>';
      return;
    }
    if (!loaded) return;
    if (!list.length) {
      const kind = basket.label(mode);
      const msg = filtered ? 'この条件に合う' + kind + '商品は、現在掲載していません。' : '現在、' + kind + '商品は個別にお見積りしています。';
      grid.innerHTML = `<div class="state"><p>${msg}ご希望の機種や台数をお知らせください。</p>
        <a class="button outline" href="/quote?mode=${mode}&amp;from=top-search">${kind}について相談する</a>
        ${mode === 'buy' ? ' <a href="/shop/">オンラインショップを見る</a>' : ''}</div>`;
      return;
    }
    const savedIds = new Set(basket.read().map(basket.id));
    grid.innerHTML = list.slice(0, pageSize).map(m => card(m, savedIds)).join('');
  }

  const categoryGuides = [
    { en: 'NOTE PC', title: 'ノートPC', keys: ['notebook'], ic: 'laptop_mac', copy: '事務用から持ち運び用まで。Officeや初期設定も一緒にご相談いただけます。', link: '/?category=notebook#recommend' },
    { en: 'MONITOR & PERIPHERALS', title: 'モニター・周辺機器', keys: ['monitor','accessories','meeting'], ic: 'monitor', copy: 'モニターやドック、Web会議用の機器をPCとまとめてお見積りします。', link: '#catalog' },
    { en: 'NETWORK & SERVER', title: 'ネットワーク・サーバー', keys: ['server','network'], ic: 'router', copy: 'ルーターやNASの選定から、Wi-Fiや社内ネットワークの設計まで。', link: '/support' }
  ];
  function renderCategoryGuides() {
    let anyPrices = false;
    el('category-groups').innerHTML = categoryGuides.map(g => {
      const entries = catalogue.filter(m => m.rental && g.keys.some(k => inGroup(m,k)));
      const priced = entries.filter(m => m.price > 0).sort((a,b) => a.price - b.price || labelOf(a).localeCompare(labelOf(b), 'ja'));
      const ranked = priced.length > 0;
      if (ranked) anyPrices = true;
      const list = (ranked ? priced : entries).slice(0,3);
      return `<article class="category-card"><div class="category-head"><div><small>${g.en}</small><h3>${g.title}</h3></div>${icon(g.ic)}</div>
        <p>${g.copy}</p>${list.length ? `<ul class="rank-list">${list.map((m,i) => `<li><a href="${esc(C.productUrl(m))}">
          ${ranked ? `<span class="rank-number">${i+1}</span>` : ''}<span class="rank-shot">${picture(m.imageOf,'rent')}</span><span class="rank-name">${esc(labelOf(m))}</span>
          <span class="rank-price">${ranked ? '¥' + C.yen(m.price) + '/月' : '要見積もり'}</span></a></li>`).join('')}</ul>` : ''}
        <a class="text-link" href="${g.link}">${g.link === '/support' ? '導入支援を見る' : g.link === '#catalog' ? 'カテゴリから探す' : '該当する商品を見る'} ${icon('arrow_forward')}</a></article>`;
    }).join('');
    el('category-heading').lastElementChild.textContent = anyPrices ? 'カテゴリ別料金ランキング' : 'カテゴリ別ガイド';
    el('ranking-note').textContent = anyPrices ? '月額料金が公開されている機種を、カテゴリごとに料金の安い順で表示します（税別）。' : '';
  }

  async function loadCatalogue() {
    loaded = false;
    loadFailed = false;
    el('product-grid').setAttribute('aria-busy','true');
    el('product-grid').innerHTML = '<p class="state">公開中の商品を読み込んでいます…</p>';
    renderProducts();
    try {
      const [, result] = await Promise.all([C.loadCategories(), C.load()]);
      if (result.error) throw result.error;
      catalogue = C.withSlugs(C.models(result.items));
      const legacy = C.codeFromUrl();
      const old = legacy && result.items.find(v => v.code === legacy);
      if (old) { location.replace((old.rental_enabled ? '/rent' : '/buy') + '?code=' + encodeURIComponent(old.code)); return; }
      const score = m => Number(m.tags.includes('recommend')) * 4 + Number(m.tags.includes('popular')) * 2 + Number(Boolean(m.image));
      catalogue.sort((a,b) => score(b) - score(a));
      if ((category || query) && !params.has('mode')) {
        const hits = catalogue.filter(matches);
        if (hits.length && !hits.some(m => m.rental) && hits.some(m => m.sale)) mode = 'buy';
      }
      loaded = true;
    } catch (_) { loadFailed = true; }
    el('product-grid').setAttribute('aria-busy','false');
    renderProducts();
    renderCategoryGuides();
  }

  function updateList() {
    const saved = basket.read();
    const ids = new Set(saved.map(basket.id));
    el('cart-count').textContent = String(saved.length);
    el('open-list').setAttribute('aria-label', '見積リスト（' + saved.length + '件）');
    all('[data-add]').forEach(b => {
      const added = ids.has(basket.id({mode,code:b.dataset.add}));
      b.setAttribute('aria-pressed',String(added));
      b.innerHTML = toggleText(added);
    });
    const heldFocus = el('list-dialog').open && el('saved-items').contains(document.activeElement);
    el('saved-items').innerHTML = saved.length ? '<ul class="saved-rows">' + saved.map(item =>
      `<li><span>${esc(item.name)}<small>${basket.label(item.mode)} ／ ${esc(item.code)}</small></span>
        <button type="button" data-remove="${esc(basket.id(item))}" aria-label="${esc(item.name)}（${basket.label(item.mode)}）を外す">外す</button></li>`).join('') + '</ul>'
      : '<p class="empty-list">見積リストは空です。商品カードの「見積リストに追加」からお選びください。</p>';
    const request = el('request-list');
    request.hidden = !saved.length;
    request.href = saved.length ? basket.url(saved) : '/quote';
    if (heldFocus) (el('saved-items').querySelector('button') || el('list-dialog').querySelector('.close')).focus();
  }
  el('catalog-query').value = query;
  el('more-products').addEventListener('click', () => {
    const visible = el('product-grid').children.length;
    pageSize += 8; renderProducts();
    el('product-grid').children[visible]?.querySelector('a')?.focus();
  });
  el('open-list').addEventListener('click', () => { updateList(); el('list-dialog').showModal(); });
  all('[data-dialog]').forEach(b => b.addEventListener('click', () => el(b.dataset.dialog).showModal()));
  all('dialog').forEach(dialog => dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const r = dialog.getBoundingClientRect();
    if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
  }));
  all('[data-mode]').forEach(b => b.addEventListener('click', () => {
    mode = b.dataset.mode;
    pageSize = 8;
    renderProducts();
  }));
  el('product-grid').addEventListener('click', e => {
    if (e.target.closest('#retry-catalog')) { loadCatalogue(); return; }
    const button = e.target.closest('[data-add]');
    if (!button) return;
    basket.toggle({ mode, code: button.dataset.add, name: button.dataset.name });
    updateList();
    el('announce').textContent = button.dataset.name + (button.getAttribute('aria-pressed') === 'true' ? 'を見積リストに追加しました。' : 'を見積リストから外しました。');
  });
  el('saved-items').addEventListener('click', e => {
    const button = e.target.closest('[data-remove]');
    if (!button) return;
    basket.remove(basket.read().filter(item => basket.id(item) === button.dataset.remove));
    updateList();
  });
  window.addEventListener('storage', e => { if (!e.key || e.key === basket.storageKey) updateList(); });
  window.addEventListener('pageshow', updateList);
  updateList();
  renderCategoryGuides();
  loadCatalogue();

  (async function loadArticles() {
    try {
      const response = await fetch('/assets/columns.json');
      if (!response.ok) return;
      const { articles } = await response.json();
      const published = articles.filter(a => /^[a-z0-9-]+$/.test(a.slug) && /^\d{4}-\d{2}-\d{2}$/.test(a.date))
        .sort((a,b) => b.date.localeCompare(a.date)).slice(0,3);
      el('articles').innerHTML = published.map(a => `<li><a href="/column/${a.slug}.html"><time datetime="${a.date}">${a.date.replaceAll('-','/')}</time>${esc(a.title)}</a></li>`).join('');
    } catch (_) { /* 一覧へのリンクは読み込み前から表示している */ }
  })();

  el('quoteForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = event.currentTarget;
    if (!form.reportValidity()) return;
    const fields = new FormData(form);
    const data = Object.fromEntries(fields);
    const missing = ['company','name'].find(key => !data[key].trim());
    if (missing) { el('alertHost').textContent = '会社名とお名前をご入力ください。'; form.elements[missing].focus(); return; }
    const button = form.querySelector('[type=submit]');
    if (button.disabled) return;
    el('alertHost').textContent = '';
    const original = button.textContent;
    button.disabled = true;
    button.textContent = '送信中…';
    try {
      const response = await fetch('/api/contact', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: 'top', company: data.company.trim(), name: data.name.trim(), email: data.email.trim(), phone: data.phone.trim(),
          inquiry_type: data.inquiry_type, message: [data.message.trim(), '希望時期：' + data.due].filter(Boolean).join('\n\n'), website: data.website })
      });
      const result = await response.json();
      if (!response.ok || result.error) throw new Error();
      el('formHost').innerHTML = '<p class="state" role="status" tabindex="-1"><strong>ご相談を受け付けました。</strong><br>担当者より1〜2営業日以内にご連絡します。<br><a href="/#contact">続けて依頼する</a></p>';
      const done = el('formHost').firstElementChild;
      done.focus();
      done.querySelector('a').addEventListener('click', e => { e.preventDefault(); location.reload(); });
    } catch (_) {
      el('alertHost').textContent = '送信できませんでした。もう一度お試しいただくか、nw@8grp.co.jp または 03-6433-5025 へご連絡ください。';
      button.disabled = false;
      button.textContent = original;
    }
  });
})();
