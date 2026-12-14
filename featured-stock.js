(() => {
    const section = document.getElementById('featuredStock');
    const list = document.getElementById('featuredStockList');
    const date = document.getElementById('featuredStockDate');
    const stockTab = document.querySelector('[data-pane="stock"]');
    const form = document.getElementById('stockSearchForm');
    const input = document.getElementById('stockPartNumber');
    const status = document.getElementById('stockSearchStatus');
    const results = document.getElementById('stockSearchResults');
    const stockLevels = new Set(['30,000+', '20,000+', '10,000+', '소량', 'A', '100+', '500+', '1,000+']);
    const stockPriority = new Map([['30,000+', 6], ['A', 6], ['20,000+', 5], ['10,000+', 4], ['1,000+', 3], ['500+', 2], ['100+', 1]]);
    let request = 0;

    function stockLevelLabel(level) {
        const label = document.createElement('small');
        if (level === 'A') {
            label.append(...translated('A등급', 'Grade A'));
        } else if (level === '소량') {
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
        const card = document.createElement('div');
        card.className = 'featured-stock-item';
        card.append(button);
        card.insertAdjacentHTML('beforeend', inquiryLinks(part));
        return card;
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
            .sort(([left, leftLevel], [right, rightLevel]) =>
                (stockPriority.get(rightLevel) ?? 0) - (stockPriority.get(leftLevel) ?? 0) || left.localeCompare(right));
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

    const summaryFields = ['Package', 'Capacitance', 'Voltage', 'Dielectric', 'Tolerance'];
    let supplementarySpecs;

    async function findSpecifications(parts) {
        await catalogReady;
        const keys = new Set(parts.map(normalizePart));
        const series = [...new Set(manifest.map(file => file.Series))]
            .sort((left, right) => right.length - left.length);
        const seriesForPart = parts.map(part =>
            series.find(name => normalizePart(part).startsWith(normalizePart(name))));
        const files = manifest.filter(file =>
            seriesForPart.includes(undefined) || seriesForPart.includes(file.Series));
        const specifications = new Map();
        const loaded = await Promise.allSettled(files.map(file => loadProductFile(file.File)));
        for (const file of loaded) {
            if (file.status !== 'fulfilled') continue;
            for (const row of file.value) {
                const key = normalizePart(row.PartNumber);
                if (keys.has(key) && VISIBLE_STATUSES.has(row.Status) && !specifications.has(key)) {
                    specifications.set(key, row);
                }
            }
        }
        if (parts.some(part => !specifications.has(normalizePart(part)))) {
            supplementarySpecs ??= fetch('./data/datasheet-specifications.json')
                .then(response => response.ok ? response.json() : null)
                .catch(() => null);
            const supplement = await supplementarySpecs;
            for (const part of parts) {
                const key = normalizePart(part);
                if (!specifications.has(key) && supplement?.items?.[part]) {
                    specifications.set(key, supplement.items[part]);
                }
            }
        }
        return specifications;
    }

    function renderMatches(matches) {
        const wrapper = document.createElement('div');
        wrapper.className = 'table-wrap';
        const table = document.createElement('table');
        const header = table.createTHead().insertRow();
        for (const [ko, en] of [['품번', 'Part number'], ['주요 사양', 'Key specs'], ['재고 등급', 'Stock level']]) {
            const cell = document.createElement('th');
            cell.scope = 'col';
            cell.append(...translated(ko, en));
            header.append(cell);
        }
        const body = table.createTBody();
        const specCells = [];
        for (const [part, level] of matches) {
            const row = body.insertRow();
            const partCell = row.insertCell();
            partCell.textContent = part;
            partCell.className = 'stock-part-cell';
            partCell.insertAdjacentHTML('beforeend', inquiryLinks(part));
            const specCell = row.insertCell();
            specCell.className = 'stock-spec-cell';
            specCell.textContent = '—';
            specCells.push([part, specCell]);
            const grade = row.insertCell();
            grade.className = 'stock-grade-cell';
            grade.append(...stockLevelLabel(level).childNodes);
        }
        wrapper.append(table);
        results.replaceChildren(wrapper);
        return specCells;
    }

    async function search(part, exact = false) {
        form.dataset.appliedPart = part;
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
            const retry = document.createElement('a');
            retry.href = '?mode=stock&part=' + encodeURIComponent(part);
            retry.append(...translated('다시 조회', 'Retry'));
            results.append(retry);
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
            const link = document.createElement('a');
            link.href = '?part=' + encodeURIComponent(part);
            link.append(...translated('같은 품번으로 사양 확인', 'Check specifications for this part'));
            results.append(link);
            results.insertAdjacentHTML('beforeend', inquiryLinks(part));
            return;
        }

        const visible = matches.slice(0, 50);
        status.replaceChildren(...translated(
            `재고 ${matches.length}건 중 ${visible.length}건 표시 (기준일 ${baseDate})`,
            `Showing ${visible.length} of ${matches.length} in-stock matches (As of ${baseDate})`
        ));
        const specCells = renderMatches(visible);
        const specs = await findSpecifications(visible.map(([number]) => number)).catch(() => new Map());
        if (searchId !== request) return;
        for (const [number, cell] of specCells) {
            const spec = specs.get(normalizePart(number));
            const values = summaryFields.map(field => spec?.[field]).filter(Boolean);
            if (values.length) cell.textContent = values.join(' · ');
        }
    }

    form.addEventListener('submit', event => {
        event.preventDefault();
        search(input.value);
    });
})();
