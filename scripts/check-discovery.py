#!/usr/bin/env python3
"""Offline validation for both language trees and the CSV bundle."""
import json, os, re, subprocess, sys
from collections import Counter
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urlsplit, urljoin, unquote
from xml.etree import ElementTree

ROOT=Path(__file__).resolve().parents[1]
os.chdir(ROOT)
BASE='https://www.ceranix.co.kr'
def require(condition,*detail):
    if not condition: raise ValueError(detail)

class Page(HTMLParser):
    def __init__(self,file):
        super().__init__()
        self.count=Counter()
        self.urls=[]
        self.tags={}
        self.alternates={}
        self.ids=set()
        self.title=''
        self.ld=[]
        self.scripts=[]
        self.state=None
        self.feed(file.read_text())
        self.close()

    def handle_starttag(self,tag,attrs):
        a=dict(attrs)
        self.count[tag]+=1
        if 'id' in a:self.ids.add(a['id'])
        if tag=='html':self.lang=a['lang']
        if tag=='meta':
            self.tags[a.get('name',a.get('property'))]=a.get('content','')
        if tag=='link':
            if a.get('rel')=='canonical': self.canonical=a['href']
            if a.get('hreflang'): self.alternates[a['hreflang']]=a['href']
        for key in ('href','action','src','poster'):
            if a.get(key):self.urls.append(a[key])
        if tag=='title':self.state='title'
        if tag=='script' and a.get('type')=='application/ld+json':
            self.state='ld'
            self.scripts.append('')

    def handle_endtag(self,tag):
        if tag in ('title','script'):self.state=None

    def handle_data(self,value):
        if self.state=='title':self.title+=value
        if self.state=='ld':self.scripts[-1]+=value

def main():
    subprocess.run([sys.executable,'-B','scripts/build-search-pack.py','--check'],check=True)
    urls=[v.text for v in ElementTree.parse('sitemap.xml').iterfind('.//{*}loc')]
    require(len(set(urls))==len(urls),'duplicate sitemap URL')
    pages={}
    for url in urls:
        require(url.startswith(BASE+'/') and not urlsplit(url).query,'sitemap',url)
        path=url[len(BASE):]
        file=Path(path[1:]+('index.html' if path.endswith('/') else '.html'))
        h=Page(file)
        pages[path]=h
    links={k:set() for k in pages}
    errors=[]
    descriptions=set()
    titles=set()
    pdf=set()
    products=set()
    for path,h in pages.items():
        en=path.startswith('/en/')
        bare=path[3:] if en else path
        ko=BASE+bare
        require(h.alternates=={'ko':ko,'x-default':ko,'en':BASE+'/en'+bare},path,'alternates')
        require(h.lang==('en' if en else 'ko'),path,'html language')
        require(h.canonical==h.tags['og:url']==BASE+path,path,'canonical')
        desc=h.tags['description']
        require('noindex' not in h.tags.get('robots','').lower(),path,'robots')
        require(h.count['h1']==h.count['title']==1 and h.title and desc and h.title not in titles and desc not in descriptions,path,'metadata')
        require(bool(re.search('[가-힣]',desc))!=en,path,'description language')
        titles.add(h.title); descriptions.add(desc)
        types=set()
        for raw in h.scripts:
            obj=json.loads(raw)
            require(obj.get('@context')=='https://schema.org',path,'JSON-LD')
            for item in obj.get('@graph',[obj]):
                kind=item['@type'];types.add(kind)
                if kind=='BreadcrumbList':
                    trail=item['itemListElement']
                    require([v['position'] for v in trail]==list(range(1,len(trail)+1)) and trail[-1]['item']==BASE+path and all(v['item'] in urls for v in trail),path,'breadcrumbs')
                if kind=='Product':
                    require(item['url']==BASE+path and item['mpn']==bare.split('/')[-1] and item['brand']['name']=='PDC' and item.get('additionalProperty') and 'offers' not in item,path,'product')
                    products.add(path)
        require({'Organization','WebSite'}<=types if bare=='/' else 'BreadcrumbList' in types,path,'entity types')
        if bare.startswith('/parts/') and not bare.endswith('/'):require(path in products,path,'missing product')
        for raw in h.urls:
            v=urlsplit(urljoin(BASE+path,raw))
            if v.netloc!='www.ceranix.co.kr': continue
            dest=unquote(v.path)
            if dest in pages:
                links[path].add(dest)
                if dest.startswith('/en/')!=en and BASE+dest not in h.alternates.values():errors.append((path,raw,'language'))
                if v.fragment and unquote(v.fragment) not in pages[dest].ids:errors.append((path,raw,'anchor'))
            elif dest.endswith('.html') or not Path(dest[1:]).is_file():errors.append((path,raw,'target'))
            elif dest.lower().endswith('.pdf'):pdf.add(dest)
    for prefix in ('/','/en/'):
        seen={prefix}
        for _ in range(6):
            seen |= set.union(*(links[k] for k in seen))
        require(set(pages)==seen,'unreachable',sorted(set(pages)-seen)[:10])
    print('URLs',len(urls),'products',len(products),'PDFs',len(pdf),'target errors',len(errors))
    require(not errors,errors[:18])
if __name__=='__main__':main()
