(() => {
    const section = document.getElementById('featuredStock');
    const list = document.getElementById('featuredStockList');
    const date = document.getElementById('featuredStockDate');
    const result = document.getElementById('featuredStockResult');
    const stockLevels = new Set(['소량', '100+', '500+', '1,000+']);
    let selectedButton;

    function stockLevelLabel(level) {
        const label = document.createElement('small');
        if (level === '소량') {
            for (const [language, text] of [['ko', '소량'], ['en', 'Limited']]) {
                const span = document.createElement('span');
                span.dataset.lang = language;
                span.textContent = text;
                label.append(span);
            }
        } else {
            label.textContent = level;
        }
        return label;
    }

    function stockCard(part, level) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'featured-stock-card';
        button.setAttribute('aria-pressed', 'false');
        button.append(part, stockLevelLabel(level));
        button.addEventListener('click', () => {
            selectedButton?.setAttribute('aria-pressed', 'false');
            button.setAttribute('aria-pressed', 'true');
            selectedButton = button;

            const label = stockLevelLabel(level);
            const summary = document.createElement('strong');
            summary.append(part, ' · ', ...label.childNodes);
            result.replaceChildren(summary);
        });
        return button;
    }

    async function loadFeaturedStock() {
        const response = await fetch('./data/inventory-status.json', { cache: 'no-cache' });
        if (!response.ok) return;

        const snapshot = await response.json();
        if (snapshot?.company !== 'ceranix' || snapshot.source !== 'ECOUNT' ||
            typeof snapshot.baseDate !== 'string' || !/^\d{8}$/.test(snapshot.baseDate) ||
            !snapshot.items || typeof snapshot.items !== 'object' || Array.isArray(snapshot.items) ||
            Object.keys(snapshot.items).length !== snapshot.totalPartNumbers) return;

        const items = Object.entries(snapshot.items)
            .filter(([part, item]) => /^[A-Z0-9][A-Z0-9._/+\-]*$/i.test(part) &&
                item?.status === 'in-stock' && stockLevels.has(item.stockLevel))
            .sort(([left], [right]) => left.localeCompare(right))
            .slice(0, 6);
        if (!items.length) return;

        date.dateTime = snapshot.baseDate.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
        date.textContent = date.dateTime;
        list.replaceChildren(...items.map(([part, item]) => stockCard(part, item.stockLevel)));
        section.hidden = false;
    }

    loadFeaturedStock().catch(() => {
        section.hidden = true;
    });
})();
