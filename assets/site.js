/* Storage may be disabled. A missing preference must never stop search or inquiry setup. */
window.ceranixLanguage = {
    read() {
        if (document.querySelector('link[hreflang="en"]')) {
            return location.pathname.startsWith('/en/') ? 'en' : 'ko';
        }
        try { return localStorage.getItem('ceranix-language') === 'en' ? 'en' : 'ko'; }
        catch { return document.documentElement.lang === 'en' ? 'en' : 'ko'; }
    },
    write(language) {
        try { localStorage.setItem('ceranix-language', language === 'en' ? 'en' : 'ko'); }
        catch { /* Use the current document language. */ }
    }
};

document.addEventListener('DOMContentLoaded', () => {
    const root = document.documentElement;
    const nav = document.querySelector('.site-nav');
    if (!nav) return;
    const toggle = nav.querySelector('.nav-toggle');
    const panel = nav.querySelector('.site-panel');
    const switcher = nav.querySelector('.lang-switch');
    const compact = matchMedia('(max-width:960px)');
    const expanded = () => toggle.getAttribute('aria-expanded') === 'true';
    const close = (restore = false) => {
        toggle.setAttribute('aria-expanded', 'false');
        if (restore) toggle.focus({preventScroll:true});
    };
    toggle.addEventListener('click', () => {
        if (expanded()) return close();
        toggle.setAttribute('aria-expanded','true');
    });
    panel.addEventListener('click', e => {
        const link = e.target.closest('a');
        if (link && expanded()) {
            close();
            if (link.hash && link.pathname === location.pathname) {
                const target = document.getElementById(link.hash.slice(1));
                if (target) {
                    target.tabIndex = -1;
                    target.focus({preventScroll:true});
                }
            }
        }
    });
    document.addEventListener('keydown', e => {
        if (expanded() && e.key === 'Escape') {
            e.preventDefault();
            close(true);
        }
    });
    for (const event of ['click', 'focusin']) {
        document.addEventListener(event, e => {
            if (expanded() && !nav.contains(e.target)) close();
        });
    }
    compact.addEventListener('change', e => close(e.matches && panel.contains(document.activeElement)));
    window.addEventListener('pagehide', () => close());
    function markLocation() {
        const path = location.pathname.replace(/^\/en\//,'/');
        const key = path.startsWith('/products/') ? '#products' :
            path.startsWith('/applications/') ? '#applications' :
            /^\/(?:product-search(?:\.html)?$|parts\/|compare\/)/.test(path) ? 'product-search' : location.hash;
        for (const a of nav.querySelectorAll('.nav-links a')) {
            const current = key && (key === a.hash || (key === 'product-search' && a.pathname.includes('product-search')));
            a.classList.toggle('active', Boolean(current));
            if (current) a.setAttribute('aria-current', key === 'product-search' && path.startsWith('/product-search') ? 'page' : 'location');
            else a.removeAttribute('aria-current');
        }
    }
    function translateNav() {
        const en = root.lang === 'en';
        nav.setAttribute('aria-label', en ? 'Main navigation' : '주요 메뉴');
        nav.querySelector('a').setAttribute('aria-label', en ? 'CERANIX home' : '세라닉스 홈');
        switcher.setAttribute('role','group');
        switcher.setAttribute('aria-label', en ? 'Language' : '언어 선택');
        for (const b of switcher.querySelectorAll('[data-set-lang]')) {
            b.setAttribute('aria-pressed', String(b.dataset.setLang === root.lang));
            b.setAttribute('aria-label', b.dataset.setLang === 'ko' ? '한국어' : 'English');
            b.lang = b.dataset.setLang;
        }
    }
    new MutationObserver(translateNav).observe(root,{attributes:true,attributeFilter:['lang']});
    window.addEventListener('hashchange', markLocation);
    markLocation();
    translateNav();
});

// Sort specified values by their physical magnitudes, preserving the original labels.
window.ceranixCompare = (() => {
    const prefix = {'':1, p:1e-12, n:1e-9, 'µ':1e-6, 'μ':1e-6, u:1e-6, m:1e-3, k:1e3, M:1e6};
    const unit = /^(\d+(?:\.\d+)?)\s*([pnµμumkM]?)(Ω|H|F|V(?:AC|DC)?)$/;
    const collator = new Intl.Collator('en', {numeric:true});
    return (a,b) => {
        const l = unit.exec(a), r = unit.exec(b);
        if (l && r && l[3][0] === r[3][0]) {
            const delta = Number(l[1])*prefix[l[2]] - Number(r[1])*prefix[r[2]];
            if (delta) return delta;
        }
        return collator.compare(a,b);
    };
})();

// Both translations are linked in the initial response. Keep in-page form state
// and search parameters when the visitor selects the other language.
(() => {
    const root = document.documentElement;
    const enPath = /^\/en(?:\/|$)/;
    function linkFor(element, english) {
        const key = element.tagName === 'FORM' ? 'action' : 'href';
        const raw = element.getAttribute(key);
        if (!raw || !raw.startsWith('/') || raw.startsWith('//')) return;
        const target = new URL(raw,location.origin);
        if (target.origin !== location.origin) return;
        const bare = target.pathname.replace(enPath, '/');
        if (!/^\/(?:$|product-search$|products\/|applications\/|parts\/|compare\/)/.test(bare) ||
            /\.(?:pdf|json|csv|png|xlsx?|zip|webp|js)$/i.test(bare)) return;
        const path = (english ? '/en' : '') + bare;
        if (path !== target.pathname) element.setAttribute(key,path+target.search+target.hash);
    }
    function localizeNodes(parent,english) {
        const selector='a[href],form[action]';
        if (parent.matches?.(selector)) linkFor(parent,english);
        parent.querySelectorAll?.(selector).forEach(a=>linkFor(a,english));
    }
    document.addEventListener('DOMContentLoaded',()=>{
        const canonical = document.querySelector('link[rel="canonical"]');
        const languageLink = lang=>document.querySelector('link[hreflang="'+lang+'"]');
        if (!languageLink('en') || !canonical) return;
        const update=()=>{
            const en=root.lang==='en', lang=en?'en':'ko';
            const dest=new URL(languageLink(lang).href);
            const url=new URL(location.href);
            const original=url.pathname;
            if (url.searchParams.has('lang')) url.searchParams.set('lang',lang);
            if (en!==enPath.test(original)) url.pathname=dest.pathname;
            if (url.href!==location.href) {
                try { history.replaceState(history.state,'',url.href); } catch {}
            }
            canonical.href=dest.href;
            const desc=document.querySelector('meta[name="description"]');
            if (desc?.dataset[lang]) desc.content=desc.dataset[lang];
            const title=document.querySelector('title');
            if (title?.dataset[lang]) document.title=title.dataset[lang];
            for (const [prop,content] of Object.entries({'og:url':dest.href,'og:title':document.title,
                    'og:description':desc?.content,'og:locale':en?'en_US':'ko_KR','og:locale:alternate':en?'ko_KR':'en_US'})){
                const el=document.querySelector('meta[property="'+prop+'"]');
                if (el && content) el.content=content;
            }
            localizeNodes(document,en);
        };
        let seen=root.lang;
        new MutationObserver(()=>{
            if (seen!==root.lang) { seen=root.lang; update(); }
        }).observe(root,{attributes:true,attributeFilter:['lang']});
        // Results and recovery actions are added after the data requests finish.
        const observer=new MutationObserver(changes=>{
            for (const change of changes) for (const child of change.addedNodes)
                if (child.nodeType===1) localizeNodes(child,root.lang==='en');
        });
        for (const panel of document.querySelectorAll('#results, #featuredStockList, #feRanges'))
            observer.observe(panel,{subtree:true,childList:true});
        update();
    });
})();

// First-touch attribution is scoped to this tab. Only fixed categories can be
// attached to a visitor's existing contact form, after explicit opt-in.
(() => {
    if (navigator.globalPrivacyControl || navigator.doNotTrack==='1') return;
    const channels = {
        'chatgpt.com':'ChatGPT','chat.openai.com':'ChatGPT','perplexity.ai':'Perplexity',
        'gemini.google.com':'Gemini','claude.ai':'Claude','copilot.microsoft.com':'Copilot',
        'google.com':'Google','google.co.kr':'Google','naver.com':'Naver','bing.com':'Bing',
        'daum.net':'Daum','duckduckgo.com':'DuckDuckGo'
    };
    const path=location.pathname.replace(/^\/en\//,'/');
    const bucket=path.startsWith('/parts/')?'parts':path.startsWith('/compare/')?'comparison':
        path.startsWith('/applications/')?'applications':path.startsWith('/products/')?'products':
        path.startsWith('/product-search')?'search':'home';
    const key='ceranix-entry';
    const groups=['parts','comparison','applications','products','search','home'];
    let ref='', source='', landing=bucket;
    try { if(document.referrer) ref=new URL(document.referrer).hostname; } catch {}
    const utm=(new URLSearchParams(location.search).get('utm_source')||'').toLowerCase();
    for (const [host,name] of Object.entries(channels)) {
        if (host===utm || name.toLowerCase()===utm) { source=name; break; }
        if (!source && (ref===host || ref.endsWith('.'+host))) source=name;
    }
    try {
        if (source) sessionStorage.setItem(key,source+'|'+bucket);
        else if (!ref || ref===location.hostname) {
            const [prev,entry]=(sessionStorage.getItem(key)||'').split('|');
            if (Object.values(channels).includes(prev) && groups.includes(entry)) {source=prev;landing=entry;}
        } else sessionStorage.removeItem(key);
    } catch {}
    if (!source) return;
    document.addEventListener('DOMContentLoaded',()=>{
        const form=document.getElementById('contactForm'), box=document.getElementById('share-channel');
        if (!form || !box) return;
        document.getElementById('channel-choice').hidden=false;
        form.addEventListener('formdata',e=>{
            if (!box.checked) return;
            e.formData.set('discovery_channel',source);
            e.formData.set('landing_group',landing);
        });
    });
})();
