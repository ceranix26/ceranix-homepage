// Keep the Hub export read-only. Unlisted parts do not mean sold out.
// The Hub publisher checks this single-line Set before updating inventory.
const stockLevels = new Set(['30,000+', '20,000+', '10,000+', '1,000+', '500+', '100+', '소량', 'A']);
const stockPriority = new Map([...stockLevels].map((level, index) => [level, index]));
stockPriority.set('A', stockPriority.get('30,000+')); // Legacy top grade.
async function loadStock() {
    const response = await fetch('./data/inventory-status.json', {cache:'no-cache'});
    if (!response.ok) throw new Error('Stock HTTP '+response.status);
    const data = await response.json();
    if (data?.company !== 'ceranix' || !/^\d{8}$/.test(data.baseDate) || !data.items ||
        typeof data.items !== 'object' || Array.isArray(data.items)) throw new Error('Invalid stock file');
    const date = String(data.baseDate).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
    if (new Date(date).toISOString().slice(0,10) !== date) throw new Error('Invalid stock date');
    const items = Object.entries(data.items).map(([part,value]) => [part,typeof value === 'string' ? value :
        data.source === 'ECOUNT' && value?.status === 'in-stock' ? value.stockLevel : null])
        .filter(([part,level]) => /^[A-Z0-9][A-Z0-9._/+\-]*$/i.test(part) && stockLevels.has(level))
        .sort(([a,x],[b,y]) => stockPriority.get(x)-stockPriority.get(y) || a.localeCompare(b));
    return {date,items,levels:new Map(items)};
}
function stockText(level) {
    if (level === 'A') return tx('A등급','Grade A');
    if (level === '소량') return tx('소량','Limited');
    return tx(level.replace('+','개 이상'),level+' pcs');
}
function showHighlights() {
    const box = $('featuredStock');
    box.hidden = !stock?.items.length || mode !== 'spec' || !!$('results').childElementCount || !!$('feRanges').childElementCount;
    if (box.hidden) return;
    $('featuredStockDate').dateTime = stock.date;
    $('featuredStockDate').textContent = stock.date;
    $('featuredStockList').innerHTML = stock.items.slice(0,6).map(([part,level]) =>
        '<div class="featured-stock-item"><button type="button" class="featured-stock-card" data-stock="'+escapeHtml(part)+'">'+
        escapeHtml(part)+'<small>'+stockText(level)+'</small></button>'+inquiryLinks(part)+'</div>').join('');
}
