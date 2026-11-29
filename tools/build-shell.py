#!/usr/bin/env python3
"""公開サイトの共通ヘッダー・フッター・最終CTAを、全ページへ同じ形で入れる。

  なぜスクリプトにするか
    このサイトはビルドを持たない静的HTMLなので、共通部分をJSで描くと
    検索エンジン・AIの読み取りに不利になる。かといって手で同じHTMLを
    何ページにも貼ると必ずずれる。そこで「1か所で書いて、全ページへ流し込む」。

  使い方
    python3 tools/build-shell.py          … 全ページを書き換える
    python3 tools/build-shell.py --check  … ずれているページがないか見るだけ

  各ページ側には、次の目印を置いておく（中身は毎回この スクリプトが入れ替える）。
    <!-- SHELL:HEADER --> … <!-- /SHELL:HEADER -->
    <!-- SHELL:LEAD -->   … <!-- /SHELL:LEAD -->     最終CTA（3分で無料診断）
    <!-- SHELL:FOOTER --> … <!-- /SHELL:FOOTER -->
"""
import re
import sys
from pathlib import Path

from storefront import ASSETS, FOOTER, header

ROOT = Path(__file__).resolve().parent.parent

CTA_LABEL = "3分で無料診断"
CTA_HREF = "/quote"


def lead(variant: str = "") -> str:
    """どのページの最後にも置く、診断への導線。"""
    return f'''<section class="c-lead">
      <div class="in">
        <h2>何を選べばいいか分からなくても大丈夫です。</h2>
        <p>人数・用途・期間を選ぶだけで、購入・レンタル・その組み合わせのどれが合うかをご提案します。
          入力は3分ほど。お見積りは無料で、この時点で費用は発生しません。</p>
        <div class="row">
          <a class="c-cta" href="{CTA_HREF}" data-lead="{variant or 'footer'}">{CTA_LABEL}</a>
          <a class="c-cta ghost" href="/rent">レンタル商品を見る</a>
          <a class="c-cta ghost" href="/buy">購入できる商品を見る</a>
        </div>
        <div class="marks"><span>見積無料</span><span>1台から相談OK</span>
          <span>在庫がなくても調達可能</span><span>購入・レンタルは後から決められる</span></div>
      </div>
    </section>'''


def replace(text: str, name: str, body: str) -> str:
    pat = re.compile(r"(<!-- SHELL:%s(?::[a-z-]+)? -->)(.*?)(<!-- /SHELL:%s -->)" % (name, name), re.S)
    if not pat.search(text):
        return text
    return pat.sub(lambda m: m.group(1) + "\n" + body + "\n" + m.group(3), text)


def active_of(text: str) -> str:
    m = re.search(r"<!-- SHELL:HEADER(?::([a-z-]+))? -->", text)
    return (m.group(1) or "") if m else ""


def main() -> int:
    check = "--check" in sys.argv
    changed = []
    for path in sorted(list(ROOT.glob("*.html")) + list(ROOT.glob("*/*.html"))):
        if path.relative_to(ROOT).parts[0] in {"admin", "zaiko", "archive", "blog"}:
            continue
        text = path.read_text(encoding="utf-8")
        if "<!-- SHELL:HEADER" not in text:
            continue
        content = re.search(r'<main\b[^>]*\bid="([^"]+)"', text)
        out = replace(text, "ASSETS", ASSETS)
        out = replace(out, "HEADER", header(active_of(text), content.group(1) if content else "main"))
        out = replace(out, "LEAD", lead(path.stem))
        out = replace(out, "FOOTER", FOOTER)
        if out != text:
            changed.append(path.relative_to(ROOT))
            if not check:
                path.write_text(out, encoding="utf-8")
    if check:
        print("ずれているページ:", ", ".join(map(str, changed)) or "なし")
        return 1 if changed else 0
    print("そろえたページ:", ", ".join(map(str, changed)) or "なし（すべて最新）")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
