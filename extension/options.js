document.addEventListener('DOMContentLoaded', async () => {
    const byId = id => document.getElementById(id);
    const connectionStatus = byId('connectionStatus');
    const currentSiteLabel = byId('currentSite');
    const saveBtn = byId('saveBtn');
    const saveStatus = byId('saveStatus');
    const syncHint = byId('syncHint');

    const controls = {
        image: {
            mode: byId('imageMode'),
            include: byId('imageIncludeSites'),
            exclude: byId('imageExcludeSites'),
            includeCurrent: byId('imageIncludeCurrent'),
            excludeCurrent: byId('imageExcludeCurrent')
        },
        video: {
            mode: byId('videoMode'),
            include: byId('videoIncludeSites'),
            exclude: byId('videoExcludeSites'),
            includeCurrent: byId('videoIncludeCurrent'),
            excludeCurrent: byId('videoExcludeCurrent')
        }
    };

    const panelEnabled = byId('panelEnabled');
    const panelCollapsed = byId('panelCollapsed');
    const panelOpacity = byId('panelOpacity');
    const panelOpacityValue = byId('panelOpacityValue');
    const resetPanelPosition = byId('resetPanelPosition');
    const themeMode = byId('themeMode');
    const manualTheme = byId('manualTheme');
    const appThemeValue = byId('appThemeValue');

    let settings = null;
    let appOnline = false;
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });

    function normalizeSite(value) {
        const raw = String(value || '').trim().toLowerCase();
        if (!raw) return '';
        try {
            const url = new URL(raw.includes('://') ? raw : `https://${raw}`);
            if (!['http:', 'https:'].includes(url.protocol)) return '';
            return url.hostname.replace(/^www\./, '');
        } catch {
            return raw
                .replace(/^https?:\/\//, '')
                .split('/')[0]
                .split(':')[0]
                .replace(/^www\./, '');
        }
    }

    function normalizeSiteList(value) {
        const values = String(value || '')
            .split(/[\s,;]+/)
            .map(normalizeSite)
            .filter(Boolean);
        return [...new Set(values)].sort();
    }

    function currentSite() {
        return normalizeSite(activeTab?.url || '');
    }

    const activeHost = currentSite();
    currentSiteLabel.textContent = activeHost ? `Current site: ${activeHost}` : 'Current site: unavailable';

    function resolveTheme(value = settings) {
        const theme = value?.theme || {};
        return theme.mode === 'manual' ? (theme.manual || 'dark_default') : (theme.appTheme || 'dark_default');
    }

    function themeDisplayName(value) {
        return {
            dark_default: 'Dark Default',
            white_default: 'Light Default',
            apple_glass: 'Apple Glass'
        }[value] || value || 'Unknown';
    }

    function setStatus(message, kind = 'normal') {
        saveStatus.textContent = message;
        saveStatus.style.color = kind === 'success' ? '#34d399' : kind === 'error' ? '#fb7185' : '';
    }

    function renderRule(service) {
        const ruleKey = service === 'video' ? 'videoSites' : 'imageSites';
        const rules = settings?.[ruleKey] || { mode: 'all', include: [], exclude: [] };
        const ui = controls[service];
        ui.mode.value = rules.mode || 'all';
        ui.include.value = (rules.include || []).join('\n');
        ui.exclude.value = (rules.exclude || []).join('\n');

        const included = Boolean(activeHost && rules.include?.includes(activeHost));
        const excluded = Boolean(activeHost && rules.exclude?.includes(activeHost));
        ui.includeCurrent.disabled = !activeHost || included;
        ui.excludeCurrent.disabled = !activeHost || excluded;
        ui.includeCurrent.textContent = included ? 'Included' : 'Include This Site';
        ui.excludeCurrent.textContent = excluded ? 'Excluded' : 'Exclude This Site';
    }

    function renderSettings() {
        if (!settings) return;
        renderRule('image');
        renderRule('video');

        const panel = settings.videoPanel || {};
        panelEnabled.checked = panel.enabled !== false;
        panelCollapsed.checked = Boolean(panel.collapsed);
        const opacity = Math.round((Number(panel.opacity) || 0.94) * 100);
        panelOpacity.value = String(opacity);
        panelOpacityValue.textContent = `${opacity}%`;

        const theme = settings.theme || {};
        themeMode.value = theme.mode === 'manual' ? 'manual' : 'sync';
        manualTheme.value = theme.manual || 'dark_default';
        manualTheme.disabled = themeMode.value !== 'manual';
        appThemeValue.textContent = `My Space: ${themeDisplayName(theme.appTheme || 'dark_default')}`;
        document.body.dataset.theme = resolveTheme();
    }

    async function loadSettings() {
        const response = await chrome.runtime.sendMessage({ action: 'GET_COMPANION_SETTINGS' });
        if (!response?.success) throw new Error(response?.error || 'Unable to load companion settings.');
        settings = response.settings;
        renderSettings();
    }

    async function updateSettings(patch) {
        const response = await chrome.runtime.sendMessage({ action: 'UPDATE_COMPANION_SETTINGS', patch });
        if (!response?.success) throw new Error(response?.error || 'Unable to update companion settings.');
        settings = response.settings;
        renderSettings();
        return settings;
    }

    async function checkConnection() {
        try {
            const response = await chrome.runtime.sendMessage({ action: 'GET_APP_STATUS' });
            appOnline = Boolean(response?.online);
        } catch {
            appOnline = false;
        }
        connectionStatus.textContent = appOnline ? 'My Space connected' : 'My Space offline';
        connectionStatus.className = `status-pill ${appOnline ? 'online' : 'offline'}`;
        syncHint.textContent = appOnline
            ? 'Changes save locally and sync to the My Space database.'
            : 'Changes save locally now and sync automatically when My Space reconnects.';
    }

    function reconcileManualLists(service, changedSide) {
        const ui = controls[service];
        let include = normalizeSiteList(ui.include.value);
        let exclude = normalizeSiteList(ui.exclude.value);
        if (changedSide === 'include') {
            const included = new Set(include);
            exclude = exclude.filter(site => !included.has(site));
        } else {
            const excluded = new Set(exclude);
            include = include.filter(site => !excluded.has(site));
        }
        ui.include.value = include.join('\n');
        ui.exclude.value = exclude.join('\n');
    }

    controls.image.include.addEventListener('change', () => reconcileManualLists('image', 'include'));
    controls.image.exclude.addEventListener('change', () => reconcileManualLists('image', 'exclude'));
    controls.video.include.addEventListener('change', () => reconcileManualLists('video', 'include'));
    controls.video.exclude.addEventListener('change', () => reconcileManualLists('video', 'exclude'));

    panelOpacity.addEventListener('input', () => {
        const value = Math.min(100, Math.max(25, Number(panelOpacity.value) || 94));
        panelOpacityValue.textContent = `${value}%`;
    });

    themeMode.addEventListener('change', () => {
        manualTheme.disabled = themeMode.value !== 'manual';
        document.body.dataset.theme = themeMode.value === 'manual'
            ? manualTheme.value
            : (settings?.theme?.appTheme || 'dark_default');
    });
    manualTheme.addEventListener('change', () => {
        if (themeMode.value === 'manual') document.body.dataset.theme = manualTheme.value;
    });

    async function mutateCurrentSite(service, ruleAction) {
        if (!activeHost) throw new Error('The current tab does not have a normal website host.');
        const response = await chrome.runtime.sendMessage({
            action: 'MUTATE_SITE_RULE',
            service,
            site: activeTab.url,
            ruleAction
        });
        if (!response?.success) throw new Error(response?.error || 'Unable to update the site rule.');
        settings = response.settings;
        renderSettings();
        setStatus(`${activeHost} updated.`, 'success');
    }

    controls.image.includeCurrent.onclick = () => mutateCurrentSite('image', 'include').catch(err => setStatus(err.message, 'error'));
    controls.image.excludeCurrent.onclick = () => mutateCurrentSite('image', 'exclude').catch(err => setStatus(err.message, 'error'));
    controls.video.includeCurrent.onclick = () => mutateCurrentSite('video', 'include').catch(err => setStatus(err.message, 'error'));
    controls.video.excludeCurrent.onclick = () => mutateCurrentSite('video', 'exclude').catch(err => setStatus(err.message, 'error'));

    resetPanelPosition.onclick = async () => {
        try {
            await updateSettings({ videoPanel: { position: null } });
            setStatus('Panel position reset.', 'success');
        } catch (err) {
            setStatus(err.message, 'error');
        }
    };

    saveBtn.onclick = async () => {
        reconcileManualLists('image', 'include');
        reconcileManualLists('video', 'include');
        const opacity = Math.min(100, Math.max(25, Number(panelOpacity.value) || 94));
        const patch = {
            imageSites: {
                mode: controls.image.mode.value,
                include: normalizeSiteList(controls.image.include.value),
                exclude: normalizeSiteList(controls.image.exclude.value)
            },
            videoSites: {
                mode: controls.video.mode.value,
                include: normalizeSiteList(controls.video.include.value),
                exclude: normalizeSiteList(controls.video.exclude.value)
            },
            videoPanel: {
                enabled: panelEnabled.checked,
                collapsed: panelCollapsed.checked,
                opacity: opacity / 100
            },
            theme: {
                mode: themeMode.value,
                manual: manualTheme.value
            }
        };

        saveBtn.disabled = true;
        setStatus('Saving…');
        try {
            await updateSettings(patch);
            await checkConnection();
            setStatus(appOnline ? 'Saved and synced.' : 'Saved locally. Sync is pending.', 'success');
        } catch (err) {
            setStatus(err.message || 'Unable to save settings.', 'error');
        } finally {
            saveBtn.disabled = false;
        }
    };

    chrome.runtime.onMessage.addListener(message => {
        if (message?.type === 'MYSPACE_COMPANION_SETTINGS_CHANGED') {
            settings = message.settings || settings;
            renderSettings();
        }
        if (message?.type === 'MYSPACE_APP_STATUS') checkConnection().catch(() => {});
    });

    try {
        await loadSettings();
        await checkConnection();
        setStatus('Ready');
    } catch (err) {
        setStatus(err.message || 'Unable to initialize extension settings.', 'error');
    }
});
