/* Storage may be disabled. A missing preference must never stop search or inquiry setup. */
window.ceranixLanguage = {
    read() {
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
        const path = location.pathname;
        const key = path.startsWith('/products/') ? '#products' :
            path.startsWith('/applications/') ? '#applications' :
            path.startsWith('/product-search') ? 'product-search' : location.hash;
        for (const a of nav.querySelectorAll('.nav-links a')) {
            const current = key && (key === a.hash || (key === 'product-search' && a.pathname.includes('product-search')));
            a.classList.toggle('active', Boolean(current));
            if (current) a.setAttribute('aria-current', key === 'product-search' ? 'page' : 'location');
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
