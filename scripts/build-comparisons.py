"""Render the dated comparison examples from a reviewed public catalog revision.

Run before bilingual/site metadata generation. This script has no network or
database dependency. If a selected part or its evidence changes, review the
manufacturer document and the PDC rows before updating the corresponding pin.
"""
import argparse
import csv
import hashlib
import json
import re
from html import escape
from pathlib import Path
from urllib.parse import urlencode

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / 'data'
DATE = '2026-12-26'
TITLE = ('MLCC 타사 품번과 PDC 후보 비교 | 세라닉스', 'MLCC cross-reference examples for PDC parts | CERANIX')
DESCRIPTION = (
    '삼성전기 CL10B103KB8NNNC 등 5개 제조사의 MLCC와 PDC 후보를 비교합니다. 정전용량, 전압, 유전체, 허용오차, 크기와 함께 장착 높이와 AEC-Q200 표기를 확인하세요.',
    'Compare MLCCs from Samsung Electro-Mechanics, Murata, Yageo, Taiyo Yuden and Samwha with PDC candidates. Check five electrical and package specs, height and AEC-Q200 markings.'
)
# Links point to public manufacturer documents. They are never read from arbitrary data fields.
CASES = {
    'CL10B103KB8NNNC': (
        'samsung', '삼성전기', 'Samsung Electro-Mechanics',
        'b5b308a227290093974c9a2fcaef98383a07d041289a024af571b587c3ed5071',
        'https://product.samsungsem.com/mlcc/CL10B103KB8NNN.do',
        '삼성전기 품번·규격', 'Samsung part and specifications',
        '삼성전기 자료의 포장 코드 목록에 끝자리 C가 포함됩니다. PDC 후보 중 AEC-Q200 표기가 있는 품번은 MT18X103K500PSG입니다. 포장 방식과 적용 등급을 각각 확인하세요.',
        'Samsung lists the C suffix among its packaging codes. MT18X103K500PSG is the PDC candidate marked AEC-Q200. Confirm packaging and qualification separately.'
    ),
    'GRM32NR61A226KE19': (
        'murata', 'Murata', 'Murata',
        '96f2d313643f0a0195595ec1886c0552e91454bd0abc053973dd22b6d0826c4b',
        'https://www.murata.com/-/media/webrenewal/tool/library/common-pdf/dynamic-model/component-list-d-mlcc-2608.ashx?la=en-us&cvid=20261106010000000000#page=42',
        'Murata 품번 목록 PDF 42쪽', 'Murata part list, PDF p. 42',
        '원품의 두께 상한은 1.5 mm, PDC 후보의 상한은 2.8 mm입니다. 두께 상한이 1.3 mm 더 높으므로 기판과 덮개 사이의 여유 공간을 확인해야 합니다.',
        'The maximum thickness is 1.5 mm for the original and 2.8 mm for the PDC candidate. Allow for the 1.3 mm difference when checking clearance above the board.'
    ),
    'AC0402KPX7R6BB102': (
        'yageo', 'Yageo', 'Yageo',
        'e4deedcd917ba5f606ee849a7b172132556043b1cf3f56d31e7df92812cf340b',
        'https://yageogroup.com/download/specsheet/AC0402KPX7R6BB102',
        'Yageo 원품 사양서 PDF', 'Yageo original datasheet, PDF',
        '1,000 pF와 1 nF는 같은 정전용량입니다. 원품과 MT15X102K100PNG에는 AEC-Q200 표기가 있습니다. FP15X102K100PKG의 두께 상한은 0.70 mm로 원품의 0.55 mm를 넘습니다.',
        '1,000 pF equals 1 nF. Both the original and MT15X102K100PNG list AEC-Q200. The 0.70 mm upper thickness limit for FP15X102K100PKG exceeds the 0.55 mm limit of the original.'
    ),
    'MCASE105SB5105KFNA01': (
        'taiyo-yuden', '태양유전', 'Taiyo Yuden',
        'ad1f7d2d757b1323c4cf057d7e636965b489d2a91429a3f77b223a7a7f48d7b6',
        'https://ds.yuden.co.jp/TYCOMPAS/ut/detail?pn=MCASE105SB5105KFNA01&u=M',
        '태양유전 원품 사양', 'Taiyo Yuden specifications',
        '원품의 정격전압 항목에는 16 V로만 표시되어 있습니다. 원품 자료에는 AEC-Q200이 명시되지만 PDC 후보의 공개 목록에는 해당 표기가 없습니다. 전압 종류와 차량용 적용 가능 여부를 확인하세요.',
        'The original rating reads 16 V without an AC or DC designation. The original lists AEC-Q200. The PDC catalog entry has no such marking. Confirm the voltage type and automotive qualification.'
    ),
    'CS3216C0G221J102NRE': (
        'samwha', '삼화콘덴서', 'Samwha Capacitor',
        '891fc2345b81dd5f99f3f2f66e55b45f6247466b1dee68aae3753203abd1f8c2',
        'https://www.samwha.co.kr/capacitor/0401.asp',
        '삼화콘덴서 품번 목록', 'Samwha part list',
        '원품의 1000 V는 비교 데이터의 표기입니다. CS 계열 코드표에는 102가 DC 1 kV로 기재되어 있습니다. 해당 품번의 개별 사양서에서 전압 종류와 사용 조건을 다시 확인하세요.',
        'The comparison record shows 1000 V. The CS series coding table lists 102 as DC 1 kV. Confirm the rating type and operating conditions in the exact part’s datasheet.'
    ),
}
GUIDE = 'https://www.samwha.co.kr/_upload/prod/f/CS1608X6S226M6R3NRB_1.pdf#page=4'
# Additional fields read directly in the linked manufacturer documents on DATE.
EXTRA_HEIGHT = {'CL10B103KB8NNNC': '0.80±0.10 mm', 'AC0402KPX7R6BB102': '0.50±0.05 mm'}
SOURCE_AEC = {'AC0402KPX7R6BB102', 'MCASE105SB5105KFNA01'}
FIELDS = ('Package', 'Capacitance', 'Voltage', 'PrimarySpec', 'AutomotiveGrade', 'Series')
COLUMNS = [('구분 · 품번', 'Role · Part number'), ('크기', 'Size'), ('정전용량', 'Capacitance'),
           ('정격전압', 'Rated voltage'), ('유전체', 'Dielectric'), ('허용오차', 'Tolerance'),
           ('두께', 'Thickness'), ('AEC-Q200', 'AEC-Q200')]


def lang(ko, en):
    return f'<span data-lang="ko">{escape(ko)}</span><span data-lang="en">{escape(en)}</span>'


def anchor(path, label, cls=''):
    return f'<a class="{cls}" href="{escape(path)}">{label}</a>'


def rows(name):
    with (DATA / name).open(encoding='utf-8-sig', newline='') as stream:
        yield from csv.DictReader(stream)


def catalog():
    refs = {}
    directory = DATA / 'cross-v2'
    for group in json.loads((directory / 'index.json').read_bytes()):
        if CASES.keys().isdisjoint(group['parts']):
            continue
        name = group['file']
        if not re.fullmatch(r'[a-f0-9]{64}\.json', name):
            raise ValueError('Unexpected CrossRef filename')
        body = (directory / name).read_bytes()
        if hashlib.sha256(body).hexdigest() + '.json' != name:
            raise ValueError('CrossRef checksum mismatch')
        entries = json.loads(body)
        if [row[0] for row in entries] != group['parts']:
            raise ValueError('CrossRef index mismatch')
        for row in entries:
            if row[0] in CASES:
                part, ids, meta = row
                if part in refs or not ids or len(ids) != len(set(ids)):
                    raise ValueError('Ambiguous comparison for ' + part)
                refs[part] = group['CompetitorManufacturer'], ids, meta
    if refs.keys() != CASES.keys():
        raise ValueError('A selected part is no longer public. Review the comparison examples.')
    candidates = {pn for _, ids, _ in refs.values() for pn in ids}
    pdc = {}
    for row in rows('product-manifest.csv'):
        if row['Category'] != 'MLCC':
            continue
        if not re.fullmatch(r'[a-zA-Z0-9_-]+\.csv', row['File']):
            raise ValueError('Unexpected catalog filename')
        for item in rows(row['File']):
            pn = item['PartNumber']
            if pn not in candidates or item['Status'] != 'Published':
                continue
            if (pn in pdc or item['Category'] != 'MLCC'
                    or (item.get('Manufacturer') or '').strip().upper() not in ('', 'PDC', 'PROSPERITY DIELECTRICS')):
                raise ValueError('Ambiguous PDC record for ' + pn)
            pdc[pn] = item
    for part, (maker, ids, meta) in refs.items():
        fields = [maker, part, meta, [(pn, *[pdc[pn][f] for f in FIELDS]) for pn in ids]]
        pin = hashlib.sha256(json.dumps(fields, sort_keys=True, separators=(',', ':')).encode('ascii')).hexdigest()
        if pin != CASES[part][3]:
            raise ValueError('Review manufacturer evidence and PDC specs before refreshing ' + part)
    return refs, pdc


def table_row(part, values, original, link):
    role = lang('타사 원품', 'Original') if original else lang('PDC 후보', 'PDC candidate')
    cells = ''.join(
        f'<td data-ko="{ko}" data-en="{en}">{escape(value) if value else lang("미표기", "Not listed")}</td>'
        for (ko, en), value in zip(COLUMNS[1:], values, strict=True)
    )
    return f'<tr><th scope="row"><small>{role}</small>{anchor(link, part)}</th>{cells}</tr>'


def render_case(part, entry, pdc, n):
    slug, ko, en, _, source, label_ko, label_en, note_ko, note_en = CASES[part]
    maker, ids, meta = entry
    params = {'mode':'cross', 'manufacturer':maker, 'competitorPart':part}
    live = '/product-search?' + urlencode(params)
    contact = '/?' + urlencode({'inquiry':'Technical', 'manufacturer':maker, 'competitorPart':part}) + '#contact'
    original = [meta[f] for f in ('size','capacitance','ratedVoltage','dielectric','tolerance')]
    original.extend([meta.get('height', EXTRA_HEIGHT.get(part)), 'AEC-Q200' if part in SOURCE_AEC else None])
    lines = [table_row(part, original, True, live)]
    sources = [anchor(source, lang(label_ko, label_en) + ' ↗')]
    if slug == 'samwha':
        sources.append(anchor(GUIDE, lang('CS 계열 코드표 PDF 4쪽', 'CS coding table, PDF p. 4') + ' ↗'))
    for pn in ids:
        row = pdc[pn]
        material, tolerance, *_ = row['PrimarySpec'].split(';')
        thickness = re.search(r'T=([0-9.±+/-]+ mm)\b', row['PrimarySpec'])
        values = [row['Package'], row['Capacitance'], row['Voltage'], material.strip(), tolerance.strip(),
                  thickness[1] if thickness else None, row['AutomotiveGrade']]
        link = '/product-search?' + urlencode({'part':pn, 'manufacturer':maker, 'competitorPart':part})
        lines.append(table_row(pn, values, False, link))
        series = row['Series']
        pdf = '/docu/datasheet/MLCC/' + ('MTseries' if series == 'MT' else series + '_Series') + '.pdf'
        if not (ROOT / pdf.lstrip('/')).is_file():
            raise ValueError('Missing PDC series document ' + pdf)
        sources.append(anchor(pdf, 'PDC ' + series + ' PDF'))
    headers = ''.join('<th scope="col">' + lang(*head) + '</th>' for head in COLUMNS)
    return f'''<article class="cx-case" id="{slug}" aria-labelledby="case-{slug}">
<div class="cx-top"><h2 id="case-{slug}"><small>{n:02} &nbsp; {lang(ko,en)}</small>{part}</h2>
{anchor(live, lang('최신 PDC 후보 보기', 'See current PDC candidates')+' →', 'cx-action')}</div>
<aside class="cx-check"><strong>{lang('확인할 점','What to check')}</strong><p>{lang(note_ko,note_en)}</p></aside>
<table aria-labelledby="case-{slug}"><thead><tr>{headers}</tr></thead><tbody>{''.join(lines)}</tbody></table>
<div class="cx-refs"><div>{''.join(sources)}</div>{anchor(contact,lang('이 품번 기술 문의','Ask about this part'),'cx-help')}</div>
<div class="cx-return"><time datetime="{DATE}">{lang("2026년 12월 26일 기준", "Reviewed 26 December 2026")}</time>
{anchor('#makers', lang("제조사 목차로", "Back to manufacturers")+' ↑')}</div>
</article>'''


def render():
    refs, pdc = catalog()
    short = {'samsung': 'Samsung', 'samwha': 'Samwha'}
    jumps = ''.join(anchor('#' + case[0], lang(case[1], short.get(case[0], case[2]))) for case in CASES.values())
    articles = '\n'.join(render_case(part, refs[part], pdc, n) for n,part in enumerate(CASES,1))
    return f'''<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{TITLE[0]}</title>
<meta name="title:en" content="{TITLE[1]}">
<meta name="description" content="{DESCRIPTION[0]}">
<meta name="description:en" content="{DESCRIPTION[1]}">
<link rel="canonical" href="https://www.ceranix.co.kr/compare/">
<link rel="stylesheet" href="/assets/comparisons.css">
<link rel="stylesheet" href="/assets/site.css">
<script src="/assets/site.js"></script>
</head>
<body class="comparisons">
{NAV}
<main id="main-content" tabindex="-1">
<div class="cx-intro"><div class="cx-wrap">
<div class="cx-kicker"><span>CERANIX &nbsp; / &nbsp; MLCC</span><time datetime="{DATE}">{lang('2026년 12월 26일 기준','Reviewed 26 December 2026')}</time></div>
<h1>{lang('타사 MLCC와 PDC 후보 비교','MLCC cross-reference examples')}</h1>
<p>{lang('크기, 정전용량, 정격전압, 유전체, 허용오차를 기준으로 고른 다섯 가지 사례입니다. 실제 적용 전에는 장착 높이와 전압 종류, 필요한 인증을 확인하세요.', 'Five comparisons by size, capacitance, voltage, dielectric and tolerance. Verify height, voltage type and approvals.')}</p>
<div class="cx-lead">{lang('후보가 바뀔 수 있습니다. 주문 전에는 최신 검색 결과와 제조사 자료를 우선 확인하세요.', 'Before ordering, check current candidates and manufacturer data.')}</div>
</div></div>
<div class="cx-wrap">
<div class="cx-jump" id="makers" tabindex="-1">{jumps}{anchor('/product-search?mode=cross',lang('다른 품번 검색','New search')+' →')}</div>
<p class="cx-key">{lang('크기는 EIA 인치 코드 기준이며, 두 번째 숫자는 미터법 코드입니다. ‘미표기’는 확인한 자료에 해당 정보가 없다는 뜻입니다.', 'Sizes use EIA inches, then metric. “Not listed” means the source omits that detail.')}</p>
{articles}
<section class="cx-last">
<h2>{lang('대체 검토에 필요한 정보','Request an application review')}</h2>
<p>{lang('원품 품번, 사용 전압과 온도, 허용 높이, 인증 요구사항을 알려주세요. 적용 조건에 맞는 PDC 후보와 자료를 안내해 드립니다.', 'Share the original part number, operating voltage and temperature, height limit and required qualifications. We will help you review PDC options and supporting documents.')}</p>
{anchor('/?inquiry=Technical#contact',lang('기술 문의','Technical inquiry'),'cx-action')}
</section>
</div>
</main>
<footer>© 2026 CERANIX | PDC Korea Authorized Distributor</footer>
{LANG_SCRIPT}
</body>
</html>
'''



NAV = '''<a class="skip-content" href="#main-content"><span data-lang="ko">본문 바로가기</span><span data-lang="en">Skip to content</span></a>
    <header>
        <nav class="container site-nav" aria-label="주요 메뉴">
            <a class="brand" href="/" aria-label="세라닉스 홈"><img class="logo" src="/LOGO.png" alt="CERANIX"></a>
            <a class="nav-search" href="/product-search"><span data-lang="ko">제품 검색</span><span data-lang="en">Search</span></a>
            <button class="nav-toggle" type="button" aria-expanded="false" aria-controls="site-menu">
                <span class="menu-bars" aria-hidden="true"></span>
                <span data-lang="ko">메뉴</span><span data-lang="en">Menu</span>
            </button>
            <div class="site-panel" id="site-menu">
                <ul class="nav-links">
                    <li><a href="/#about"><span data-lang="ko">회사 소개</span><span data-lang="en">About</span></a></li>
                    <li><a href="/#products"><span data-lang="ko">제품</span><span data-lang="en">Products</span></a></li>
                    <li><a href="/#applications"><span data-lang="ko">적용 분야</span><span data-lang="en">Applications</span></a></li>
                    <li><a href="/product-search"><span data-lang="ko">제품 검색</span><span data-lang="en">Product Search</span></a></li>
                    <li><a href="/#contact"><span data-lang="ko">문의</span><span data-lang="en">Contact</span></a></li>
                </ul>
                <div class="lang-switch" role="group" aria-label="언어 선택">
                    <button type="button" class="lang-btn active" data-set-lang="ko" aria-pressed="true" aria-label="한국어">KO</button>
                    <button type="button" class="lang-btn" data-set-lang="en" aria-pressed="false" aria-label="English">EN</button>
                </div>
            </div>
        </nav>
    </header>'''

LANG_SCRIPT = '''<script>
(() => {
  const buttons = document.querySelectorAll('[data-set-lang]');
  function activate(value) {
    const language = value === 'en' ? 'en' : 'ko';
    document.documentElement.lang = language;
    for (const button of buttons) {
      const current = button.dataset.setLang === language;
      button.classList.toggle('active', current);
      button.setAttribute('aria-pressed', String(current));
    }
  }
  for (const button of buttons) button.addEventListener('click', () => {
    window.ceranixLanguage.write(button.dataset.setLang);
    activate(button.dataset.setLang);
  });
  activate(window.ceranixLanguage.read());
})();
</script>'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, default=ROOT/'compare/index.html',
                        help='Raw bilingual input for the site SEO pass')
    args = parser.parse_args()
    body = render()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    args.output.write_text(body, encoding='utf-8')
    print(f'Built {len(CASES)} reviewed MLCC comparisons for {DATE}')


if __name__ == '__main__':
    main()
