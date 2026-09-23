import { createContext, useContext, useState, useEffect } from 'react';
import { API_BASE } from '../config';

const SettingsContext = createContext();

const DEFAULT_ROUNDED_UI = {
    enabled: false,
    radius: 16,
    overrides: {
        activityBar: 'inherit',
        galleryToolbar: 'inherit',
        sectionToolbar: 'inherit'
    }
};

const DEFAULT_CARD_PRESENTATION = {
    style: 'bordered',
    hover: 'zoom',
    radius: 16,
    sections: {
        gallery: { style: 'inherit', hover: 'inherit', radius: 'inherit' },
        characters: { style: 'inherit', hover: 'inherit', radius: 'inherit' },
    },
};

const DEFAULT_SECTION_VIEW_SETTINGS = {
    characters: {
        cols: 5,
        gap: 16,
        zoom: 100,
        padding: 8,
    },
};

const DEFAULT_GLOBAL_SETTINGS = {
    language: 'en',
    theme: 'dark_default',
    enableAnimations: true,
    navCardAnimation: 'slide',
    pageTransitionAnimation: 'slide',
    brandNeonAnimation: true,
    brandAnimationMode: 'sweep',
    brandAnimationDuration: 14,
    brandText: 'MY SPACE',
    brandFontId: 'system',
    appIconVariant: 'transparent',
    startupTab: 'gallery',
    videoPreviewClips: 5,
    videoPreviewDuration: 2,
    showWelcomeScreen: true,
    customCSS: '',
    customCSSEnabled: false,
    viewerZoomMode: 'fit',
    openSurfaceAnimation: 'morph',
    enableAutoCover: true,
    entityContainers: {
        padded: false,
        padding: 12,
    },
    cardPresentation: DEFAULT_CARD_PRESENTATION,
    roundedUI: DEFAULT_ROUNDED_UI
};

const mergeGlobalSettings = (savedSettings = {}, legacyGallerySettings = {}) => {
    const savedCardPresentation = savedSettings.cardPresentation || {};
    const savedSections = savedCardPresentation.sections || {};
    const legacyGalleryRadius = Number(legacyGallerySettings?.mediaBorderRadius);
    const shouldMigrateGalleryRadius = savedCardPresentation.radius === undefined
        && savedSections.gallery?.radius === undefined
        && Number.isFinite(legacyGalleryRadius);

    return {
        ...DEFAULT_GLOBAL_SETTINGS,
        ...savedSettings,
        entityContainers: {
            ...DEFAULT_GLOBAL_SETTINGS.entityContainers,
            ...(savedSettings.entityContainers || {}),
        },
        cardPresentation: {
            ...DEFAULT_CARD_PRESENTATION,
            ...savedCardPresentation,
            sections: {
                gallery: {
                    ...DEFAULT_CARD_PRESENTATION.sections.gallery,
                    ...(savedSections.gallery || {}),
                    ...(shouldMigrateGalleryRadius ? { radius: legacyGalleryRadius } : {}),
                },
                characters: {
                    ...DEFAULT_CARD_PRESENTATION.sections.characters,
                    ...(savedSections.characters || {}),
                },
                ...Object.fromEntries(
                    Object.entries(savedSections).filter(([key]) => !['gallery', 'characters'].includes(key))
                ),
            },
        },
        roundedUI: {
            ...DEFAULT_ROUNDED_UI,
            ...(savedSettings.roundedUI || {}),
            overrides: {
                ...DEFAULT_ROUNDED_UI.overrides,
                ...(savedSettings.roundedUI?.overrides || {})
            }
        }
    };
};

// This module intentionally exports the provider and its companion hook together.
// eslint-disable-next-line react-refresh/only-export-components
export const useSettings = () => useContext(SettingsContext);

export const SettingsProvider = ({ children }) => {
    const [gallerySettings, setGallerySettings] = useState(() => {
        const saved = localStorage.getItem('gallerySettings');
        return saved ? JSON.parse(saved) : {
            layoutMode: 'masonry',
            cols: 4,
            gap: 16,
            zoom: 100,
            itemPadding: 8,
            isBlurred: false,
            topBarWidth: 1000,
            topBarHeight: 64,
            bottomBarHeight: 40,
            mediaBorderRadius: 8,
            showMediaName: true,
            hoverAutoplay: true,
            showBottomBar: true,
            lazyLoadLimit: 70,
            galleryTitle: 'GALLERY',
            hoverQuality: 'webm'
        };
    });

    const [globalSettings, setGlobalSettings] = useState(() => {
        const saved = localStorage.getItem('globalSettings');
        return saved ? mergeGlobalSettings(JSON.parse(saved), gallerySettings) : mergeGlobalSettings({}, gallerySettings);
    });

    const [galleryUIState, setGalleryUIState] = useState({
        sortBy: 'date_added',
        sortOrder: 'desc',
        groupMode: 'none',
        filters: { type: 'all', keyword: '', tags: [], domain: '', ext: '', showHidden: false }
    });

    const [sectionViewSettings, setSectionViewSettings] = useState(() => {
        try {
            const saved = JSON.parse(localStorage.getItem('sectionViewSettings') || '{}');
            return {
                ...DEFAULT_SECTION_VIEW_SETTINGS,
                ...saved,
                characters: {
                    ...DEFAULT_SECTION_VIEW_SETTINGS.characters,
                    ...(saved.characters || {}),
                },
            };
        } catch {
            return DEFAULT_SECTION_VIEW_SETTINGS;
        }
    });

    const updateGalleryUIState = (updates) => setGalleryUIState(p => ({ ...p, ...updates }));

    useEffect(() => {
        localStorage.setItem('gallerySettings', JSON.stringify(gallerySettings));
        
        // Apply Global Secure Mode
        if (gallerySettings.isBlurred) {
            document.body.classList.add('global-secure-mode');
        } else {
            document.body.classList.remove('global-secure-mode');
        }
    }, [gallerySettings]);

    useEffect(() => {
        localStorage.setItem('sectionViewSettings', JSON.stringify(sectionViewSettings));
    }, [sectionViewSettings]);

    useEffect(() => {
        const timer = window.setTimeout(() => {
            fetch(`${API_BASE}/api/settings/presentation_config`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    value: JSON.stringify({
                        globalSettings,
                        gallerySettings,
                        sectionViewSettings,
                    }),
                }),
            }).catch(() => {});
        }, 120);
        return () => window.clearTimeout(timer);
    }, [gallerySettings, globalSettings, sectionViewSettings]);

    useEffect(() => {
        localStorage.setItem('globalSettings', JSON.stringify(globalSettings));
        
        // ── Apply theme via data-theme attribute ──
        // All visual changes are driven by CSS variables in index.css
        const theme = globalSettings.theme || 'dark_default';
        document.documentElement.setAttribute('data-theme', theme);

        // One corner language for the whole application. Components can still
        // opt into their existing advanced overrides, but the shared tokens
        // now always resolve from the single Rounded UI control.
        const roundedUI = globalSettings.roundedUI || DEFAULT_ROUNDED_UI;
        const configuredRadius = Math.max(0, Math.min(32, Number(roundedUI.radius ?? 16) || 0));
        const globalRadius = roundedUI.enabled ? configuredRadius : 0;
        const radiusValue = `${globalRadius}px`;
        document.documentElement.dataset.roundedUi = roundedUI.enabled ? 'on' : 'off';
        document.documentElement.style.setProperty('--ui-radius-global', radiusValue);

        const iconVariant = globalSettings.appIconVariant === 'black' ? 'black' : 'transparent';
        const iconHref = iconVariant === 'black' ? '/app-icons/blackicon.png' : '/app-icons/transpIco.png';
        let favicon = document.querySelector('link[rel~="icon"]');
        if (!favicon) {
            favicon = document.createElement('link');
            favicon.rel = 'icon';
            document.head.appendChild(favicon);
        }
        favicon.type = 'image/png';
        favicon.href = iconHref;
        window.electronAPI?.setAppIcon?.(iconVariant);

        // Keep the desktop app's active theme available to the browser companion.
        // The extension also keeps its own offline cache, so a temporary API outage
        // here only delays theme synchronization until My Space is reachable again.
        fetch(`${API_BASE}/api/settings/app_theme`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: theme })
        }).catch(() => {});

        // Keep legacy body class for any remaining Tailwind overrides
        if (theme === 'apple_glass') {
            document.body.classList.add('apple-glass-theme');
        } else {
            document.body.classList.remove('apple-glass-theme');
        }

        // Inject / remove Custom CSS
        let styleEl = document.getElementById('user-custom-css');
        if (globalSettings.customCSSEnabled && globalSettings.customCSS?.trim()) {
            if (!styleEl) {
                styleEl = document.createElement('style');
                styleEl.id = 'user-custom-css';
                document.head.appendChild(styleEl);
            }
            styleEl.textContent = globalSettings.customCSS;
        } else if (styleEl) {
            styleEl.textContent = '';
        }
    }, [globalSettings]);

    const updateGallerySettings = (updates) => setGallerySettings(p => ({ ...p, ...updates }));
    const updateGlobalSettings = (updates) => setGlobalSettings(p => ({ ...p, ...updates }));
    const updateSectionViewSettings = (section, updates) => setSectionViewSettings(current => ({
        ...current,
        [section]: {
            ...(current[section] || {}),
            ...updates,
        },
    }));
    const resetGalleryBarSizes = () => updateGallerySettings({ topBarWidth: 1000, topBarHeight: 64, bottomBarHeight: 40 });

    return (
        <SettingsContext.Provider value={{ 
            gallerySettings, 
            updateGallerySettings, 
            resetGalleryBarSizes,
            globalSettings, 
            updateGlobalSettings,
            sectionViewSettings,
            updateSectionViewSettings,
            galleryUIState,
            updateGalleryUIState
        }}>
            {children}
        </SettingsContext.Provider>
    );
};
