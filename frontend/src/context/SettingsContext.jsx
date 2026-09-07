import { createContext, useContext, useState, useEffect } from 'react';

const SettingsContext = createContext();

const DEFAULT_ROUNDED_UI = {
    enabled: false,
    radius: 16,
    overrides: {
        activityBar: 'inherit',
        galleryToolbar: 'inherit'
    }
};

const DEFAULT_GLOBAL_SETTINGS = {
    language: 'en',
    theme: 'dark_default',
    enableAnimations: true,
    navCardAnimation: 'slide',
    pageTransitionAnimation: 'slide',
    brandNeonAnimation: true,
    startupTab: 'gallery',
    videoPreviewClips: 5,
    videoPreviewDuration: 2,
    showWelcomeScreen: true,
    customCSS: '',
    customCSSEnabled: false,
    viewerZoomMode: 'fit',
    animationStyle: 'simple',
    enableAutoCover: true,
    roundedUI: DEFAULT_ROUNDED_UI
};

const mergeGlobalSettings = (savedSettings = {}) => ({
    ...DEFAULT_GLOBAL_SETTINGS,
    ...savedSettings,
    roundedUI: {
        ...DEFAULT_ROUNDED_UI,
        ...(savedSettings.roundedUI || {}),
        overrides: {
            ...DEFAULT_ROUNDED_UI.overrides,
            ...(savedSettings.roundedUI?.overrides || {})
        }
    }
});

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
        return saved ? mergeGlobalSettings(JSON.parse(saved)) : mergeGlobalSettings();
    });

    const [galleryUIState, setGalleryUIState] = useState({
        sortBy: 'date_added',
        sortOrder: 'desc',
        groupMode: 'none',
        filters: { type: 'all', keyword: '', tags: [], domain: '', ext: '', showHidden: false }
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
        localStorage.setItem('globalSettings', JSON.stringify(globalSettings));
        
        // ── Apply theme via data-theme attribute ──
        // All visual changes are driven by CSS variables in index.css
        const theme = globalSettings.theme || 'dark_default';
        document.documentElement.setAttribute('data-theme', theme);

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
    const resetGalleryBarSizes = () => updateGallerySettings({ topBarWidth: 1000, topBarHeight: 64, bottomBarHeight: 40 });

    return (
        <SettingsContext.Provider value={{ 
            gallerySettings, 
            updateGallerySettings, 
            resetGalleryBarSizes,
            globalSettings, 
            updateGlobalSettings,
            galleryUIState,
            updateGalleryUIState
        }}>
            {children}
        </SettingsContext.Provider>
    );
};
