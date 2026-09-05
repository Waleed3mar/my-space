document.addEventListener('DOMContentLoaded', async () => {
    const API_URL = 'http://127.0.0.1:8000';
    
    // UI Elements
    const appStatus = document.getElementById('appStatus');
    const albumSelect = document.getElementById('albumSelect');
    const newAlbumForm = document.getElementById('newAlbumForm');
    const albumTitle = document.getElementById('albumTitle');
    const albumPrompt = document.getElementById('albumPrompt');
    const albumNegative = document.getElementById('albumNegative');
    const setActiveBtn = document.getElementById('setActiveBtn');
    
    const imageGrid = document.getElementById('imageGrid');
    const imgCount = document.getElementById('imgCount');
    const selectAllBtn = document.getElementById('selectAllBtn');
    const bulkSaveAlbumBtn = document.getElementById('bulkSaveAlbumBtn');
    const bulkDownloadBtn = document.getElementById('bulkDownloadBtn');
    const actionStatus = document.getElementById('actionStatus');

    // State
    let isOffline = false;
    let foundImages = [];
    let selectedIndices = new Set();
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });

    // --- TAB LOGIC ---
    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.onclick = () => {
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            btn.classList.add('active');
            document.getElementById(btn.dataset.target).classList.add('active');
        };
    });

    document.getElementById('settingsBtn').onclick = () => chrome.runtime.openOptionsPage();

    // --- APP CONNECTION ---
    async function checkAppStatus() {
        try {
            const res = await fetch(`${API_URL}/api/status`);
            if (res.ok) {
                appStatus.innerText = 'البرنامج متصل';
                appStatus.className = 'status-indicator online';
                isOffline = false;
                await fetchAlbums();
            } else throw new Error('Offline');
        } catch {
            appStatus.innerText = 'البرنامج غير متصل';
            appStatus.className = 'status-indicator offline';
            isOffline = true;
            bulkSaveAlbumBtn.disabled = true;
            setActiveBtn.disabled = true;
            albumSelect.disabled = true;
        }
    }

    async function fetchAlbums() {
        try {
            const res = await fetch(`${API_URL}/api/tools/perchance`);
            const albums = await res.json();
            
            // Populate select
            albumSelect.innerHTML = '<option value="NEW">+ إنشاء ألبوم جديد</option>';
            albums.forEach(al => {
                const opt = document.createElement('option');
                opt.value = al.title;
                opt.innerText = al.title;
                albumSelect.appendChild(opt);
            });

            // Restore from storage
            chrome.storage.local.get(['activeSessionTitle'], (items) => {
                if (items.activeSessionTitle) {
                    const match = Array.from(albumSelect.options).find(o => o.value === items.activeSessionTitle);
                    if (match) albumSelect.value = items.activeSessionTitle;
                    else albumSelect.value = "NEW";
                }
                toggleNewAlbumForm();
            });
        } catch(e) { console.error('Error fetching albums:', e); }
    }

    albumSelect.onchange = toggleNewAlbumForm;

    function toggleNewAlbumForm() {
        if (albumSelect.value === 'NEW') {
            newAlbumForm.style.display = 'block';
            
            // Auto-fetch prompt/negative prompt from the page
            if (!albumPrompt.value && activeTab && activeTab.id) {
                chrome.scripting.executeScript({
                    target: { tabId: activeTab.id },
                    function: () => {
                        let genPrompt = ""; let genNeg = "";
                        const mainCtn = document.querySelector('[id^="userInputsCtn"]');
                        if (mainCtn) {
                            const pEl = mainCtn.querySelector(':scope > div:nth-child(2) > div > div.input-wrapper > div:nth-child(1) > textarea');
                            if (pEl) genPrompt = pEl.value;
                            const nEl = mainCtn.querySelector(':scope > div:nth-child(5) > div > div.input-wrapper > div > textarea');
                            if (nEl) genNeg = nEl.value;
                        }
                        return { genPrompt, genNeg };
                    }
                }, (res) => {
                    if (res && res[0] && res[0].result) {
                        if (res[0].result.genPrompt) albumPrompt.value = res[0].result.genPrompt;
                        if (res[0].result.genNeg) albumNegative.value = res[0].result.genNeg;
                    }
                });
            }
        } else {
            newAlbumForm.style.display = 'none';
        }
    }

    setActiveBtn.onclick = () => {
        const title = albumSelect.value === 'NEW' ? albumTitle.value : albumSelect.value;
        if (!title.trim()) { alert('يرجى إدخال اسم الألبوم!'); return; }
        
        chrome.storage.local.set({ activeSessionTitle: title }, () => {
            alert('تم تثبيت الألبوم كافتراضي للتحميل المباشر.');
        });
    };

    // --- BULK LOGIC ---
    function scanPageForImages() {
        try {
            if (window.frameElement && window.frameElement.closest('#galleryCtn')) return [];
        } catch(e) {}
        if (window.location.href.includes('gallery')) return [];

        // Runs in context of active tab!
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
            if (rawMeta.includes("prompt=")) {
                 const pMatch = rawMeta.match(/prompt=([\s\S]*?)(?:\s+negativePrompt=|\s+guidanceScale=|\s+seed=|$)/i);
                 const nMatch = rawMeta.match(/negativePrompt=([\s\S]*?)(?:\s+guidanceScale=|\s+seed=|$)/i);
                 const sMatch = rawMeta.match(/seed[=:\s]+([-\w\d]+)/i);
                 if (pMatch) meta.prompt = pMatch[1].trim();
                 if (nMatch) meta.negative_prompt = nMatch[1].trim();
                 if (sMatch) meta.seed = sMatch[1];
            } else { meta.prompt = rawMeta; }

            results.push({ src: src, meta: meta });
        });
        return results;
    }

    if (activeTab && activeTab.id) {
        chrome.scripting.executeScript({
            target: { tabId: activeTab.id, allFrames: true },
            function: scanPageForImages
        }, (results) => {
            if (results) {
                foundImages = [];
                results.forEach(r => {
                    if (r.result && Array.isArray(r.result)) {
                        foundImages = foundImages.concat(r.result);
                    }
                });
                imgCount.innerText = foundImages.length;
                renderGrid();
            }
        });
    }

    function renderGrid() {
        imageGrid.innerHTML = '';
        selectedIndices.clear();
        foundImages.forEach((img, index) => {
            const div = document.createElement('div');
            div.className = 'grid-item';
            div.innerHTML = `<img src="${img.src}">`;
            div.onclick = () => {
                if (selectedIndices.has(index)) {
                     selectedIndices.delete(index);
                     div.classList.remove('selected');
                } else {
                     selectedIndices.add(index);
                     div.classList.add('selected');
                }
            };
            imageGrid.appendChild(div);
        });
    }

    selectAllBtn.onclick = () => {
        const items = document.querySelectorAll('.grid-item');
        if (selectedIndices.size === foundImages.length) {
            selectedIndices.clear();
            items.forEach(d => d.classList.remove('selected'));
        } else {
            foundImages.forEach((_, i) => selectedIndices.add(i));
            items.forEach(d => d.classList.add('selected'));
        }
    };

    function showActionStatus(msg, color) {
        actionStatus.innerText = msg;
        actionStatus.style.color = color;
    }

    bulkDownloadBtn.onclick = () => {
        if (selectedIndices.size === 0) return showActionStatus('حدد صوراً أولاً!', '#ef4444');
        showActionStatus('جاري التحميل محلياً...', '#38bdf8');
        selectedIndices.forEach(idx => {
            const img = foundImages[idx];
            chrome.downloads.download({ url: img.src, saveAs: false });
        });
        showActionStatus('تم بدء التحميل!', '#22c55e');
    };

    bulkSaveAlbumBtn.onclick = async () => {
        if (selectedIndices.size === 0) return showActionStatus('حدد صوراً أولاً!', '#ef4444');
        if (isOffline) return showActionStatus('البرنامج غير متصل!', '#ef4444');
        
        showActionStatus('جاري الرفع للبرنامج...', '#38bdf8');
        bulkSaveAlbumBtn.disabled = true;

        const formData = new FormData();
        const title = albumSelect.value === 'NEW' ? albumTitle.value : albumSelect.value;
        const prompt = albumSelect.value === 'NEW' ? albumPrompt.value : "Bulk Upload";
        const neg = albumSelect.value === 'NEW' ? albumNegative.value : "";
        
        const metadata = {
            title: title || "Album",
            prompt: prompt,
            negative_prompt: neg,
            generator_url: activeTab ? activeTab.url : "",
            notes: "Imported via Bulk Extension",
            image_meta: {}
        };

        const fetchTasks = Array.from(selectedIndices).map(async (index, counter) => {
            const imgData = foundImages[index];
            metadata.image_meta[counter] = imgData.meta || {};
            const blob = await (await fetch(imgData.src)).blob();
            formData.append('files', blob, `img_${index}.png`);
        });

        await Promise.all(fetchTasks);
        formData.append('metadata', JSON.stringify(metadata));

        try {
            const res = await fetch(`${API_URL}/api/tools/perchance/save`, {
                method: 'POST',
                body: formData
            });
            if (res.ok) {
                showActionStatus('تم الحفظ بنجاح!', '#22c55e');
            } else { showActionStatus('حدث خطأ في الحفظ!', '#ef4444'); }
        } catch { showActionStatus('البرنامج لا يستجيب!', '#ef4444'); }
        
        bulkSaveAlbumBtn.disabled = false;
    };

    // Kickoff
    checkAppStatus();
});
