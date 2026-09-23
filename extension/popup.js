document.addEventListener('DOMContentLoaded', async () => {
    const API_URL = 'http://127.0.0.1:18472';
    const byId = id => document.getElementById(id);

    const appStatus = byId('appStatus');
    const headerOutbox = byId('headerOutbox');
    const albumSelect = byId('albumSelect');
    const newAlbumForm = byId('newAlbumForm');
    const albumTitle = byId('albumTitle');
    const albumPrompt = byId('albumPrompt');
    const albumNegative = byId('albumNegative');
    const setActiveBtn = byId('setActiveBtn');
    const imageGrid = byId('imageGrid');
    const imgCount = byId('imgCount');
    const selectAllBtn = byId('selectAllBtn');
    const bulkSaveAlbumBtn = byId('bulkSaveAlbumBtn');
    const bulkDownloadBtn = byId('bulkDownloadBtn');
    const actionStatus = byId('actionStatus');

    const imageSiteHost = byId('imageSiteHost');
    const imageIncludeSiteBtn = byId('imageIncludeSiteBtn');
    const imageExcludeSiteBtn = byId('imageExcludeSiteBtn');
    const videoSiteHost = byId('videoSiteHost');
    const videoIncludeSiteBtn = byId('videoIncludeSiteBtn');
    const videoExcludeSiteBtn = byId('videoExcludeSiteBtn');

    const videoSourceUrl = byId('videoSourceUrl');
    const videoSourceMeta = byId('videoSourceMeta');
    const videoGlobalTag = byId('videoGlobalTag');
    const videoProcessedState = byId('videoProcessedState');
    const videoSegments = byId('videoSegments');
    const videoSegmentList = byId('videoSegmentList');
    const videoPendingStart = byId('videoPendingStart');
    const videoCaptureBtn = byId('videoCaptureBtn');
    const videoCancelStartBtn = byId('videoCancelStartBtn');
    const videoRefreshBtn = byId('videoRefreshBtn');
    const videoPanelBtn = byId('videoPanelBtn');
    const videoCollapseBtn = byId('videoCollapseBtn');
    const videoClearBtn = byId('videoClearBtn');
    const videoClearCancelBtn = byId('videoClearCancelBtn');
    const videoSendBtn = byId('videoSendBtn');
    const videoSendDownloadBtn = byId('videoSendDownloadBtn');
    const videoActionStatus = byId('videoActionStatus');
    const videoConnectionBadge = byId('videoConnectionBadge');
    const videoPanelEnabled = byId('videoPanelEnabled');
    const videoOpacity = byId('videoOpacity');
    const videoOpacityValue = byId('videoOpacityValue');

    const outboxSummary = byId('outboxSummary');
    const outboxList = byId('outboxList');
    const retryOutboxBtn = byId('retryOutboxBtn');
    const themeMode = byId('themeMode');
    const themeValue = byId('themeValue');

    let isOffline = true;
    let foundImages = [];
    let selectedIndices = new Set();
    let currentVideoState = null;
    let videoClearConfirmTimer = null;
    let companionSettings = null;
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });

    function normalizeSite(value) {
        try {
            const url = new URL(value);
            if (!['http:', 'https:'].includes(url.protocol)) return '';
            return url.hostname.toLowerCase().replace(/^www\./, '');
        } catch {
            return '';
        }
    }

    const currentSite = normalizeSite(activeTab?.url || '');
    imageSiteHost.textContent = currentSite || 'Unavailable';
    videoSiteHost.textContent = currentSite || 'Unavailable';

    document.querySelectorAll('.tab-btn').forEach(btn => {
        btn.onclick = async () => {
            document.querySelectorAll('.tab-btn').forEach(node => node.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(node => node.classList.remove('active'));
            btn.classList.add('active');
            byId(btn.dataset.target)?.classList.add('active');
            if (btn.dataset.target === 'video-tab') {
                await hydrateVideoClipper();
                await refreshOutbox();
            }
        };
    });

    byId('settingsBtn').onclick = () => chrome.runtime.openOptionsPage();

    function showActionStatus(message, color = '') {
        actionStatus.textContent = message || '';
        actionStatus.style.color = color;
    }

    function showVideoStatus(message, color = '') {
        videoActionStatus.textContent = message || '';
        videoActionStatus.style.color = color;
    }

    function resolvedTheme(settings = companionSettings) {
        const theme = settings?.theme || {};
        return theme.mode === 'manual' ? (theme.manual || 'dark_default') : (theme.appTheme || 'dark_default');
    }

    function applyPopupTheme() {
        document.body.dataset.theme = resolvedTheme();
    }

    function renderSiteButtons(service) {
        if (!companionSettings) return;
        const rules = companionSettings[service === 'video' ? 'videoSites' : 'imageSites'] || { include: [], exclude: [] };
        const included = Boolean(currentSite && rules.include?.includes(currentSite));
        const excluded = Boolean(currentSite && rules.exclude?.includes(currentSite));
        const includeButton = service === 'video' ? videoIncludeSiteBtn : imageIncludeSiteBtn;
        const excludeButton = service === 'video' ? videoExcludeSiteBtn : imageExcludeSiteBtn;
        includeButton.disabled = !currentSite || included;
        excludeButton.disabled = !currentSite || excluded;
        includeButton.textContent = included ? 'Included' : 'Include Site';
        excludeButton.textContent = excluded ? 'Excluded' : 'Exclude Site';
    }

    function renderCompanionSettings() {
        if (!companionSettings) return;
        const panel = companionSettings.videoPanel || {};
        const opacity = Math.round((Number(panel.opacity) || 0.94) * 100);
        videoPanelEnabled.checked = panel.enabled !== false;
        videoOpacity.value = String(opacity);
        videoOpacityValue.textContent = `${opacity}%`;
        videoCollapseBtn.textContent = panel.collapsed ? 'Expand Panel' : 'Collapse Panel';

        const theme = companionSettings.theme || {};
        themeMode.value = theme.mode === 'manual' ? 'manual' : 'sync';
        themeValue.value = theme.manual || 'dark_default';
        themeValue.disabled = themeMode.value !== 'manual';
        renderSiteButtons('image');
        renderSiteButtons('video');
        applyPopupTheme();
    }

    async function loadCompanionSettings() {
        const response = await chrome.runtime.sendMessage({ action: 'GET_COMPANION_SETTINGS' });
        if (!response?.success) throw new Error(response?.error || 'Unable to load companion settings.');
        companionSettings = response.settings;
        renderCompanionSettings();
        return companionSettings;
    }

    async function updateCompanionSettings(patch) {
        const response = await chrome.runtime.sendMessage({ action: 'UPDATE_COMPANION_SETTINGS', patch });
        if (!response?.success) throw new Error(response?.error || 'Unable to update companion settings.');
        companionSettings = response.settings;
        renderCompanionSettings();
        return companionSettings;
    }

    async function mutateCurrentSite(service, ruleAction) {
        if (!currentSite) throw new Error('The current page does not have a normal website host.');
        const response = await chrome.runtime.sendMessage({
            action: 'MUTATE_SITE_RULE',
            service,
            site: activeTab.url,
            ruleAction
        });
        if (!response?.success) throw new Error(response?.error || 'Unable to update the site rule.');
        companionSettings = response.settings;
        renderCompanionSettings();
        if (service === 'video') setTimeout(() => hydrateVideoClipper().catch(() => {}), 80);
    }

    imageIncludeSiteBtn.onclick = () => mutateCurrentSite('image', 'include').catch(err => showActionStatus(err.message, '#fb7185'));
    imageExcludeSiteBtn.onclick = () => mutateCurrentSite('image', 'exclude').catch(err => showActionStatus(err.message, '#fb7185'));
    videoIncludeSiteBtn.onclick = () => mutateCurrentSite('video', 'include').catch(err => showVideoStatus(err.message, '#fb7185'));
    videoExcludeSiteBtn.onclick = () => mutateCurrentSite('video', 'exclude').catch(err => showVideoStatus(err.message, '#fb7185'));

    videoPanelEnabled.onchange = () => {
        updateCompanionSettings({ videoPanel: { enabled: videoPanelEnabled.checked } })
            .catch(err => showVideoStatus(err.message, '#fb7185'));
    };

    videoOpacity.oninput = () => {
        const value = Math.min(100, Math.max(25, Number(videoOpacity.value) || 94));
        videoOpacityValue.textContent = `${value}%`;
    };
    videoOpacity.onchange = () => {
        const value = Math.min(100, Math.max(25, Number(videoOpacity.value) || 94));
        updateCompanionSettings({ videoPanel: { opacity: value / 100 } })
            .catch(err => showVideoStatus(err.message, '#fb7185'));
    };

    videoCollapseBtn.onclick = () => {
        updateCompanionSettings({ videoPanel: { collapsed: !Boolean(companionSettings?.videoPanel?.collapsed) } })
            .catch(err => showVideoStatus(err.message, '#fb7185'));
    };

    themeMode.onchange = () => {
        updateCompanionSettings({ theme: { mode: themeMode.value } })
            .catch(err => showActionStatus(err.message, '#fb7185'));
    };
    themeValue.onchange = () => {
        updateCompanionSettings({ theme: { manual: themeValue.value } })
            .catch(err => showActionStatus(err.message, '#fb7185'));
    };

    async function checkAppStatus() {
        try {
            const response = await chrome.runtime.sendMessage({ action: 'GET_APP_STATUS' });
            isOffline = !Boolean(response?.online);
            appStatus.textContent = isOffline ? 'My Space offline' : 'My Space connected';
            appStatus.className = `status-indicator ${isOffline ? 'offline' : 'online'}`;
            videoConnectionBadge.textContent = isOffline ? 'Offline' : 'Connected';
            videoConnectionBadge.style.color = isOffline ? '#fb7185' : '#34d399';
            bulkSaveAlbumBtn.disabled = isOffline;
            setActiveBtn.disabled = isOffline;
            albumSelect.disabled = isOffline;
            videoSendBtn.textContent = isOffline ? 'Save to Outbox' : 'Send to My Space';
            videoSendDownloadBtn.disabled = isOffline;
            retryOutboxBtn.disabled = isOffline;
            if (!isOffline) await fetchAlbums();
            await refreshOutbox();
            if (currentVideoState) renderVideoState({ ...currentVideoState, online: !isOffline });
        } catch {
            isOffline = true;
            appStatus.textContent = 'My Space offline';
            appStatus.className = 'status-indicator offline';
            videoConnectionBadge.textContent = 'Offline';
            bulkSaveAlbumBtn.disabled = true;
            setActiveBtn.disabled = true;
            albumSelect.disabled = true;
            videoSendBtn.textContent = 'Save to Outbox';
            videoSendDownloadBtn.disabled = true;
            retryOutboxBtn.disabled = true;
        }
    }

    async function fetchAlbums() {
        try {
            const res = await fetch(`${API_URL}/api/tools/perchance`);
            if (!res.ok) return;
            const albums = await res.json();
            const stored = await chrome.storage.local.get(['activeSessionTitle']);
            albumSelect.innerHTML = '<option value="NEW">+ New album</option>';
            (Array.isArray(albums) ? albums : []).forEach(album => {
                const option = document.createElement('option');
                option.value = album.title;
                option.textContent = album.title;
                albumSelect.appendChild(option);
            });
            if (stored.activeSessionTitle && Array.from(albumSelect.options).some(option => option.value === stored.activeSessionTitle)) {
                albumSelect.value = stored.activeSessionTitle;
            }
            toggleNewAlbumForm();
        } catch {
            // The connection badge already communicates backend availability.
        }
    }

    function toggleNewAlbumForm() {
        newAlbumForm.style.display = albumSelect.value === 'NEW' ? 'grid' : 'none';
        if (albumSelect.value !== 'NEW' || albumPrompt.value || !activeTab?.id) return;
        chrome.scripting.executeScript({
            target: { tabId: activeTab.id },
            function: () => {
                let genPrompt = '';
                let genNeg = '';
                const mainCtn = document.querySelector('[id^="userInputsCtn"]');
                if (mainCtn) {
                    const prompt = mainCtn.querySelector(':scope > div:nth-child(2) > div > div.input-wrapper > div:nth-child(1) > textarea');
                    const negative = mainCtn.querySelector(':scope > div:nth-child(5) > div > div.input-wrapper > div > textarea');
                    if (prompt) genPrompt = prompt.value;
                    if (negative) genNeg = negative.value;
                }
                return { genPrompt, genNeg };
            }
        }, results => {
            const data = results?.[0]?.result;
            if (!data) return;
            if (data.genPrompt) albumPrompt.value = data.genPrompt;
            if (data.genNeg) albumNegative.value = data.genNeg;
        });
    }

    albumSelect.onchange = toggleNewAlbumForm;
    setActiveBtn.onclick = async () => {
        const title = albumSelect.value === 'NEW' ? albumTitle.value.trim() : albumSelect.value;
        if (!title) {
            albumTitle.focus();
            showActionStatus('Enter an album name first.', '#fb7185');
            return;
        }
        await chrome.storage.local.set({ activeSessionTitle: title });
        const original = setActiveBtn.textContent;
        setActiveBtn.textContent = 'Saved';
        setTimeout(() => { setActiveBtn.textContent = original; }, 1200);
    };

    function scanPageForImages() {
        try {
            if (window.frameElement && window.frameElement.closest('#galleryCtn')) return [];
        } catch (_) {}
        if (window.location.href.includes('gallery')) return [];
        const results = [];
        document.querySelectorAll('img').forEach(img => {
            if (img.width < 64 || img.height < 64 || !img.src) return;
            let src = img.src;
            if (!src.startsWith('data:')) {
                try {
                    const canvas = document.createElement('canvas');
                    canvas.width = img.naturalWidth || img.width;
                    canvas.height = img.naturalHeight || img.height;
                    canvas.getContext('2d').drawImage(img, 0, 0);
                    src = canvas.toDataURL('image/png');
                } catch (_) {}
            }
            const rawMeta = img.title || img.alt || '';
            const meta = {};
            if (rawMeta.includes('prompt=')) {
                const pMatch = rawMeta.match(/prompt=([\s\S]*?)(?:\s+negativePrompt=|\s+guidanceScale=|\s+seed=|$)/i);
                const nMatch = rawMeta.match(/negativePrompt=([\s\S]*?)(?:\s+guidanceScale=|\s+seed=|$)/i);
                const sMatch = rawMeta.match(/seed[=:\s]+([-\w\d]+)/i);
                if (pMatch) meta.prompt = pMatch[1].trim();
                if (nMatch) meta.negative_prompt = nMatch[1].trim();
                if (sMatch) meta.seed = sMatch[1];
            } else {
                meta.prompt = rawMeta;
            }
            results.push({ src, meta });
        });
        return results;
    }

    function renderGrid() {
        imageGrid.replaceChildren();
        selectedIndices.clear();
        foundImages.forEach((image, index) => {
            const item = document.createElement('div');
            item.className = 'grid-item';
            const img = document.createElement('img');
            img.src = image.src;
            img.alt = '';
            item.appendChild(img);
            item.onclick = () => {
                if (selectedIndices.has(index)) selectedIndices.delete(index);
                else selectedIndices.add(index);
                item.classList.toggle('selected', selectedIndices.has(index));
            };
            imageGrid.appendChild(item);
        });
    }

    if (activeTab?.id) {
        chrome.scripting.executeScript({ target: { tabId: activeTab.id, allFrames: true }, function: scanPageForImages }, results => {
            foundImages = [];
            (results || []).forEach(result => {
                if (Array.isArray(result.result)) foundImages.push(...result.result);
            });
            imgCount.textContent = String(foundImages.length);
            renderGrid();
        });
    }

    selectAllBtn.onclick = () => {
        const items = document.querySelectorAll('.grid-item');
        if (selectedIndices.size === foundImages.length && foundImages.length) {
            selectedIndices.clear();
            items.forEach(item => item.classList.remove('selected'));
        } else {
            foundImages.forEach((_, index) => selectedIndices.add(index));
            items.forEach(item => item.classList.add('selected'));
        }
    };

    bulkDownloadBtn.onclick = () => {
        if (!selectedIndices.size) return showActionStatus('Select at least one image.', '#fb7185');
        selectedIndices.forEach(index => chrome.downloads.download({ url: foundImages[index].src, saveAs: false }));
        showActionStatus('Downloads started.', '#34d399');
    };

    bulkSaveAlbumBtn.onclick = async () => {
        if (!selectedIndices.size) return showActionStatus('Select at least one image.', '#fb7185');
        if (isOffline) return showActionStatus('My Space is offline.', '#fb7185');
        const formData = new FormData();
        const title = albumSelect.value === 'NEW' ? albumTitle.value.trim() : albumSelect.value;
        const metadata = {
            title: title || 'Album',
            prompt: albumSelect.value === 'NEW' ? albumPrompt.value : 'Bulk Upload',
            negative_prompt: albumSelect.value === 'NEW' ? albumNegative.value : '',
            generator_url: activeTab?.url || '',
            notes: 'Imported via Bulk Extension',
            image_meta: {}
        };
        showActionStatus('Uploading selected images…', '#23b5d3');
        bulkSaveAlbumBtn.disabled = true;
        try {
            await Promise.all(Array.from(selectedIndices).map(async (index, counter) => {
                const image = foundImages[index];
                metadata.image_meta[counter] = image.meta || {};
                const imageResponse = await fetch(image.src);
                if (!imageResponse.ok) throw new Error(`Image request returned ${imageResponse.status}`);
                const blob = await imageResponse.blob();
                formData.append('files', blob, `img_${index}.png`);
            }));
            formData.append('metadata', JSON.stringify(metadata));
            const response = await fetch(`${API_URL}/api/tools/perchance/save`, { method: 'POST', body: formData });
            if (!response.ok) throw new Error(`My Space returned ${response.status}`);
            showActionStatus('Saved successfully.', '#34d399');
        } catch (err) {
            showActionStatus(err.message || 'Unable to save the selected images.', '#fb7185');
        } finally {
            bulkSaveAlbumBtn.disabled = isOffline;
        }
    };

    async function sendVideoMessage(type, payload) {
        if (!activeTab?.id) throw new Error('No active browser tab is available.');
        return chrome.tabs.sendMessage(activeTab.id, { type, payload });
    }

    function createPopupVideoTimeEditor(field, value, index) {
        const time = document.createElement('span');
        time.className = 'video-segment-time';
        time.textContent = value;
        time.title = 'Double-click to edit';
        time.ondblclick = () => {
            const input = document.createElement('input');
            input.className = 'video-time-edit';
            input.value = value;
            let cancelled = false;
            input.onblur = async () => {
                if (cancelled) return;
                try {
                    const response = await sendVideoMessage('MYSPACE_VIDEO_UPDATE_SEGMENT', { index, patch: { [field]: input.value } });
                    if (!response?.success) throw new Error(response?.error || 'Unable to edit the time.');
                    renderVideoState(response.state);
                } catch (err) {
                    showVideoStatus(err.message, '#fb7185');
                    renderVideoState(currentVideoState);
                }
            };
            input.onkeydown = event => {
                if (event.key === 'Enter') input.blur();
                if (event.key === 'Escape') {
                    cancelled = true;
                    renderVideoState(currentVideoState);
                }
            };
            time.replaceWith(input);
            input.focus();
            input.select();
        };
        return time;
    }

    function renderVideoSegmentList(segments) {
        videoSegmentList.replaceChildren();
        (Array.isArray(segments) ? segments : []).forEach((segment, index) => {
            const row = document.createElement('div');
            row.className = 'video-segment-row';

            const times = document.createElement('div');
            times.className = 'video-segment-times';
            times.append(
                createPopupVideoTimeEditor('start', segment.start, index),
                document.createTextNode(' → '),
                createPopupVideoTimeEditor('end', segment.end, index)
            );

            const adjust = document.createElement('div');
            adjust.className = 'video-segment-adjust';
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
            const adjustEnd = async sign => {
                try {
                    const amount = Math.abs(Number(step.value));
                    const response = await sendVideoMessage('MYSPACE_VIDEO_ADJUST_END', { index, deltaSeconds: sign * amount });
                    if (!response?.success) throw new Error(response?.error || 'Unable to adjust the segment end.');
                    renderVideoState(response.state);
                } catch (err) {
                    showVideoStatus(err.message, '#fb7185');
                }
            };
            minus.onclick = () => adjustEnd(-1);
            plus.onclick = () => adjustEnd(1);
            adjust.append(minus, step, plus);

            const tag = document.createElement('input');
            tag.type = 'text';
            tag.className = 'video-segment-tag';
            tag.placeholder = 'Segment tag';
            tag.value = segment.tag || '';
            tag.onchange = async () => {
                try {
                    const response = await sendVideoMessage('MYSPACE_VIDEO_UPDATE_SEGMENT', { index, patch: { tag: tag.value } });
                    if (!response?.success) throw new Error(response?.error || 'Unable to save the segment tag.');
                    renderVideoState(response.state);
                } catch (err) {
                    showVideoStatus(err.message, '#fb7185');
                }
            };

            const remove = document.createElement('button');
            remove.type = 'button';
            remove.className = 'video-segment-delete';
            remove.textContent = '×';
            remove.title = 'Remove this segment';
            remove.onclick = async () => {
                try {
                    const response = await sendVideoMessage('MYSPACE_VIDEO_DELETE_SEGMENT', { index });
                    if (!response?.success) throw new Error(response?.error || 'Unable to remove the segment.');
                    renderVideoState(response.state);
                    showVideoStatus('Segment removed.', '#fbbf24');
                } catch (err) {
                    showVideoStatus(err.message, '#fb7185');
                }
            };
            row.append(times, adjust, tag, remove);
            videoSegmentList.appendChild(row);
        });
    }

    function resetVideoClearConfirmation() {
        if (videoClearConfirmTimer) clearTimeout(videoClearConfirmTimer);
        videoClearConfirmTimer = null;
        videoClearBtn.dataset.confirming = '';
        videoClearBtn.textContent = 'Clear Segments';
        videoClearBtn.classList.remove('video-clear-confirm');
        videoClearCancelBtn.hidden = true;
    }

    function renderVideoState(state) {
        if (!state) return;
        currentVideoState = state;
        videoSourceUrl.value = state.sourceUrl || '';
        videoGlobalTag.value = state.globalTag || '';
        videoSegments.value = state.segmentsText || '';
        renderVideoSegmentList(state.segments || []);
        videoPendingStart.textContent = `Start: ${state.pendingStart || '—'}`;
        videoCaptureBtn.textContent = state.pendingStart ? 'Capture End' : 'Capture Start';
        videoCancelStartBtn.disabled = !state.pendingStart;
        videoSourceMeta.textContent = state.sourceMeta || '';
        videoProcessedState.textContent = state.processedAt
            ? `Previously sent · ${new Date(state.processedAt).toLocaleString()}`
            : 'Not sent yet.';
        videoProcessedState.classList.toggle('processed', Boolean(state.processedAt));
        videoSendBtn.textContent = isOffline ? 'Save to Outbox' : 'Send to My Space';
        videoSendDownloadBtn.disabled = isOffline;
    }

    async function hydrateVideoClipper() {
        try {
            const response = await sendVideoMessage('MYSPACE_VIDEO_GET_STATE');
            if (!response?.success) throw new Error(response?.error || 'Video Clipper is not available on this page.');
            renderVideoState(response.state);
            showVideoStatus('Ready to capture.', '#34d399');
        } catch (err) {
            showVideoStatus(err.message || 'Video Clipper is not available on this page.', '#fb7185');
        }
    }

    async function syncVideoEditor() {
        const response = await sendVideoMessage('MYSPACE_VIDEO_SET_STATE', {
            sourceUrl: videoSourceUrl.value,
            globalTag: videoGlobalTag.value,
            segmentsText: videoSegments.value
        });
        if (!response?.success) throw new Error(response?.error || 'Unable to update the video draft.');
        renderVideoState(response.state);
        return response;
    }

    videoSourceUrl.onchange = () => syncVideoEditor().catch(err => showVideoStatus(err.message, '#fb7185'));
    videoGlobalTag.onchange = () => syncVideoEditor().catch(err => showVideoStatus(err.message, '#fb7185'));
    videoSegments.onchange = () => syncVideoEditor().catch(err => showVideoStatus(err.message, '#fb7185'));

    videoCaptureBtn.onclick = async () => {
        try {
            await syncVideoEditor();
            const response = await sendVideoMessage('MYSPACE_VIDEO_CAPTURE');
            if (!response?.success) throw new Error(response?.error || 'Unable to capture the current video time.');
            renderVideoState(response.state);
            showVideoStatus(response.message || 'Time captured.', '#23b5d3');
        } catch (err) {
            showVideoStatus(err.message, '#fb7185');
        }
    };

    videoCancelStartBtn.onclick = async () => {
        try {
            const response = await sendVideoMessage('MYSPACE_VIDEO_CANCEL_START');
            if (!response?.success) throw new Error(response?.error || 'Unable to cancel the current start point.');
            renderVideoState(response.state);
            showVideoStatus('Current start point cancelled.', '#fbbf24');
        } catch (err) {
            showVideoStatus(err.message, '#fb7185');
        }
    };

    videoRefreshBtn.onclick = async () => {
        try {
            const response = await sendVideoMessage('MYSPACE_VIDEO_REFRESH_SOURCE');
            if (!response?.success) throw new Error(response?.error || 'Unable to resolve a download URL.');
            renderVideoState(response.state);
            showVideoStatus(response.message || 'Download URL refreshed.', '#23b5d3');
        } catch (err) {
            showVideoStatus(err.message, '#fb7185');
        }
    };

    videoPanelBtn.onclick = async () => {
        try {
            if (companionSettings?.videoPanel?.enabled === false) {
                await updateCompanionSettings({ videoPanel: { enabled: true } });
            }
            const response = await sendVideoMessage('MYSPACE_VIDEO_SHOW_PANEL');
            if (!response?.success) throw new Error(response?.error || 'Unable to show the video panel.');
            showVideoStatus('Panel shown.', '#23b5d3');
        } catch (err) {
            showVideoStatus(err.message, '#fb7185');
        }
    };

    videoClearBtn.onclick = async () => {
        if (videoClearBtn.dataset.confirming !== '1') {
            videoClearBtn.dataset.confirming = '1';
            videoClearBtn.textContent = 'Yes — Clear All';
            videoClearBtn.classList.add('video-clear-confirm');
            videoClearCancelBtn.hidden = false;
            showVideoStatus('Click Yes again to confirm, or Cancel.', '#fbbf24');
            videoClearConfirmTimer = setTimeout(resetVideoClearConfirmation, 4000);
            return;
        }
        try {
            const response = await sendVideoMessage('MYSPACE_VIDEO_CLEAR');
            if (!response?.success) throw new Error(response?.error || 'Unable to clear the segments.');
            renderVideoState(response.state);
            showVideoStatus('All segments and the pending start were cleared.', '#fbbf24');
        } catch (err) {
            showVideoStatus(err.message, '#fb7185');
        } finally {
            resetVideoClearConfirmation();
        }
    };

    videoClearCancelBtn.onclick = () => {
        resetVideoClearConfirmation();
        showVideoStatus('Clear cancelled.');
    };

    videoSendBtn.onclick = async () => {
        try {
            await syncVideoEditor();
            const response = await sendVideoMessage('MYSPACE_VIDEO_SEND');
            if (!response?.success) throw new Error(response?.error || 'Unable to send or queue the video draft.');
            renderVideoState(response.state);
            showVideoStatus(response.message || (isOffline ? 'Saved to Outbox.' : 'Sent to My Space.'), '#34d399');
            await refreshOutbox();
        } catch (err) {
            showVideoStatus(err.message, '#fb7185');
        }
    };

    videoSendDownloadBtn.onclick = async () => {
        if (isOffline) return;
        try {
            await syncVideoEditor();
            const response = await sendVideoMessage('MYSPACE_VIDEO_SEND_AND_DOWNLOAD');
            if (!response?.success) throw new Error(response?.error || 'Unable to send and start downloads.');
            renderVideoState(response.state);
            showVideoStatus(response.message || 'Sent and downloads started.', '#34d399');
        } catch (err) {
            showVideoStatus(err.message, '#fb7185');
        }
    };

    function pageLabel(urlValue) {
        try {
            const url = new URL(urlValue);
            return `${url.hostname}${url.pathname === '/' ? '' : url.pathname}`;
        } catch {
            return urlValue || 'Unknown source page';
        }
    }

    async function refreshOutbox() {
        try {
            const response = await chrome.runtime.sendMessage({ action: 'GET_VIDEO_OUTBOX' });
            if (!response?.success) throw new Error(response?.error || 'Unable to load the outbox.');
            const items = Array.isArray(response.items) ? response.items : [];
            const failed = items.filter(item => item.lastError).length;
            headerOutbox.textContent = `${items.length} queued`;
            outboxSummary.textContent = items.length
                ? `${items.length} queued${failed ? ` · ${failed} failed` : ''}`
                : 'No queued drafts';
            retryOutboxBtn.disabled = isOffline || !items.length;
            outboxList.replaceChildren();

            items.forEach(item => {
                const row = document.createElement('div');
                row.className = 'outbox-item';
                const title = document.createElement('div');
                title.className = 'outbox-item-title';
                title.textContent = pageLabel(item.pageUrl || item.draftKey);

                const meta = document.createElement('div');
                meta.className = 'outbox-item-meta';
                const queued = item.queuedAt ? new Date(item.queuedAt).toLocaleString() : 'Unknown time';
                meta.textContent = `Queued ${queued}${item.attempts ? ` · attempts ${item.attempts}` : ''}`;

                row.append(title, meta);
                if (item.lastError) {
                    const error = document.createElement('div');
                    error.className = 'outbox-item-error';
                    error.textContent = item.lastError;
                    row.appendChild(error);
                }

                const actions = document.createElement('div');
                actions.className = 'outbox-item-actions';
                const open = document.createElement('button');
                open.type = 'button';
                open.textContent = 'Open Source';
                open.disabled = !item.pageUrl;
                open.onclick = () => item.pageUrl && chrome.tabs.create({ url: item.pageUrl });
                const remove = document.createElement('button');
                remove.type = 'button';
                remove.textContent = 'Remove';
                remove.onclick = async () => {
                    await chrome.runtime.sendMessage({ action: 'REMOVE_VIDEO_OUTBOX_ITEM', draftKey: item.draftKey });
                    await refreshOutbox();
                };
                actions.append(open, remove);
                row.appendChild(actions);
                outboxList.appendChild(row);
            });
        } catch (err) {
            outboxSummary.textContent = 'Outbox unavailable';
            showVideoStatus(err.message, '#fb7185');
        }
    }

    retryOutboxBtn.onclick = async () => {
        if (isOffline) return;
        retryOutboxBtn.disabled = true;
        try {
            const response = await chrome.runtime.sendMessage({ action: 'FLUSH_VIDEO_OUTBOX' });
            if (!response?.success) throw new Error(response?.error || 'Unable to retry the outbox.');
            showVideoStatus(`Outbox retry finished · ${response.sent || 0} sent.`, '#34d399');
            await refreshOutbox();
            await hydrateVideoClipper();
        } catch (err) {
            showVideoStatus(err.message, '#fb7185');
        } finally {
            retryOutboxBtn.disabled = isOffline;
        }
    };

    chrome.runtime.onMessage.addListener(message => {
        if (message?.type === 'MYSPACE_COMPANION_SETTINGS_CHANGED') {
            companionSettings = message.settings || companionSettings;
            renderCompanionSettings();
        }
        if (message?.type === 'MYSPACE_OUTBOX_CHANGED') refreshOutbox().catch(() => {});
        if (message?.type === 'MYSPACE_APP_STATUS') {
            isOffline = !Boolean(message.online);
            checkAppStatus().catch(() => {});
        }
    });

    await loadCompanionSettings().catch(err => showActionStatus(err.message, '#fb7185'));
    toggleNewAlbumForm();
    await checkAppStatus();
    await hydrateVideoClipper();
});
