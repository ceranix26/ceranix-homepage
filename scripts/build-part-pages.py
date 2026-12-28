#!/usr/bin/env python3
"""Build the reviewed FV pages before applying the shared SEO/language pass."""
import csv
import hashlib
import json
import os
import tempfile
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = 'https://www.ceranix.co.kr'
PDF = 'docu/datasheet/MLCC/FV_Series.pdf'
REV = 'FV-000-001-31'
DIGEST = '2a2094119f1419c9270adced063422c86c5b6fcd83cee107cc1a513a6431e74a'
MAKER = 'Prosperity Dielectrics Co., Ltd.'
# Manually checked against the ordering tables (PDF p.3) and the indicated
# size / voltage / capacitance / thickness cells. A stock entry is not evidence.
# Order by case size, then by capacitance. Never expire URLs on a stock refresh.
REVIEWED = {
    'FV31N101J102PXG': ('100 pF', 5),
    'FV31X221K102PXG': ('220 pF', 8),
    'FV31X471K102ECG': ('470 pF', 8),
    'FV31X102K102PXG': ('1 nF', 8),
    'FV31X222K102ECG': ('2.2 nF', 8),
    'FV31X472K102ECG': ('4.7 nF', 8),
    'FV31X682K102ECG': ('6.8 nF', 8),
    'FV43X102K202ECG': ('1 nF', 9),
    'FV43X103K202EGG': ('10 nF', 9),
}


def verified_specs():
    evidence = json.loads((ROOT/'data/datasheet-specifications.json').read_text('utf-8'))
    if (hashlib.sha256((ROOT/PDF).read_bytes()).hexdigest() != DIGEST or
        any(evidence[k] != v for k, v in dict(datasheet=PDF, sourceRevision=REV,
            sourceSha256=DIGEST, orderingPage=3, packagingPage=13).items())):
        raise ValueError('FV source changed. Review the ordering and rating tables again.')
    with (ROOT/'data/products-fv.csv').open(encoding='utf-8-sig', newline='') as f:
        rows = [r for r in csv.DictReader(f) if r['PartNumber'] in REVIEWED]
    specs = {}
    for mpn, (cap, page) in REVIEWED.items():
        case, metric = {'31': ('1206', '3216'), '43': ('1812', '4532')}[mpn[2:4]]
        dielectric = {'N': 'C0G', 'X': 'X7R'}[mpn[4]]
        tol = {'J': '±5%', 'K': '±10%'}[mpn[8]]
        voltage = {'102': '1000 VDC', '202': '2000 VDC'}[mpn[9:12]]
        tape = {'P': 'paper', 'E': 'embossed'}[mpn[12]]
        thick = {'X': '0.80 ± 0.10 mm', 'C': '1.25 ± 0.10 mm', 'G': '2.50 ± 0.30 mm'}[mpn[13]]
        match = [r for r in rows if r['PartNumber'] == mpn]
        if page == 9:
            expected = dict(Series='FV', Package=case, Capacitance=cap, Voltage=voltage,
                            PrimarySpec=f'{dielectric}, {tol}, T={thick}', Status='Published')
            valid = len(match) == 1 and all(match[0][k] == v for k, v in expected.items())
        else:
            expected = dict(Package=case, Capacitance=cap, Voltage=voltage, Dielectric=dielectric,
                            Tolerance=tol, sourcePage=page,
                            PrimarySpec=f'T={thick.replace(" ± ", "±")} ({mpn[13]}); 7-inch {tape}')
            item = evidence['items'][mpn]
            valid = not match and item['verified'] is True and all(item[k] == v for k, v in expected.items())
        if not valid:
            raise ValueError(f'Review the changed specifications for {mpn}')
        specs[mpn] = dict(cap=cap, page=page, case=case, metric=metric, dielectric=dielectric,
                          tol=tol, voltage=voltage, thick=thick, tape=tape)
    return specs


def bi(ko, en):
    return f'<span data-lang="ko">{escape(ko)}</span><span data-lang="en">{escape(en)}</span>'


def stock(mpn):
    return f'<span data-stock="{mpn}">{bi("재고 문의", "Check with us")}</span>'


def grid(specs, selected=None):
    head = [('제조사 품번','Part number'), ('정전용량','Capacitance'), ('허용오차','Tolerance'),
            ('유전체','Dielectric'), ('재고','Stock')]
    groups = {}
    for mpn, s in specs.items():
        key = (s['case'], s['voltage'])
        if selected and (specs[selected]['case'], specs[selected]['voltage']) != key:
            continue
        part = (f'<strong aria-current="page">{mpn}</strong>' if mpn == selected
                else f'<a href="/parts/{mpn}">{mpn}</a>')
        values = [s['cap'], s['tol'], s['dielectric'], stock(mpn)]
        cells = ''.join(f'<td><small>{bi(*label)}</small>{v}</td>' for v, label in zip(values, head[1:]))
        groups.setdefault(key, []).append(f'<tr><th scope="row">{part}</th>{cells}</tr>')
    cols = ''.join(f'<th scope="col">{bi(*label)}</th>' for label in head)
    tables = ''.join(f'<table><caption>{size} · {volts}</caption><thead><tr>{cols}</tr></thead>'
                     f'<tbody>{"".join(rows)}</tbody></table>' for (size, volts), rows in groups.items())
    label = bi('같은 크기와 정격전압의 FV 품번', 'FV parts with the same size and rated voltage') if selected else bi('품번별 주요 사양', 'Specifications by part number')
    return f'''<section class="compare"><h2>{label}</h2>
<p>{bi("품번을 선택하면 두께와 포장 방식도 확인할 수 있습니다. 대체 사용 전에는 회로 조건을 검토하세요.", "Select a part number to check thickness and packaging. Review circuit requirements before substituting parts.")}</p>
{tables}</section>'''


def detail(specs, mpn):
    s = specs[mpn]
    cap, volts, size, die = s['cap'], s['voltage'], s['case'], s['dielectric']
    summary = f'{cap} {s["tol"]} · {volts} · {die} · {size}'
    title = f'{mpn} | PDC {cap} {volts} {die} 고전압 MLCC | 세라닉스'
    title_en = f'{mpn} | PDC {cap} {volts} {die} high voltage MLCC | CERANIX'
    desc = f'PDC {mpn} 고전압 MLCC의 주요 사양은 {summary}입니다. 제조사 규격표에서 두께와 포장 조건을 확인하고 세라닉스에 재고와 견적을 문의하세요.'
    desc_en = f'PDC {mpn} FV high voltage multilayer ceramic capacitor. {summary}. Check the PDC datasheet, compare parts and request a quote from CERANIX.'
    paper = s['tape'] == 'paper'
    fields = [
        ('정전용량', 'Capacitance', cap), ('정격전압', 'Rated voltage', volts),
        ('유전체', 'Dielectric', die), ('허용오차', 'Capacitance tolerance', s['tol']),
        ('크기 (인치 / 미터법)', 'Size (inch / metric)', f'{size} / {s["metric"]}'),
        ('두께', 'Thickness', s['thick']),
        ('포장', 'Packaging', f'7-inch reel, {s["tape"]} tape'),
        ('시리즈', 'Series', 'FV')
    ]
    page = s['page']
    url = f'{BASE}/parts/{mpn}'
    product = {'@context': 'https://schema.org', '@type': 'Product', '@id': url+'#product',
               'url': url, 'name': 'PDC '+mpn, 'mpn': mpn, 'category': 'High voltage MLCC',
               'description': f'PDC {mpn} · FV MLCC · {summary}',
               'brand': {'@type': 'Brand', 'name': 'PDC'},
               'manufacturer': {'@type': 'Organization', 'name': MAKER, 'alternateName': 'PDC'},
               'additionalProperty': [{'@type': 'PropertyValue', 'name': en, 'value': v}
                                      for _, en, v in fields],
               'subjectOf': {'@type': 'DigitalDocument', 'name': f'PDC FV Series {REV}',
                             'url': f'{BASE}/{PDF}#page={page}'}}
    def entry(ko, en, value):
        if en == 'Packaging':
            value = bi('7인치 릴, 종이 테이프' if paper else '7인치 릴, 엠보스 테이프', value)
        return f'<div><dt>{bi(ko, en)}</dt><dd>{value}</dd></div>'
    def doc(p, ko, en):
        return f'<a href="/{PDF}#page={p}" target="_blank" rel="noopener">{bi(ko, en)} · PDF p.{p} ↗</a>'
    contact = f'/?pdcPart={mpn}&amp;inquiry='
    html = f'''<a class="back" href="/parts/">← {bi("FV 품번 비교", "Compare FV parts")}</a>
<div class="layout">
<section class="part-head">
<div class="part-title"><h1 id="part-code">{mpn}</h1>
<button class="copy-code" type="button" hidden>{bi("품번 복사", "Copy part no.")}</button></div>
<div class="copy-notice" aria-live="polite"></div>
<p class="lead">{summary}</p>
<p>{bi("PDC FV 시리즈 고전압 적층 세라믹 커패시터", "PDC FV series high voltage multilayer ceramic capacitor")}</p>
</section>
<aside><h2>{bi("세라닉스 재고", "CERANIX stock")}</h2><div class="level">{stock(mpn)}</div>
<div data-stock-date></div>
<p>{bi("주문 가능 수량과 납기는 견적 회신에서 확인해 주세요.", "Confirm available quantity and lead time in our quotation.")}</p>
<a class="cta" href="{contact}Quotation&amp;topic=stock#contact">{bi("재고 및 견적 요청", "Request a stock check and quote")}</a>
<div class="pair"><a href="{contact}Sample#contact">{bi("샘플 요청", "Samples")}</a><a href="{contact}Technical#contact">{bi("기술 문의", "Technical inquiry")}</a></div>
<a href="/product-search?part={mpn}">{bi("제품 검색에서 보기", "View in product search")} →</a></aside>
<section class="specs"><h2>{bi("세부 사양", "Specifications")}</h2>
<dl>{''.join(entry(*field) for field in fields)}</dl>
<p>{bi("제조사", "Manufacturer")} · PDC ({MAKER})</p></section>
</div>
<section class="docs"><h2>{bi("PDC 제조사 자료", "PDC datasheet")}</h2>
<p>FV Series · {REV} · 2025-10-02</p><div class="links">
{doc(page, "정격전압 및 용량표", "Voltage and capacitance table")}
{doc(3, "품번과 두께 코드", "Ordering and thickness codes")}
{doc(13, "포장 규격", "Packaging specifications")}</div></section>
{grid(specs, mpn)}'''
    return title, title_en, desc, desc_en, html, product



def index(specs):
    title = 'PDC FV 고전압 MLCC 품번 비교 | 1000 VDC · 2000 VDC | 세라닉스'
    title_en = 'PDC FV high voltage MLCC part comparison | 1000 VDC and 2000 VDC | CERANIX'
    desc = 'PDC FV 시리즈 고전압 MLCC의 1206 및 1812 품번별 정전용량, 정격전압, 유전체, 허용오차와 재고를 비교하고 제조사 자료를 확인하세요.'
    desc_en = 'Compare capacitance, voltage, dielectric, tolerance and stock for selected PDC FV 1206 and 1812 high voltage MLCCs. View manufacturer datasheets and request quotes.'
    html = f'''<div class="intro"><h1>{bi("PDC FV 고전압 MLCC 품번 비교", "Compare PDC FV high voltage MLCCs")}</h1>
<p class="lead">1206 · 1000 VDC &nbsp; / &nbsp; 1812 · 2000 VDC</p>
<p>{bi("PDC의 FV 시리즈 중 제조사 자료와 대조한 일부 품번입니다. 다른 크기와 전압은 고전압 MLCC 검색에서 확인하세요.", "These selected FV series parts were checked against the PDC datasheet. For other sizes and voltages, search the full high voltage MLCC range.")}</p>
<div class="links"><a href="/products/mlcc/hv-mlcc">{bi("고전압 MLCC 검색", "High voltage MLCC search")} →</a>
<a href="/products/mlcc/high-voltage-mlcc">{bi("중·고전압 MLCC 소개", "Medium & high voltage MLCCs")} →</a>
<a href="/product-search">{bi("전체 제품 검색", "All products")} →</a><span data-stock-date></span></div></div>
{grid(specs)}'''
    return title, title_en, desc, desc_en, html, None


def document(title, title_en, desc, desc_en, html, product):
    ld = ''
    if product:
        ld = '<script type="application/ld+json">'+json.dumps(product, ensure_ascii=False, indent=2)+'</script>'
    return f'''<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{escape(title)}</title>
<meta name="description" content="{escape(desc)}">
<meta name="title:en" content="{escape(title_en)}">
<meta name="description:en" content="{escape(desc_en)}">
{ld}
<link rel="stylesheet" href="/assets/part-pages.css">
<link rel="stylesheet" href="/assets/site.css">
<script src="/assets/site.js"></script>
<script src="/assets/part-pages.js" defer></script>
</head>
<body>
<a class="skip-content" href="#main-content">{bi("본문 바로가기", "Skip to content")}</a>
<header>
<nav class="container site-nav" aria-label="주요 메뉴">
<a class="brand" href="/" aria-label="세라닉스 홈"><img class="logo" src="/LOGO.png" alt="CERANIX"></a>
<a class="nav-search" href="/product-search">{bi("제품 검색", "Search")}</a>
<button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-menu"><span class="menu-bars" aria-hidden="true"></span>{bi("메뉴", "Menu")}</button>
<div class="site-panel" id="site-menu">
<ul class="nav-links">
<li><a href="/#about">{bi("회사 소개", "About")}</a></li>
<li><a href="/#products">{bi("제품", "Products")}</a></li>
<li><a href="/#applications">{bi("적용 분야", "Applications")}</a></li>
<li><a href="/product-search">{bi("제품 검색", "Product Search")}</a></li>
<li><a href="/#contact">{bi("문의", "Contact")}</a></li>
</ul>
<div class="lang-switch" role="group" aria-label="언어 선택">
<button type="button" class="lang-btn active" data-set-lang="ko" aria-pressed="true" aria-label="한국어">KO</button>
<button type="button" class="lang-btn" data-set-lang="en" aria-pressed="false" aria-label="English">EN</button>
</div>
</div></nav></header>
<main id="main-content" tabindex="-1" class="container">
{html}
</main>
<footer><div class="container"><a href="/#contact">{bi("공급사 · 세라닉스", "Supplier · CERANIX")}</a> · {bi("PDC 한국 공식 대리점", "PDC Korea Authorized Distributor")}</div></footer>
</body>
</html>
'''


def main():
    specs = verified_specs()
    pages = {'index': document(*index(specs))}
    pages.update({mpn: document(*detail(specs, mpn)) for mpn in specs})
    out = ROOT/'parts'
    if not out.exists():
        out.mkdir()
        out.chmod(0o755)
    for slug, content in pages.items():
        with tempfile.NamedTemporaryFile(dir=out, delete=False) as temp:
            temp.write(content.encode('utf-8'))
        try:
            os.chmod(temp.name, 0o644)
            os.replace(temp.name, out/(slug+'.html'))
        finally:
            Path(temp.name).unlink(missing_ok=True)


if __name__ == '__main__':
    main()
