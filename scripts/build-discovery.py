#!/usr/bin/env python3
"""Rebuild public metadata, language paths and sitemap from Korean HTML.
Run after refreshing the catalog, comparison examples and part pages.
No remote calls. The localized HTML is deployable without a build server.
"""
from html import escape, unescape
from pathlib import Path
from urllib.parse import urljoin, urlsplit, urlunsplit
import hashlib, json, re, os, sys

root = Path(__file__).resolve().parents[1]
os.chdir(root)
origin='https://www.ceranix.co.kr'
ORG=origin+'/#organization'
COPY={row[0]:row[1:] for row in [x.split('\t') for x in Path('scripts/search-descriptions.tsv').read_text().splitlines()] if row[0]}
def path_of(file):
    url='/'+file.with_suffix('').as_posix()
    return url[:-5] if url.endswith('/index') else url

sources=[Path('index.html'),Path('product-search.html')]
for directory in ['applications','products','parts','compare']:
    sources.extend(sorted(Path(directory).rglob('*.html')))
pages={path_of(p):p for p in sources}
def put(p,data):
    if p.exists() and p.read_text()==data:return
    p.parent.mkdir(exist_ok=True,parents=True)
    temp=p.with_name('.'+p.name+'.tmp')
    temp.write_text(data)
    temp.replace(p)

def translated(app):
    for match in re.findall(r'<span\s+data-lang="en"[^>]*>(.*?)</span>',app,re.S):
        result=' '.join(unescape(re.sub('<[^>]+>',' ',match)).split())
        if len(result)>60:
            return result
    raise ValueError('Missing English introduction')

def clean(original):
    return re.sub(r'<!-- discovery -->.*?<!-- /discovery -->\n?', '', original,flags=re.S)

def meta(s,key):
    m=re.search(r'<meta\s+name="'+key+r'"\s+content="([^"]*)"',s,re.I)
    return unescape(m[1]) if m else ''

def header(path,p):
    text=clean(p.read_text())
    title=re.search('<title([^>]*)>(.*?)</title>',text,re.S|re.I)
    ko=unescape(title[2]).strip()
    desc=meta(text,'description')
    en=meta(text,'title:en')
    prior=re.search(r'data-en="([^"]+)"',title[1])
    if not en and prior: en=unescape(prior[1])
    if not en:
        if path=='/product-search':en='PDC Product Search, Stock & Cross Reference | CERANIX'
        elif path.endswith('/hv-mlcc'):en='FM & FV Series Search | CERANIX'
        elif path=='/':en='CERANIX | PDC Korea Authorized Distributor'
        else:
            candidates=re.findall(r'"([^"\n]*?\| CERANIX)"',text)
            en=next((t for t in candidates if not re.search('[가-힣]',t)), '')
    key=p.stem
    if path.startswith(('/parts/','/compare/')):
        summary=meta(text,'description:en')
        if not summary:
            m=re.search(r'<meta name="description"[^>]*data-en="([^"]+)"',text)
            if m:summary=unescape(m[1])
    elif key in COPY:
        summary,*korean=COPY[key]
        if korean:desc=korean[0]
    else:summary=translated(text)
    if not (en and desc and ko and summary and re.search(r'[가-힣]',desc)):
        raise ValueError((path,ko,en,desc,summary))
    return [(ko,desc),(en,summary)]

localized={key:header(key,p) for key,p in pages.items()}
def context(path,i):
    if path=='/':return []
    trail=['/']
    if path.startswith('/parts/') and path!='/parts/':trail.append('/parts/')
    if path.startswith('/applications/') and path.count('/')>2:trail.append(path.rsplit('/',1)[0])
    if path.startswith('/products/'):
        family=path.split('/')[2]
        parent='/products/'+family+'/'+family
        if path!=parent and parent in pages:trail.append(parent)
    trail.append(path)
    return trail

def schema(path,i):
    prefix=origin+('/en' if i else '')
    if path=='/':
        org={'@type':'Organization','@id':ORG,'name':'CERANIX' if i else '세라닉스',
            'alternateName':'세라닉스' if i else 'CERANIX','url':origin+'/',
            'logo':origin+'/LOGO.png','telephone':'+82-10-9329-1253','areaServed':'KR',
            'description':localized[path][i][1],
            'address':{'@type':'PostalAddress','addressCountry':'KR',
             'addressRegion':'Seoul' if i else '서울특별시','addressLocality':'Guro-gu' if i else '구로구',
             'streetAddress':'Room 507, Building A, Jungang Distribution Complex, 15 Gyeongin-ro 53-gil' if i else '경인로53길 15 중앙유통단지 업무 A동 507호'}}
        web={'@type':'WebSite','@id':origin+'/#website','name':'CERANIX','url':origin+'/',
             'inLanguage':['ko','en'],'publisher':{'@id':ORG}}
        return {'@context':'https://schema.org','@graph':[org,web]}
    items=[]
    for n,x in enumerate(context(path,i),1):
        label=('Home' if i else '홈') if x=='/' else localized[x][i][0].split(' | ')[0]
        items.append({'@type':'ListItem','position':n,'name':label,'item':prefix+x})
    return {'@context':'https://schema.org','@type':'BreadcrumbList','itemListElement':items}

def locale_link(value,path,i):
    if value.startswith(('#','?','//')) or urlsplit(value).scheme:return value
    # Relative URLs were authored against the original .html file.
    v=urlsplit(urljoin('/'+pages[path].as_posix(),unescape(value)))
    dest=v.path
    if dest.endswith('.html'): dest=dest[:-5]
    if dest.endswith('/index'):dest=dest[:-5]
    if dest in pages and i:dest='/en'+dest
    return escape(urlunsplit(('','',dest,v.query,v.fragment)))

# Use the same footer in product, application and transactional views.
FOOTER = """<footer class="site-footer">
    <div class="container">
        <div class="footer-brand">© 2026 CERANIX <span data-lang="ko">PDC 한국 공식 대리점</span><span data-lang="en">PDC Korea Authorized Distributor</span></div>
        <div class="footer-links">
            <a href="/product-search"><span data-lang="ko">제품 검색</span><span data-lang="en">Product search</span></a>
            <a href="/#contact"><span data-lang="ko">견적·샘플·기술 문의</span><span data-lang="en">Quotes, samples &amp; support</span></a>
        </div>
        <div class="footer-address"><span data-lang="ko">서울시 구로구 경인로53길 15 중앙유통단지 업무 A동 507호</span><span data-lang="en">Room 507, Building A, Jungang Distribution Complex, 15 Gyeongin-ro 53-gil, Guro-gu, Seoul, Republic of Korea</span></div>
    </div>
</footer>"""

# Version only first-party presentation assets. Leave catalog data URLs alone.
versions = {"/"+f.as_posix():hashlib.sha256(f.read_bytes()).hexdigest()[:10]
            for f in [*Path('assets').glob('*.js'), *Path('assets').glob('*.css'),
                      Path('data/ceranix-catalog.js'), Path('featured-stock.js')]}

def links(s,path,i):
    def adjust(m):
        if m[0].lower().startswith('<script') and not re.match(r'<script\s+[^>]*src=',m[0],re.I):
            return m[0]
        def rewrite(a):
            value=locale_link(a[3],path,i)
            base=value.split('?',1)[0]
            if base in versions:value=base+'?v='+versions[base]
            return a[1]+a[2]+value+a[2]
        part=re.sub(r'(\b(?:src|href|action|poster)=)(["\'])(.*?)\2',rewrite,m[0],flags=re.S|re.I)
        if i:
            part=part.replace('aria-label="주요 메뉴"','aria-label="Main navigation"').replace('aria-label="세라닉스 홈"','aria-label="CERANIX home"').replace('aria-label="언어 선택"','aria-label="Language"')
            if 'data-set-lang=' in part:
                english='data-set-lang="en"' in part
                part=re.sub(r'aria-pressed="(?:true|false)"','aria-pressed="'+str(english).lower()+'"',part)
                part=re.sub(r'class="lang-btn(?: active)?"','class="lang-btn'+(' active' if english else '')+'"',part)
        return part
    s=re.sub(r'<script\b[^>]*>.*?</script>|<(?:a|form|img|link|video|source|button|nav|div)\b[^>]*>',adjust,s,flags=re.S|re.I)
    s=re.sub(r'url\((["\'])(\.\./[^"\']+)\1\)',lambda m:'url('+m[1]+locale_link(m[2],path,0)+m[1]+')',s)
    return s

def build(p,path,i):
    lang='en' if i else 'ko'
    s=clean(p.read_text())
    (kt,kd),(et,ed)=localized[path]
    title,desc=localized[path][i]
    url=origin+('/en' if i else '')+path
    s=re.sub(r'<meta name="(?:title|description):en"[^>]*>\s*','',s)
    s=re.sub(r'<html lang="(?:ko|en)"',f'<html lang="{lang}"',s,count=1)
    s=re.sub(r'<title[^>]*>.*?</title>', lambda m:f'<title data-ko="{escape(kt)}" data-en="{escape(et)}">{escape(title)}</title>',s,count=1,flags=re.S|re.I)
    s=re.sub(r'<meta\s+[^>]*?\bname="description"[^>]*>',lambda m:f'<meta name="description" content="{escape(desc)}" data-ko="{escape(kd)}" data-en="{escape(ed)}">',s,count=1,flags=re.I)
    s=re.sub(r'<footer(?:\s[^>]*)?>.*?</footer>', FOOTER, s, count=1, flags=re.S)
    s=links(s,path,i)
    if '<link rel="canonical"' not in s:
        s=s.replace('</title>','</title>\n<link rel="canonical" href="'+url+'">',1)
    s=re.sub(r'<link rel="canonical"[^>]*>',f'<link rel="canonical" href="{url}">',s,count=1)
    if f'rel="canonical" href="{url}"' not in s:raise ValueError(('canonical',path))
    if i:
        s=s.replace('placeholder="PDC 품번 입력 또는 전체 검색"', 'placeholder="PDC part number or all products"')
        s=s.replace('placeholder="비워 두면 전체 재고 표시"','placeholder="Leave blank for all listed stock"')
        # Product identifiers and ratings are the same across languages.
        s=s.replace('"url": "'+origin+'/parts/', '"url": "'+origin+'/en/parts/')
    block=['<!-- discovery -->']
    for code,target in [('ko',origin+path),('en',origin+'/en'+path),('x-default',origin+path)]:
        block.append(f'<link rel="alternate" hreflang="{code}" href="{target}">')
    for key,val in [('site_name','CERANIX'),('type','website'),('title',title),('description',desc),
                    ('url',url),('image',origin+'/LOGO.png'),('image:alt','CERANIX'),
                    ('locale','en_US' if i else 'ko_KR'),('locale:alternate','ko_KR' if i else 'en_US')]:
        block.append(f'<meta property="og:{key}" content="{escape(val)}">')
    block.append('<meta name="twitter:card" content="summary">')
    block.append('<script type="application/ld+json">'+json.dumps(schema(path,i),ensure_ascii=False,separators=(',',':')).replace('<',r'\u003c')+'</script>')
    block.append('<!-- /discovery -->')
    s=s.replace('</head>','\n'.join(block)+'\n</head>',1)
    return s

if len(sys.argv)>1 and sys.argv[1] == '--dry-run':
    print(len(pages),'source pages');sys.exit()
output={}
for path,p in pages.items():
    for language in [0,1]:
        output[Path('en')/p if language else p]=build(p,path,language)
for p,text in output.items():put(p,text)
urls=sorted(origin+prefix+page for page in pages for prefix in ['','/en'])
xml=['<?xml version="1.0" encoding="UTF-8"?>','<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">']
xml.extend(f'  <url><loc>{escape(url)}</loc></url>' for url in urls)
put(Path('sitemap.xml'),'\n'.join(xml+['</urlset>','']))
print(len(output),'localized HTML pages and sitemap entries')


# A concise public reading guide. Keep mutable stock and candidate counts out.
guide=[
    '# CERANIX | 세라닉스',
    '',
    '> CERANIX is an authorized distributor of PDC (Prosperity Dielectrics Co., Ltd.) in Korea. PDC manufactures the listed parts. Check the dated stock display and confirm availability with CERANIX.',
    '',
    '## Selection and documentation',
    '',
    f'- [한국어 홈페이지]({origin}/)',
    f'- [English home]({origin}/en/)',
    f'- [PDC part search and current stock]({origin}/en/product-search)',
    f'- [MLCC families and technical documents]({origin}/en/products/mlcc/mlcc)',
    f'- [FK and FH safety MLCCs]({origin}/en/products/mlcc/safety-mlcc): Confirm the approval for the specific part, particularly FH06.',
    f'- [Cross-reference examples]({origin}/en/compare/): Competitor part numbers are lookup inputs. The PDC candidates require an application review, including height, voltage type and approvals.',
    f'- [타사 품번 비교 사례]({origin}/compare/)',
    '',
    '## FV high-voltage MLCCs',
    '',
    f'- [FV 품번별 사양 비교]({origin}/parts/)',
    f'- [PDC FV series datasheet]({origin}/docu/datasheet/MLCC/FV_Series.pdf)',
]
for path in sorted(pages):
    if path.startswith('/parts/FV'):
        label=localized[path][1][0].removesuffix(' | CERANIX').replace(' | ', ' · ')
        guide.append(f'- [{label}]({origin}/en{path})')
put(Path('llms.txt'),'\n'.join(guide)+'\n')
