"""公開ページ、商品詳細、コラムで共用する静的なナビゲーション。"""

NAV = [
    ('rent', '/rent', 'レンタル（8RENT）'), ('buy', '/buy', '購入'), ('pc', '/pc', '法人PC'),
    ('network', '/?category=network#recommend', 'ネットワーク'),
    ('server', '/?category=server#recommend', 'サーバー・IT機器'),
    ('packs', '/packs', '場面パック'), ('support', '/support', '導入支援'),
    ('cases', '/cases', '活用例'), ('faq', '/faq', 'よくある質問'),
]

ASSETS = '''<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+JP:wght@400;500;700&amp;family=JetBrains+Mono:wght@500;700&amp;display=swap">
<link rel="stylesheet" href="/assets/storefront.css">
<script src="/assets/quote-list.js"></script>
<script src="/assets/storefront.js" defer></script>'''


def marked(name, value):
    return f'<!-- SHELL:{name} -->\n{value}\n<!-- /SHELL:{name.split(":")[0]} -->'


def header(active='', content='main'):
    links = []
    for key, url, label in NAV:
        current = ' aria-current="page"' if active == key else ''
        if active == 'pack-detail' and key == 'packs':
            current = ' aria-current="location"'
        links.append(f'<a href="{url}"{current}>{label}</a>')
    nav = '\n      '.join(links)
    return f'''<a class="ec-skip" href="#{content}">本文へ移動</a>
<header class="ec-mast">
  <div class="ec-inner ec-bar">
    <a class="ec-logo" href="/" aria-label="エイトコマース トップ"><img src="/assets/commerce-logo.png" alt="COMMERCE エイトコマース" width="260" height="56"></a>
    <form class="ec-search" action="/#recommend" method="get" role="search">
      <input id="catalog-query" type="search" name="q" aria-label="機種名・型番・用途で探す" placeholder="機種名・型番・用途で探す（例：ThinkPad、新入社員、Wi-Fi）">
      <button type="submit" aria-label="検索"><span class="ec-icon" aria-hidden="true">search</span></button>
    </form>
    <div class="ec-actions">
      <a class="ec-tool" href="/shop/"><span class="ec-icon" aria-hidden="true">storefront</span>ショップ</a>
      <button type="button" class="ec-tool" id="open-list" aria-haspopup="dialog"><span class="ec-icon" aria-hidden="true">request_quote</span>見積リスト<span class="ec-count" id="cart-count">0</span></button>
      <a class="ec-button" href="/quote" data-lead="header"><span class="ec-icon" aria-hidden="true">bolt</span>3分で無料診断</a>
    </div>
  </div>
  <nav class="ec-nav" aria-label="メインナビゲーション"><div class="ec-inner">
      {nav}
  </div></nav>
</header>'''


FOOTER = '''<footer class="ec-footer"><div class="ec-inner">
  <div class="ec-footer-grid">
    <div><strong class="ec-wordmark">COMMERCE</strong><p>法人向けIT機器の調達・レンタル・販売・設定をまとめて。1台からご相談いただけます。</p></div>
    <div><h2>サービス</h2><a href="/rent">レンタル（8RENT）</a><a href="/buy">購入（法人IT販売）</a><a href="/pc">法人PC</a><a href="/support">導入支援</a><a href="/care">8RENT Care</a></div>
    <div><h2>探す・知る</h2><a href="/products">商品一覧</a><a href="/quote">3分で無料診断</a><a href="/shop/">オンラインショップ</a><a href="/cases">活用例・導入イメージ</a><a href="/faq">よくある質問</a><a href="/column/">コラム</a></div>
    <div><h2>会社</h2><a href="/company.html">会社概要</a><a href="/cloud.html">クラウド情シス</a><a href="/ai-dev.html">AI・業務システム開発</a><a href="/#contact">お問い合わせ</a><a href="tel:0364335025">03-6433-5025（平日9:00〜18:00）</a></div>
  </div>
  <div class="ec-footer-base"><span>運営会社：株式会社エイト（COMMERCE／8RENT）</span><div><a href="/privacy.html">プライバシーポリシー</a><a href="/terms.html">利用規約</a><a href="/tokushou.html">特定商取引法に基づく表記</a><span>© 8 Inc.</span></div></div>
</div></footer>
<dialog class="ec-list" id="list-dialog" aria-labelledby="list-title">
  <div class="ec-list-head"><h2 id="list-title">見積リスト</h2><form method="dialog"><button class="ec-close" aria-label="閉じる"><span class="ec-icon" aria-hidden="true">close</span></button></form></div>
  <div id="saved-items"></div>
  <div class="ec-list-foot"><form method="dialog"><button class="ec-button ec-outline">閉じる</button></form><a id="request-list" class="ec-button" href="/quote" data-lead="top-list">まとめて見積もりを依頼</a></div>
</dialog>'''
