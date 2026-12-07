(() => {
    const section = document.getElementById('featuredStock');
    const list = document.getElementById('featuredStockList');
    const date = document.getElementById('featuredStockDate');
    const stockTab = document.querySelector('[data-pane="stock"]');
    const form = document.getElementById('stockSearchForm');
    const input = document.getElementById('stockPartNumber');
    const status = document.getElementById('stockSearchStatus');
    const results = document.getElementById('stockSearchResults');
    const stockLevels = new Set(['소량', '100+', '500+', '1,000+']);
    let request = 0;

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
        button.append(part, stockLevelLabel(level));
        button.addEventListener('click', () => {
            stockTab.click();
            input.value = part;
            input.focus();
            search(part, true);
        });
        return button;
    }

    async function loadStock() {
        const response = await fetch('./data/inventory-status.json', { cache: 'no-cache' });
        if (!response.ok) return null;
        const snapshot = await response.json();
        if (snapshot?.company !== 'ceranix' || typeof snapshot.baseDate !== 'string' ||
            !/^\d{8}$/.test(snapshot.baseDate) || !snapshot.items ||
            typeof snapshot.items !== 'object' || Array.isArray(snapshot.items)) return null;

        const baseDate = snapshot.baseDate.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
        const parsed = new Date(baseDate);
        if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== baseDate) return null;
        const items = Object.entries(snapshot.items)
            .map(([part, value]) => [part, typeof value === 'string' ? value :
                snapshot.source === 'ECOUNT' && value?.status === 'in-stock' ? value.stockLevel : null])
            .filter(([part, level]) => /^[A-Z0-9][A-Z0-9._/+\-]*$/i.test(part) && stockLevels.has(level))
            .sort(([left], [right]) => left.localeCompare(right));
        return { baseDate, items };
    }

    const snapshotReady = loadStock().catch(() => null);
    snapshotReady.then(snapshot => {
        if (!snapshot?.items.length) return;
        date.dateTime = snapshot.baseDate;
        date.textContent = snapshot.baseDate;
        list.replaceChildren(...snapshot.items.slice(0, 6).map(([part, level]) => stockCard(part, level)));
        section.hidden = false;
    });

    function translated(ko, en) {
        return [['ko', ko], ['en', en]].map(([language, text]) => {
            const span = document.createElement('span');
            span.dataset.lang = language;
            span.textContent = text;
            return span;
        });
    }

    function renderMatches(matches) {
        const wrapper = document.createElement('div');
        wrapper.className = 'table-wrap';
        const table = document.createElement('table');
        const header = table.createTHead().insertRow();
        for (const [ko, en] of [['품번', 'Part number'], ['재고 등급', 'Stock level']]) {
            const cell = document.createElement('th');
            cell.scope = 'col';
            cell.append(...translated(ko, en));
            header.append(cell);
        }
        const body = table.createTBody();
        for (const [part, level] of matches) {
            const row = body.insertRow();
            row.insertCell().textContent = part;
            row.insertCell().append(...stockLevelLabel(level).childNodes);
        }
        wrapper.append(table);
        results.replaceChildren(wrapper);
    }

    async function search(part, exact = false) {
        const searchId = ++request;
        const query = normalizePart(part);
        results.replaceChildren();
        if (!query) {
            status.replaceChildren(...translated('품번을 입력해 주세요.', 'Enter a part number.'));
            return;
        }

        status.replaceChildren(...translated('재고를 불러오는 중입니다.', 'Loading stock information.'));
        const snapshot = await snapshotReady;
        if (searchId !== request) return;
        if (!snapshot) {
            status.replaceChildren(...translated('재고 정보를 불러올 수 없습니다.', 'Stock information is unavailable.'));
            return;
        }

        const { baseDate, items } = snapshot;
        const matches = items.filter(([number]) => exact ? number === part : normalizePart(number).includes(query))
            .sort(([left], [right]) => Number(normalizePart(right) === query) - Number(normalizePart(left) === query));
        if (!matches.length) {
            status.replaceChildren(...translated(
                `일치하는 공개 재고가 없습니다. (기준일 ${baseDate})`,
                `No matching published stock. (As of ${baseDate})`
            ));
            return;
        }

        const visible = matches.slice(0, 50);
        status.replaceChildren(...translated(
            `재고 ${matches.length}건 중 ${visible.length}건 표시 (기준일 ${baseDate})`,
            `Showing ${visible.length} of ${matches.length} in-stock matches (As of ${baseDate})`
        ));
        renderMatches(visible);
    }

    form.addEventListener('submit', event => {
        event.preventDefault();
        search(input.value);
    });
})();
