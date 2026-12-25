(() => {
    const $ = id => document.getElementById(id);
    const english = () => document.documentElement.lang === 'en';
    const params = new URLSearchParams(location.search);
    function value(key) {
        return (params.get(key) || '').replace(/[\u0000-\u001f\u007f]/g,'').trim().slice(0,120);
    }
    const product = value('pdcPart');
    const brand = value('manufacturer');
    const other = value('competitorPart');
    const type = $('type');
    const part = $('part');
    const inquiry = value('inquiry');
    const stockRequest = inquiry === 'Quotation' && value('topic') === 'stock';
    const message = $('message');
    // Keep the existing inquiry_type value for the receiving form.
    if (stockRequest) {
        const quote = type.querySelector('option[value="Quotation"]');
        quote.dataset.ko = '재고·납기 문의';
        quote.dataset.en = 'Check stock and lead time';
        quote.textContent = english() ? quote.dataset.en : quote.dataset.ko;
    }
    const stockPrompts = ['재고 수량과 납기를 확인해 주세요.', 'Please confirm the available quantity and lead time.'];
    let edited = false;
    message.addEventListener('input', () => { edited = true; });
    const titles = [
        ['견적·샘플·기술 문의', 'Quotes, samples & support'],
        ['견적 문의','Request a quote'], ['샘플 요청','Request a sample'],
        ['기술 문의','Technical inquiry'], ['기타 문의','Other inquiries']
    ];
    if (['Sample','Quotation','Technical','Other'].includes(inquiry)) type.value = inquiry;
    if (product || other) {
        part.value = [product ? 'PDC ' + product : '', [brand,other].filter(Boolean).join(' ')].filter(Boolean).join(' / ');
    }
    function updateSelection() {
        const text = part.value.trim();
        $('selected-part').hidden = !text;
        $('selected-part-value').textContent = text;
        const isStock = stockRequest && type.value === 'Quotation';
        if (stockRequest && !edited && (!message.value || stockPrompts.includes(message.value))) {
            message.value = isStock ? stockPrompts[english() ? 1 : 0] : '';
        }
        const title = isStock ? ['재고·납기 문의','Check stock and lead time'] : titles[type.selectedIndex] || titles[0];
        $('inquiry-heading').querySelectorAll('[data-lang]').forEach(el => {
            el.textContent = title[el.dataset.lang === 'en' ? 1 : 0];
        });
    }
    part.addEventListener('input', updateSelection);
    type.addEventListener('change', updateSelection);
    window.addEventListener('pageshow', updateSelection);
    updateSelection();
    // Never deliver a real message when exercising the internal preview.
    if (['localhost','127.0.0.1','[::1]'].includes(location.hostname)) {
        const form = $('contactForm');
        form.addEventListener('submit', event => event.preventDefault());
        form.querySelector('[type=submit]').disabled = true;
        $('preview-note').hidden = false;
    }

    const video = document.querySelector('.hero-video');
    const toggle = $('video-toggle');
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    function showState() {
        const paused = video.paused;
        $('video-label').textContent = english() ? (paused ? 'Play video' : 'Pause video') :
            (paused ? '영상 재생' : '영상 정지');
        toggle.classList.toggle('paused', paused);
    }
    function localize() {
        $('home-part').placeholder = english() ? 'PDC part number' :
            (innerWidth <= 560 ? 'PDC 품번 입력' : 'PDC 품번 입력 또는 전체 검색');
        showState();
        updateSelection();
    }
    new MutationObserver(localize).observe(document.documentElement, {attributes:true,attributeFilter:['lang']});
    matchMedia('(max-width:560px)').addEventListener('change',localize);
    motion.addEventListener('change', e => { if (e.matches) video.pause(); });
    for (const event of ['play','pause']) video.addEventListener(event, showState);
    toggle.addEventListener('click', () => {
        if (video.paused) video.play().catch(showState);
        else video.pause();
    });
    localize();
    toggle.hidden = false;
    const connection = navigator.connection;
    const limited = connection?.saveData || ['slow-2g','2g','3g'].includes(connection?.effectiveType);
    if (!limited && !motion.matches && !location.hash) {
        window.addEventListener('load', () => {
            if (!motion.matches && !document.hidden && video.paused && !video.currentTime) video.play().catch(showState);
        }, {once:true});
    }
})();
