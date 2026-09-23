// background.js

const MYSPACE_API = 'http://127.0.0.1:18472';
const COMPANION_SETTINGS_KEY = 'mySpaceCompanionSettingsV1';
const VIDEO_OUTBOX_KEY = 'mySpaceVideoOutboxV1';
const REMOTE_SETTINGS_KEY = 'extension_companion_settings';

const DEFAULT_COMPANION_SETTINGS = {
    version: 1,
    updatedAt: 0,
    imageSites: { mode: 'all', include: [], exclude: [] },
    videoSites: { mode: 'all', include: [], exclude: [] },
    videoPanel: {
        enabled: true,
        collapsed: false,
        opacity: 0.94,
        position: null
    },
    theme: {
        mode: 'sync',
        manual: 'dark_default',
        appTheme: 'dark_default'
    }
};

let lastKnownAppOnline = false;
let flushPromise = null;

function normalizeSite(value) {
    const raw = String(value || '').trim().toLowerCase();
    if (!raw) return '';
    try {
        const url = new URL(raw.includes('://') ? raw : `https://${raw}`);
        return url.hostname.replace(/^www\./, '');
    } catch {
        return raw
            .replace(/^https?:\/\//, '')
            .split('/')[0]
            .split(':')[0]
            .replace(/^www\./, '');
    }
}

function normalizeSiteList(list) {
    const values = Array.isArray(list) ? list : String(list || '').split(/\s+/);
    return [...new Set(values.map(normalizeSite).filter(Boolean))].sort();
}

function normalizeRuleSet(value) {
    const source = value && typeof value === 'object' ? value : {};
    const mode = ['all', 'include', 'exclude'].includes(source.mode) ? source.mode : 'all';
    return {
        mode,
        include: normalizeSiteList(source.include),
        exclude: normalizeSiteList(source.exclude)
    };
}

function normalizeCompanionSettings(value) {
    const source = value && typeof value === 'object' ? value : {};
    const panel = source.videoPanel && typeof source.videoPanel === 'object' ? source.videoPanel : {};
    const theme = source.theme && typeof source.theme === 'object' ? source.theme : {};
    const opacity = Number(panel.opacity);
    return {
        version: 1,
        updatedAt: Number(source.updatedAt) || 0,
        imageSites: normalizeRuleSet(source.imageSites),
        videoSites: normalizeRuleSet(source.videoSites),
        videoPanel: {
            enabled: panel.enabled !== false,
            collapsed: Boolean(panel.collapsed),
            opacity: Number.isFinite(opacity) ? Math.min(1, Math.max(0.25, opacity)) : DEFAULT_COMPANION_SETTINGS.videoPanel.opacity,
            position: panel.position && Number.isFinite(Number(panel.position.x)) && Number.isFinite(Number(panel.position.y))
                ? { x: Number(panel.position.x), y: Number(panel.position.y) }
                : null
        },
        theme: {
            mode: theme.mode === 'manual' ? 'manual' : 'sync',
            manual: ['dark_default', 'white_default', 'apple_glass'].includes(theme.manual) ? theme.manual : 'dark_default',
            appTheme: ['dark_default', 'white_default', 'apple_glass'].includes(theme.appTheme) ? theme.appTheme : 'dark_default'
        }
    };
}

async function getCompanionSettings() {
    const [stored, legacySync] = await Promise.all([
        chrome.storage.local.get([COMPANION_SETTINGS_KEY, 'filterMode', 'filterSites']),
        chrome.storage.sync.get(['filterMode', 'filterSites']).catch(() => ({}))
    ]);
    if (stored[COMPANION_SETTINGS_KEY]) return normalizeCompanionSettings(stored[COMPANION_SETTINGS_KEY]);

    // One-time migration from the old single image filter.
    const legacyMode = stored.filterMode || legacySync.filterMode || 'all';
    const legacySites = stored.filterSites || legacySync.filterSites || '';
    const migrated = normalizeCompanionSettings({
        ...DEFAULT_COMPANION_SETTINGS,
        imageSites: {
            mode: legacyMode,
            include: legacyMode === 'include' ? legacySites : [],
            exclude: legacyMode === 'exclude' ? legacySites : []
        },
        updatedAt: Date.now()
    });
    await chrome.storage.local.set({ [COMPANION_SETTINGS_KEY]: migrated });
    return migrated;
}

async function setCompanionSettings(next, { syncRemote = true } = {}) {
    const normalized = normalizeCompanionSettings({ ...next, updatedAt: Number(next?.updatedAt) || Date.now() });
    await chrome.storage.local.set({ [COMPANION_SETTINGS_KEY]: normalized });
    broadcastToTabs({ type: 'MYSPACE_COMPANION_SETTINGS_CHANGED', settings: normalized });
    if (syncRemote) {
        try {
            await pushCompanionSettings(normalized);
        } catch {
            // Local settings are authoritative while offline and will reconcile later.
        }
    }
    return normalized;
}

async function updateCompanionSettingsPatch(patch) {
    const current = await getCompanionSettings();
    const next = {
        ...current,
        ...patch,
        imageSites: patch?.imageSites ? { ...current.imageSites, ...patch.imageSites } : current.imageSites,
        videoSites: patch?.videoSites ? { ...current.videoSites, ...patch.videoSites } : current.videoSites,
        videoPanel: patch?.videoPanel ? { ...current.videoPanel, ...patch.videoPanel } : current.videoPanel,
        theme: patch?.theme ? { ...current.theme, ...patch.theme } : current.theme,
        updatedAt: Date.now()
    };
    return setCompanionSettings(next);
}

async function pushCompanionSettings(settings) {
    const res = await fetch(`${MYSPACE_API}/api/settings/${REMOTE_SETTINGS_KEY}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: JSON.stringify(settings) })
    });
    if (!res.ok) throw new Error(`My Space API returned ${res.status}`);
}

async function reconcileCompanionSettings() {
    const local = await getCompanionSettings();
    const [settingsRes, themeRes] = await Promise.all([
        fetch(`${MYSPACE_API}/api/settings/${REMOTE_SETTINGS_KEY}`),
        fetch(`${MYSPACE_API}/api/settings/app_theme`)
    ]);
    if (!settingsRes.ok) throw new Error(`My Space API returned ${settingsRes.status}`);
    const settingsData = await settingsRes.json();
    let remote = null;
    try { remote = settingsData.value ? normalizeCompanionSettings(JSON.parse(settingsData.value)) : null; } catch { remote = null; }

    let resolved = local;
    if (remote && remote.updatedAt > local.updatedAt) {
        resolved = remote;
    } else {
        await pushCompanionSettings(local);
    }

    if (themeRes.ok) {
        const themeData = await themeRes.json();
        const appTheme = String(themeData.value || '').replace(/^"|"$/g, '');
        if (['dark_default', 'white_default', 'apple_glass'].includes(appTheme) && resolved.theme.appTheme !== appTheme) {
            resolved = normalizeCompanionSettings({
                ...resolved,
                theme: { ...resolved.theme, appTheme },
                updatedAt: Math.max(resolved.updatedAt, Date.now())
            });
        }
    }

    await chrome.storage.local.set({ [COMPANION_SETTINGS_KEY]: resolved });
    broadcastToTabs({ type: 'MYSPACE_COMPANION_SETTINGS_CHANGED', settings: resolved });
    return resolved;
}

async function mutateSiteRule(service, siteValue, action) {
    const key = service === 'video' ? 'videoSites' : 'imageSites';
    const site = normalizeSite(siteValue);
    if (!site) throw new Error('Unable to determine the current site.');
    const current = await getCompanionSettings();
    const rules = normalizeRuleSet(current[key]);

    rules.include = rules.include.filter(item => item !== site);
    rules.exclude = rules.exclude.filter(item => item !== site);
    if (action === 'include') rules.include.push(site);
    if (action === 'exclude') rules.exclude.push(site);

    return updateCompanionSettingsPatch({ [key]: rules });
}

function broadcastToTabs(message) {
    chrome.tabs.query({}, tabs => {
        tabs.forEach(tab => {
            if (!tab.id) return;
            chrome.tabs.sendMessage(tab.id, message, () => void chrome.runtime.lastError);
        });
    });
}

async function setConnectionState(online) {
    const next = Boolean(online);
    if (lastKnownAppOnline === next) return;
    lastKnownAppOnline = next;
    broadcastToTabs({ type: 'MYSPACE_APP_STATUS', online: next });
}

async function checkAppConnection({ flush = true } = {}) {
    try {
        const res = await fetch(`${MYSPACE_API}/api/status`, { cache: 'no-store' });
        const online = res.ok;
        await setConnectionState(online);
        if (online && flush) {
            reconcileCompanionSettings().catch(() => {});
            flushVideoOutbox().catch(() => {});
        }
        return online;
    } catch {
        await setConnectionState(false);
        return false;
    }
}

async function getVideoOutbox() {
    const stored = await chrome.storage.local.get([VIDEO_OUTBOX_KEY]);
    const value = stored[VIDEO_OUTBOX_KEY];
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

async function removeVideoOutboxItem(draftKeyValue) {
    const draftKey = String(draftKeyValue || '').trim();
    if (!draftKey) throw new Error('Outbox item identity is missing.');
    const outbox = await getVideoOutbox();
    if (!Object.prototype.hasOwnProperty.call(outbox, draftKey)) return false;
    delete outbox[draftKey];
    await chrome.storage.local.set({ [VIDEO_OUTBOX_KEY]: outbox });
    broadcastToTabs({ type: 'MYSPACE_OUTBOX_CHANGED', count: Object.keys(outbox).length });
    return true;
}

async function queueVideoDraft(item) {
    const draftKey = String(item?.draftKey || '').trim();
    if (!draftKey) throw new Error('Draft identity is missing.');
    const outbox = await getVideoOutbox();
    outbox[draftKey] = {
        ...item,
        draftKey,
        queuedAt: outbox[draftKey]?.queuedAt || Date.now(),
        updatedAt: Date.now(),
        attempts: Number(outbox[draftKey]?.attempts) || 0,
        lastError: ''
    };
    await chrome.storage.local.set({ [VIDEO_OUTBOX_KEY]: outbox });
    broadcastToTabs({ type: 'MYSPACE_OUTBOX_CHANGED', count: Object.keys(outbox).length });
    if (await checkAppConnection({ flush: false })) flushVideoOutbox().catch(() => {});
    return outbox[draftKey];
}

async function deliverVideoOutboxItem(item) {
    let envelope = item?.envelope;
    if (!envelope?.text?.trim()) throw new Error('Queued video script is empty.');
    if (item.sourceEntryUrl) {
        const resolved = await resolveFinalVideoDownloadUrl(item.sourceEntryUrl);
        const lines = String(envelope.text).split(/\r?\n/);
        lines[0] = resolved.finalUrl;
        envelope = { ...envelope, text: lines.join('\n'), source_url: resolved.finalUrl };
    }
    const res = await fetch(`${MYSPACE_API}/api/settings/video_eater_extension_inbox`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: JSON.stringify({ ...envelope, sent_at: new Date().toISOString() }) })
    });
    if (!res.ok) throw new Error(`My Space API returned ${res.status}`);
}

async function markDraftAsSent(item) {
    const storageKey = String(item?.storageKey || '').trim();
    if (!storageKey) return;
    const stored = await chrome.storage.local.get([storageKey]);
    const draft = stored[storageKey];
    if (!draft || typeof draft !== 'object') return;
    draft.processedAt = Date.now();
    draft.processedMode = 'auto-send';
    draft.updatedAt = Date.now();
    await chrome.storage.local.set({ [storageKey]: draft });
}

async function flushVideoOutbox() {
    if (flushPromise) return flushPromise;
    flushPromise = (async () => {
        if (!await checkAppConnection({ flush: false })) return { sent: 0, remaining: Object.keys(await getVideoOutbox()).length };
        const outbox = await getVideoOutbox();
        let sent = 0;

        for (const [draftKey, item] of Object.entries(outbox)) {
            try {
                await deliverVideoOutboxItem(item);
                await markDraftAsSent(item);
                delete outbox[draftKey];
                sent += 1;
            } catch (err) {
                outbox[draftKey] = {
                    ...item,
                    attempts: (Number(item.attempts) || 0) + 1,
                    lastError: err.message || String(err),
                    lastAttemptAt: Date.now()
                };
                continue;
            }
        }

        await chrome.storage.local.set({ [VIDEO_OUTBOX_KEY]: outbox });
        broadcastToTabs({ type: 'MYSPACE_OUTBOX_CHANGED', count: Object.keys(outbox).length });
        return { sent, remaining: Object.keys(outbox).length };
    })().finally(() => { flushPromise = null; });
    return flushPromise;
}

function scanPageForImagesBG() {
    // Exclude gallery iframe explicitly
    try {
        if (window.frameElement && window.frameElement.closest('#galleryCtn')) return null;
    } catch(e) {}
    if (window.location.href.includes('gallery')) return null;

    const results = [];
    document.querySelectorAll('img').forEach((img) => {
        if (img.width < 64 || img.height < 64 || !img.src) return;
        let src = img.src;
        if (!src.startsWith('data:')) {
            try {
                const canvas = document.createElement('canvas');
                canvas.width = img.naturalWidth || img.width;
                canvas.height = img.naturalHeight || img.height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0);
                src = canvas.toDataURL('image/png');
            } catch(e) { }
        }
        const rawMeta = img.title || img.alt || "";
        let meta = {};
        if (rawMeta.includes("prompt=") || /seed[=:\s]/i.test(rawMeta) || /negative/i.test(rawMeta)) {
             const pMatch = rawMeta.match(/prompt[=:\s]+([\s\S]*?)(?:\s+negative|\s+guidance|\s+seed|$)/i);
             const nMatch = rawMeta.match(/negative(?:Prompt)?[=:\s]+([\s\S]*?)(?:\s+guidance|\s+seed|$)/i);
             const sMatch = rawMeta.match(/seed[=:\s]+([-\w\d]+)/i);
             
             if (pMatch) meta.prompt = pMatch[1].trim();
             if (nMatch) meta.negative_prompt = nMatch[1].trim();
             if (sMatch) meta.seed = sMatch[1];
        } else { meta.prompt = rawMeta; }

        let isSelected = img.classList.contains('my-space-selected');
        let isDownloaded = img.classList.contains('my-space-downloaded');

        results.push({ src: src, meta: meta, selected: isSelected, downloaded: isDownloaded });
    });
    
    let genPrompt = "";
    let genNeg = "";
    const mainCtn = document.querySelector('[id^="userInputsCtn"]');
    if (mainCtn) {
        const pEl = mainCtn.querySelector(':scope > div:nth-child(2) > div > div.input-wrapper > div:nth-child(1) > textarea');
        if (pEl) genPrompt = pEl.value;
        const nEl = mainCtn.querySelector(':scope > div:nth-child(5) > div > div.input-wrapper > div > textarea');
        if (nEl) genNeg = nEl.value;
    }
    let genSeed = "";
    
    // EXTRACT GLOBAL SEED FROM EXACT SELECTOR
    const seedInput = document.querySelector('input[data-text-to-append*="seed"]');
    if (seedInput) {
        const textToAppend = seedInput.getAttribute('data-text-to-append') || "";
        const sMatch = textToAppend.match(/seed:::([-\w\d]+)/i) || textToAppend.match(/seed[:=]\s*([-\w\d]+)/i);
        if (sMatch) genSeed = sMatch[1];
    }
    
    return { images: results, genPrompt, genNeg, genSeed, url: window.location.href };
}


async function resolveFinalVideoDownloadUrl(rawUrl) {
    const url = new URL(String(rawUrl || '').trim());
    if (!['http:', 'https:'].includes(url.protocol)) {
        throw new Error('The download URL must use HTTP or HTTPS.');
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let response = null;
    try {
        response = await fetch(url.href, {
            method: 'GET',
            redirect: 'follow',
            credentials: 'include',
            cache: 'no-store',
            headers: { Range: 'bytes=0-0' },
            signal: controller.signal
        });

        const finalUrl = response.url || url.href;
        if (!response.ok && response.status !== 206) {
            throw new Error(`Download resolver returned HTTP ${response.status}`);
        }

        // We only need the redirect target/headers, not the video body.
        try { await response.body?.cancel(); } catch (_) {}

        if (/\/dload\//i.test(url.pathname) && finalUrl === url.href) {
            throw new Error('The server did not return a final CDN URL for the /dload/ link.');
        }

        return {
            finalUrl,
            redirected: finalUrl !== url.href,
            status: response.status
        };
    } catch (err) {
        if (err?.name === 'AbortError') throw new Error('Timed out while resolving the final download URL.');
        throw err;
    } finally {
        clearTimeout(timeout);
        if (response?.body) {
            try { await response.body.cancel(); } catch (_) {}
        }
    }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === 'GET_APP_STATUS') {
        (async () => {
            const online = await checkAppConnection();
            const outbox = await getVideoOutbox();
            sendResponse({ success: true, online, outboxCount: Object.keys(outbox).length });
        })().catch(err => sendResponse({ success: false, online: false, error: err.message || String(err) }));
        return true;
    }

    if (request.action === 'GET_COMPANION_SETTINGS') {
        (async () => {
            const settings = await getCompanionSettings();
            sendResponse({ success: true, settings });
        })().catch(err => sendResponse({ success: false, error: err.message || String(err) }));
        return true;
    }

    if (request.action === 'UPDATE_COMPANION_SETTINGS') {
        (async () => {
            const settings = await updateCompanionSettingsPatch(request.patch || {});
            sendResponse({ success: true, settings });
        })().catch(err => sendResponse({ success: false, error: err.message || String(err) }));
        return true;
    }

    if (request.action === 'MUTATE_SITE_RULE') {
        (async () => {
            const settings = await mutateSiteRule(request.service, request.site, request.ruleAction);
            sendResponse({ success: true, settings, site: normalizeSite(request.site) });
        })().catch(err => sendResponse({ success: false, error: err.message || String(err) }));
        return true;
    }

    if (request.action === 'QUEUE_VIDEO_DRAFT') {
        (async () => {
            const item = await queueVideoDraft(request.item || {});
            const outbox = await getVideoOutbox();
            sendResponse({ success: true, item, outboxCount: Object.keys(outbox).length });
        })().catch(err => sendResponse({ success: false, error: err.message || String(err) }));
        return true;
    }

    if (request.action === 'GET_VIDEO_OUTBOX') {
        (async () => {
            const outbox = await getVideoOutbox();
            const items = Object.values(outbox).sort((a, b) => Number(a.queuedAt || 0) - Number(b.queuedAt || 0));
            sendResponse({ success: true, items, count: items.length });
        })().catch(err => sendResponse({ success: false, error: err.message || String(err) }));
        return true;
    }

    if (request.action === 'REMOVE_VIDEO_OUTBOX_ITEM') {
        (async () => {
            const removed = await removeVideoOutboxItem(request.draftKey);
            const outbox = await getVideoOutbox();
            sendResponse({ success: true, removed, count: Object.keys(outbox).length });
        })().catch(err => sendResponse({ success: false, error: err.message || String(err) }));
        return true;
    }

    if (request.action === 'FLUSH_VIDEO_OUTBOX') {
        flushVideoOutbox()
            .then(result => sendResponse({ success: true, ...result }))
            .catch(err => sendResponse({ success: false, error: err.message || String(err) }));
        return true;
    }

    // Relay Selection Update
    if (request.action === 'MYSPACE_SELECTION_UPDATED') {
        chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
            if (tabs[0]) {
                chrome.tabs.sendMessage(tabs[0].id, { type: 'MYSPACE_UPDATE_SELECTION_BUTTONS', delta: request.delta });
            }
        });
        return true;
    }

    // Ping API
    if (request.action === 'PING_APP') {
        checkAppConnection()
            .then(online => sendResponse({ success: online, online }))
            .catch(err => sendResponse({ success: false, online: false, error: err.message }));
        return true; 
    }


    if (request.action === 'RESOLVE_VIDEO_DOWNLOAD_URL') {
        (async () => {
            try {
                const result = await resolveFinalVideoDownloadUrl(request.payload?.url);
                sendResponse({ success: true, ...result });
            } catch (err) {
                sendResponse({ success: false, error: err.message || String(err) });
            }
        })();
        return true;
    }

    if (request.action === 'START_VIDEO_EATER_DOWNLOAD') {
        (async () => {
            try {
                const payload = request.payload || {};
                if (!payload.url || !Array.isArray(payload.segments) || !payload.segments.length) {
                    throw new Error('Video Eater download payload is incomplete.');
                }
                const res = await fetch(`${MYSPACE_API}/api/tools/video_eater/eat`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                if (!res.ok) {
                    const detail = await res.text();
                    throw new Error(detail || `My Space API returned ${res.status}`);
                }
                sendResponse({ success: true, data: await res.json() });
            } catch (err) {
                sendResponse({ success: false, error: err.message || String(err) });
            }
        })();
        return true;
    }

    // Proxy Fetch Albums to bypass HTTPS/HTTP Mixed Content block on content scripts
    if (request.action === 'FETCH_ALBUMS') {
        fetch(`${MYSPACE_API}/api/tools/perchance`)
            .then(async res => {
                if (!res.ok) {
                    const detail = await res.text();
                    throw new Error(detail || `My Space API returned ${res.status}`);
                }
                return res.json();
            })
            .then(data => sendResponse({ success: true, data }))
            .catch(err => sendResponse({ success: false, error: err.message }));
        return true;
    }

    // Local Native Download
    if (request.action === 'LOCAL_DOWNLOAD') {
        const { url, filename } = request.data;
        chrome.downloads.download({
            url: url,
            filename: filename || "MySpace_Image.png",
            saveAs: false
        });
        sendResponse({ success: true });
        return true;
    }

    if (request.action.startsWith('TRIGGER_BULK_')) {
        const isSelectedOnly = request.action.includes('SELECTED');
        const isDownloadToApp = request.action.includes('SAVE_APP');

        chrome.scripting.executeScript({
            target: { tabId: sender.tab.id, allFrames: true },
            function: scanPageForImagesBG
        }, async (results) => {
            try {
                if (!results) {
                    throw new Error('Unable to scan this page for images.');
                }
            
                let foundImages = [];
                let globalPrompt = "";
                let globalNeg = "";
                let globalSeed = "";
                let pageUrl = sender.tab.url;

                results.forEach(r => {
                    if (r.result) {
                        if (r.result.images) foundImages = foundImages.concat(r.result.images);
                        if (r.result.genPrompt) globalPrompt = r.result.genPrompt;
                        if (r.result.genNeg) globalNeg = r.result.genNeg;
                        if (r.result.genSeed) globalSeed = r.result.genSeed;
                    }
                });

                // Filter images based on action
                let toProcess = foundImages.filter(img => !img.downloaded);
                if (isSelectedOnly) {
                    toProcess = toProcess.filter(img => img.selected);
                }

                if (toProcess.length === 0) {
                    sendResponse({ success: true, processed: 0 });
                    return;
                }

                let processedSrcs = [];
                if (!isDownloadToApp) {
                    // Local Download. Chrome accepts these downloads individually;
                    // marking them reflects that the download request was queued.
                    toProcess.forEach(img => {
                        chrome.downloads.download({ url: img.src, saveAs: false });
                    });
                    processedSrcs = toProcess.map(img => img.src);
                } else {
                    // Save to APP. Only mark images after their blobs were prepared
                    // and the My Space API confirmed the batch was persisted.
                    const storage = await chrome.storage.local.get(['activeSessionTitle']);
                    const title = storage.activeSessionTitle || "Quick Save Album";

                    const metadata = {
                        title: title,
                        prompt: globalPrompt || "Bulk Upload",
                        negative_prompt: globalNeg,
                        seed: globalSeed,
                        generator_url: pageUrl,
                        notes: "Imported via Global Button",
                        image_meta: {}
                    };

                    const formData = new FormData();
                    const preparedSrcs = [];
                    let uploadIndex = 0;
                    for (const imgData of toProcess) {
                        try {
                            const res = await fetch(imgData.src);
                            if (!res.ok) throw new Error(`Image request returned ${res.status}`);
                            const blob = await res.blob();
                            metadata.image_meta[uploadIndex] = imgData.meta || {};
                            formData.append('files', blob, `img_${uploadIndex}.png`);
                            preparedSrcs.push(imgData.src);
                            uploadIndex += 1;
                        } catch (e) {
                            console.error("Error fetching blob", e);
                        }
                    }
                
                    if (!preparedSrcs.length) {
                        throw new Error('None of the selected images could be prepared for My Space.');
                    }
                    formData.append('metadata', JSON.stringify(metadata));

                    const saveRes = await fetch(`${MYSPACE_API}/api/tools/perchance/save`, {
                        method: 'POST',
                        body: formData
                    });
                    if (!saveRes.ok) {
                        const detail = await saveRes.text();
                        throw new Error(detail || `My Space API returned ${saveRes.status}`);
                    }
                    processedSrcs = preparedSrcs;
                }

                // Mark only successfully processed images as downloaded.
                if (processedSrcs.length) {
                    await chrome.scripting.executeScript({
                        target: { tabId: sender.tab.id, allFrames: true },
                        function: (srcs) => {
                            document.querySelectorAll('img').forEach(img => {
                                if (srcs.includes(img.src)) {
                                    img.classList.remove('my-space-selected');
                                    img.classList.add('my-space-downloaded');
                                }
                            });
                        },
                        args: [processedSrcs]
                    });
                }

                const processedSet = new Set(processedSrcs);
                const processedSelectedCount = toProcess.reduce(
                    (count, image) => count + (image.selected && processedSet.has(image.src) ? 1 : 0),
                    0
                );
                if (processedSrcs.length === toProcess.length) {
                    chrome.tabs.sendMessage(sender.tab.id, { type: 'MYSPACE_RESET_SELECTION_BUTTONS' });
                } else if (processedSelectedCount > 0) {
                    chrome.tabs.sendMessage(sender.tab.id, {
                        type: 'MYSPACE_UPDATE_SELECTION_BUTTONS',
                        delta: -processedSelectedCount
                    });
                }
                sendResponse({ success: true, processed: processedSrcs.length, requested: toProcess.length });
            } catch (err) {
                sendResponse({ success: false, error: err.message || String(err) });
            }
        });
        return true;
    }

    // API Single Save Proxy
    if (request.action === 'API_SAVE_SINGLE_IMAGE') {
        const payload = request.payload;
        (async () => {
            try {
                const formData = new FormData();
                formData.append('metadata', JSON.stringify(payload.metadata));
                const resSrc = await fetch(payload.src);
                if (!resSrc.ok) throw new Error(`Image request returned ${resSrc.status}`);
                const blob = await resSrc.blob();
                formData.append('files', blob, `image_${Date.now()}.png`);
                
                const res = await fetch(`${MYSPACE_API}/api/tools/perchance/save`, {
                    method: 'POST',
                    body: formData
                });
                
                if (res.ok) {
                    sendResponse({ success: true });
                } else {
                    sendResponse({ success: false, error: "API returned status " + res.status });
                }
            } catch (err) {
                sendResponse({ success: false, error: err.message });
            }
        })();
        return true;
    }


    // Video Clipper -> persistent Video Eater inbox.
    if (request.action === 'SEND_VIDEO_EATER_SCRIPT') {
        (async () => {
            try {
                const payload = request.payload || {};
                if (!payload.text || !payload.text.trim()) {
                    throw new Error('Video clip script is empty.');
                }

                const envelope = {
                    id: payload.id || `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
                    text: payload.text,
                    source_url: payload.sourceUrl || '',
                    global_tag: payload.globalTag || '',
                    sent_at: new Date().toISOString()
                };

                const res = await fetch(`${MYSPACE_API}/api/settings/video_eater_extension_inbox`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ value: JSON.stringify(envelope) })
                });
                if (!res.ok) throw new Error(`My Space API returned ${res.status}`);
                sendResponse({ success: true, id: envelope.id });
            } catch (err) {
                sendResponse({ success: false, error: err.message });
            }
        })();
        return true;
    }
});


function relayVideoClipperCommand(type) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
        const tab = tabs[0];
        if (!tab || !tab.id) return;
        chrome.tabs.sendMessage(tab.id, { type }, () => {
            void chrome.runtime.lastError;
        });
    });
}

chrome.commands.onCommand.addListener((command) => {
    const commandMap = {
        'video-capture-time': 'MYSPACE_VIDEO_CAPTURE',
        'video-send-to-space': 'MYSPACE_VIDEO_SEND',
        'video-focus-tag': 'MYSPACE_VIDEO_FOCUS_TAG'
    };
    const type = commandMap[command];
    if (type) relayVideoClipperCommand(type);
});

chrome.runtime.onInstalled.addListener(() => {
    chrome.alarms.create('myspace-companion-heartbeat', { periodInMinutes: 1 });
    getCompanionSettings().then(() => checkAppConnection()).catch(() => {});
});

chrome.runtime.onStartup.addListener(() => {
    chrome.alarms.create('myspace-companion-heartbeat', { periodInMinutes: 1 });
    checkAppConnection().catch(() => {});
});

chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name !== 'myspace-companion-heartbeat') return;
    checkAppConnection().catch(() => {});
});

chrome.alarms.create('myspace-companion-heartbeat', { periodInMinutes: 1 });
