#!/usr/bin/env python3
"""サイトマップ掲載ページと404のリンク・アセット・ページ内の移動先を確認する。"""
from functools import lru_cache
from html.parser import HTMLParser
import json
from pathlib import Path
import re
from urllib.parse import unquote, urljoin, urlsplit
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent.parent
ROUTES = json.loads((ROOT / 'vercel.json').read_text())
SITE = 'https://www.8ec.jp'
ATTRIBUTES = {'a': 'href', 'img': 'src', 'script': 'src', 'link': 'href', 'form': 'action', 'iframe': 'src'}


class Page(HTMLParser):
    def __init__(self):
        super().__init__()
        self.targets = set()
        self.references = []
        self.duplicates = set()

    def handle_starttag(self, tag, attrs):
        values = dict(attrs)
        element_id = values.get('id')
        if element_id:
            if element_id in self.targets:
                self.duplicates.add(element_id)
            self.targets.add(element_id)
        if tag == 'a' and values.get('name'):
            self.targets.add(values['name'])
        if tag == 'link' and not {'stylesheet', 'icon', 'preload'} & set((values.get('rel') or '').split()):
            return
        attr = ATTRIBUTES.get(tag)
        if attr and attr in values:
            self.references.append((values[attr] or '').strip())


@lru_cache(maxsize=None)
def read_page(path):
    result = Page()
    result.feed(path.read_text(encoding='utf-8'))
    return result


def deployed_file(path):
    for rule in ROUTES.get('redirects', []) + ROUTES.get('rewrites', []):
        match = re.fullmatch(rule['source'], path)
        if match:
            path = re.sub(r'\$(\d+)', lambda group: match[int(group[1])], rule['destination'])
            if path.startswith(('https://', 'http://')):
                return None
            return deployed_file(path)
    file = ROOT / unquote(path).lstrip('/')
    return file / 'index.html' if file.is_dir() else file


def main():
    sitemap = ElementTree.parse(ROOT / 'sitemap.xml')
    pages = {urlsplit(node.text).path for node in sitemap.findall('.//{*}loc')}
    pages.add('/404.html')
    errors = []
    checked = 0
    for path in sorted(pages):
        file = deployed_file(path)
        if not file or not file.is_file():
            errors.append(f'{path} はサイトマップに存在しますが配信先がありません')
            continue
        page = read_page(file)
        errors.extend(f'{path} 重複ID #{name}' for name in sorted(page.duplicates))
        for value in page.references:
            url = urlsplit(urljoin(SITE + path, value))
            if url.hostname not in ('www.8ec.jp', '8ec.jp'):
                continue
            checked += 1
            target = deployed_file(url.path or '/')
            if not value or value == '#':
                errors.append(f'{path} リンク先が空です')
            elif target and not target.is_file():
                errors.append(f'{path} → {value} 配信ファイルがありません')
            elif target and target.suffix == '.html' and url.fragment and unquote(url.fragment) not in read_page(target).targets:
                errors.append(f'{path} → {value} 移動先がありません')
    for error in errors:
        print(error)
    print(f'{len(pages)}ページ・サイト内参照{checked}件・エラー{len(errors)}件')
    return bool(errors)


if __name__ == '__main__':
    raise SystemExit(main())
