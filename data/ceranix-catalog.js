'use strict';
const MANIFEST_FILE = './data/product-manifest.csv';
// Use the existing Samsung key in saved searches, public links and inquiries.
function crossMaker(value = '') {
    return /^(?:Samsung(?:[ -]*Electro[ -]*Mechanics)?|삼성\s*전기|삼성|SEMCO)$/i.test(value.trim()) ? 'Samsung' : value;
}
function makerLabel(value) {
    return crossMaker(value)==='Samsung' ? tx('삼성전기 (Samsung)','Samsung Electro-Mechanics') : value;
}
async function crossIndex() {
    const res = await fetch('./data/cross-v2/index.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('Cross Reference index');
    const index = await res.json();
    if (!Array.isArray(index) || !index.length) throw new Error('Empty index');
    return index.map(entry=>({...entry,CompetitorManufacturer:crossMaker(entry.CompetitorManufacturer)}));
}
async function crossChunks(index, manufacturer, query) {
    const files = index.filter(entry =>
        (!manufacturer || entry.CompetitorManufacturer === manufacturer) &&
        (!query || entry.parts.some(part => normalizePart(part).includes(query))));
    const rows = await Promise.all(files.map(async entry => {
        if (!/^[a-f0-9]{64}\.json$/.test(entry.file)) throw new Error('Invalid file');
        const res = await fetch('./data/cross-v2/' + entry.file);
        if (!res.ok) throw new Error('Missing Cross Reference data');
        const bytes = await res.arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        if (Array.from(digest, x => x.toString(16).padStart(2, '0')).join('') + '.json' !== entry.file)
            throw new Error('Cross Reference data mismatch');
        return JSON.parse(new TextDecoder().decode(bytes)).flatMap(([part, candidates, spec]) =>
            candidates.map(PDCCandidate => ({CompetitorManufacturer:entry.CompetitorManufacturer,
                CompetitorPartNumber:part, PDCCandidate, spec, Status:'Published'})));
    }));
    return rows.flat();
}

function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
}

function normalizePart(value) {
    return String(value || '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
}

function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;

    text = text.replace(/^\uFEFF/, '');

    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];

        if (quoted) {
            if (character === '"' && text[index + 1] === '"') {
                field += '"';
                index += 1;
            } else if (character === '"') {
                quoted = false;
            } else {
                field += character;
            }
        } else if (character === '"') {
            quoted = true;
        } else if (character === ',') {
            row.push(field);
            field = '';
        } else if (character === '\n') {
            row.push(field.replace(/\r$/, ''));
            rows.push(row);
            row = [];
            field = '';
        } else {
            field += character;
        }
    }

    if (field || row.length) {
        row.push(field.replace(/\r$/, ''));
        rows.push(row);
    }

    const headers = rows.shift() || [];

    return rows
        .filter(record => record.some(value => value !== ''))
        .map(record => Object.fromEntries(
            headers.map((header, index) => [header, record[index] ?? ''])
        ));
}

async function fetchCSV(path) {
    const response = await fetch(path, { cache: 'no-cache' });

    if (!response.ok) {
        throw new Error(`${path}: HTTP ${response.status}`);
    }

    return parseCSV(await response.text());
}

function uniqueSorted(values) {
    return [...new Set(values.filter(Boolean))].sort(window.ceranixCompare);
}

function normalizePackage(value) {
    return /^\d{3}$/.test(value) ? value.padStart(4, '0') : value;
}

async function loadProductFile(fileName) {
    if (!fileCache.has(fileName)) {
        fileCache.set(fileName, fetchCSV(`./data/${fileName}`).then(rows => rows.map(row => {
            const primary = row.PrimarySpec || '';
            const dielectric = primary.match(/\b(?:C0G|NP0|NPO|[XYZ]\d[A-Z])\b/i)?.[0]?.toUpperCase();
            const tolerance = primary.match(/(?:-\d+(?:\.\d+)?%?\s*(?:\/|~)\s*\+\d+(?:\.\d+)?%|±\s*\d+(?:\.\d+)?\s*(?:%|pF|nF|µF|nH|µH))/i)?.[0];
            return {...row, Package: normalizePackage(row.Package),
                Inductance: (row.Inductance || '').replace(/\buH\b/g, 'µH'),
                Dielectric: row.Dielectric || (dielectric === 'NP0' || dielectric === 'NPO' ? 'C0G' : dielectric || ''),
                Tolerance: row.Tolerance || tolerance || ''};
        })).catch(error => {
            fileCache.delete(fileName);
            throw error;
        }));
    }
    return fileCache.get(fileName);
}

function feSearchPattern(raw) {
    return raw.toUpperCase().replace(/[^A-Z0-9*]/g, '');
}

function matchesFeRange(row, query) {
    if (!query) return true;
    if (!query.startsWith('FE')) return false;
    if (query.length > 16 || ![...query.slice(0,13)].every((c,i) =>
        c === '*' || row.Pattern[i] === c || (row.Pattern[i] === '*' && 'ABCDFGHIJKLMNPQZX'.includes(c)))) return false;
    return (!query[13] || query[13] === '*' || row.Codes.includes(query[13])) &&
        (!query[14] || 'LMP*'.includes(query[14])) && (!query[15] || 'M*'.includes(query[15]));
}

function renderFeRanges(rows, expanded) {
    const box = $('feRanges');
    box.replaceChildren();
    if (!rows.length) return;
    const columns = [
        ['Pattern','품번 패턴','Pattern'], ['Package','크기','Size'], ['Dielectric','유전체','Dielectric'],
        ['Voltage','정격전압','Voltage'], ['Capacitance','최대 용량','Max. capacitance'],
        ['Tolerance','허용오차','Tolerance'], ['Thickness','두께 후보','Thickness options']
    ];
    box.innerHTML = `<details class="fe-panel" ${expanded ? 'open' : ''}>
        <summary><span data-lang="ko">FE 두께 후보 · 최대 용량 기준 ${rows.length}개 규격</span>
        <span data-lang="en">FE thickness options · ${rows.length} capacitance limits</span></summary>
        <p class="cross-help"><span data-lang="ko">크기와 적층 수에 따른 후보입니다. *는 미지정 코드이며, 주문 전 실제 품번과 두께를 확인해 주세요.</span>
        <span data-lang="en">Options by size and chip count. * marks an unspecified code. Confirm the part number and thickness before ordering.</span></p>
        <p class="cross-help"><span data-lang="ko">13인치 릴(L) · 두께 공차 ±0.35 mm · PDC FE-000-001-16, 5·9·10쪽</span>
        <span data-lang="en">13-inch reel (L) · Thickness ±0.35 mm · PDC FE-000-001-16, pp. 5, 9–10</span></p>
        <div class="table-wrap"><table class="catalog-table"><thead><tr>${columns.map(([,ko,en]) =>
            `<th scope="col"><span data-lang="ko">${ko}</span><span data-lang="en">${en}</span></th>`).join('')}</tr></thead>
        <tbody></tbody></table></div><button class="page-btn" type="button"><span data-lang="ko">더 보기</span><span data-lang="en">Show more</span></button>
    </details>`;
    const more = box.querySelector('button');
    let index = 0;
    function appendRows() {
        const batch = rows.slice(index, index + 12);
        box.querySelector('tbody').insertAdjacentHTML('beforeend', batch.map(row => `<tr>${columns.map(([key,ko,en]) => {
            const value = key === 'Pattern' ? [...row.Codes].map(c => escapeHtml(row.Pattern + c + '**')).join('<br>') : escapeHtml(row[key] || '—');
            return `<td data-label="${ko}" data-label-en="${en}">${value}</td>`;
        }).join('')}</tr>`).join(''));
        index += batch.length;
        more.hidden = index >= rows.length;
    }
    more.onclick = appendRows;
    appendRows();
}


const root = document.documentElement;
const tx = (ko, en) => root.lang === 'en' ? en : ko;
const esc = escapeHtml;
const $ = id => document.getElementById(id);
const fileCache = new Map();
const FIELDS = {
    category:'Category', subcategory:'SubCategory', series:'Series', package:'Package',
    capacitance:'Capacitance', voltage:'Voltage', dielectric:'Dielectric',
    resistance:'Resistance', inductance:'Inductance', tolerance:'Tolerance'
};
const FILTER_IDS = Object.keys(FIELDS);
const PAGE_SIZE = 25;
const terms = {
    'Impedance-coded ferrite component':'임피던스 코드 표기 제품', 'Tolerance code W':'허용 오차 코드 W',
    'Chip Resistor':'칩 저항', 'MLCC':'MLCC', 'Chip Resistors':'칩 저항', Inductors:'인덕터', 'Current Sense Resistors':'전류 감지 저항',
    'General Purpose':'범용', 'High Power':'고전력', 'Safety X2':'안전 규격 X2', 'Safety X1/Y2':'안전 규격 X1/Y2',
    'Safety':'안전 규격', 'High Voltage':'고전압', 'Medium Voltage':'중전압', 'High Capacitance':'고용량',
    'Anti-Bend General Purpose':'휨 대응 범용', 'Automotive General':'자동차용 범용', 'Stacked Capacitors':'적층형',
    'Anti-Arcing High Voltage':'방전 방지 고전압', 'Power Inductor':'파워 인덕터', 'Ferrite Bead':'페라이트 비드',
    'RF / Chip Inductor':'RF / 칩 인덕터', 'Current Sense':'전류 감지', 'Anti-Surge':'서지 대응',
    'Automotive':'자동차용', 'Precision / Low TCR':'정밀 / 저온도계수', 'Wide Terminal':'광폭 단자',
    'Air Wound Coil':'공심 코일', 'Common Mode Choke':'공통 모드 초크', 'Wire-Wound RF':'권선형 RF',
    'Molding Power Choke':'몰딩 파워 초크', 'varistor':'바리스터', 'varistors':'바리스터',
    'ntc-thermistors':'NTC 서미스터', 'ceramic-powders':'세라믹 분말'
};
const label = value => root.lang === 'ko' && Object.hasOwn(terms,value) ? terms[value] : value;
const slug = value => String(value).trim().toLowerCase().replace(/[\s_-]+/g,'-');
const mobile = matchMedia('(max-width:760px)');
const modes = ['spec','stock','cross'];
const inputs = {spec:'partNumber',stock:'stockPartNumber',cross:'competitorPart'};
const params = new URLSearchParams(location.search);
const param = name => (params.get(name)||'').trim().slice(0,100);
const saved = history.state?.ceranixSearch;
// Keep the original comparison independent of edits in the other tabs.
const source = saved?.source ?? {part:param('part'),manufacturer:param('manufacturer'),competitorPart:param('competitorPart')};
let mode = saved?.mode || (modes.includes(param('mode')) ? param('mode') : param('competitorPart') && !param('part') ? 'cross' : 'spec');
let queries = saved?.queries || {spec:mode==='cross' ? '' : param('part'), stock:mode==='stock'?param('part'):'', cross:param('competitorPart') || (mode==='cross' ? param('part') : '')};
let pages = saved?.pages || {spec:1,stock:1,cross:1};
if (!saved && /^[1-9][0-9]{0,4}$/.test(param('page'))) pages[mode] = Number(param('page'));
let filters = saved?.filters || Object.fromEntries(FILTER_IDS.map(id => [id,param(id)]));
let maker = crossMaker(saved?.maker ?? param('manufacturer'));
let unsupported = saved?.unsupported || '';
let pending = saved?.pending || {spec:false,stock:false,cross:false};
let compared = saved?.compared ?? Boolean(mode==='spec' && param('part') && maker && queries.cross);
let browseAll = saved?.browseAll ?? (params.has('part') && !param('part') && mode==='spec');
let ready = false;
let version = 0;
let catalog = [], facets = [], ranges = [], refs = [], stock, byPart, partial = false;
const statusEl = $('status');
const resultsEl = $('results');
// A copied URL represents only the active results. Back also restores the other tabs.
function resultAddress() {
    const url = new URL(location.href);
    const out = url.searchParams;
    for (const key of ['mode','part','manufacturer','competitorPart','page','all',...FILTER_IDS]) out.delete(key);
    if (mode!=='spec') out.set('mode',mode);
    if (mode==='cross') {
        if (maker) out.set('manufacturer',maker);
        if (queries.cross) out.set('competitorPart',queries.cross);
        if (!maker && !queries.cross && allCross) out.set('all','1');
    } else if (queries[mode] || (mode==='spec' && browseAll)) out.set('part',queries[mode]);
    if (mode==='spec') {
        for (const id of FILTER_IDS) {
            const value=unsupported ? param(id) : filters[id];
            if (value) out.set(id,value);
        }
        if (compared && queries.spec) {
            out.set('manufacturer',source.manufacturer);
            out.set('competitorPart',source.competitorPart);
        }
    }
    if (pages[mode]>1) out.set('page',String(pages[mode]));
    return url.href;
}
function remember() {
    if (!ready) return;
    try {
        history.replaceState({...history.state,ceranixSearch:{source,mode,queries,pages,filters,maker,pending,unsupported,compared,allCross,browseAll,
            open:$('catalogFilters').open,mobile:mobile.matches,featured:$('featuredStock').open,scroll:scrollY}},'',pending[mode] ? location.href : resultAddress());
    } catch {}
}
function options(id, values, selected, all = tx('전체','All')) {
    const select = $(id);
    const list = uniqueSorted(values);
    select.replaceChildren(new Option(all,'') , ...list.map(v=>new Option(id==='manufacturer' ? makerLabel(v) : label(v),v)));
    if (list.includes(selected)) select.value = selected;
    return select.value;
}
function matchesFilter(row,id,value) {
    if (!value) return true;
    if (id==='subcategory' && value==='Safety') return /^Safety X/.test(row.SubCategory);
    return row[FIELDS[id]]===value;
}
function refreshFilters() {
    // Build each list from currently available published rows, never Draft-only families.
    let subset = facets;
    for (const id of FILTER_IDS) {
        const values = new Set(subset.map(row=>row[FIELDS[id]]).filter(Boolean));
        if (id==='subcategory' && [...values].some(x=>/^Safety X/.test(x))) values.add('Safety');
        filters[id] = options(id,[...values],filters[id]);
        $(id).closest('.field').hidden = !values.size;
        if (filters[id] && ['category','subcategory','series','package'].includes(id))
            subset = subset.filter(row=>matchesFilter(row,id,filters[id]));
    }
    $('appliedFilters').innerHTML = FILTER_IDS.filter(id=>filters[id]).map(id=>
        '<button type="button" class="filter-tag" data-remove="'+id+'" aria-label="'+
        esc(label(filters[id])+tx(' 필터 해제',' remove filter'))+'">'+esc(label(filters[id]))+' ×</button>').join('');
    maker = options('manufacturer',refs.map(x=>x.CompetitorManufacturer),maker);
    updateCrossPlaceholder();
}
function updateCrossPlaceholder() {
    $('competitorPart').placeholder=refs.find(x=>x.CompetitorManufacturer===maker)?.parts[0] || 'CL10B103KB8NNNC';
}
// Permit a pasted manufacturer and part number without treating the brand as part of the code.
function parseCrossInput() {
    const match=queries.cross.match(/^(Samsung(?:[ -]*Electro[ -]*Mechanics)?|삼성\s*전기|삼성|SEMCO)(?:[\s,·:]+(.*)|$)/i);
    if (!match || !refs.some(x=>x.CompetitorManufacturer==='Samsung')) return;
    maker='Samsung';
    queries.cross=(match[2]||'').trim();
    $('competitorPart').value=queries.cross;
    $('manufacturer').value=maker;
    updateCrossPlaceholder();
}
function mapLocation() {
    const requested = {...filters};
    for (const id of FILTER_IDS) {
        if (!requested[id]) continue;
        const known = facets.find(row=>row[FIELDS[id]] && slug(row[FIELDS[id]])===slug(requested[id]));
        if (known) filters[id] = known[FIELDS[id]];
    }
    if (filters.category==='MLCC' && slug(filters.subcategory)==='automotive') filters.subcategory='Automotive General';
    if (filters.category==='MLCC' && slug(filters.subcategory)==='safety') filters.subcategory='Safety';
    if (filters.category==='Inductors' && !filters.series) {
        if (filters.subcategory==='Molding Power Choke') Object.assign(filters,{subcategory:'Power Inductor',series:'MCS'});
        if (filters.subcategory==='Wire-Wound RF') Object.assign(filters,{subcategory:'RF / Chip Inductor',series:'CP'});
    }
    const original={...filters};
    refreshFilters();
    if (FILTER_IDS.some(id=>original[id] && !filters[id])) {
        unsupported = [original.category,requested.subcategory,requested.series].filter(Boolean).join(' · ');
        if (!unsupported) unsupported = Object.values(requested).filter(Boolean).join(' · ');
    }
}
function changeFilter(id) {
    filters[id]=$(id).value;
    if (['category','subcategory','series','package'].includes(id))
        for (const other of FILTER_IDS.slice(FILTER_IDS.indexOf(id)+1)) filters[other]='';
    unsupported='';
    pending.spec=false;
    pages.spec=1;
    refreshFilters();
    render();
}
function resetSpec() {
    filters={}; browseAll=false; queries.spec=''; compared=false; unsupported=''; $('partNumber').value='';
    pages.spec=1; pending.spec=false; refreshFilters(); render(); $('partNumber').focus();
}
function partDocument(row) {
    if (row.DatasheetURL) return row.DatasheetURL;
    const {Series:s,Category:c,PartNumber:p} = row;
    const base = '/docu/datasheet/';
    if (c==='MLCC') {
        const name = s==='MT' ? 'MTseries' : ['FK','FH'].includes(s) ? 'FKFH_Series' :
            ['FN','FP','FE','FJ','FM','FS','FV'].includes(s) ? s+'_Series' : '';
        if (name) return base+'MLCC/'+name+'.pdf';
    }
    const chip={FCF:'lf',FPF:'PDC_Speciality',FPS:'PDC_Speciality',FBF:'cs',FMF:'cs'};
    if (c==='Chip Resistors' && Object.hasOwn(chip,s)) return base+'Chip-R/'+chip[s]+'/'+s+'.pdf';
    if (c!=='Inductors') return '';
    const ind=base+'ind/';
    if (/^0402CP-/.test(p)) return ind+'Wire-Wound Ceramic Chip Inductor/0402CP.pdf';
    if (/^CS(?:M0645D|M0315D|ME0418D|ME0412D|MW0520D)-/.test(p)) return ind+'Shielded Power Inductor/csm/'+p.split('-')[0]+'.pdf';
    if (/^CSN(?:054D|084F)-/.test(p)) return ind+'Unshielded Power Inductor/'+p.split('-')[0]+'-XXXX-LRH.pdf';
    if (/^CSS127P-/.test(p)) return ind+'Shielded Power Inductor/css/'+p.split('-')[0]+'-XXXX-LRH.pdf';
    if (/^MCS0530-...MN2$/.test(p)) return ind+'High Current Molding Power Choke/MCS0530-XXXMN2.pdf';
    if (/^MCS0630-...MN.$/.test(p)) return ind+'High Current Molding Power Choke/MCS0630-XXXMNX.pdf';
    return '';
}
function inquiryLinks(part, manufacturer='', competitorPart='') {
    const q = new URLSearchParams({pdcPart:part});
    if (manufacturer && competitorPart) {
        q.set('manufacturer',manufacturer);
        q.set('competitorPart',competitorPart);
    }
    return '<div class="inquiry-links">'+[['Quotation',tx('견적 문의','Request quote')],['Sample',tx('샘플 요청','Request sample')]].map(([type,text])=>{
        q.set('inquiry',type);
        return '<a aria-label="'+esc(part+' '+text)+'" href="/?'+esc(q.toString())+'#contact">'+text+'</a>';
    }).join('')+'</div>';
}
function docs(row) {
    const pdf=partDocument(row);
    return [[pdf,tx('시리즈 자료 PDF','Series PDF')],[row.EnvironmentalURL,tx('환경 문서','Environmental document')]]
        .filter(([url])=>url).map(([url,name])=>'<a class="document-link" target="_blank" rel="noopener" aria-label="'+
            esc(row.PartNumber+' '+name+tx(' 새 창',' (new tab)'))+'" href="'+esc(url)+'">'+name+' ↗</a>').join(' ');
}
// Surface values once. Retain thickness, packing and other non-repeated catalog details.
function detailsFor(row) {
    const fields = [row.Dielectric,row.Tolerance,row.SubCategory].filter(Boolean).map(s=>s.replaceAll(' ',''));
    return esc((row.PrimarySpec || '').split(/[;,]\s*/).filter(v=>!fields.includes(v.trim().replaceAll(' ',''))).map(label).join(' · '));
}
function shortSpec(row) {
    return [row.Package,row.Resistance,row.Inductance,row.Capacitance,row.Voltage,row.Dielectric,row.Tolerance]
        .filter(Boolean).map(esc).join(' · ');
}
function kind(row) {
    return [label(row.SubCategory),row.AutomotiveGrade && row.AutomotiveGrade!=='No' ? row.AutomotiveGrade:'',row.SafetyClass]
        .filter(Boolean).map(esc).join(' · ');
}
function stockValue(part,manufacturer='',competitorPart='') {
    const level = stock?.levels.get(part);
    if (level) return '<strong class="stock-count">'+stockText(level)+'</strong><br><small>'+stock.date+'</small>';
    const q=new URLSearchParams({pdcPart:part,inquiry:'Quotation',topic:'stock'});
    if (manufacturer && competitorPart) {
        q.set('manufacturer',manufacturer);
        q.set('competitorPart',competitorPart);
    }
    const text=tx('재고 문의','Check stock');
    return (!stock ? '<small>'+tx('재고 조회 오류','Stock lookup failed')+'</small><br>' : '')+
        '<a class="document-link" aria-label="'+esc(part+' '+text)+'" href="/?'+esc(q.toString())+'#contact">'+text+'</a>';
}
function productRowMarkup(row) {
    const part = row.PartNumber;
    const match = compared && mode==='spec' && normalizePart(part)===normalizePart(source.part);
    const detail=detailsFor(row);
    const links = match ? inquiryLinks(part,source.manufacturer,source.competitorPart) : inquiryLinks(part);
    const values = [
        '<strong class="part-code">'+esc(part)+'</strong>'+links,
        '<strong>'+shortSpec(row)+'</strong>'+(detail?'<div class="spec-detail">'+detail+'</div>':'')+
        (row.supplement ? '<div class="spec-detail">'+tx('데이터시트 기준','From datasheet')+'</div>':''),
        kind(row)+(docs(row) ? '<div>'+docs(row)+'</div>':''),
        match ? stockValue(part,source.manufacturer,source.competitorPart) : stockValue(part)
    ];
    return '<tr>'+values.map((v,i)=>'<td data-label="'+headings()[i]+'">'+v+'</td>').join('')+'</tr>';
}
function headings() {
    return [tx('품번 및 문의','Part & inquiry'),tx('주요 사양','Specifications'),tx('용도 및 자료','Type & documents'),tx('공개 재고','Listed stock')];
}
// Legacy rows contain only a part and PDC IDs. Never infer original specifications from a candidate.
function sourceSpec(spec) {
    return ['size','capacitance','ratedVoltage','dielectric','tolerance'].every(key=>
        typeof spec?.[key]==='string' && spec[key].trim()) ? spec : null;
}
function sourceLink(manufacturer,part,spec) {
    if (!spec?.source || !/^[A-Za-z0-9_-]+$/.test(part)) return '';
    const url=manufacturer==='Samsung' && /^CL[0-9]{2}[A-Z0-9]{10,11}$/.test(part) ? 'https://product.samsungsem.com/mlcc/'+part.slice(0,14)+'.do' :
        manufacturer==='Yageo' ? 'https://yageogroup.com/download/specsheet/'+part : '';
    if (!url || spec.source!==url) return '';
    return '<a class="document-link" target="_blank" rel="noopener noreferrer" href="'+esc(url)+'" aria-label="'+
        esc(part+tx(' 제조사 사양서 새 창',' manufacturer specifications (new tab)'))+'">'+tx('원품 사양서','Original part specs')+' ↗</a>';
}
function originalMarkup(spec) {
    if (!spec) return '';
    const values=[
        [tx('크기','Size'),spec.size], [tx('용량','Capacitance'),spec.capacitance],
        [tx('정격전압','Rated voltage'),spec.ratedVoltage], [tx('유전체','Dielectric'),spec.dielectric],
        [tx('허용오차','Tolerance'),spec.tolerance]
    ];
    return '<dl class="cross-original">'+values.map(([name,value])=>
        '<div><dt>'+name+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>';
}
function aecCandidate(row) {
    return row.AutomotiveGrade==='AEC-Q200';
}
function crossGroupMarkup({manufacturer,part,candidates,spec}) {
    function candidate(row) {
        const q=new URLSearchParams({part:row.PartNumber,manufacturer,competitorPart:part});
        return '<li><div><a class="part-code" href="?'+esc(q.toString())+'">'+esc(row.PartNumber)+'</a>'+
            '<div class="cross-type">'+kind(row)+'</div></div><div>'+shortSpec(row)+'<div class="spec-detail">'+detailsFor(row)+'</div>'+
            docs(row)+'</div><div>'+stockValue(row.PartNumber,manufacturer,part)+inquiryLinks(row.PartNumber,manufacturer,part)+'</div></li>';
    }
    const firstAEC=(manufacturer==='Yageo' && part.startsWith('AC') || manufacturer==='Samsung' || spec?.automotive===true)
        && candidates.some(aecCandidate) && candidates.some(row=>!aecCandidate(row));
    if (firstAEC) candidates.sort((a,b)=>Number(aecCandidate(b))-Number(aecCandidate(a)));
    const grade=spec?.automotive===true ? ' <span>· '+tx('자동차용','Automotive')+'</span>' : '';
    const note=firstAEC ? tx(' · AEC-Q200 표기 제품 우선',' · AEC-Q200 listed first') : '';
    return '<article class="cross-group"><h3><strong>'+esc(makerLabel(manufacturer))+' · '+esc(part)+grade+'</strong>'+
        sourceLink(manufacturer,part,spec)+'</h3>'+originalMarkup(spec)+
        '<h4>'+tx('PDC 비교 후보','PDC candidates')+note+'</h4><ul>'+candidates.map(candidate).join('')+'</ul></article>';
}

function help(part,withReset=false) {
    const q=new URLSearchParams({inquiry:'Technical'});
    if (mode==='cross') {
        if (maker) q.set('manufacturer',maker);
        q.set('competitorPart',queries.cross||maker);
        if (!queries.cross) q.delete('manufacturer');
    } else q.set('pdcPart',part.slice(0,100));
    return '<div class="recovery">'+(withReset?'<button type="button" class="page-btn" data-reset>'+tx('검색 초기화','Reset search')+'</button>':'')+
        '<a class="btn" href="/?'+esc(q.toString())+'#contact">'+tx('사양·재고 문의','Ask about this part')+'</a></div>';
}
function renderRows(rows,cross=false) {
    const count=Math.ceil(rows.length/PAGE_SIZE);
    pages[mode]=Math.min(Math.max(1,pages[mode]),count||1);
    const selected=rows.slice((pages[mode]-1)*PAGE_SIZE,pages[mode]*PAGE_SIZE);
    if (!selected.length) return;
    const content = cross ? '<div class="cross-groups">'+selected.map(crossGroupMarkup).join('')+'</div>' :
        '<div class="table-wrap"><table class="catalog-table product-table"><thead><tr>'+
        headings().map(title=>'<th scope="col">'+title+'</th>').join('')+'</tr></thead><tbody>'+
        selected.map(productRowMarkup).join('')+'</tbody></table></div>';
    const buttons = count<2 ? '' : '<div class="pagination"><button class="page-btn" data-step="-1" '+
        (pages[mode]===1?'disabled':'')+'>'+tx('이전','Previous')+'</button><strong>'+pages[mode]+' / '+count+
        '</strong><button class="page-btn" data-step="1" '+(pages[mode]===count?'disabled':'')+'>'+tx('다음','Next')+'</button></div>';
    resultsEl.innerHTML=content+buttons;
}
function specResults(query) {
    if (unsupported) {
        const name=unsupported.split(' · ').map(label).join(' · ');
        statusEl.textContent=tx('선택하신 분류는 현재 품번 검색을 지원하지 않습니다. ','No searchable parts in this group yet. ')+name;
        resultsEl.innerHTML=help(name,true);
        return;
    }
    if (!query && !browseAll && !Object.values(filters).some(Boolean)) {
        statusEl.textContent=tx('품번의 일부를 입력하거나 필터를 선택하세요.','Enter part of a number or select a filter.');
        return;
    }
    const selected = Object.entries(filters).filter(([,v])=>v);
    const fits = row=>selected.every(([id,value])=>matchesFilter(row,id,value));
    const rows = catalog.filter(row=>fits(row) && (!query || row.key.includes(query)));
    if (query) rows.sort((a,b)=>Number(b.key===query)-Number(a.key===query));
    const pattern=feSearchPattern(queries.spec);
    const matches = ranges.filter(row=>fits(row)&&matchesFeRange(row,pattern)).map(row=>{
        const code=pattern[13];
        if (!code||code==='*') return row;
        return {...row,Codes:code,Thickness:row.Thickness.split(' / ')[row.Codes.indexOf(code)]};
    });
    if (!rows.length && !matches.length) {
        statusEl.textContent=partial ? tx('일부 자료를 불러오지 못했습니다. 다시 시도해 주세요.','Some data could not be loaded. Please retry.') :
            tx('일치하는 등록 품번이 없습니다. 조건을 줄이거나 미등록 품번을 문의하세요.','No listed parts match. Try fewer filters or ask about an unlisted part.');
        resultsEl.innerHTML=(query?'<button type="button" class="page-btn stock-check-btn" data-stock="'+esc(queries.spec)+'">'+
            tx('같은 품번으로 재고 확인','Check stock for this number')+'</button>':'')+help(queries.spec||selected.map(([,v])=>v).join(' '),true);
        return;
    }
    const total=rows.length.toLocaleString();
    statusEl.textContent=tx('등록 품번 '+total+'개',total+' catalog parts')+
        (matches.length ? tx(' · FE 참고 규격 '+matches.length+'개',' · '+matches.length+' FE reference ratings') : '')+
        (compared && query ? tx(' · 비교 품번 ',' · Compared with ')+makerLabel(source.manufacturer)+' '+source.competitorPart : '');
    renderRows(rows);
    if (matches.length) renderFeRanges(matches,Boolean(query || filters.series || filters.subcategory || !rows.length));
}
function stockResults(query) {
    if (!stock) {
        statusEl.textContent=tx('재고 정보를 불러오지 못했습니다.','Stock information is unavailable.');
        resultsEl.innerHTML=help(queries.stock);
        return;
    }
    const matches=stock.items.filter(([p])=>normalizePart(p).includes(query))
        .sort(([a],[b])=>Number(normalizePart(b)===query)-Number(normalizePart(a)===query));
    const date=tx('기준일 ','As of ')+stock.date;
    if (!matches.length) {
        statusEl.textContent=tx('일치하는 공개 재고가 없습니다. 미표시 품목도 공급 가능 여부를 문의해 주세요. ',
            'No listed stock matches. Unlisted parts may still be available. ')+date;
        resultsEl.innerHTML='<button type="button" class="page-btn" data-stock="">'+tx('공개 재고 전체 보기','All listed stock')+'</button>'+help(queries.stock);
        return;
    }
    statusEl.textContent=tx('공개 재고 '+matches.length+'건',matches.length+' listed items')+' · '+date;
    renderRows(matches.map(([part])=>byPart.get(normalizePart(part))||{PartNumber:part,PrimarySpec:tx('사양 문의','Ask for specifications')}));
}
async function crossResults(query,n) {
    if (!refs.length) throw Error('Cross index unavailable');
    statusEl.textContent=tx('PDC 후보를 찾고 있습니다.','Finding PDC candidates.');
    const loaded=await crossChunks(refs,maker,query);
    if (version!==n) return;
    const matched=loaded.filter(row=>normalizePart(row.CompetitorPartNumber).includes(query));
    const exact=query ? matched.filter(row=>normalizePart(row.CompetitorPartNumber)===query) : [];
    const groups=new Map();
    for (const row of exact.length ? exact : matched) {
        const manufacturer=row.CompetitorManufacturer, part=row.CompetitorPartNumber;
        const key=manufacturer+':'+part;
        const product=byPart.get(normalizePart(row.PDCCandidate));
        // Competitors are inputs only. Candidates must resolve to exact, published PDC catalog rows.
        if (product?.Status!=='Published' || product.Category!=='MLCC' || product.PartNumber!==row.PDCCandidate ||
            !['','PDC','PROSPERITY DIELECTRICS'].includes((product.Manufacturer||'').trim().toUpperCase())) continue;
        if (!groups.has(key)) groups.set(key,{manufacturer,part,candidates:new Set()});
        const group=groups.get(key);
        group.spec ??= sourceSpec(row.spec);
        group.candidates.add(product);
    }
    const rows=[...groups.values()].map(group=>({...group,candidates:[...group.candidates]}));
    if (!rows.length) {
        statusEl.textContent=tx('일치하는 타사 품번이 없습니다. 제조사를 전체로 바꾸거나 품번을 짧게 입력하세요.',
            'No matching competitor parts. Try all manufacturers or a shorter number.');
        resultsEl.innerHTML='<button type="button" class="page-btn" data-clear-cross>'+tx('검색 초기화','Reset search')+'</button>'+
            help([maker,queries.cross].filter(Boolean).join(' '));
        return;
    }
    const total=rows.reduce((sum,g)=>sum+g.candidates.length,0).toLocaleString();
    statusEl.textContent=tx('타사 품번 '+rows.length.toLocaleString()+'개 · 주요 사양이 같은 PDC 후보 '+total+'개. 적용 전에 용도와 인증, 상세 사양을 확인하세요.',
        rows.length.toLocaleString()+' competitor parts · '+total+' PDC candidates with similar key specs. Check the application, approvals and specifications before substitution.');
    if (rows.some(group=>group.candidates.some(aecCandidate))) {
        statusEl.textContent+=tx(' 후보의 AEC-Q200 표시는 해당 PDC 제품에만 적용됩니다.',
            ' Each AEC-Q200 label applies only to the listed PDC part.');
    }
    renderRows(rows,true);
}
async function render(jump=false) {
    if (!ready) return;
    const n=++version, query=normalizePart(queries[mode]);
    resultsEl.replaceChildren();
    $('feRanges').replaceChildren();
    $('featuredStock').hidden=true;
    const blankCross=mode==='cross' && !queries.cross && !maker && !allCross;
    try {
        if (pending[mode]) statusEl.textContent=tx('검색어가 바뀌었습니다. 검색 버튼을 눌러 결과를 확인하세요.','Query changed. Press Search to update results.');
        else if (queries[mode] && !query) statusEl.textContent=tx('영문이나 숫자가 포함된 품번을 입력하세요.','Include a letter or number in the part number.');
        else if (mode==='stock') stockResults(query);
        else if (mode==='spec') specResults(query);
        else if (blankCross) statusEl.textContent=tx('제조사를 선택하거나 타사 품번을 입력하세요.','Choose a manufacturer or enter a competitor part number.');
        else await crossResults(query,n);
    } catch (e) {
        if (version!==n) return;
        statusEl.textContent=tx('검색 자료를 불러오지 못했습니다. 다시 시도해 주세요.','Search data unavailable. Please retry.');
        resultsEl.innerHTML=help(queries[mode]); console.error(e);
    }
    if (version!==n) return;
    if (partial && !pending[mode] && !statusEl.textContent.includes(tx('일부 자료','Some data'))) statusEl.textContent+=tx(' 일부 자료를 불러오지 못했습니다.',' Some data is unavailable.');
    showHighlights();
    if (!pending[mode]) remember();
    if (jump) {
        statusEl.focus({preventScroll:true});
        statusEl.scrollIntoView({block:'start'});
    }
}
function activate(next) {
    mode=next;
    document.querySelectorAll('.tab').forEach(b=>{
        b.classList.toggle('active',b.dataset.pane===mode);
        b.setAttribute('aria-pressed',String(b.dataset.pane===mode));
    });
    modes.forEach(name=>$(name).classList.toggle('active',name===mode));
    $('catalogGrid').classList.toggle('spec-active',mode==='spec');
    $('catalogFilters').hidden=mode!=='spec';
}
function setLanguage(lang) {
    root.lang=lang==='en'?'en':'ko';
    try {localStorage.setItem('ceranix-language',root.lang);} catch {}
    document.title=tx('PDC 부품 검색·재고·타사 품번 비교 | 세라닉스','PDC Product Search, Stock & Cross Reference | CERANIX');
    document.querySelectorAll('[data-set-lang]').forEach(b=>{
        b.classList.toggle('active',b.dataset.setLang===root.lang);
        b.setAttribute('aria-pressed',String(b.dataset.setLang===root.lang));
    });
    document.querySelector('.tabs').setAttribute('aria-label',tx('검색 방법','Search mode'));
    $('appliedFilters').setAttribute('aria-label',tx('적용한 필터','Applied filters'));
    $('stockPartNumber').placeholder=tx('비워 두면 전체 재고 표시','Leave blank for all listed stock');
    if (ready) {refreshFilters(); render();}
}
let allCross=saved?.allCross ?? (param('all')==='1');
function submitSearch(jump=false) {
    queries[mode]=$(inputs[mode]).value.trim();
    pending[mode]=false;
    if (mode==='spec') {
        unsupported='';
        browseAll=!queries.spec && !Object.values(filters).some(Boolean);
        if (normalizePart(queries.spec)!==normalizePart(source.part)) compared=false;
        if (jump && mobile.matches) $('catalogFilters').open=false;
    }
    if (mode==='cross') {
        parseCrossInput();
        allCross=true;
    }
    pages[mode]=1;
    render(jump);
}
function events() {
    const forms={spec:'spec',stock:'stockSearchForm',cross:'cross'};
    for (const name of modes) {
        const input=$(inputs[name]);
        input.value=queries[name];
        input.oninput=()=>{
            queries[name]=input.value.trim(); pending[name]=Boolean(queries[name]);
            if (name==='cross') allCross=false;
            if (name==='spec') {unsupported=''; compared=false; browseAll=false;}
            pages[name]=1; render();
        };
        $(forms[name]).onsubmit=e=>{e.preventDefault(); submitSearch(mobile.matches);};
    }
    FILTER_IDS.forEach(id=>$(id).onchange=()=>changeFilter(id));
    $('manufacturer').onchange=()=>{
        maker=$('manufacturer').value; updateCrossPlaceholder(); pages.cross=1; pending.cross=false; allCross=false; render();
    };
    $('clearFilters').onclick=resetSpec;
    $('filterSearch').onclick=()=>submitSearch(true);
    document.querySelectorAll('.tab').forEach(tab=>tab.onclick=()=>{activate(tab.dataset.pane);render();});
    document.querySelectorAll('[data-set-lang]').forEach(b=>b.addEventListener('click',()=>setLanguage(b.dataset.setLang)));
    document.querySelector('.catalog').addEventListener('click',event=>{
        const button=event.target.closest('button');
        if (!button) return;
        const data=button.dataset;
        if ('stock' in data) {
            activate('stock'); $('stockPartNumber').value=data.stock; submitSearch(); $('stockPartNumber').focus();
        } else if (data.step) {
            pages[mode]+=Number(data.step); render(true);
        } else if (data.remove) {
            $(data.remove).value=''; changeFilter(data.remove);
            if (mobile.matches && !$('catalogFilters').open) $('partNumber').focus();
            else $(data.remove).focus();
        } else if ('reset' in data) resetSpec();
        else if ('clearCross' in data) {
            maker=''; $('manufacturer').value=''; $('competitorPart').value=''; queries.cross=''; updateCrossPlaceholder();
            pages.cross=1; allCross=false; render(); $('competitorPart').focus();
        }
    });
    addEventListener('pagehide',remember);
    document.addEventListener('click',e=>{if(e.target.closest('a[href]')) remember();},true);
    mobile.addEventListener('change',()=>{$('catalogFilters').open=!mobile.matches;$('featuredStock').open=!mobile.matches;});
}
async function initSearch() {
    let language='ko';
    try {language=localStorage.getItem('ceranix-language') || 'ko';} catch {}
    setLanguage(language);
    activate(mode);
    $('catalogFilters').open=!mobile.matches || Boolean(saved?.open && saved?.mobile);
    $('featuredStock').open=saved?.mobile===mobile.matches ? saved.featured : !mobile.matches;
    events();
    statusEl.textContent=tx('제품 정보를 불러오고 있습니다.','Loading catalog.');
    const stockRequest=loadStock().catch(()=>null);
    const crossRequest=crossIndex().catch(()=>[]);
    const supplementRequest=fetch('./data/datasheet-specifications.json').then(r=>r.json()).catch(()=>null);
    const rangeRequest=loadProductFile('fe-ranges.csv').catch(()=>{partial=true;return [];});
    const manifest=await fetchCSV(MANIFEST_FILE).catch(()=>{partial=true;return [];});
    const files=manifest.filter(r=>r.File!=='products-csr.csv');
    const rows=await Promise.all(files.map(row=>loadProductFile(row.File).catch(()=>{partial=true;return [];})));
    const supplement=await supplementRequest;
    stock=await stockRequest;
    refs=await crossRequest;
    const available=new Map();
    for (const chunk of rows) for (const row of chunk) {
        if (row.Status==="Published" && !available.has(row.PartNumber)) available.set(row.PartNumber,row);
    }
    if (!supplement) partial=true;
    for (const [part,spec] of Object.entries(supplement?.items||{})) {
        if (!available.has(part) && part.startsWith('FV') && stock?.levels.has(part))
            available.set(part,{...spec,PartNumber:part,Category:'MLCC',SubCategory:'High Voltage',Series:'FV',supplement:true});
    }
    catalog=[...available.values()];
    for (const row of catalog) row.key=normalizePart(row.PartNumber);
    byPart=new Map(catalog.map(row=>[row.key,row]));
    ranges=(await rangeRequest).map(row=>({...row,Category:'MLCC',Series:'FE',SubCategory:'Stacked Capacitors'}));
    facets=catalog.concat(ranges);
    if (!saved && mode==='cross') parseCrossInput();
    if (saved) refreshFilters(); else mapLocation();
    ready=true;
    await render();
    if (saved?.scroll) requestAnimationFrame(()=>scrollTo({top:saved.scroll,behavior:'instant'}));
}
initSearch().catch(error=>{
    statusEl.textContent=tx('검색을 시작하지 못했습니다. 페이지를 새로고침하세요.','Unable to start search. Reload the page.');
    console.error(error);
});
