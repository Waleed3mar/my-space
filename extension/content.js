// content.js
const ICONS = {
    local: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>`,
    album: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2"><path stroke-linecap="round" stroke-linejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 002-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>`
};

let companionSettings = null;
let videoClipperOnline = false;
let videoClipperOutboxCount = 0;

function normalizeCurrentSite(value = window.location.href) {
    try {
        return new URL(value).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
        return '';
    }
}

function isSiteAllowedByRules(rules, site = normalizeCurrentSite()) {
    if (!site) return false;
    const mode = rules?.mode || 'all';
    const included = Array.isArray(rules?.include) ? rules.include : [];
    const excluded = Array.isArray(rules?.exclude) ? rules.exclude : [];
    if (mode === 'include') return included.includes(site);
    if (mode === 'exclude') return !excluded.includes(site);
    return true;
}

async function loadCompanionSettings() {
    const response = await chrome.runtime.sendMessage({ action: 'GET_COMPANION_SETTINGS' });
    if (!response?.success) throw new Error(response?.error || 'Unable to load My Space extension settings.');
    companionSettings = response.settings;
    return companionSettings;
}

async function initializeCompanion() {
    try {
        await loadCompanionSettings();
        syncImageCaptureActivation();
        if (window.top === window && isSiteAllowedByRules(companionSettings.videoSites)) {
            await initVideoClipper();
        }
    } catch (err) {
        console.error('My Space Companion initialization failed:', err);
    }
}

function initExtension() {
    if (window.__mySpaceImageCaptureReady) return;
    window.__mySpaceImageCaptureReady = true;
    window.mySpaceSelectedCount = 0;
    
    // Listen for cross-frame messages routed through Background
    if (!window.__mySpaceImageMessageListenerReady) chrome.runtime.onMessage.addListener((msg) => {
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
    window.__mySpaceImageMessageListenerReady = true;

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
    window.__mySpaceImageObserver = observer;

    observer.observe(document.body, { childList: true, subtree: true });
    document.querySelectorAll('img').forEach(injectOverlay);
    injectGlobalButtons();
}

function teardownImageExtension() {
    window.__mySpaceImageObserver?.disconnect();
    window.__mySpaceImageObserver = null;
    document.getElementById('my-space-global-actions')?.remove();
    document.querySelectorAll('.my-space-overlay').forEach(node => node.remove());
    document.querySelectorAll('img[data-my-space-injected]').forEach(img => delete img.dataset.mySpaceInjected);
    window.__mySpaceImageCaptureReady = false;
}

function syncImageCaptureActivation() {
    if (isSiteAllowedByRules(companionSettings?.imageSites)) initExtension();
    else if (window.__mySpaceImageCaptureReady) teardownImageExtension();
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
            btn.disabled = true;
            chrome.runtime.sendMessage({ action: action }, (response) => {
                const failed = Boolean(chrome.runtime.lastError || !response?.success);
                if (failed) {
                    const error = chrome.runtime.lastError?.message || response?.error || 'Operation failed';
                    console.error('My Space bulk action failed:', error);
                    btn.innerText = "Err";
                    btn.disabled = false;
                    if (isSelectionBtn) {
                        btn.style.opacity = '1';
                        btn.style.cursor = 'pointer';
                    }
                } else {
                    btn.innerText = response.processed === 0 ? "0" : "✔";
                }
                setTimeout(() => {
                    btn.innerText = ogText;
                    if (!isSelectionBtn) btn.disabled = false;
                }, 2000);
            });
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
    btnLocal.title = 'Download locally';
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
    btnAlbum.title = 'Save to the active album';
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


// ---------------------------------------------------------------------------
// VIDEO CLIPPER
// ---------------------------------------------------------------------------

const VIDEO_PAGE_URL = window.location.href.split('#')[0];
const VIDEO_CLIPPER_KEY = `mySpaceVideoClipper:${VIDEO_PAGE_URL}`;
const VIDEO_DRAFT_KEY = VIDEO_PAGE_URL;
let videoClipperState = null;
let videoClipperPanelVisible = true;
let videoClipperClearConfirmTimer = null;
let videoClipperDragging = null;

function createEmptyVideoClipperState() {
    return {
        sourceUrl: '',
        sourceEntryUrl: '',
        sourceMeta: '',
        globalTag: '',
        segments: [],
        segmentLines: [],
        pendingStart: null,
        pendingStartSeconds: null,
        processedAt: null,
        processedMode: '',
        updatedAt: Date.now()
    };
}

function parseVideoClipperTimeText(value) {
    const raw = String(value === undefined || value === null ? '' : value).trim();
    if (!raw) return null;

    if (raw.includes(':')) {
        const parts = raw.replace(',', '.').split(':');
        if (parts.length < 2 || parts.length > 3) return null;
        const numbers = parts.map(Number);
        if (numbers.some(number => !Number.isFinite(number) || number < 0)) return null;
        const values = parts.length === 3 ? numbers : [0, numbers[0], numbers[1]];
        return values[0] * 3600 + values[1] * 60 + values[2];
    }

    const parts = raw.replace(',', '.').split('.');
    if (parts.some(part => part === '' || !/^\d+$/.test(part))) return null;
    const numbers = parts.map(Number);
    if (numbers.length === 1) return numbers[0];
    if (numbers.length === 2) return numbers[0] * 60 + numbers[1];
    if (numbers.length === 3) return numbers[0] * 3600 + numbers[1] * 60 + numbers[2];
    return null;
}

function formatVideoClipperTime(totalSeconds) {
    const total = Math.max(0, Number(totalSeconds) || 0);
    const rounded = Math.round(total * 1000) / 1000;
    const wholeSeconds = Math.floor(rounded);
    const fraction = rounded - wholeSeconds;
    const hours = Math.floor(wholeSeconds / 3600);
    const minutes = Math.floor((wholeSeconds % 3600) / 60);
    const seconds = wholeSeconds % 60;

    if (fraction < 0.0005) {
        const ss = String(seconds).padStart(2, '0');
        return hours > 0
            ? `${hours}.${String(minutes).padStart(2, '0')}.${ss}`
            : `${minutes}.${ss}`;
    }

    let secondText = (seconds + fraction).toFixed(3).replace(/0+$/, '').replace(/[.]$/, '');
    if (seconds < 10) secondText = `0${secondText}`;
    return hours > 0
        ? `${hours}:${String(minutes).padStart(2, '0')}:${secondText}`
        : `${minutes}:${secondText}`;
}

function normalizeVideoClipperSegment(segment) {
    if (!segment || typeof segment !== 'object') return null;
    const startSeconds = Number.isFinite(Number(segment.startSeconds))
        ? Number(segment.startSeconds)
        : parseVideoClipperTimeText(segment.start || segment.startText);
    const endSeconds = Number.isFinite(Number(segment.endSeconds))
        ? Number(segment.endSeconds)
        : parseVideoClipperTimeText(segment.end || segment.endText);
    if (!Number.isFinite(startSeconds) || !Number.isFinite(endSeconds) || startSeconds < 0 || endSeconds <= startSeconds) return null;
    return { startSeconds, endSeconds, tag: String(segment.tag || '').trim() };
}

function parseVideoClipperSegmentLine(line) {
    const parts = String(line || '').trim().split(/\s+/);
    if (parts.length < 2) return null;
    return normalizeVideoClipperSegment({ start: parts[0], end: parts[1], tag: parts.slice(2).join(' ') });
}

function serializeVideoClipperSegment(segment) {
    const tag = String(segment && segment.tag || '').trim();
    const base = `${formatVideoClipperTime(segment.startSeconds)} ${formatVideoClipperTime(segment.endSeconds)}`;
    return tag ? `${base} ${tag}` : base;
}

function syncVideoClipperSegmentLines() {
    if (!videoClipperState) return;
    videoClipperState.segmentLines = (videoClipperState.segments || []).map(serializeVideoClipperSegment);
}

function setVideoClipperSegmentsFromText(text) {
    const rawLines = String(text || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    const parsed = rawLines.map(parseVideoClipperSegmentLine);
    const invalidIndex = parsed.findIndex(segment => !segment);
    if (invalidIndex >= 0) throw new Error(`Segment ${invalidIndex + 1} has an invalid format.`);
    videoClipperState.segments = parsed;
    syncVideoClipperSegmentLines();
}

async function loadVideoClipperState() {
    if (videoClipperState) return videoClipperState;
    const stored = await chrome.storage.local.get([VIDEO_CLIPPER_KEY]);
    videoClipperState = {
        ...createEmptyVideoClipperState(),
        ...(stored[VIDEO_CLIPPER_KEY] || {})
    };
    if (!videoClipperState.sourceEntryUrl && /\/dload\//i.test(videoClipperState.sourceUrl || '')) {
        videoClipperState.sourceEntryUrl = videoClipperState.sourceUrl;
    }
    const storedSegments = Array.isArray(videoClipperState.segments)
        ? videoClipperState.segments.map(normalizeVideoClipperSegment).filter(Boolean)
        : [];
    videoClipperState.segments = storedSegments.length
        ? storedSegments
        : (videoClipperState.segmentLines || []).map(parseVideoClipperSegmentLine).filter(Boolean);
    syncVideoClipperSegmentLines();
    return videoClipperState;
}

async function persistVideoClipperState(render = true) {
    if (!videoClipperState) return;
    syncVideoClipperSegmentLines();
    videoClipperState.updatedAt = Date.now();
    await chrome.storage.local.set({ [VIDEO_CLIPPER_KEY]: videoClipperState });
    if (render) renderVideoClipperPanel();
}

function getVideoClipperPublicState() {
    const state = videoClipperState || createEmptyVideoClipperState();
    return {
        sourceUrl: state.sourceUrl || '',
        sourceMeta: state.sourceMeta || '',
        globalTag: state.globalTag || '',
        segments: (state.segments || []).map(segment => ({
            start: formatVideoClipperTime(segment.startSeconds),
            end: formatVideoClipperTime(segment.endSeconds),
            startSeconds: segment.startSeconds,
            endSeconds: segment.endSeconds,
            tag: segment.tag || ''
        })),
        segmentsText: (state.segmentLines || []).join('\n'),
        pendingStart: state.pendingStart || null,
        processedAt: state.processedAt || null,
        processedMode: state.processedMode || '',
        draftKey: VIDEO_DRAFT_KEY,
        pageUrl: VIDEO_PAGE_URL,
        online: videoClipperOnline,
        outboxCount: videoClipperOutboxCount
    };
}

function getPrimaryVideoElement() {
    const videos = Array.from(document.querySelectorAll('video'));
    if (!videos.length) return null;
    const score = (video) => {
        const rect = video.getBoundingClientRect();
        const visibleArea = Math.max(0, rect.width) * Math.max(0, rect.height);
        return (video.paused ? 0 : 1_000_000_000) + visibleArea + (video.readyState >= 2 ? 100_000 : 0);
    };
    videos.sort((a, b) => score(b) - score(a));
    return videos[0];
}

const formatCapturedVideoTime = formatVideoClipperTime;

function parseDownloadSizeToBytes(text) {
    const match = String(text || '').match(/([\d.]+)\s*(KB|MB|GB)/i);
    if (!match) return Number.POSITIVE_INFINITY;
    const value = Number(match[1]);
    const unit = match[2].toUpperCase();
    const multiplier = unit === 'GB' ? 1024 * 1024 * 1024 : unit === 'MB' ? 1024 * 1024 : 1024;
    return value * multiplier;
}

function extractDownloadQuality(anchor) {
    const href = anchor.getAttribute('href') || '';
    const text = `${anchor.textContent || ''} ${href}`;
    const textMatch = text.match(/(?:^|[^\d])(\d{3,4})p(?:[^\d]|$)/i);
    if (textMatch) return Number(textMatch[1]);
    const hrefMatch = href.match(/\/(\d{3,4})(?:\/|-)/);
    return hrefMatch ? Number(hrefMatch[1]) : null;
}

function findBestVideoDownload() {
    const root = document.querySelector('#downloaddiv') || document;
    const candidates = Array.from(root.querySelectorAll('a[href]')).map(anchor => {
        const href = anchor.getAttribute('href') || '';
        const quality = extractDownloadQuality(anchor);
        const text = anchor.textContent || '';
        return {
            url: new URL(href, window.location.href).href,
            quality,
            sizeBytes: parseDownloadSizeToBytes(text),
            sizeText: (text.match(/[\d.]+\s*(?:KB|MB|GB)/i) || [])[0] || '',
            isAv1: Boolean(anchor.closest('.download-av1')) || /av1/i.test(`${text} ${href}`)
        };
    }).filter(item => item.quality && item.quality <= 1440);

    if (!candidates.length) return null;
    const bestQuality = Math.max(...candidates.map(item => item.quality));
    const bestQualityCandidates = candidates.filter(item => item.quality === bestQuality);
    bestQualityCandidates.sort((a, b) => {
        if (a.sizeBytes !== b.sizeBytes) return a.sizeBytes - b.sizeBytes;
        return Number(b.isAv1) - Number(a.isAv1);
    });
    return bestQualityCandidates[0];
}


async function resolveVideoDownloadEntryUrl(entryUrl) {
    const response = await chrome.runtime.sendMessage({
        action: 'RESOLVE_VIDEO_DOWNLOAD_URL',
        payload: { url: entryUrl }
    });
    if (!response?.success || !response.finalUrl) {
        throw new Error(response?.error || 'Unable to resolve the final download URL from the redirect.');
    }
    return response.finalUrl;
}

async function refreshVideoClipperSource({ silent = false } = {}) {
    await loadVideoClipperState();
    const candidate = findBestVideoDownload();
    if (!candidate) {
        if (!silent) setVideoClipperStatus('No download links found. Open the page Download section and try again.', 'error');
        return null;
    }

    if (!silent) setVideoClipperStatus('Resolving the final CDN URL...', 'normal');
    const finalUrl = await resolveVideoDownloadEntryUrl(candidate.url);
    videoClipperState.sourceEntryUrl = candidate.url;
    videoClipperState.sourceUrl = finalUrl;
    videoClipperState.sourceMeta = `${candidate.quality}p · ${candidate.isAv1 ? 'AV1' : 'video'}${candidate.sizeText ? ` · ${candidate.sizeText}` : ''} · Final CDN`;
    await persistVideoClipperState();
    if (!silent) setVideoClipperStatus(`Resolved the final ${candidate.quality}p${candidate.isAv1 ? ' AV1' : ''} URL.`, 'success');
    return { ...candidate, finalUrl };
}

async function captureCurrentVideoTime() {
    await loadVideoClipperState();
    ensureVideoClipperPanel(true);
    const video = getPrimaryVideoElement();
    if (!video) throw new Error('No video element was found on this page.');

    const seconds = Math.floor(video.currentTime || 0);
    const captured = formatCapturedVideoTime(seconds);
    if (!videoClipperState.sourceUrl) await refreshVideoClipperSource({ silent: true });

    if (!videoClipperState.pendingStart) {
        videoClipperState.pendingStart = captured;
        videoClipperState.pendingStartSeconds = seconds;
        await persistVideoClipperState();
        setVideoClipperStatus(`Start = ${captured}`, 'success');
        return { message: `Start = ${captured}`, state: getVideoClipperPublicState() };
    }

    if (seconds <= Number(videoClipperState.pendingStartSeconds)) {
        throw new Error('The segment end must be after the current start point.');
    }

    videoClipperState.segments.push({
        startSeconds: Number(videoClipperState.pendingStartSeconds),
        endSeconds: seconds,
        tag: ''
    });
    videoClipperState.pendingStart = null;
    videoClipperState.pendingStartSeconds = null;
    await persistVideoClipperState();
    setVideoClipperStatus('Segment saved. The next capture starts a new segment.', 'success');
    return { message: 'Segment saved. The next capture starts a new segment.', state: getVideoClipperPublicState() };
}


async function deleteVideoClipperSegment(index) {
    await loadVideoClipperState();
    const normalizedIndex = Number(index);
    if (!Number.isInteger(normalizedIndex) || normalizedIndex < 0 || normalizedIndex >= videoClipperState.segments.length) {
        throw new Error('The requested segment was not found.');
    }
    videoClipperState.segments.splice(normalizedIndex, 1);
    await persistVideoClipperState();
    setVideoClipperStatus('Segment removed.', 'normal');
    return getVideoClipperPublicState();
}

async function updateVideoClipperSegment(index, patch = {}) {
    await loadVideoClipperState();
    const normalizedIndex = Number(index);
    const current = videoClipperState.segments[normalizedIndex];
    if (!Number.isInteger(normalizedIndex) || !current) throw new Error('The requested segment was not found.');

    const next = { ...current };
    if (Object.prototype.hasOwnProperty.call(patch, 'start')) {
        const parsed = parseVideoClipperTimeText(patch.start);
        if (!Number.isFinite(parsed)) throw new Error('The start time is invalid.');
        next.startSeconds = parsed;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'end')) {
        const parsed = parseVideoClipperTimeText(patch.end);
        if (!Number.isFinite(parsed)) throw new Error('The end time is invalid.');
        next.endSeconds = parsed;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'tag')) next.tag = String(patch.tag || '').trim();
    if (next.startSeconds < 0 || next.endSeconds <= next.startSeconds) throw new Error('The segment end must be after the start.');

    videoClipperState.segments[normalizedIndex] = next;
    await persistVideoClipperState();
    return getVideoClipperPublicState();
}

async function adjustVideoClipperSegmentEnd(index, deltaSeconds) {
    await loadVideoClipperState();
    const normalizedIndex = Number(index);
    const segment = videoClipperState.segments[normalizedIndex];
    const delta = Number(deltaSeconds);
    if (!Number.isInteger(normalizedIndex) || !segment) throw new Error('The requested segment was not found.');
    if (!Number.isFinite(delta) || delta === 0) throw new Error('The adjustment amount must be a non-zero number.');
    const nextEnd = Math.round((segment.endSeconds + delta) * 1000) / 1000;
    if (nextEnd <= segment.startSeconds) throw new Error('This adjustment would move the end before the start.');
    segment.endSeconds = nextEnd;
    await persistVideoClipperState();
    return getVideoClipperPublicState();
}

async function cancelVideoClipperPendingStart() {
    await loadVideoClipperState();
    videoClipperState.pendingStart = null;
    videoClipperState.pendingStartSeconds = null;
    await persistVideoClipperState();
    setVideoClipperStatus('Current start point cancelled.', 'normal');
    return getVideoClipperPublicState();
}

async function clearVideoClipperAll() {
    await loadVideoClipperState();
    videoClipperState.segments = [];
    videoClipperState.segmentLines = [];
    videoClipperState.pendingStart = null;
    videoClipperState.pendingStartSeconds = null;
    await persistVideoClipperState();
    setVideoClipperStatus('All segments cleared.', 'normal');
    return getVideoClipperPublicState();
}

function buildVideoEaterScript() {
    const state = videoClipperState || createEmptyVideoClipperState();
    const source = (state.sourceUrl || '').trim();
    const lines = (state.segments || []).map(serializeVideoClipperSegment);
    if (!source) throw new Error('The video source URL is empty. Refresh it or enter it manually.');
    if (!lines.length) throw new Error('There are no completed segments to send.');
    return [source, (state.globalTag || '').trim(), ...lines].join('\n');
}

function buildVideoOutboxItem() {
    const text = buildVideoEaterScript();
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    return {
        draftKey: VIDEO_DRAFT_KEY,
        storageKey: VIDEO_CLIPPER_KEY,
        pageUrl: VIDEO_PAGE_URL,
        sourceEntryUrl: videoClipperState.sourceEntryUrl || '',
        sourceUrl: videoClipperState.sourceUrl || '',
        globalTag: videoClipperState.globalTag || '',
        segments: (videoClipperState.segments || []).map(segment => ({
            start: formatVideoClipperTime(segment.startSeconds),
            end: formatVideoClipperTime(segment.endSeconds),
            tag: segment.tag || ''
        })),
        envelope: {
            id,
            text,
            source_url: videoClipperState.sourceUrl || '',
            global_tag: videoClipperState.globalTag || '',
            source_page: VIDEO_PAGE_URL,
            queued_at: new Date().toISOString()
        }
    };
}

async function saveVideoClipperToOutbox() {
    await loadVideoClipperState();
    const response = await chrome.runtime.sendMessage({
        action: 'QUEUE_VIDEO_DRAFT',
        item: buildVideoOutboxItem()
    });
    if (!response?.success) throw new Error(response?.error || 'Unable to save this draft to the outbox.');
    videoClipperOutboxCount = Number(response.outboxCount) || 0;
    setVideoClipperStatus('Saved to Outbox. It will be sent automatically when My Space reconnects.', 'success');
    renderVideoClipperPanel();
    return { message: 'Saved to Outbox.', state: getVideoClipperPublicState() };
}

async function refreshVideoClipperConnection() {
    try {
        const response = await chrome.runtime.sendMessage({ action: 'GET_APP_STATUS' });
        videoClipperOnline = Boolean(response?.online);
        videoClipperOutboxCount = Number(response?.outboxCount) || 0;
    } catch {
        videoClipperOnline = false;
    }
    renderVideoClipperPanel();
    return videoClipperOnline;
}

async function handlePrimaryVideoAction() {
    const online = await refreshVideoClipperConnection();
    return online ? sendVideoClipperToSpace() : saveVideoClipperToOutbox();
}

async function sendVideoClipperToSpace({ download = false } = {}) {
    await loadVideoClipperState();
    ensureVideoClipperPanel(true);

    // CDN links are signed/temporary. Resolve again at send time so the script
    // gets a fresh final URL instead of an older token captured minutes ago.
    if (videoClipperState.sourceEntryUrl) {
        setVideoClipperStatus('Refreshing the CDN link before sending...', 'normal');
        videoClipperState.sourceUrl = await resolveVideoDownloadEntryUrl(videoClipperState.sourceEntryUrl);
        await persistVideoClipperState();
    }

    const text = buildVideoEaterScript();
    const response = await chrome.runtime.sendMessage({
        action: 'SEND_VIDEO_EATER_SCRIPT',
        payload: {
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
            text,
            sourceUrl: videoClipperState.sourceUrl,
            globalTag: videoClipperState.globalTag
        }
    });
    if (!response || !response.success) throw new Error(response?.error || 'My Space is not connected.');

    // The Script Editor has acknowledged this draft. Remove any queued copy now,
    // before starting optional downloads, so a later download error cannot cause
    // the same script to be auto-sent again from the outbox.
    try {
        const outboxResponse = await chrome.runtime.sendMessage({
            action: 'REMOVE_VIDEO_OUTBOX_ITEM',
            draftKey: VIDEO_DRAFT_KEY
        });
        if (outboxResponse?.success) videoClipperOutboxCount = Number(outboxResponse.count) || 0;
    } catch (_) {}

    let downloadError = '';
    if (download) {
        const downloadResponse = await chrome.runtime.sendMessage({
            action: 'START_VIDEO_EATER_DOWNLOAD',
            payload: {
                url: videoClipperState.sourceUrl,
                global_tag: (videoClipperState.globalTag || '').trim(),
                segments: (videoClipperState.segments || []).map(segment => ({
                    start: formatVideoClipperTime(segment.startSeconds),
                    end: formatVideoClipperTime(segment.endSeconds),
                    tag: segment.tag || ''
                }))
            }
        });
        if (!downloadResponse?.success) {
            downloadError = downloadResponse?.error || 'Unknown error';
        }
    }

    videoClipperState.processedAt = Date.now();
    videoClipperState.processedMode = download && !downloadError ? 'send+download' : 'send';
    await persistVideoClipperState();

    if (downloadError) {
        const message = `Sent to My Space, but starting the segment downloads failed: ${downloadError}`;
        setVideoClipperStatus(message, 'error');
        throw new Error(message);
    }

    const message = download ? 'Sent and segment downloads started.' : 'Sent to Script Editor.';
    setVideoClipperStatus(message, 'success');
    return { message, state: getVideoClipperPublicState() };
}

function setVideoClipperStatus(message, kind = 'normal') {
    const status = document.getElementById('my-space-video-status');
    if (!status) return;
    status.textContent = message || '';
    status.style.color = kind === 'success' ? '#34d399' : kind === 'error' ? '#f87171' : '#94a3b8';
}

function getResolvedCompanionTheme() {
    const theme = companionSettings?.theme || {};
    return theme.mode === 'manual' ? (theme.manual || 'dark_default') : (theme.appTheme || 'dark_default');
}

async function updateCompanionSettings(patch) {
    const response = await chrome.runtime.sendMessage({ action: 'UPDATE_COMPANION_SETTINGS', patch });
    if (!response?.success) throw new Error(response?.error || 'Unable to update extension settings.');
    companionSettings = response.settings;
    renderVideoClipperPanel();
    return companionSettings;
}

async function mutateCurrentSiteRule(action) {
    const response = await chrome.runtime.sendMessage({
        action: 'MUTATE_SITE_RULE',
        service: 'video',
        site: window.location.href,
        ruleAction: action
    });
    if (!response?.success) throw new Error(response?.error || 'Unable to update the video site rule.');
    companionSettings = response.settings;
    setVideoClipperStatus(`${response.site} moved to the ${action === 'include' ? 'included' : 'excluded'} list.`, 'success');
    renderVideoClipperPanel();
}

function applyVideoClipperPanelSettings(panel) {
    if (!panel) return;
    const panelSettings = companionSettings?.videoPanel || {};
    const enabled = panelSettings.enabled !== false && isSiteAllowedByRules(companionSettings?.videoSites);
    const collapsed = Boolean(panelSettings.collapsed);
    const opacity = Math.min(1, Math.max(0.25, Number(panelSettings.opacity) || 0.94));
    const position = panelSettings.position;

    panel.dataset.myspaceTheme = getResolvedCompanionTheme();
    panel.style.opacity = String(opacity);
    panel.classList.toggle('my-space-video-collapsed', collapsed);
    panel.classList.toggle('my-space-video-hidden', !enabled || !videoClipperPanelVisible);

    if (position && Number.isFinite(Number(position.x)) && Number.isFinite(Number(position.y))) {
        const maxX = Math.max(0, window.innerWidth - panel.offsetWidth);
        const maxY = Math.max(0, window.innerHeight - Math.min(panel.offsetHeight, window.innerHeight));
        const x = Math.min(maxX, Math.max(0, Number(position.x)));
        const y = Math.min(maxY, Math.max(0, Number(position.y)));
        panel.style.setProperty('left', `${x}px`, 'important');
        panel.style.setProperty('top', `${y}px`, 'important');
        panel.style.setProperty('right', 'auto', 'important');
        panel.style.setProperty('bottom', 'auto', 'important');
    } else {
        panel.style.removeProperty('left');
        panel.style.removeProperty('top');
        panel.style.removeProperty('right');
        panel.style.removeProperty('bottom');
    }
}

function beginVideoClipperDrag(event, panel) {
    if (event.button !== 0 || event.target.closest('button, input, textarea, select, a')) return;
    const rect = panel.getBoundingClientRect();
    videoClipperDragging = {
        panel,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top
    };
    panel.classList.add('is-dragging');
    event.preventDefault();
}

function moveVideoClipperDrag(event) {
    if (!videoClipperDragging) return;
    const { panel, offsetX, offsetY } = videoClipperDragging;
    const maxX = Math.max(0, window.innerWidth - panel.offsetWidth);
    const maxY = Math.max(0, window.innerHeight - Math.min(panel.offsetHeight, window.innerHeight));
    const x = Math.min(maxX, Math.max(0, event.clientX - offsetX));
    const y = Math.min(maxY, Math.max(0, event.clientY - offsetY));
    panel.style.setProperty('left', `${x}px`, 'important');
    panel.style.setProperty('top', `${y}px`, 'important');
    panel.style.setProperty('right', 'auto', 'important');
    panel.style.setProperty('bottom', 'auto', 'important');
}

function endVideoClipperDrag() {
    if (!videoClipperDragging) return;
    const panel = videoClipperDragging.panel;
    videoClipperDragging = null;
    panel.classList.remove('is-dragging');
    const rect = panel.getBoundingClientRect();
    updateCompanionSettings({ videoPanel: { position: { x: Math.round(rect.left), y: Math.round(rect.top) } } }).catch(() => {});
}

function createVideoClipperTimeEditor(field, seconds, index) {
    const time = document.createElement('span');
    time.className = 'my-space-video-segment-time';
    time.textContent = formatVideoClipperTime(seconds);
    time.title = 'Double-click to edit';
    time.ondblclick = () => {
        const input = document.createElement('input');
        input.className = 'my-space-video-time-edit';
        input.value = time.textContent;
        let cancelled = false;
        input.onblur = async () => {
            if (cancelled) return;
            try {
                await updateVideoClipperSegment(index, { [field]: input.value });
            } catch (err) {
                setVideoClipperStatus(err.message, 'error');
                renderVideoClipperPanel();
            }
        };
        input.onkeydown = event => {
            if (event.key === 'Enter') input.blur();
            if (event.key === 'Escape') {
                cancelled = true;
                renderVideoClipperPanel();
            }
        };
        time.replaceWith(input);
        input.focus();
        input.select();
    };
    return time;
}

function createVideoClipperSegmentRow(segment, index) {
    const row = document.createElement('div');
    row.className = 'my-space-video-segment-row';

    const times = document.createElement('div');
    times.className = 'my-space-video-times';
    times.append(
        createVideoClipperTimeEditor('start', segment.startSeconds, index),
        document.createTextNode(' → '),
        createVideoClipperTimeEditor('end', segment.endSeconds, index)
    );

    const adjust = document.createElement('div');
    adjust.className = 'my-space-video-adjust';
    const minus = document.createElement('button');
    minus.type = 'button';
    minus.textContent = '−';
    const step = document.createElement('input');
    step.type = 'number';
    step.min = '0.001';
    step.step = '0.1';
    step.value = '0.5';
    step.title = 'End-time adjustment in seconds';
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.textContent = '+';
    const applyDelta = sign => {
        const amount = Math.abs(Number(step.value));
        adjustVideoClipperSegmentEnd(index, sign * amount).catch(err => setVideoClipperStatus(err.message, 'error'));
    };
    minus.onclick = () => applyDelta(-1);
    plus.onclick = () => applyDelta(1);
    adjust.append(minus, step, plus);

    const tag = document.createElement('input');
    tag.className = 'my-space-video-segment-tag';
    tag.type = 'text';
    tag.placeholder = 'Segment tag';
    tag.value = segment.tag || '';
    tag.onchange = () => updateVideoClipperSegment(index, { tag: tag.value }).catch(err => setVideoClipperStatus(err.message, 'error'));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'my-space-video-segment-delete';
    remove.textContent = '×';
    remove.title = 'Remove this segment';
    remove.onclick = () => deleteVideoClipperSegment(index).catch(err => setVideoClipperStatus(err.message, 'error'));

    row.append(times, adjust, tag, remove);
    return row;
}

function renderVideoClipperPanel() {
    const panel = document.getElementById('my-space-video-clipper');
    if (!panel || !videoClipperState) return;
    const urlInput = panel.querySelector('#my-space-video-url');
    const tagInput = panel.querySelector('#my-space-video-tag');
    const segments = panel.querySelector('#my-space-video-segments');
    const segmentList = panel.querySelector('#my-space-video-segment-list');
    const pending = panel.querySelector('#my-space-video-pending');
    const capture = panel.querySelector('#my-space-video-capture');
    const cancelStart = panel.querySelector('#my-space-video-cancel-start');
    const meta = panel.querySelector('#my-space-video-source-meta');
    const processed = panel.querySelector('#my-space-video-processed');
    const send = panel.querySelector('#my-space-video-send');
    const sendDownload = panel.querySelector('#my-space-video-send-download');
    const connection = panel.querySelector('#my-space-video-connection');
    const outbox = panel.querySelector('#my-space-video-outbox');
    const opacity = panel.querySelector('#my-space-video-opacity');
    const opacityValue = panel.querySelector('#my-space-video-opacity-value');
    const collapse = panel.querySelector('#my-space-video-collapse');
    const includeSite = panel.querySelector('#my-space-video-include-site');
    const excludeSite = panel.querySelector('#my-space-video-exclude-site');
    if (urlInput && document.activeElement !== urlInput) urlInput.value = videoClipperState.sourceUrl || '';
    if (tagInput && document.activeElement !== tagInput) tagInput.value = videoClipperState.globalTag || '';
    if (segments && document.activeElement !== segments) segments.value = (videoClipperState.segmentLines || []).join('\n');
    if (pending) pending.textContent = `Start: ${videoClipperState.pendingStart || '—'}`;
    if (capture) capture.textContent = videoClipperState.pendingStart ? 'Capture End' : 'Capture Start';
    if (cancelStart) cancelStart.disabled = !videoClipperState.pendingStart;
    if (meta) meta.textContent = videoClipperState.sourceMeta || '';
    if (processed) {
        processed.textContent = videoClipperState.processedAt
            ? `Previously sent · ${new Date(videoClipperState.processedAt).toLocaleString()}`
            : 'Not sent yet.';
        processed.classList.toggle('is-processed', Boolean(videoClipperState.processedAt));
    }
    if (send) send.textContent = videoClipperOnline ? 'Send to My Space' : 'Save to Outbox';
    if (sendDownload) sendDownload.disabled = !videoClipperOnline;
    if (connection) {
        connection.textContent = videoClipperOnline ? 'Connected' : 'Offline';
        connection.classList.toggle('is-online', videoClipperOnline);
    }
    if (outbox) outbox.textContent = `${videoClipperOutboxCount} queued`;

    const panelOpacity = Math.round((Number(companionSettings?.videoPanel?.opacity) || 0.94) * 100);
    if (opacity && document.activeElement !== opacity) opacity.value = String(panelOpacity);
    if (opacityValue) opacityValue.textContent = `${panelOpacity}%`;
    if (collapse) collapse.textContent = companionSettings?.videoPanel?.collapsed ? 'Expand' : 'Collapse';

    const site = normalizeCurrentSite();
    const videoRules = companionSettings?.videoSites || { include: [], exclude: [] };
    const included = videoRules.include?.includes(site);
    const excluded = videoRules.exclude?.includes(site);
    if (includeSite) {
        includeSite.disabled = included;
        includeSite.textContent = included ? 'Included' : 'Include Site';
    }
    if (excludeSite) {
        excludeSite.disabled = excluded;
        excludeSite.textContent = excluded ? 'Excluded' : 'Exclude Site';
    }

    applyVideoClipperPanelSettings(panel);

    if (segmentList) {
        segmentList.replaceChildren();
        (videoClipperState.segments || []).forEach((segment, index) => {
            segmentList.appendChild(createVideoClipperSegmentRow(segment, index));
        });
    }
}

function ensureVideoClipperPanel(forceVisible = false) {
    let panel = document.getElementById('my-space-video-clipper');
    if (!panel) {
        panel = document.createElement('section');
        panel.id = 'my-space-video-clipper';
        panel.innerHTML = `
            <div class="my-space-video-head">
                <div class="my-space-video-brandline">
                    <span class="my-space-video-title">My Space · Video Clipper</span>
                    <span id="my-space-video-connection" class="my-space-video-connection">Offline</span>
                    <span id="my-space-video-outbox" class="my-space-video-outbox">0 queued</span>
                </div>
                <div class="my-space-video-head-actions">
                    <button id="my-space-video-collapse" class="my-space-video-head-button" title="Collapse panel">Collapse</button>
                    <button id="my-space-video-close" class="my-space-video-close" title="Hide for this page session">×</button>
                </div>
            </div>
            <div class="my-space-video-body">
                <div class="my-space-video-opacity-row">
                    <label for="my-space-video-opacity">Panel opacity</label>
                    <input id="my-space-video-opacity" type="range" min="25" max="100" step="1" value="94">
                    <span id="my-space-video-opacity-value">94%</span>
                </div>
                <div class="my-space-video-site-row">
                    <button id="my-space-video-include-site" type="button">Include Site</button>
                    <button id="my-space-video-exclude-site" type="button">Exclude Site</button>
                </div>
                <label for="my-space-video-url">Final download URL (CDN) · up to 1440p</label>
                <input id="my-space-video-url" type="text" autocomplete="off">
                <div id="my-space-video-source-meta" class="my-space-video-source-meta"></div>
                <label for="my-space-video-tag">Global Tag</label>
                <input id="my-space-video-tag" type="text" autocomplete="off" placeholder="Optional">
                <div id="my-space-video-processed" class="my-space-video-processed"></div>
                <div class="my-space-video-boundary">
                    <label for="my-space-video-segments">Segments</label>
                    <span id="my-space-video-pending">Start: —</span>
                </div>
                <textarea id="my-space-video-segments" spellcheck="false" placeholder="5.10 12.36\n12.36 18.22"></textarea>
                <div id="my-space-video-segment-list" class="my-space-video-segment-list"></div>
                <div class="my-space-video-buttons">
                    <button id="my-space-video-capture">Capture Start</button>
                    <button id="my-space-video-cancel-start" disabled>Cancel Start</button>
                    <button id="my-space-video-refresh">Refresh URL</button>
                    <button id="my-space-video-focus-tag">Global Tag</button>
                    <button id="my-space-video-clear">Clear Segments</button>
                    <button id="my-space-video-clear-cancel" hidden>Cancel</button>
                </div>
                <div class="my-space-video-send-row">
                    <button id="my-space-video-send">Save to Outbox</button>
                    <button id="my-space-video-send-download">Send & Download</button>
                </div>
                <div id="my-space-video-status">Alt+Shift+C Capture · Alt+Shift+S Send</div>
            </div>`;
        document.documentElement.appendChild(panel);

        const urlInput = panel.querySelector('#my-space-video-url');
        const tagInput = panel.querySelector('#my-space-video-tag');
        const segmentsInput = panel.querySelector('#my-space-video-segments');
        const opacityInput = panel.querySelector('#my-space-video-opacity');
        const head = panel.querySelector('.my-space-video-head');
        urlInput.addEventListener('input', () => {
            videoClipperState.sourceUrl = urlInput.value;
            videoClipperState.sourceEntryUrl = '';
            videoClipperState.sourceMeta = 'Edited manually';
            persistVideoClipperState(false);
        });
        tagInput.addEventListener('input', () => {
            videoClipperState.globalTag = tagInput.value;
            persistVideoClipperState(false);
        });
        opacityInput.addEventListener('input', () => {
            const value = Math.min(100, Math.max(25, Number(opacityInput.value) || 94));
            panel.style.opacity = String(value / 100);
            const label = panel.querySelector('#my-space-video-opacity-value');
            if (label) label.textContent = `${value}%`;
        });
        opacityInput.addEventListener('change', () => {
            const value = Math.min(100, Math.max(25, Number(opacityInput.value) || 94));
            updateCompanionSettings({ videoPanel: { opacity: value / 100 } }).catch(err => setVideoClipperStatus(err.message, 'error'));
        });
        segmentsInput.addEventListener('change', () => {
            try {
                setVideoClipperSegmentsFromText(segmentsInput.value);
                persistVideoClipperState();
            } catch (err) {
                setVideoClipperStatus(err.message, 'error');
                renderVideoClipperPanel();
            }
        });

        const clearButton = panel.querySelector('#my-space-video-clear');
        const clearCancelButton = panel.querySelector('#my-space-video-clear-cancel');
        const resetClearConfirmation = () => {
            if (videoClipperClearConfirmTimer) clearTimeout(videoClipperClearConfirmTimer);
            videoClipperClearConfirmTimer = null;
            clearButton.dataset.confirming = '';
            clearButton.textContent = 'Clear Segments';
            clearButton.classList.remove('my-space-video-clear-confirm');
            clearCancelButton.hidden = true;
        };

        panel.querySelector('#my-space-video-capture').onclick = () => captureCurrentVideoTime().catch(err => setVideoClipperStatus(err.message, 'error'));
        panel.querySelector('#my-space-video-cancel-start').onclick = () => cancelVideoClipperPendingStart().catch(err => setVideoClipperStatus(err.message, 'error'));
        panel.querySelector('#my-space-video-refresh').onclick = () => refreshVideoClipperSource().catch(err => setVideoClipperStatus(err.message, 'error'));
        panel.querySelector('#my-space-video-focus-tag').onclick = () => tagInput.focus();
        panel.querySelector('#my-space-video-send').onclick = () => handlePrimaryVideoAction().catch(err => setVideoClipperStatus(err.message, 'error'));
        panel.querySelector('#my-space-video-send-download').onclick = () => sendVideoClipperToSpace({ download: true }).catch(err => setVideoClipperStatus(err.message, 'error'));
        panel.querySelector('#my-space-video-include-site').onclick = () => mutateCurrentSiteRule('include').catch(err => setVideoClipperStatus(err.message, 'error'));
        panel.querySelector('#my-space-video-exclude-site').onclick = () => mutateCurrentSiteRule('exclude').catch(err => setVideoClipperStatus(err.message, 'error'));
        panel.querySelector('#my-space-video-collapse').onclick = () => {
            updateCompanionSettings({ videoPanel: { collapsed: !Boolean(companionSettings?.videoPanel?.collapsed) } })
                .catch(err => setVideoClipperStatus(err.message, 'error'));
        };
        head.addEventListener('pointerdown', event => beginVideoClipperDrag(event, panel));
        window.addEventListener('pointermove', moveVideoClipperDrag);
        window.addEventListener('pointerup', endVideoClipperDrag);
        clearButton.onclick = async () => {
            if (clearButton.dataset.confirming !== '1') {
                clearButton.dataset.confirming = '1';
                clearButton.textContent = 'Yes — Clear All';
                clearButton.classList.add('my-space-video-clear-confirm');
                clearCancelButton.hidden = false;
                setVideoClipperStatus('Click Yes again to confirm, or Cancel.', 'normal');
                videoClipperClearConfirmTimer = setTimeout(resetClearConfirmation, 4000);
                return;
            }
            try {
                await clearVideoClipperAll();
            } catch (err) {
                setVideoClipperStatus(err.message, 'error');
            } finally {
                resetClearConfirmation();
            }
        };
        clearCancelButton.onclick = () => {
            resetClearConfirmation();
            setVideoClipperStatus('Clear cancelled.', 'normal');
        };
        panel.querySelector('#my-space-video-close').onclick = () => {
            videoClipperPanelVisible = false;
            panel.classList.add('my-space-video-hidden');
        };
    }

    if (forceVisible) videoClipperPanelVisible = true;
    panel.classList.toggle('my-space-video-hidden', !videoClipperPanelVisible);
    renderVideoClipperPanel();
    return panel;
}

async function initVideoClipper() {
    if (window.top !== window || window.__mySpaceVideoClipperReady) return;
    window.__mySpaceVideoClipperReady = true;
    await loadVideoClipperState();
    await refreshVideoClipperConnection();
    if (!videoClipperState.sourceUrl) await refreshVideoClipperSource({ silent: true });
    if (document.querySelector('video')) ensureVideoClipperPanel();
    window.setInterval(() => refreshVideoClipperConnection().catch(() => {}), 5000);

    const videoObserver = new MutationObserver(() => {
        if (!document.getElementById('my-space-video-clipper') && document.querySelector('video')) {
            ensureVideoClipperPanel();
            if (!videoClipperState.sourceUrl) refreshVideoClipperSource({ silent: true });
        }
    });
    videoObserver.observe(document.documentElement, { childList: true, subtree: true });

    chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
        if (msg?.type === 'MYSPACE_APP_STATUS') {
            videoClipperOnline = Boolean(msg.online);
            renderVideoClipperPanel();
            return;
        }
        if (msg?.type === 'MYSPACE_OUTBOX_CHANGED') {
            videoClipperOutboxCount = Number(msg.count) || 0;
            videoClipperState = null;
            loadVideoClipperState().then(() => renderVideoClipperPanel()).catch(() => renderVideoClipperPanel());
            return;
        }
        if (msg?.type === 'MYSPACE_COMPANION_SETTINGS_CHANGED') {
            companionSettings = msg.settings || companionSettings;
            if (document.querySelector('video') && isSiteAllowedByRules(companionSettings?.videoSites)) ensureVideoClipperPanel();
            else applyVideoClipperPanelSettings(document.getElementById('my-space-video-clipper'));
            return;
        }
        if (!msg || !String(msg.type || '').startsWith('MYSPACE_VIDEO_')) return;
        (async () => {
            await loadVideoClipperState();
            if (msg.type === 'MYSPACE_VIDEO_GET_STATE') {
                sendResponse({ success: true, state: getVideoClipperPublicState() });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_SET_STATE') {
                const payload = msg.payload || {};
                if (typeof payload.sourceUrl === 'string') {
                    const nextSourceUrl = payload.sourceUrl.trim();
                    if (nextSourceUrl !== (videoClipperState.sourceUrl || '').trim()) {
                        videoClipperState.sourceUrl = nextSourceUrl;
                        videoClipperState.sourceEntryUrl = '';
                        videoClipperState.sourceMeta = 'Edited manually';
                    }
                }
                if (typeof payload.globalTag === 'string') videoClipperState.globalTag = payload.globalTag;
                if (typeof payload.segmentsText === 'string') {
                    setVideoClipperSegmentsFromText(payload.segmentsText);
                }
                await persistVideoClipperState();
                sendResponse({ success: true, state: getVideoClipperPublicState() });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_CAPTURE') {
                const result = await captureCurrentVideoTime();
                sendResponse({ success: true, ...result });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_REFRESH_SOURCE') {
                const candidate = await refreshVideoClipperSource();
                if (!candidate) throw new Error('No suitable download links were found up to 1440p.');
                sendResponse({ success: true, message: `Resolved the final ${candidate.quality}p URL.`, state: getVideoClipperPublicState() });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_TOGGLE_PANEL') {
                videoClipperPanelVisible = !videoClipperPanelVisible;
                ensureVideoClipperPanel();
                sendResponse({ success: true, message: videoClipperPanelVisible ? 'Panel shown.' : 'Panel hidden.', state: getVideoClipperPublicState() });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_SHOW_PANEL') {
                videoClipperPanelVisible = true;
                ensureVideoClipperPanel(true);
                sendResponse({ success: true, message: 'Panel shown.', state: getVideoClipperPublicState() });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_FOCUS_TAG') {
                videoClipperPanelVisible = true;
                const panel = ensureVideoClipperPanel(true);
                panel.querySelector('#my-space-video-tag')?.focus();
                sendResponse({ success: true, state: getVideoClipperPublicState() });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_DELETE_SEGMENT') {
                const state = await deleteVideoClipperSegment(msg.payload?.index);
                sendResponse({ success: true, state });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_UPDATE_SEGMENT') {
                const state = await updateVideoClipperSegment(msg.payload?.index, msg.payload?.patch || {});
                sendResponse({ success: true, state });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_ADJUST_END') {
                const state = await adjustVideoClipperSegmentEnd(msg.payload?.index, msg.payload?.deltaSeconds);
                sendResponse({ success: true, state });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_CANCEL_START') {
                const state = await cancelVideoClipperPendingStart();
                sendResponse({ success: true, state });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_CLEAR') {
                const state = await clearVideoClipperAll();
                sendResponse({ success: true, state });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_SEND') {
                const result = await handlePrimaryVideoAction();
                sendResponse({ success: true, ...result });
                return;
            }
            if (msg.type === 'MYSPACE_VIDEO_SEND_AND_DOWNLOAD') {
                const result = await sendVideoClipperToSpace({ download: true });
                sendResponse({ success: true, ...result });
                return;
            }
        })().catch(err => sendResponse({ success: false, error: err.message || String(err), state: getVideoClipperPublicState() }));
        return true;
    });
}

chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type !== 'MYSPACE_COMPANION_SETTINGS_CHANGED') return;
    companionSettings = msg.settings || companionSettings;
    syncImageCaptureActivation();
    if (window.top !== window) return;
    if (isSiteAllowedByRules(companionSettings?.videoSites)) {
        initVideoClipper()
            .then(() => {
                if (document.querySelector('video')) ensureVideoClipperPanel();
            })
            .catch(() => {});
    } else {
        applyVideoClipperPanelSettings(document.getElementById('my-space-video-clipper'));
    }
});

initializeCompanion();
