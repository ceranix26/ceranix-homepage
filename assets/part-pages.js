(() => {
    const root = document.documentElement;
    const buttons = document.querySelectorAll('[data-set-lang]');
    function setLanguage(lang) {
        root.lang = lang;
        for (const b of buttons) {
            b.classList.toggle('active', b.dataset.setLang === lang);
            b.setAttribute('aria-pressed', String(b.dataset.setLang === lang));
        }
    }
    setLanguage(window.ceranixLanguage?.read() || root.lang);
    for (const b of buttons) {
        b.addEventListener('click', () => {
            const lang = b.dataset.setLang;
            window.ceranixLanguage?.write(lang);
            setLanguage(lang);
        });
    }

    function label(ko, en) {
        const node = document.createDocumentFragment();
        for (const [lang, text] of Object.entries({ko, en})) {
            const span = document.createElement('span');
            span.dataset.lang = lang;
            span.textContent = text;
            node.append(span);
        }
        return node;
    }

    const copy = document.querySelector('.copy-code');
    if (copy) {
        const code = document.getElementById('part-code');
        const notice = document.querySelector('.copy-notice');
        copy.hidden = false;
        copy.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(code.textContent);
                notice.replaceChildren(label('품번을 복사했습니다.', 'Part number copied.'));
            } catch {
                const range = document.createRange();
                range.selectNodeContents(code);
                const selection = window.getSelection();
                selection.removeAllRanges();
                selection.addRange(range);
                notice.replaceChildren(label('선택한 품번을 복사해 주세요.', 'Copy the selected part number.'));
            }
        });
    }

    async function refreshStock() {
        const response = await fetch('/data/inventory-status.json', {cache:'no-cache'});
        if (!response.ok) return;
        const data = await response.json();
        if (data?.company !== 'ceranix' || !/^\d{8}$/.test(data.baseDate) ||
            !data.items || typeof data.items !== 'object' || Array.isArray(data.items)) return;
        const date = String(data.baseDate).replace(/^(\d{4})(\d\d)(\d\d)$/, '$1-$2-$3');
        if (new Date(date).toISOString().slice(0, 10) !== date) return;
        for (const el of document.querySelectorAll('[data-stock]')) {
            const item = data.items[el.dataset.stock];
            const value = typeof item === 'string' ? item :
                data.source === 'ECOUNT' && item?.status === 'in-stock' ? item.stockLevel : null;
            if (value === '소량') el.replaceChildren(label('소량', 'Limited'));
            else if (value === 'A') el.replaceChildren(label('A등급', 'Grade A'));
            else if (typeof value === 'string' && /^(?:\d{1,3}(?:,\d{3})*)\+$/.test(value)) {
                el.replaceChildren(label(value.replace('+', '개 이상'), value+' pcs'));
            }
        }
        for (const el of document.querySelectorAll('[data-stock-date]')) {
            const time = document.createElement('time');
            time.dateTime = time.textContent = date;
            el.replaceChildren(label('재고 기준일 ', 'Stock as of '), time);
        }
    }
    // Unavailable or unlisted stock must remain an inquiry, never an asserted zero.
    refreshStock().catch(() => {});
})();
