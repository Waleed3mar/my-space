import { useCallback, useEffect, useRef, useState } from 'react';
import { API_BASE } from '../config';

const DEFAULT_HOME_CONFIG = {
    background: { type: 'particles', filePath: '' },
    sections: [],
    welcomeTitle: 'Welcome to Workspace',
    welcomeSubtitle: 'Immerse yourself in your infinite library',
};

const loadResponseJson = async (response, fallbackMessage) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.detail || fallbackMessage || `Request failed (${response.status})`);
    }
    return data;
};

export function useHomeSettingsConfig() {
    const [homeConfig, setHomeConfig] = useState(DEFAULT_HOME_CONFIG);
    const [homeSaveError, setHomeSaveError] = useState('');
    const homeSaveQueueRef = useRef(Promise.resolve());
    const homeEtagRef = useRef(null);
    const homeSaveConflictRef = useRef(false);
    const homePendingConfigRef = useRef(null);
    const homeSaveTimerRef = useRef(null);

    useEffect(() => {
        let cancelled = false;
        fetch(`${API_BASE}/api/settings/home_config`)
            .then(async (response) => {
                const etag = response.headers.get('ETag');
                const data = await loadResponseJson(response, 'Failed to load Home settings');
                if (!etag) throw new Error('Home settings version header is missing.');
                if (cancelled) return null;
                homeEtagRef.current = etag;
                homeSaveConflictRef.current = false;
                setHomeSaveError('');
                return data;
            })
            .then(data => {
                if (!data?.value || cancelled) return;
                const parsed = JSON.parse(data.value);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
                setHomeConfig(current => ({
                    ...current,
                    ...parsed,
                    background: { ...current.background, ...(parsed.background || {}) },
                    sections: Array.isArray(parsed.sections) ? parsed.sections : [],
                }));
            })
            .catch((error) => {
                if (cancelled) return;
                console.error('Failed to load Home settings', error);
                setHomeSaveError(error.message || 'Failed to load Home settings.');
            });
        return () => { cancelled = true; };
    }, []);

    const persistHomeConfig = useCallback((configSnapshot) => {
        if (!configSnapshot || homeSaveConflictRef.current) return Promise.resolve(false);
        homeSaveQueueRef.current = homeSaveQueueRef.current
            .catch(() => false)
            .then(async () => {
                const etag = homeEtagRef.current;
                if (!etag) throw new Error('Home version is unavailable. Reload Settings before saving.');
                const response = await fetch(`${API_BASE}/api/settings/home_config`, {
                    method: 'PUT',
                    headers: {
                        'Content-Type': 'application/json',
                        'If-Match': etag,
                    },
                    body: JSON.stringify({ value: JSON.stringify(configSnapshot) }),
                });
                if ([409, 412, 428].includes(response.status)) {
                    const data = await response.json().catch(() => ({}));
                    homeSaveConflictRef.current = true;
                    const message = data.detail || 'Home changed on another device. Reload Settings before saving.';
                    setHomeSaveError(message);
                    const error = new Error(message);
                    error.code = 'HOME_CONFIG_CONFLICT';
                    throw error;
                }
                if (!response.ok) throw new Error(`Home settings save failed (${response.status})`);
                homeEtagRef.current = response.headers.get('ETag') || etag;
                setHomeSaveError('');
                return true;
            })
            .catch((error) => {
                if (error?.code !== 'HOME_CONFIG_CONFLICT') {
                    setHomeSaveError(error.message || 'Failed to persist Home settings.');
                }
                console.error('Failed to persist Home settings', error);
                return false;
            });
        return homeSaveQueueRef.current;
    }, []);

    const flushHomeConfig = useCallback(() => {
        if (homeSaveTimerRef.current) {
            window.clearTimeout(homeSaveTimerRef.current);
            homeSaveTimerRef.current = null;
        }
        const pending = homePendingConfigRef.current;
        homePendingConfigRef.current = null;
        if (!pending) return homeSaveQueueRef.current;
        return persistHomeConfig(pending);
    }, [persistHomeConfig]);

    const saveHomeConfig = useCallback((newConfig, { immediate = false } = {}) => {
        setHomeConfig(newConfig);
        if (homeSaveConflictRef.current) return homeSaveQueueRef.current;
        homePendingConfigRef.current = newConfig;
        if (homeSaveTimerRef.current) window.clearTimeout(homeSaveTimerRef.current);

        if (immediate) return flushHomeConfig();
        homeSaveTimerRef.current = window.setTimeout(() => {
            homeSaveTimerRef.current = null;
            void flushHomeConfig();
        }, 400);
        return homeSaveQueueRef.current;
    }, [flushHomeConfig]);

    useEffect(() => {
        const onFlushRequest = (event) => {
            const detail = event.detail;
            if (!detail || typeof detail.complete !== 'function') return;
            detail.handled = true;
            Promise.resolve(flushHomeConfig())
                .then(result => detail.complete(result !== false))
                .catch(() => detail.complete(false));
        };
        window.addEventListener('settings-flush-request', onFlushRequest);
        return () => {
            window.removeEventListener('settings-flush-request', onFlushRequest);
            if (homeSaveTimerRef.current) window.clearTimeout(homeSaveTimerRef.current);
        };
    }, [flushHomeConfig]);

    return { homeConfig, homeSaveError, saveHomeConfig, flushHomeConfig };
}
