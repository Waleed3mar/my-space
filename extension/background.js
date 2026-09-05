// background.js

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

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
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
        fetch('http://127.0.0.1:8000/api/status')
            .then(res => res.json())
            .then(data => sendResponse({ success: true, data }))
            .catch(err => sendResponse({ success: false, error: err.message }));
        return true; 
    }

    // Proxy Fetch Albums to bypass HTTPS/HTTP Mixed Content block on content scripts
    if (request.action === 'FETCH_ALBUMS') {
        fetch('http://127.0.0.1:8000/api/tools/perchance')
            .then(res => res.json())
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
            if (!results) return;
            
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

            if (toProcess.length === 0) return;

            if (!isDownloadToApp) {
                // Local Download
                toProcess.forEach(img => {
                    chrome.downloads.download({ url: img.src, saveAs: false });
                });
            } else {
                // Save to APP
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
                for (let counter = 0; counter < toProcess.length; counter++) {
                    const imgData = toProcess[counter];
                    metadata.image_meta[counter] = imgData.meta || {};
                    try {
                        const res = await fetch(imgData.src);
                        const blob = await res.blob();
                        formData.append('files', blob, `img_${counter}.png`);
                    } catch(e) { console.error("Error fetching blob", e); }
                }
                
                formData.append('metadata', JSON.stringify(metadata));

                fetch('http://127.0.0.1:8000/api/tools/perchance/save', {
                    method: 'POST',
                    body: formData
                });
            }

            // Mark processed images as downloaded
            const processedSrcs = toProcess.map(img => img.src);
            chrome.scripting.executeScript({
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

            // Reset selection tracker
            chrome.tabs.sendMessage(sender.tab.id, { type: 'MYSPACE_RESET_SELECTION_BUTTONS' });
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
                const blob = await resSrc.blob();
                formData.append('files', blob, `image_${Date.now()}.png`);
                
                const res = await fetch('http://127.0.0.1:8000/api/tools/perchance/save', {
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
});
