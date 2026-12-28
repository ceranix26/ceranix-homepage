'use strict';
const MANIFEST_FILE = '/data/product-manifest.csv';
// Use the existing Samsung key in saved searches, public links and inquiries.
function crossMaker(value = '') {
    return /^(?:Samsung(?:[ -]*Electro[ -]*Mechanics)?|삼성\s*전기|삼성|SEMCO)$/i.test(value.trim()) ? 'Samsung' : value;
}
function makerLabel(value) {
    return crossMaker(value)==='Samsung' ? tx('삼성전기 (Samsung)','Samsung Electro-Mechanics') : value;
}
async function crossIndex() {
    const res = await fetch('/data/cross-v2/index.json', { cache: 'no-cache' });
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
        const base = /^https?:$/.test(location.protocol) ? '' : '.';
        const res = await fetch(base + '/data/cross-v2/' + entry.file);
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

// Keep the manifest live. Only the CSV bodies are bundled, with a build-time
// digest so a corrupt response or mixed release reverts to separate requests.
const PACK_SHA256 = '5fa1043ea7564817f800dd146f20e9596389be5baf771d239bacfc767e2dffc0';
async function loadPack() {
    if (!globalThis.crypto?.subtle || typeof DecompressionStream !== 'function') return null;
    const response = await fetch('/assets/catalog-pack.json', {
        cache:'no-cache', signal:globalThis.AbortSignal?.timeout?.(5000)
    });
    if (!response.ok) return null;
    const {gzip} = await response.json();
    const bytes = Uint8Array.fromBase64 ? Uint8Array.fromBase64(gzip) :
        Uint8Array.from(atob(gzip), c => c.charCodeAt(0));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    if (Array.from(digest, b => b.toString(16).padStart(2, '0')).join('') !== PACK_SHA256) return null;
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    return new Response(stream).json();
}

async function fetchText(path) {
    const response = await fetch(path, { cache: 'no-cache' });

    if (!response.ok) {
        throw new Error(`${path}: HTTP ${response.status}`);
    }

    return response.text();
}

function uniqueSorted(values) {
    return [...new Set(values.filter(Boolean))].sort(window.ceranixCompare);
}

function normalizePackage(value) {
    return /^\d{3}$/.test(value) ? value.padStart(4, '0') : value;
}

async function loadProductFile(fileName, pack) {
    if (!fileCache.has(fileName)) {
        const text = pack ? Promise.resolve(pack[fileName]) : fetchText('/data/' + fileName);
        fileCache.set(fileName, text.then(parseCSV).then(rows => rows.map(row => {
            const primary = row.PrimarySpec || '';
            const dielectric = primary.match(/\b(?:C[0O]G|NP0|NPO|[XYZ]\d[A-Z])\b/i)?.[0]?.toUpperCase();
            const tolerance = primary.match(/(?:-\d+(?:\.\d+)?%?\s*(?:\/|~)\s*\+\d+(?:\.\d+)?%|±\s*\d+(?:\.\d+)?\s*(?:%|pF|nF|[uµμ]F|nH|[uµμ]H))/i)?.[0];
            return {...row, Package: normalizePackage(row.Package),
                Inductance: (row.Inductance || '').replace(/[μu]H\b/g, 'µH'),
                Dielectric: row.Dielectric || (/^(?:NP[0O]|COG)$/.test(dielectric) ? 'C0G' : dielectric || ''),
                Tolerance: (row.Tolerance || tolerance || '').replace(/[μu]([FH])$/,'µ$1')};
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
        <summary><span data-lang="ko">FE 참고 규격 · 최대 용량 기준 ${rows.length}개 규격</span>
        <span data-lang="en">FE reference ratings · ${rows.length} capacitance limits</span></summary>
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
// Keep category slugs separate from case-sensitive SI prefixes. Only a small set
// of distinct labels is parsed; raw part numbers and catalog strings stay intact.
const SI_SHIFT = {p:-12,n:-9,u:-6,m:-3,'':0,k:3,M:6};
const dimensions = {F:'capacitance',H:'inductance','Ω':'resistance',V:'voltage'};
const electrical = ['voltage','capacitance','inductance','resistance','tolerance'];
function decimalRatio(text, prefix='') {
    const [number,den='1']=text.split('/');
    const [a,b='']=number.split('.');
    let numerator=BigInt(a+b), denominator=BigInt(den);
    if (!denominator) return null;
    const shift=SI_SHIFT[prefix]-b.length;
    if (shift>0) numerator*=10n**BigInt(shift);
    else denominator*=10n**BigInt(-shift);
    let x=numerator, y=denominator;
    while (y) [x,y]=[y,x%y];
    return String(numerator/x)+'/'+String(denominator/x);
}
function measurement(id, raw) {
    if(typeof raw!=='string' || raw.length>100) return null;
    const s=raw.trim().replace(/([fhv])(?=\s*(?:[da]c)?$)/i,c=>c.toUpperCase()).replace(/[µμ]/g,'u').replace(/(?:ohms?|옴|Ω)$/i,'Ω');
    if (!s || s.length>80) return null;
    if (id==='tolerance') {
        const pair=/^-(\d+(?:\.\d+)?)%?\s*[/~]\s*\+(\d+(?:\.\d+)?)%$/.exec(s);
        if (pair) return {key:'asym:'+decimalRatio(pair[1])+':'+decimalRatio(pair[2]),group:3,amount:Number(pair[1])};
        const t=/^(?:±|\+\/-)?\s*(\d+(?:\.\d+)?)\s*(%|[pnum]?[FH])$/.exec(s);
        if (!t) return null;
        if (t[2]==='%') return {key:'pct:'+decimalRatio(t[1]),group:0,amount:Number(t[1])};
        const abs=measurement(dimensions[t[2].at(-1)],t[1]+t[2]);
        return abs && {...abs,group:t[2].endsWith('F')?1:2};
    }
    const m=/^(\d+(?:\.\d+)?(?:\/\d+)?)\s*([pnumkM]?)([FHΩV])(?:\s*([dDaA][cC]))?$/.exec(s);
    if (!m || dimensions[m[3]]!==id || (m[4] && id!=='voltage')) return null;
    if (!({V:'mk',F:'pnum',H:'pnum','Ω':'mkM'})[m[3]].includes(m[2])) return null;
    if (m[1].includes('/') && id!=='resistance') return null;
    const ratio=decimalRatio(m[1],m[2]);
    if (!ratio || (ratio==='0/1' && id!=='resistance')) return null;
    const kind=(m[4]||'').toUpperCase(), [n,d]=ratio.split('/');
    return {key:m[3]+kind+':'+ratio,kind,ratio,group:0,amount:Number(n)/Number(d)};
}
function valueKey(id,raw) {
    if (electrical.includes(id)) return measurement(id,raw)?.key ?? 'raw:'+raw;
    if (id==='dielectric' && /^(?:C[0O]G|NP[0O])$/i.test(raw)) return 'c0g';
    return id==='package' ? normalizePackage(raw.toUpperCase()) : slug(raw);
}
function orderValues(id,values) {
    const parsed=new Map(values.map(v=>[v,measurement(id,v)]));
    return values.sort((a,b)=>{
        const left=parsed.get(a),right=parsed.get(b);
        if (left && right) return left.group-right.group || left.amount-right.amount || window.ceranixCompare(a,b);
        return window.ceranixCompare(a,b);
    });
}

// Each value owns a bit per catalog or FE row. Count matches against the other
// active filters without rescanning the catalog once per option.
const lists=new Map();
let words=0, allBits, productBits, emptyBits, selectedBits;
function setBit(mask,i) { mask[i>>>5]|=1<<(i&31); }
function hasBit(mask,i) { return mask[i>>>5] & (1<<(i&31)); }
function buildFilters() {
    lists.clear();
    words=Math.ceil(facets.length/32);
    allBits=new Uint32Array(words); productBits=new Uint32Array(words); emptyBits=new Uint32Array(words);
    for(let i=0;i<facets.length;i++) {
        setBit(allBits,i);
        if(i<catalog.length) setBit(productBits,i);
    }
    for (const id of FILTER_IDS) {
        const masks=new Map(), aliases=new Map(), labels=new Map();
        function add(value,i) {
            if(!value) return;
            let mask=masks.get(value);
            if(!mask) {
                const key=valueKey(id,value);
                if(!labels.has(key)) labels.set(key,value);
                const canonical=labels.get(key);
                aliases.set(value,canonical);
                mask=masks.get(canonical) || new Uint32Array(words);
                masks.set(value,mask);
            }
            setBit(mask,i);
        }
        for (let i=0;i<facets.length;i++) {
            const r=facets[i];
            add(r[FIELDS[id]],i);
            if(id==='subcategory'){
                if(/^Safety X/.test(r.SubCategory)) add('Safety',i);
                if(r.sense) add('Current Sense',i);
            }
        }
        lists.set(id,{masks,aliases,labels,values:orderValues(id,[...labels.values()])});
    }
}
function resolveFilter(id,raw) {
    if(!raw) return '';
    const {aliases,labels}=lists.get(id);
    const exact=aliases.get(raw) || labels.get(valueKey(id,raw));
    if(exact) return exact;
    // Only the FM/FV manufacturer tables explicitly establish a DC scope.
    if(id==='voltage' && ['FM','FV'].includes(filters.series) && measurement(id,raw)?.kind==='') {
        return labels.get(valueKey(id,raw+'DC')) || '';
    }
    return '';
}
function bitCount(n) {
    n-= (n>>>1)&0x55555555;
    n=(n&0x33333333)+((n>>>2)&0x33333333);
    return (((n+(n>>>4))&0x0f0f0f0f)*0x01010101)>>>24;
}
function intersections(a,b) {
    let count=0,ref=0;
    for(let i=0;i<words;i++) {
        const word=a[i]&b[i];
        if(!word) continue;
        if(i<(catalog.length>>>5)) count+=bitCount(word);
        else {
            count+=bitCount(word&productBits[i]);
            ref+=bitCount(word&~productBits[i]);
        }
    }
    return [count,ref];
}
function intersect(a,b) {
    const out=a.slice();
    for(let i=0;i<words;i++) out[i]&=b[i];
    return out;
}
function searchMask() {
    if(!queries.spec || pending.spec) return allBits;
    const q=normalizePart(queries.spec),pattern=feSearchPattern(queries.spec);
    const mask=new Uint32Array(words);
    if(q) {
        catalog.forEach((row,i)=>{if(row.key.includes(q)) setBit(mask,i);});
        ranges.forEach((row,i)=>{if(matchesFeRange(row,pattern)) setBit(mask,catalog.length+i);});
    }
    return mask;
}
function countLabel(n,fe) {
    return (n||!fe?n.toLocaleString():'')+(fe?(n?' + ':'')+'FE '+fe:'');
}
function englishCount(n, unit) {
    return n.toLocaleString('en')+' '+unit+(n===1?'':'s');
}
function countText(n,fe) {
    return tx('품번 '+n.toLocaleString()+'개',englishCount(n,'part'))+(fe?' · FE '+fe:'');
}


// Manufacturer ordering tables take precedence over generic suffix keys.
// Keep the SKU searchable while the two code/table conflicts are reviewed.
function applyPartNotes(row) {
    const part=row.PartNumber;
    if (part==='0402CP-2N4J-LRH' || part==='CSN054D-470L-LRH') {
        row.pendingTolerance=row.Tolerance;
        row.checkTolerance=true;
        row.Tolerance='';
    }
    if (part==='0402CP-4N3W-LRH') row.Tolerance='±0.5 nH'; // 0402CP Rev.N, p.2
    if (part==='FCF02JV-000' || part==='FCF06JT-000') {
        row.jumperAmps=part==='FCF02JV-000'?1:2; // FCF Rev.18.0, p.3
        row.Tolerance='';
    }
    if(row.Series==='FH' && row.Package==='1206' && row.Voltage==='2500 VDC' && !row.SafetyClass) {
        row.SubCategory='FH 2500 VDC';
        row.checkSafety=true;
    }
    if(row.Series==='FBF' && row.Category==='Chip Resistors' && row.SubCategory==='High Power') row.sense=true;
}
function checkNote(row) {
    let note='';
    if(row.checkTolerance) note=tx('허용오차 코드 확인 필요 · 제조사 규격표의 해당 행과 다릅니다. 주문 전에 문의해 주세요.',
        'Verify the tolerance code before ordering. It differs from the manufacturer’s row for this value.');
    if(row.checkSafety) note=tx('인증 범위 확인 필요 · 250 VAC X2 조건으로 사용하기 전에 개별 승인을 확인하세요.',
        'Verify approval for this part before considering it for a 250 VAC X2 application.');
    return note?'<div class="check-note">'+note+'</div>':'';
}
function verifiedSupplement(source,part,spec) {
    return source.datasheet==='docu/datasheet/MLCC/FV_Series.pdf' &&
        /^[a-f0-9]{64}$/.test(source.sourceSha256||'') && source.sourceRevision &&
        /^FV[A-Z0-9]+$/.test(part) && spec?.verified===true && Number.isInteger(spec.sourcePage) &&
        spec.sourcePage>0 && /^\d{4}$/.test(spec.Package) && /^(?:X7R|C0G)$/.test(spec.Dielectric) &&
        measurement('voltage',spec.Voltage||'')?.kind==='DC' &&
        measurement('capacitance',spec.Capacitance||'') && measurement('tolerance',spec.Tolerance||'');
}
function eligibleCatalog(chunks,source) {
    const items=new Map(),conflicts=new Set();
    for(const rows of chunks) for(const row of rows) {
        const part=row.PartNumber;
        if(row.Status!=='Published' || !part || conflicts.has(part)) continue;
        const prior=items.get(part);
        if(prior && JSON.stringify(prior)!==JSON.stringify(row)) {
            items.delete(part); conflicts.add(part); partial=true;
        } else if(!prior) items.set(part,row);
    }
    for(const [part,r] of Object.entries(source?.items||{})) {
        if(conflicts.has(part)) continue;
        if(!verifiedSupplement(source,part,r)) {partial=true; continue;}
        const prior=items.get(part);
        if(prior) {
            if(['package','voltage','capacitance','dielectric','tolerance'].some(id=>
                valueKey(id,prior[FIELDS[id]]||'')!==valueKey(id,r[FIELDS[id]]||''))) {
                items.delete(part); partial=true;
            }
            continue;
        }
        // A verified specification survives inventory updates. It does not
        // authorize a new automated CrossRef mapping.
        const {Package,Capacitance,Voltage,Dielectric,Tolerance,PrimarySpec,sourcePage}=r;
        items.set(part,{Package,Capacitance,Voltage,Dielectric,Tolerance,PrimarySpec,sourcePage,
            PartNumber:part,Category:'MLCC',SubCategory:'High Voltage',Series:'FV',supplement:true});
    }
    for(const r of items.values()) applyPartNotes(r);
    return [...items.values()];
}
function lookupOriginal(part) {
    const product=byPart.get(normalizePart(part));
    return product?.PartNumber===part ? product : null;
}
function stockOnlyRow(part) {
    return {PartNumber:part,stockOnly:true};
}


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
function filterParam(id) {
    const values=[...new Set(params.getAll(id).map(s=>s.trim()).filter(Boolean))];
    if(!values.length) return '';
    if(values.some(v=>v.length>100)) return values[0].slice(0,95)+'…';
    if(values.some(v=>valueKey(id,v)!==valueKey(id,values[0]))) return values.join(' / ').slice(0,100);
    return values[0];
}
let filters = saved?.filters || Object.fromEntries(FILTER_IDS.map(id => [id,filterParam(id)]));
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
            const value=filters[id];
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
// Move a single set of controls. Closing the mobile panel must not hide the active choices.
function positionFilterBar() {
    const panel=$('catalogFilters'), bar=$('filterBar');
    const inline=mobile.matches && panel.open;
    const parent=inline ? $('findValue') : $('spec');
    if(bar.parentNode!==parent) parent.append(bar);
    $('quickResults').hidden=!inline || !!unsupported;
}
function filterChips(active,unknown,counts) {
    const [n,fe]=counts;
    $('filterBar').hidden=!active.length;
    $('appliedFilters').innerHTML=active.map(id=>{
        const field=$(id).labels[0].querySelector('[data-lang="'+root.lang+'"]').textContent;
        const text=field+' '+label(filters[id]);
        return '<button type="button" class="filter-tag'+(unknown.includes(id)?' needs-check':'')+'" data-remove="'+id+'" aria-label="'+
            esc(text+tx(' 필터 해제',' · Remove filter'))+'">'+esc(text)+' ×</button>';
    }).join('');
    $('quickResults').textContent=fe || !n ? tx('결과 보기','View results') :
        tx(n.toLocaleString()+'개 보기','View '+n.toLocaleString('en'));
    const choices=unknown.includes('voltage') ? voltageChoices(filters.voltage) : [];
    $('voltageOptions').innerHTML=choices.length ?
        tx('전압 종류를 선택하세요.','Choose a voltage rating.')+alternatives('voltage',choices) : '';
    positionFilterBar();
}
function refreshFilters() {
    if(!lists.size) return;
    const active=FILTER_IDS.filter(id=>filters[id]);
    const unknown=active.filter(id=>!lists.get(id).masks.has(filters[id]));
    unsupported=unknown.map(id=>filters[id]).join(' · ');
    const query=searchMask();
    const masks=new Map(active.map(id=>[id,lists.get(id).masks.get(filters[id])||emptyBits]));
    const matchingExcept=except=>{
        let out=query;
        for(const [id,mask] of masks) if(id!==except) out=intersect(out,mask);
        return out;
    };
    selectedBits=matchingExcept('');
    const counts=intersections(selectedBits,allBits);
    $('filterCount').textContent=countText(...counts);
    $('filterSearch').textContent=tx('결과 보기','View results');
    for(const id of FILTER_IDS) {
        const {values,masks:sets}=lists.get(id);
        const select=$(id),selected=filters[id]||'';
        // Category changes explicitly start a new family. Other edits never
        // silently broaden the search, including removal of a single chip.
        const base=id==='category'?allBits:(masks.has(id)?matchingExcept(id):selectedBits);
        const items=[];
        let available=0;
        for(const value of values) {
            const [count,fe]=intersections(base,sets.get(value));
            if(count||fe) available++;
            items.push([value,label(value)+'  ('+countLabel(count,fe)+')',!count&&!fe&&selected!==value]);
        }
        const field=select.closest('.field');
        field.hidden= !selected && !available && id!=='category';
        if(field.hidden) { select.value=''; continue; }
        if(selected && !sets.has(selected)) items.unshift([selected+'' ,tx('확인 필요 · ','Check · ')+selected,false]);
        items.unshift(['',tx('전체','All'),false]);
        for(let i=0;i<items.length;i++) {
            const [value,text,disabled]=items[i];
            let opt=select.options[i];
            if(!opt) {opt=new Option(text,value);select.add(opt);}
            if(opt.value!==value) opt.value=value;
            if(opt.text!==text) opt.text=text;
            if(opt.disabled!==disabled) opt.disabled=disabled;
        }
        if(select.length>items.length) select.length=items.length;
        select.value=selected;
        select.title=selected ? label(selected) : '';
    }
    filterChips(active,unknown,counts);
    const key=root.lang+'|'+refs.length;
    if($('manufacturer').dataset.catalog!==key){
        maker=options('manufacturer',refs.map(x=>x.CompetitorManufacturer),maker);
        $('manufacturer').dataset.catalog=key;
    }
    updateCrossPlaceholder();
}
function voltageChoices(value) {
    const q=measurement('voltage',value);
    if(!q || q.kind) return [];
    return lists.get('voltage').values.filter(v=>measurement('voltage',v)?.ratio===q.ratio);
}
function alternatives(id,values) {
    return values.map(value=>'<button class="page-btn" type="button" data-choose="'+id+'" data-value="'+esc(value)+'">'+
        esc(value)+tx(' 적용',' · Apply')+'</button>').join('');
}
function valueSearch(e) {
    e.preventDefault();
    const value=$('specValue').value.trim(),hint=$('valueHint');
    hint.replaceChildren();
    if(!value || !ready) return;
    const ids=electrical.filter(id=>measurement(id,value) &&
        (id!=='tolerance'||/^(?:±|\+\/-|-)|%$/.test(value)));
    const id=ids[0],found=id && resolveFilter(id,value);
    if(found) return chooseFilter(id,found);
    if(id) {
        changeFilter(id,value);
        if (id==='voltage' && $('voltageOptions').childElementCount) {
            $('voltageOptions').querySelector('button').focus();
            return;
        }
    }
    hint.textContent=tx('일치하는 사양이 없습니다. 단위와 대소문자를 확인하세요.','No matching value. Check the unit and letter case.');
}
function chooseFilter(id,value) {
    if(!lists.get(id)?.masks.has(value)) return;
    $('specValue').value='';
    $('valueHint').replaceChildren();
    changeFilter(id,value);
    const chip=$('appliedFilters').querySelector('[data-remove="'+id+'"]');
    if (chip) {
        chip.focus({preventScroll:true});
        chip.scrollIntoView({block:'nearest',behavior:'instant'});
    }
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
    // Old family labels are aliases. SI symbols are never passed through slug().
    for(const id of FILTER_IDS) {
        if(!filters[id]) continue;
        filters[id]=resolveFilter(id,filters[id])||filters[id];
    }
    const sub=slug(filters.subcategory||'');
    if(filters.category==='MLCC' && sub==='automotive') filters.subcategory='Automotive General';
    if(filters.category==='MLCC' && sub==='safety') filters.subcategory='Safety';
    if(filters.category==='Inductors' && !filters.series) {
        if(sub==='molding-power-choke') Object.assign(filters,{subcategory:'Power Inductor',series:'MCS'});
        if(sub==='wire-wound-rf') Object.assign(filters,{subcategory:'RF / Chip Inductor',series:'CP'});
    }
    refreshFilters();
}
function changeFilter(id,value=$(id).value) {
    if(!ready) return;
    if(id==='category' && value && value!==filters.category) {
        const different=filters.category || (queries.spec && !catalog.some(r=>
            r.Category===value && r.key.includes(normalizePart(queries.spec))));
        if(different) {
            filters={};
            queries.spec=''; $('partNumber').value=''; compared=false;
        } else {
            // Selecting the first family should keep compatible electrical choices.
            const family=lists.get('category').masks.get(value);
            if(family) for(const other of FILTER_IDS) {
                const mask=lists.get(other).masks.get(filters[other]);
                if(mask && !intersections(mask,family).some(Boolean)) filters[other]='';
            }
        }
    }
    if(id==='voltage'||id==='category') $('valueHint').replaceChildren();
    filters[id]=value;
    pending.spec=false;
    pages.spec=1;
    refreshFilters();
    render();
}
function resetSpec() {
    filters={};browseAll=false; queries.spec=''; compared=false; unsupported=''; $('partNumber').value='';
    $('specValue').value=''; $('valueHint').replaceChildren();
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
    if(row.checkTolerance) return '';
    if(row.jumperAmps) return tx('점퍼 · 최대 저항 50 mΩ · 정격 ','Jumper · 50 mΩ max · rated ')+row.jumperAmps+' A';
    if(row.PartNumber==='0402CP-4N3W-LRH') return tx('제조사 W 코드 · 250 MHz 측정','Manufacturer code W · measured at 250 MHz');
    const fields = [row.Dielectric,row.Tolerance,row.SubCategory].filter(Boolean).map(s=>s.replaceAll(' ',''));
    return esc((row.PrimarySpec || '').split(/[;,]\s*/).filter(v=>!fields.includes(v.trim().replaceAll(' ',''))).map(label).join(' · '));
}
function shortSpec(row) {
    return ['Package','Resistance','Inductance','Capacitance','Voltage','Dielectric','Tolerance']
        .filter(field=>row[field]).map(field=>esc(row[field])).join(' · ');
}
function kind(row) {
    return [label(row.SubCategory),row.sense?label('Current Sense'):'',row.AutomotiveGrade && row.AutomotiveGrade!=='No' ? row.AutomotiveGrade:'',row.SafetyClass]
        .filter(Boolean).map(esc).join(' · ');
}
function stockValue(part,manufacturer='',competitorPart='') {
    const level = stock?.levels.get(part);
    if (level) return '<strong class="stock-count">'+stockText(level)+'</strong> <small class="stock-date">'+stock.date+'</small>';
    const q=new URLSearchParams({pdcPart:part,inquiry:'Quotation',topic:'stock'});
    if (manufacturer && competitorPart) {
        q.set('manufacturer',manufacturer);
        q.set('competitorPart',competitorPart);
    }
    const text=tx('재고 문의','Check stock');
    return (!stock ? '<small>'+tx('재고 조회 오류','Stock lookup failed')+'</small><br>' : '')+
        '<a class="document-link" aria-label="'+esc(part+' '+text)+'" href="/?'+esc(q.toString())+'#contact">'+text+'</a>';
}
function requestDocument(row) {
    if(!row.PartNumber || row.stockOnly || partDocument(row)) return '';
    const q=new URLSearchParams({inquiry:'Technical',pdcPart:row.PartNumber});
    return '<a class="document-link" href="/?'+esc(q.toString())+'#contact">'+tx('규격서 요청','Request datasheet')+'</a>';
}
const DETAIL_PARTS = new Set([
    'FV31X102K102PXG', 'FV31X221K102PXG', 'FV31X222K102ECG', 'FV31X682K102ECG',
    'FV31N101J102PXG', 'FV31X471K102ECG', 'FV31X472K102ECG', 'FV43X102K202ECG', 'FV43X103K202EGG'
]);
function productRowMarkup(row) {
    const part = row.PartNumber;
    const match = compared && mode==='spec' && normalizePart(part)===normalizePart(source.part);
    const detail=detailsFor(row);
    const links = match ? inquiryLinks(part,source.manufacturer,source.competitorPart) : inquiryLinks(part);
    const code=!row.stockOnly && DETAIL_PARTS.has(part)
        ? '<a href="/parts/'+part+'">'+esc(part)+'</a>' : esc(part);
    const documents=docs(row)||requestDocument(row);
    const extra=row.Category==='MLCC' && /^T\s*=/.test(detail) ?
        '<details class="spec-detail"><summary>'+tx('두께·포장','Thickness & packing')+'</summary>'+detail+'</details>' :
        '<div class="spec-detail">'+detail+'</div>';
    const values = [
        '<strong class="part-code">'+code+'</strong><div class="part-type">'+kind(row)+'</div>',
        (row.stockOnly ? '<strong class="stock-check">'+tx('공개 재고만 확인 · 사양 확인 필요','Stock listed · verify specifications')+'</strong>'
            : '<strong>'+shortSpec(row)+'</strong>')+checkNote(row)+extra+
        (row.supplement ? '<div class="spec-detail">'+tx('제조사 자료 ','Manufacturer PDF · p. ')+row.sourcePage+tx('쪽','')+'</div>':''),
        match ? stockValue(part,source.manufacturer,source.competitorPart) : stockValue(part),
        documents+links
    ];
    return '<tr>'+values.map((v,i)=>'<td'+(i===2 && stock?.levels.has(part)?' class="listed"':'')+
        ' data-label="'+headings()[i]+'">'+v+'</td>').join('')+'</tr>';
}
function headings() {
    return [tx('품번 및 용도','Part & type'),tx('주요 사양','Specifications'),tx('공개 재고','Listed stock'),tx('자료 및 문의','Documents & inquiry')];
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
// Suppress a repeated field only when the original and *every* PDC candidate
// have the same key. In particular, a bare V rating never equals VDC or VAC.
function originalMarkup(spec,candidates,differences) {
    if (!spec) return '';
    const fields=[
        ['package',tx('크기','Size'),spec.size], ['capacitance',tx('용량','Capacitance'),spec.capacitance],
        ['voltage',tx('정격전압','Rated voltage'),spec.ratedVoltage], ['dielectric',tx('유전체','Dielectric'),spec.dielectric],
        ['tolerance',tx('허용오차','Tolerance'),spec.tolerance]
    ];
    const common=[],original=[],raw=[];
    for(const [id,name,value] of fields) {
        const key=FIELDS[id];
        const matches=candidates.every(r=>r[key] && valueKey(id,r[key])===valueKey(id,value));
        if (matches) {
            common.push([name,candidates[0][key]]);
            if (value!==candidates[0][key]) raw.push([name,value]);
        } else {
            original.push([name,value]);
            differences.push([key,name]);
        }
    }
    if(spec.height && spec.heightMaxMm) original.push([tx('높이','Height'),spec.height]);
    const note=/(?:[mk]?V)$/i.test(spec.ratedVoltage.trim()) ?
        '<div class="check-note">'+tx('원품의 AC/DC 구분이 명시되지 않았습니다. 정격 종류를 확인하세요.',
            'The original voltage does not specify AC or DC. Verify the rating before use.')+'</div>':'';
    function ratings(values) {
        return '<dl class="cross-original">'+values.map(([name,value])=>
            '<div><dt>'+name+'</dt><dd>'+esc(value)+'</dd></div>').join('')+'</dl>';
    }
    return (original.length ? '<h4>'+tx('원품 사양','Original specifications')+'</h4>'+ratings(original) : '')+note+
        (common.length ? '<h4 class="cross-shared">'+tx('원품과 PDC 후보의 공통 사양','Shared by original and PDC candidates')+'</h4>'+ratings(common) : '')+
        (raw.length ? '<details class="original-values"><summary>'+tx('원품 표기 보기','Original notation')+'</summary>'+ratings(raw)+'</details>' : '');
}
function heightNote(row,spec) {
    if(!spec?.heightMaxMm || !/^\d+(?:\.\d+)?$/.test(spec.heightMaxMm)) return '';
    const m=/(?:^|;\s*)T\s*=\s*(\d+(?:\.\d+)?)\s*[±+]\s*(\d+(?:\.\d+)?)(?:\s*\/\s*-\s*\d+(?:\.\d+)?)?\s*mm\b/.exec(row.PrimarySpec||'');
    if(!m) return '';
    // Compare integer micrometres; avoid warning on equal decimal bounds.
    const toUm=n=>Math.round(Number(n)*1000);
    const limit=toUm(m[1])+toUm(m[2]);
    if(limit<=toUm(spec.heightMaxMm)) return '';
    return '<div class="check-note"><strong>'+tx('장착 높이 확인','Check clearance')+'</strong><br>'+
        tx('원품 상한 ','Original max. ')+esc(spec.heightMaxMm)+' mm · '+tx('후보 상한 ','PDC max. ')+(limit/1000)+' mm</div>';
}


function aecCandidate(row) {
    return row.AutomotiveGrade==='AEC-Q200';
}
function crossGroupMarkup({manufacturer,part,candidates,spec}) {
    const differences=[];
    const original=originalMarkup(spec,candidates,differences);
    function candidate(row) {
        const q=new URLSearchParams({part:row.PartNumber,manufacturer,competitorPart:part});
        const grade=aecCandidate(row) ? '' : '<div class="grade-check">'+tx('<b>AEC-Q200</b> 확인 필요','Verify <b>AEC-Q200</b> status')+'</div>';
        const individual=spec ? differences.map(([key,name])=>name+' '+esc(row[key]||tx('확인 필요','Check'))).join(' · ') : shortSpec(row);
        return '<li><div><a class="part-code" href="?'+esc(q.toString())+'">'+esc(row.PartNumber)+'</a>'+
            heightNote(row,spec)+checkNote(row)+'<div class="cross-type'+(aecCandidate(row)?' grade-valid':'')+'">'+kind(row).replace('AEC-Q200','<b>AEC-Q200</b>')+'</div>'+grade+
            '</div><div>'+(individual?'<div class="candidate-ratings">'+individual+'</div>':'')+'<div class="spec-detail">'+detailsFor(row)+'</div>'+
            docs(row)+'</div><div>'+stockValue(row.PartNumber,manufacturer,part)+inquiryLinks(row.PartNumber,manufacturer,part)+'</div></li>';
    }
    const firstAEC=(manufacturer==='Yageo' && part.startsWith('AC') || manufacturer==='Samsung' || spec?.automotive===true)
        && candidates.some(aecCandidate) && candidates.some(row=>!aecCandidate(row));
    if (firstAEC) candidates.sort((a,b)=>Number(aecCandidate(b))-Number(aecCandidate(a)));
    const grade=spec?.automotive===true ? ' <span>· '+tx('자동차용','Automotive')+'</span>' : '';
    const note=firstAEC ? tx(' · AEC-Q200 표기 제품 우선',' · AEC-Q200 listed first') : '';
    return '<article class="cross-group"><h3><strong>'+esc(makerLabel(manufacturer))+' · '+esc(part)+grade+'</strong>'+
        sourceLink(manufacturer,part,spec)+'</h3>'+original+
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
        '<a class="btn'+(mode==='spec' && queries.spec ? ' secondary':'')+'" href="/?'+esc(q.toString())+'#contact">'+tx('사양·재고 문의','Ask about this part')+'</a></div>';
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
        const needsVoltage=!!$('voltageOptions').childElementCount;
        statusEl.textContent=needsVoltage ?
            tx('정격전압의 AC 또는 DC 구분을 확인하고 선택하세요. ','Choose the AC or DC rating for ')+unsupported :
            tx('지원하지 않는 조건입니다. 단위와 값을 확인하거나 해당 필터를 해제하세요. ',
               'Check the units and value or remove this unsupported filter. ')+unsupported;
        // Old URLs can still lead to a conflicting SKU without claiming a match.
        const pendingPart=filters.tolerance && catalog.find((r,i)=>r.pendingTolerance &&
            valueKey('tolerance',r.pendingTolerance)===valueKey('tolerance',filters.tolerance) &&
            (!query||r.key.includes(query)) && FILTER_IDS.every(id=>id==='tolerance'||!filters[id]||
                hasBit(lists.get(id).masks.get(filters[id])||emptyBits,i)));
        const review=pendingPart ? '<div class="check-note">'+
            tx('기존 허용오차는 제조사 확인 중으로 검색 결과에서 제외했습니다. ','Previous tolerance under review. Excluded from matches. ')+
            '<a href="?part='+encodeURIComponent(pendingPart.PartNumber)+'">'+esc(pendingPart.PartNumber)+' ↗</a></div>' : '';
        resultsEl.innerHTML=review+help(unsupported,true);
        return;
    }
    if(!query && !browseAll && !Object.values(filters).some(Boolean)) {
        statusEl.textContent=tx('품번의 일부를 입력하거나 필터를 선택하세요.','Enter part of a number or select a filter.');
        return;
    }
    const selected=Object.entries(filters).filter(([,v])=>v);
    const rows=catalog.filter((_,i)=>hasBit(selectedBits,i));
    if (query) rows.sort((a,b)=>Number(b.key===query)-Number(a.key===query));
    const pattern=feSearchPattern(queries.spec);
    const matches=ranges.filter((_,i)=>hasBit(selectedBits,catalog.length+i)).map(row=>{
        const code=pattern[13];
        if (!code||code==='*') return row;
        return {...row,Codes:code,Thickness:row.Thickness.split(' / ')[row.Codes.indexOf(code)]};
    });
    const listed=query ? (stock?.items||[]).filter(([part])=>normalizePart(part)===query && !lookupOriginal(part)) : [];
    if(listed.length && !selected.length) {
        statusEl.textContent=tx('공개 재고에서 찾았습니다. 사양이 확인되기 전에는 필터 결과에 포함되지 않습니다.',
            'Found in listed stock. This part is excluded from specification filters pending verification.');
        renderRows(listed.map(([part])=>stockOnlyRow(part)));
        return;
    }
    if(!rows.length && !matches.length) {
        statusEl.textContent=partial ? tx('일부 자료를 불러오지 못했습니다. 다시 시도해 주세요.','Some data could not be loaded. Please retry.') :
            query && !selected.length ? tx('등록 사양이 없습니다. 같은 품번으로 공개 재고를 확인해 보세요.',
               'No catalog match. Check listed stock for this number.') :
            tx('일치하는 등록 품번이 없습니다. 조건 하나를 해제하거나 필요한 사양을 문의하세요.',
               'No listed parts match. Remove one filter or ask about your requirements.');
        const relax=selected.map(([id,value])=>'<button type="button" class="page-btn" data-remove="'+id+'">'+
                esc(label(value))+tx(' 해제',' · Remove')+'</button>');
        if(query) relax.unshift('<button type="button" class="btn" data-stock="'+esc(queries.spec)+'">'+tx('같은 품번으로 재고 확인','Check stock for this number')+'</button>',
            '<button class="page-btn" type="button" data-clear-part>'+tx('품번 지우기','Clear part number')+'</button>');
        resultsEl.innerHTML='<div class="recovery">'+relax.join('')+'</div>'+help(queries.spec||selected.map(([,v])=>v).join(' '),selected.length+Number(Boolean(query))>1);
        return;
    }
    const total=rows.length.toLocaleString();
    statusEl.textContent=tx('등록 품번 '+total+'개',englishCount(rows.length,'catalog part'))+
        (matches.length ? tx(' · FE 참고 규격 '+matches.length+'개',' · '+englishCount(matches.length,'FE reference rating')) : '')+
        (compared && query ? tx(' · 비교 품번 ',' · Compared with ')+makerLabel(source.manufacturer)+' '+source.competitorPart : '');
    renderRows(rows);
    if(matches.length) renderFeRanges(matches,Boolean(query||filters.series||filters.subcategory||!rows.length));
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
    statusEl.textContent=tx('공개 재고 '+matches.length+'건',englishCount(matches.length,'listed item'))+' · '+date;
    renderRows(matches.map(([part])=>lookupOriginal(part)||stockOnlyRow(part)));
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
        const hv=new URLSearchParams({mode:'cross',competitorPart:queries.cross,lang:root.lang});
        if(maker) hv.set('manufacturer',maker);
        const alternate=query ? '<a class="page-btn" href="/products/mlcc/hv-mlcc.html?'+esc(hv.toString())+'#product-search">'+
            tx('같은 품번으로 FM·FV 고전압 비교','Check this part in FM / FV high voltage')+'</a>' : '';
        resultsEl.innerHTML='<div class="recovery"><button type="button" class="page-btn" data-clear-cross>'+tx('검색 초기화','Reset search')+'</button>'+
            alternate+'</div>'+help([maker,queries.cross].filter(Boolean).join(' '));
        return;
    }
    const total=rows.reduce((sum,g)=>sum+g.candidates.length,0);
    statusEl.textContent=tx('타사 품번 '+rows.length.toLocaleString()+'개 · PDC 비교 후보 '+total.toLocaleString()+'개. 적용 전에 용도와 인증, 상세 사양을 확인하세요.',
        englishCount(rows.length,'competitor part')+' · '+englishCount(total,'PDC candidate')+' with similar key specs. Check the application, approvals and specifications before substitution.');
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
    $('skipToSearch').href='#'+inputs[mode];
    document.querySelectorAll('.tab').forEach(b=>{
        b.tabIndex=b.dataset.pane===mode?0:-1;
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
        refreshFilters();
        browseAll=!queries.spec && !Object.values(filters).some(Boolean);
        if (normalizePart(queries.spec)!==normalizePart(source.part)) compared=false;
        if (jump && mobile.matches) {
            $('catalogFilters').open=false;
            positionFilterBar();
        }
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
            if (name==='spec') {
                compared=false; browseAll=false;
                if (!pending.spec && ready) refreshFilters();
                else if (pending.spec) {
                    $('quickResults').textContent=tx('결과 보기','View results');
                    $('filterCount').textContent=tx('검색 대기','Not searched');
                }
            }
            pages[name]=1; render();
        };
        $(forms[name]).onsubmit=e=>{e.preventDefault(); submitSearch(mobile.matches);};
    }
    FILTER_IDS.forEach(id=>$(id).onchange=()=>changeFilter(id));
    $('manufacturer').onchange=()=>{
        maker=$('manufacturer').value; updateCrossPlaceholder(); pages.cross=1; pending.cross=false; allCross=false; render();
    };
    $('findValue').onsubmit=valueSearch;
    $('specValue').oninput=()=>{$('valueHint').replaceChildren();};
    $('clearFilters').onclick=resetSpec;
    $('catalogFilters').addEventListener('toggle',positionFilterBar);
    $('quickResults').onclick=$('filterSearch').onclick=()=>submitSearch(true);
    // One keyboard stop for search mode, then the active pane's first input.
    document.querySelector('.tabs').onkeydown=e=>{
        const i=modes.indexOf(mode), n=modes.length;
        const keys={ArrowLeft:(i+n-1)%n,ArrowRight:(i+1)%n,Home:0,End:n-1};
        if(!Object.hasOwn(keys,e.key) || e.altKey || e.ctrlKey || e.metaKey) return;
        e.preventDefault();
        const tab=document.querySelector('[data-pane="'+modes[keys[e.key]]+'"]');
        tab.click(); tab.focus();
    };
    document.querySelectorAll('.tab').forEach(tab=>tab.onclick=()=>{activate(tab.dataset.pane);render();});
    document.querySelectorAll('[data-set-lang]').forEach(b=>b.addEventListener('click',()=>setLanguage(b.dataset.setLang)));
    document.querySelector('.catalog').addEventListener('click',event=>{
        const button=event.target.closest('button');
        if (!button) return;
        const data=button.dataset;
        if ('choose' in data) {
            chooseFilter(data.choose,data.value);
        } else if ('clearPart' in data) {
            if (!Object.values(filters).some(Boolean)) return resetSpec();
            $('partNumber').value='';
            submitSearch();$('partNumber').focus();
        } else if ('stock' in data) {
            activate('stock'); $('stockPartNumber').value=data.stock; submitSearch(); $('stockPartNumber').focus();
        } else if (data.step) {
            pages[mode]+=Number(data.step); render(true);
        } else if (data.remove) {
            $(data.remove).value=''; changeFilter(data.remove);
            const field=$(data.remove);
            if (mobile.matches && !$('catalogFilters').open) $('partNumber').focus();
            else if (mobile.matches || field.closest('.field').hidden) $('specValue').focus();
            else field.focus();
        } else if ('reset' in data) resetSpec();
        else if ('clearCross' in data) {
            maker=''; $('manufacturer').value=''; $('competitorPart').value=''; queries.cross=''; updateCrossPlaceholder();
            pages.cross=1; allCross=false; render(); $('competitorPart').focus();
        }
    });
    addEventListener('pagehide',remember);
    document.addEventListener('click',e=>{if(e.target.closest('a[href]')) remember();},true);
    mobile.addEventListener('change',()=>{$('catalogFilters').open=!mobile.matches;$('featuredStock').open=!mobile.matches;positionFilterBar();});
}
async function initSearch() {
    setLanguage(window.ceranixLanguage.read());
    activate(mode);
    $('catalogFilters').open=!mobile.matches || Boolean(saved?.open && saved?.mobile);
    $('featuredStock').open=saved?.mobile===mobile.matches ? saved.featured : !mobile.matches;
    $('findValue').inert=true;
    events();
    statusEl.textContent=tx('제품 정보를 불러오고 있습니다.','Loading catalog.');
    const stockRequest=loadStock().catch(()=>null);
    const crossRequest=crossIndex().catch(()=>[]);
    const supplementRequest=fetch('/data/datasheet-specifications.json',{cache:'no-cache'}).then(r=>r.ok?r.json():null).catch(()=>null);
    const [manifest, bundle] = await Promise.all([
        fetchText(MANIFEST_FILE).catch(()=>{partial=true;return '';}),
        loadPack().catch(()=>null)
    ]);
    const files=parseCSV(manifest).filter(r=>r.File!=='products-csr.csv');
    const pack = bundle?.['product-manifest.csv']?.replace(/^\uFEFF/,'')===manifest &&
        typeof bundle['fe-ranges.csv']==='string' && files.every(r=>typeof bundle[r.File]==='string')
        ? bundle : null;
    const load = file => loadProductFile(file,pack).catch(()=>{partial=true;return [];});
    const rangeRequest=load('fe-ranges.csv');
    const rows=await Promise.all(files.map(row=>load(row.File)));
    const supplement=await supplementRequest;
    stock=await stockRequest;
    refs=await crossRequest;
    if(!supplement) partial=true;
    catalog=eligibleCatalog(rows,supplement);
    for (const row of catalog) row.key=normalizePart(row.PartNumber);
    byPart=new Map(catalog.map(row=>[row.key,row]));
    ranges=(await rangeRequest).map(row=>({...row,Category:'MLCC',Series:'FE',SubCategory:'Stacked Capacitors'}));
    facets=catalog.concat(ranges);
    if (!saved && mode==='cross') parseCrossInput();
    buildFilters();
    mapLocation();
    ready=true;
    $('findValue').inert=false;
    await render();
    if (saved?.scroll) requestAnimationFrame(()=>scrollTo({top:saved.scroll,behavior:'instant'}));
}
initSearch().catch(error=>{
    statusEl.textContent=tx('검색을 시작하지 못했습니다. 페이지를 새로고침하세요.','Unable to start search. Reload the page.');
    console.error(error);
});
