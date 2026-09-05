// content.js
const ICONS = {
    local: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>`,
    album: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 002-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>`
};

chrome.storage.sync.get(['filterMode', 'filterSites'], (items) => {
    const mode = items.filterMode || 'all';
    const sites = (items.filterSites || '').split(' ').filter(s => s);
    const url = window.location.href;

    let allowed = true;
    if (mode === 'include') {
        allowed = sites.some(s => url.includes(s));
    } else if (mode === 'exclude') {
        allowed = !sites.some(s => url.includes(s));
    }

    if (allowed) {
        initExtension();
    }
});

function initExtension() {
    window.mySpaceSelectedCount = 0;
    
    // Listen for cross-frame messages routed through Background
    chrome.runtime.onMessage.addListener((msg) => {
        if (msg.type === 'MYSPACE_UPDATE_SELECTION_BUTTONS') {
            window.mySpaceSelectedCount += msg.delta;
            const btnSelLocal = document.getElementById('my-space-btn-sel-local');
            const btnSelApp = document.getElementById('my-space-btn-sel-app');
            const disabled = window.mySpaceSelectedCount <= 0;
            if (btnSelLocal) {
                btnSelLocal.disabled = disabled;
                btnSelLocal.style.opacity = disabled ? '0.5' : '1';
                btnSelLocal.style.cursor = disabled ? 'not-allowed' : 'pointer';
            }
            if (btnSelApp) {
                btnSelApp.disabled = disabled;
                btnSelApp.style.opacity = disabled ? '0.5' : '1';
                btnSelApp.style.cursor = disabled ? 'not-allowed' : 'pointer';
            }
        }
        if (msg.type === 'MYSPACE_RESET_SELECTION_BUTTONS') {
            window.mySpaceSelectedCount = 0;
            const btnSelLocal = document.getElementById('my-space-btn-sel-local');
            const btnSelApp = document.getElementById('my-space-btn-sel-app');
            if (btnSelLocal) {
                btnSelLocal.disabled = true;
                btnSelLocal.style.opacity = '0.5';
                btnSelLocal.style.cursor = 'not-allowed';
            }
            if (btnSelApp) {
                btnSelApp.disabled = true;
                btnSelApp.style.opacity = '0.5';
                btnSelApp.style.cursor = 'not-allowed';
            }
        }
    });

    const observer = new MutationObserver(mutations => {
        injectGlobalButtons();
        mutations.forEach(m => {
            m.addedNodes.forEach(node => {
                if (node.tagName === 'IMG') injectOverlay(node);
                else if (node.querySelectorAll) {
                    node.querySelectorAll('img').forEach(injectOverlay);
                }
            });
        });
    });

    observer.observe(document.body, { childList: true, subtree: true });
    document.querySelectorAll('img').forEach(injectOverlay);
    injectGlobalButtons();
}

function injectGlobalButtons() {
    if (document.getElementById('my-space-global-actions')) return;
    // The user mentioned id^=shareLinkOuterCtn
    const shareCtn = document.querySelector('[id^="shareLinkOuterCtn"]');
    if (!shareCtn) return;

    const actionContainer = document.createElement('div');
    actionContainer.id = 'my-space-global-actions';
    actionContainer.style.marginTop = '15px';
    actionContainer.style.marginBottom = '15px';
    actionContainer.style.display = 'flex';
    actionContainer.style.gap = '10px';
    actionContainer.style.justifyContent = 'center';
    actionContainer.style.position = 'sticky';
    actionContainer.style.top = '10px';
    actionContainer.style.zIndex = '9999999';
    actionContainer.style.backgroundColor = 'rgba(15, 23, 42, 0.9)';
    actionContainer.style.padding = '10px';
    actionContainer.style.borderRadius = '8px';
    actionContainer.style.boxShadow = '0 4px 6px rgba(0,0,0,0.3)';
    actionContainer.style.backdropFilter = 'blur(4px)';

    function createBtn(id, text, bg, color, action, isSelectionBtn) {
        const btn = document.createElement('button');
        btn.id = id;
        btn.innerText = text;
        btn.style.padding = '10px 20px';
        btn.style.backgroundColor = bg;
        btn.style.color = color;
        btn.style.border = '1px solid ' + color;
        btn.style.borderRadius = '5px';
        btn.style.cursor = isSelectionBtn ? 'not-allowed' : 'pointer';
        btn.style.fontWeight = 'bold';
        if (isSelectionBtn) {
            btn.disabled = true;
            btn.style.opacity = '0.5';
        }
        btn.onclick = (e) => {
            e.preventDefault();
            if (btn.disabled) return;
            const ogText = btn.innerText;
            btn.innerText = "...";
            chrome.runtime.sendMessage({ action: action });
            setTimeout(() => btn.innerText = ogText, 2000);
        };
        return btn;
    }

    const btnDownAll = createBtn('my-space-btn-down', 'Download ALL', '#334155', 'white', 'TRIGGER_BULK_DOWNLOAD', false);
    const btnSyncApp = createBtn('my-space-btn-app', 'Sync ALL to App', '#38bdf8', '#0f172a', 'TRIGGER_BULK_SAVE_APP', false);
    
    const btnSelLocal = createBtn('my-space-btn-sel-local', 'Download Selected', '#8b5cf6', 'white', 'TRIGGER_BULK_DOWNLOAD_SELECTED', true);
    const btnSelApp = createBtn('my-space-btn-sel-app', 'Sync Selected to App', '#10b981', '#0f172a', 'TRIGGER_BULK_SAVE_APP_SELECTED', true);

    // INJECT DYNAMIC ALBUM SELECTOR
    const albumContainer = document.createElement('div');
    albumContainer.style.display = 'flex';
    albumContainer.style.gap = '5px';
    
    const albumSelect = document.createElement('select');
    albumSelect.id = 'my-space-album-select';
    albumSelect.style = 'padding: 5px; border-radius: 5px; border: 1px solid #38bdf8; background: #0f172a; color: white; outline: none; font-size: 14px;';
    albumSelect.innerHTML = '<option value="">(Default Album)</option><option value="NEW">+ New Album</option>';
    
    const albumInput = document.createElement('input');
    albumInput.id = 'my-space-album-input';
    albumInput.type = 'text';
    albumInput.placeholder = 'Type Album Name...';
    albumInput.style = 'padding: 5px; border-radius: 5px; border: 1px solid #38bdf8; background: #0f172a; color: white; display: none; font-size: 14px;';
    
    albumSelect.onchange = () => {
        albumInput.style.display = albumSelect.value === 'NEW' ? 'block' : 'none';
    };

    // Fetch existing albums safely via Background proxy
    chrome.runtime.sendMessage({ action: 'FETCH_ALBUMS' }, (response) => {
        if (response && response.success && Array.isArray(response.data)) {
            response.data.forEach(al => {
                const opt = document.createElement('option');
                opt.value = opt.innerText = al.title;
                albumSelect.appendChild(opt);
            });
            chrome.storage.local.get(['activeSessionTitle'], (items) => {
                if(items.activeSessionTitle && Array.from(albumSelect.options).find(o=>o.value===items.activeSessionTitle)) {
                    albumSelect.value = items.activeSessionTitle;
                }
            });
        }
    });

    albumContainer.appendChild(albumSelect);
    albumContainer.appendChild(albumInput);

    actionContainer.appendChild(albumContainer);
    actionContainer.appendChild(btnSelLocal);
    actionContainer.appendChild(btnSelApp);
    actionContainer.appendChild(btnDownAll);
    actionContainer.appendChild(btnSyncApp);
    shareCtn.insertAdjacentElement('afterend', actionContainer);
}

function injectOverlay(img) {
    if (img.dataset.mySpaceInjected === "true") return;
    if (img.width < 64 || img.height < 64) return;

    img.dataset.mySpaceInjected = "true";

    const parent = img.parentElement;
    if (window.getComputedStyle(parent).position === 'static') {
        parent.style.position = 'relative';
    }
    parent.classList.add('my-space-wrapper');

    const overlay = document.createElement('div');
    overlay.className = 'my-space-overlay';
    if (img.id === 'resultImgEl' || window.getComputedStyle(img).position === 'fixed') {
        overlay.style.position = 'fixed';
    }

    // Local Download Button
    const btnLocal = document.createElement('button');
    btnLocal.className = 'my-space-btn';
    btnLocal.title = "تحميل مباشر (Local Download)";
    btnLocal.innerHTML = ICONS.local;
    btnLocal.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        chrome.runtime.sendMessage({
            action: 'LOCAL_DOWNLOAD',
            data: { url: img.src, filename: `DirectDownload_${Date.now()}.png` }
        });
        btnLocal.style.color = "#22c55e"; // Green check
        setTimeout(() => btnLocal.style.color = "#38bdf8", 2000);
    };

    // Album Download Button
    const btnAlbum = document.createElement('button');
    btnAlbum.className = 'my-space-btn';
    btnAlbum.title = "حفظ في الألبوم النشط (Save to Album)";
    btnAlbum.innerHTML = ICONS.album;
    btnAlbum.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        
        btnAlbum.innerHTML = "..."; 
        const payload = await preparePayload(img);

        // Delegate to background script to avoid Mixed Content (https -> http) errors
        chrome.runtime.sendMessage({
            action: 'API_SAVE_SINGLE_IMAGE',
            payload: payload
        }, (response) => {
            if (response && response.success) {
                btnAlbum.innerHTML = "✔";
            } else {
                console.error("Save to App Failed:", response ? response.error : "Unknown Extension Error");
                btnAlbum.innerHTML = "Err";
            }
            setTimeout(() => btnAlbum.innerHTML = ICONS.album, 2000);
        });
    };

    overlay.appendChild(btnLocal);
    overlay.appendChild(btnAlbum);
    
    parent.appendChild(overlay);

    // Image Selection Tracking
    img.style.cursor = 'pointer';
    img.addEventListener('click', (e) => {
        if (img.classList.contains('my-space-downloaded')) return;
        img.classList.toggle('my-space-selected');
        const isSelected = img.classList.contains('my-space-selected');
        chrome.runtime.sendMessage({ action: 'MYSPACE_SELECTION_UPDATED', delta: isSelected ? 1 : -1 });
    });
}

async function preparePayload(img) {
    let srcToSend = img.src;
    if (!srcToSend.startsWith('data:')) {
        try {
            const canvas = document.createElement('canvas');
            canvas.width = img.naturalWidth || img.width;
            canvas.height = img.naturalHeight || img.height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0);
            srcToSend = canvas.toDataURL('image/png');
        } catch(e) {}
    }

    const rawMeta = img.title || img.alt || "";
    let metaObj = {};

    if (rawMeta.includes("prompt=")) {
         // Using [\s\S] to match newlines correctly instead of just .
         const pMatch = rawMeta.match(/prompt=([\s\S]*?)(?:\s+negativePrompt=|\s+guidanceScale=|\s+seed=|$)/i);
         const nMatch = rawMeta.match(/negativePrompt=([\s\S]*?)(?:\s+guidanceScale=|\s+seed=|$)/i);
         const sMatch = rawMeta.match(/seed[=:\s]+([-\w\d]+)/i);

         if (pMatch) metaObj.prompt = pMatch[1].trim();
         if (nMatch) metaObj.negative_prompt = nMatch[1].trim();
         if (sMatch) metaObj.seed = sMatch[1];
    } else {
        metaObj.prompt = rawMeta;
    }

    let genPrompt = "";
    let genNeg = "";
    const mainCtn = document.querySelector('[id^="userInputsCtn"]');
    if (mainCtn) {
        const pEl = mainCtn.querySelector(':scope > div:nth-child(2) > div > div.input-wrapper > div:nth-child(1) > textarea');
        if (pEl) genPrompt = pEl.value;
        const nEl = mainCtn.querySelector(':scope > div:nth-child(5) > div > div.input-wrapper > div > textarea');
        if (nEl) genNeg = nEl.value;
    }

    // EXTRACT GLOBAL SEED FROM EXACT SELECTOR
    const seedInput = document.querySelector('input[data-text-to-append*="seed"]');
    if (seedInput) {
        const textToAppend = seedInput.getAttribute('data-text-to-append') || "";
        const sMatch = textToAppend.match(/seed:::([-\w\d]+)/i) || textToAppend.match(/seed[:=]\s*([-\w\d]+)/i);
        if (sMatch) metaObj.seed = sMatch[1];
    }

    // Determine targeted album
    let sessionTitle = "Quick Save Album";
    const injectedSelect = document.getElementById('my-space-album-select');
    const injectedInput = document.getElementById('my-space-album-input');
    
    if (injectedSelect) {
        if (injectedSelect.value === 'NEW' && injectedInput && injectedInput.value.trim()) {
            sessionTitle = injectedInput.value.trim();
        } else if (injectedSelect.value && injectedSelect.value !== 'NEW') {
            sessionTitle = injectedSelect.value;
        } else {
            const storage = await chrome.storage.local.get(['activeSessionTitle']);
            sessionTitle = storage.activeSessionTitle || document.title;
        }
    } else {
        const storage = await chrome.storage.local.get(['activeSessionTitle']);
        sessionTitle = storage.activeSessionTitle || document.title;
    }

    return {
        src: srcToSend,
        metadata: {
            title: sessionTitle,
            prompt: genPrompt,
            negative_prompt: genNeg,
            generator_url: window.location.href,
            notes: "Direct Save from Extension Injector",
            image_meta: { "0": metaObj } 
        }
    };
}
