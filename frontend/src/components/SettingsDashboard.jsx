import React, { useState, useEffect } from 'react';
import { useSettings } from '../context/SettingsContext';
import { API_BASE } from '../config';
import { MissingDimensionsModal } from './MissingDimensionsModal';

const requireApiSuccess = async (response, fallbackMessage) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        throw new Error(data.detail || fallbackMessage || `Request failed (${response.status})`);
    }
    return data;
};

const SettingsDashboard = () => {
    const { globalSettings, updateGlobalSettings, gallerySettings, updateGallerySettings, resetGalleryBarSizes } = useSettings();
    const [activeTab, setActiveTab] = useState('display');
    const [showMissingDimsModal, setShowMissingDimsModal] = useState(false);
    const [showRoundedAdvanced, setShowRoundedAdvanced] = useState(false);
    const roundedUI = globalSettings.roundedUI || { enabled: false, radius: 16, overrides: { activityBar: 'inherit', galleryToolbar: 'inherit' } };
    const [homeConfig, setHomeConfig] = useState({ 
        background: { type: 'particles', filePath: '' }, 
        sections: [],
        welcomeTitle: 'Welcome to Workspace',
        welcomeSubtitle: 'Immerse yourself in your infinite library'
    });
    
    // Management States
    const [scanLocations, setScanLocations] = useState([]);
    const [manageAlbums, setManageAlbums] = useState([]);
    const [manageTags, setManageTags] = useState([]);

    const [isGenerating, setIsGenerating] = useState(false);
    
    // Remote Data for Selectors
    const [availableAlbums, setAvailableAlbums] = useState([]);
    const [availableTags, setAvailableTags] = useState([]);

    useEffect(() => {
        // Load Settings
        fetch(`${API_BASE}/api/settings/home_config`).then(r => r.json()).then(data => { if(data.value) setHomeConfig(JSON.parse(data.value)); }).catch(()=>{});
        
        const loadManagementData = async () => {
             try {
                 const [locsRes, albRes, tagsRes] = await Promise.all([
                     fetch(`${API_BASE}/api/manage/sources/scan_locations`),
                     fetch(`${API_BASE}/api/manage/sources/albums`),
                     fetch(`${API_BASE}/api/manage/sources/tags`)
                 ]);
                 const [locs, albs, tgs] = await Promise.all([locsRes.json(), albRes.json(), tagsRes.json()]);
                 if(Array.isArray(locs)) setScanLocations(locs);
                 if(Array.isArray(albs)) setManageAlbums(albs);
                 if(Array.isArray(tgs)) setManageTags(tgs);
             } catch(err) { console.error("Management fetch error", err); }
        };
        loadManagementData();
        
        // Load Albums and Tags for purely Frontend Dropdowns
        fetch(`${API_BASE}/api/media/albums`).then(r => r.json()).then(data => { if(data.albums) setAvailableAlbums(data.albums); }).catch(()=>{});
        fetch(`${API_BASE}/api/media/tags`).then(r => r.json()).then(data => { if(data.tags) setAvailableTags(data.tags); }).catch(()=>{});

        // Check if Generating
        const checkGenerating = async () => {
            try {
                 const res = await fetch(`${API_BASE}/api/tasks/generate_thumbnails/status`);
                 const data = await res.json();
                 setIsGenerating(data.is_running);
            } catch {
                 // ignore
            }
        };

        checkGenerating();
        const taskInterval = setInterval(checkGenerating, 3000);
        return () => clearInterval(taskInterval);
    }, []);

    // eslint-disable-next-line
    const saveScanLocations = async (newLocations) => {
        setScanLocations(newLocations);
        await fetch(`${API_BASE}/api/settings/scan_locations`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ value: JSON.stringify(newLocations) })
        });
    };

    const saveHomeConfig = async (newConfig) => {
        setHomeConfig(newConfig);
        try {
            const response = await fetch(`${API_BASE}/api/settings/home_config`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ value: JSON.stringify(newConfig) })
            });
            if (!response.ok) throw new Error(`Home settings save failed (${response.status})`);
        } catch (error) {
            console.error('Failed to persist Home settings', error);
        }
    };

    return (
        <div className="flex flex-col md:flex-row h-full w-full bg-neutral-900/95 overflow-hidden text-slate-200">
            {/* Sidebar */}
            <div className="w-full md:w-64 border-b md:border-b-0 md:border-r border-white/10 bg-black/40 flex flex-col pt-4 md:pt-8 shrink-0">
                <div className="px-4 md:px-6 mb-2 md:mb-6 shrink-0">
                    <h2 className="text-lg md:text-xl font-bold tracking-widest text-white/90">SETTINGS</h2>
                </div>
                <nav className="flex-1 px-2 md:px-4 space-x-2 md:space-x-0 md:space-y-2 overflow-x-auto md:overflow-y-auto hide-scrollbar flex flex-row md:flex-col pb-2 md:pb-0 scroll-smooth">
                    <button 
                        onClick={() => setActiveTab('display')}
                        className={`shrink-0 md:w-full text-left px-4 py-2 md:py-3 rounded-xl transition-all font-medium text-sm md:text-base ${activeTab === 'display' ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30' : 'hover:bg-white/5 text-slate-400 border border-transparent'}`}
                    >
                        Display Settings
                    </button>
                    <button 
                        onClick={() => setActiveTab('gallery')}
                        className={`w-full text-left px-4 py-3 rounded-xl transition-all ${activeTab === 'gallery' ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30' : 'hover:bg-white/5 text-slate-400'}`}
                    >
                        Gallery Tab
                    </button>
                    <button 
                        onClick={() => setActiveTab('home_dashboard')}
                        className={`w-full text-left px-4 py-3 rounded-xl transition-all ${activeTab === 'home_dashboard' ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30' : 'hover:bg-white/5 text-slate-400'}`}
                    >
                        Welcome Home
                    </button>
                    <button 
                        onClick={() => setActiveTab('sources_manager')}
                        className={`w-full text-left px-4 py-3 rounded-xl transition-all ${activeTab === 'sources_manager' ? 'bg-indigo-600/20 text-indigo-400 border border-indigo-500/30' : 'hover:bg-white/5 text-slate-400'}`}
                    >
                        Sources Manager
                    </button>
                    <button 
                        onClick={() => setActiveTab('tasks')}
                        className={`w-full text-left px-4 py-3 rounded-xl transition-all flex items-center justify-between ${activeTab === 'tasks' ? 'bg-rose-600/20 text-rose-400 border border-rose-500/30' : 'hover:bg-white/5 text-slate-400'}`}
                    >
                        <span>Heavy Tasks</span>
                        {isGenerating && <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span>}
                    </button>
                    <button 
                        onClick={() => setActiveTab('data_integrity')}
                        className={`w-full text-left px-4 py-3 rounded-xl transition-all flex items-center justify-between mt-4 ${activeTab === 'data_integrity' ? 'bg-amber-600/20 text-amber-400 border border-amber-500/30' : 'hover:bg-amber-900/10 text-slate-400 hover:text-amber-400'}`}
                    >
                        <span>Data Integrity</span>
                    </button>
                </nav>
            </div>

            {/* Content Panel */}
            <div className="flex-1 overflow-y-auto p-10">
                <div className="max-w-4xl mx-auto space-y-12">
                    
                    {activeTab === 'display' && (
                        <div className="space-y-8 animate-fade-in">
                            <h3 className="text-2xl font-semibold border-b border-white/10 pb-4">Global Display Settings</h3>
                            
                            <div className="space-y-6">
                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div>
                                        <h4 className="font-medium text-lg">Language</h4>
                                        <p className="text-sm text-slate-400 mt-1">Select application interface language.</p>
                                    </div>
                                    <select 
                                        value={globalSettings.language}
                                        onChange={(e) => updateGlobalSettings({ language: e.target.value })}
                                        className="bg-neutral-800 border border-white/10 rounded-lg px-4 py-2 focus:border-indigo-500 outline-none"
                                    >
                                        <option value="en">English (Default)</option>
                                        <option value="ar">Arabic (العربية)</option>
                                    </select>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div>
                                        <h4 className="font-medium text-lg">Application Theme</h4>
                                        <p className="text-sm text-slate-400 mt-1">Choose your primary aesthetic.</p>
                                    </div>
                                    <select 
                                        value={globalSettings.theme}
                                        onChange={(e) => updateGlobalSettings({ theme: e.target.value })}
                                        className="bg-neutral-800 border border-white/10 rounded-lg px-4 py-2 focus:border-indigo-500 outline-none"
                                    >
                                        <option value="dark_default">Dark Default</option>
                                        <option value="white_default">Light Default (Beta)</option>
                                        <option value="apple_glass">Apple Glass (Transparent)</option>
                                    </select>
                                </div>

                                <div className="appearance-setting-card p-6">
                                    <div className="flex items-start justify-between gap-6">
                                        <div>
                                            <h4 className="font-medium text-lg">Rounded UI</h4>
                                            <p className="text-sm mt-1 appearance-setting-muted">Use one shared corner language across supported surfaces.</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => updateGlobalSettings({ roundedUI: { ...roundedUI, enabled: !roundedUI.enabled } })}
                                            className={`settings-toggle ${roundedUI.enabled ? 'is-on' : ''}`}
                                            aria-pressed={roundedUI.enabled}
                                            title="Toggle Rounded UI"
                                        >
                                            <span />
                                        </button>
                                    </div>

                                    <div className="mt-5 grid gap-4 md:grid-cols-[1fr_auto] md:items-end">
                                        <label className="block">
                                            <span className="appearance-setting-label">Corner radius</span>
                                            <div className="mt-2 flex items-center gap-3">
                                                <input
                                                    type="range"
                                                    min="0"
                                                    max="32"
                                                    step="1"
                                                    value={roundedUI.radius ?? 16}
                                                    onChange={(e) => updateGlobalSettings({ roundedUI: { ...roundedUI, radius: Number(e.target.value) } })}
                                                    className="appearance-range flex-1"
                                                />
                                                <span className="appearance-value-chip">{roundedUI.radius ?? 16}px</span>
                                            </div>
                                        </label>
                                        <button
                                            type="button"
                                            onClick={() => setShowRoundedAdvanced(value => !value)}
                                            className={`appearance-advanced-button ${showRoundedAdvanced ? 'is-open' : ''}`}
                                            aria-expanded={showRoundedAdvanced}
                                        >
                                            Advanced
                                        </button>
                                    </div>

                                    {showRoundedAdvanced && (
                                        <div className="appearance-advanced-panel mt-4">
                                            <div>
                                                <strong>Activity Center bar</strong>
                                                <p>Override the global value for this component. More component overrides can plug into the same model later.</p>
                                            </div>
                                            <select
                                                value={roundedUI.overrides?.activityBar || 'inherit'}
                                                onChange={(e) => updateGlobalSettings({
                                                    roundedUI: {
                                                        ...roundedUI,
                                                        overrides: {
                                                            ...(roundedUI.overrides || {}),
                                                            activityBar: e.target.value
                                                        }
                                                    }
                                                })}
                                                className="appearance-select"
                                            >
                                                <option value="inherit">Inherit global</option>
                                                <option value="on">Always rounded</option>
                                                <option value="off">Always square</option>
                                            </select>
                                            <div>
                                                <strong>Gallery command bar</strong>
                                                <p>Apply the same rounded policy to the floating Gallery controls.</p>
                                            </div>
                                            <select
                                                value={roundedUI.overrides?.galleryToolbar || 'inherit'}
                                                onChange={(e) => updateGlobalSettings({
                                                    roundedUI: {
                                                        ...roundedUI,
                                                        overrides: {
                                                            ...(roundedUI.overrides || {}),
                                                            galleryToolbar: e.target.value
                                                        }
                                                    }
                                                })}
                                                className="appearance-select"
                                            >
                                                <option value="inherit">Inherit global</option>
                                                <option value="on">Always rounded</option>
                                                <option value="off">Always square</option>
                                            </select>
                                        </div>
                                    )}
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div>
                                        <h4 className="font-medium text-lg">UI Typography (Font)</h4>
                                        <p className="text-sm text-slate-400 mt-1">Change the main font family.</p>
                                    </div>
                                    <select disabled className="bg-neutral-800/50 text-slate-500 border border-white/5 rounded-lg px-4 py-2 outline-none cursor-not-allowed">
                                        <option>System Default (Inter)</option>
                                    </select>
                                </div>
                                
                                <div className="appearance-setting-card p-6 space-y-5">
                                    <div className="flex items-start justify-between gap-6">
                                        <div>
                                            <h4 className="font-medium text-lg">Animations</h4>
                                            <p className="text-sm mt-1 appearance-setting-muted">Control navigation, page transitions, brand motion, and media-viewer animation from one place.</p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => updateGlobalSettings({ enableAnimations: !globalSettings.enableAnimations })}
                                            className={`settings-toggle ${globalSettings.enableAnimations ? 'is-on' : ''}`}
                                            aria-pressed={globalSettings.enableAnimations}
                                            title="Toggle interface animations"
                                        >
                                            <span />
                                        </button>
                                    </div>

                                    <div className="appearance-animation-grid">
                                        <label className="appearance-animation-control">
                                            <span>Section cards</span>
                                            <small>How the active neon moves between section cards.</small>
                                            <select
                                                value={globalSettings.navCardAnimation || 'slide'}
                                                onChange={(e) => updateGlobalSettings({ navCardAnimation: e.target.value })}
                                                className="appearance-select"
                                                disabled={!globalSettings.enableAnimations}
                                            >
                                                <option value="none">None</option>
                                                <option value="fade">Fade in / out</option>
                                                <option value="slide">Neon slide</option>
                                            </select>
                                        </label>

                                        <label className="appearance-animation-control">
                                            <span>Page transition</span>
                                            <small>Animate the full section view according to its position in navigation.</small>
                                            <select
                                                value={globalSettings.pageTransitionAnimation || 'slide'}
                                                onChange={(e) => updateGlobalSettings({ pageTransitionAnimation: e.target.value })}
                                                className="appearance-select"
                                                disabled={!globalSettings.enableAnimations}
                                            >
                                                <option value="none">None</option>
                                                <option value="fade">Fade in / out</option>
                                                <option value="slide">Directional slide</option>
                                            </select>
                                        </label>

                                        <label className="appearance-animation-control">
                                            <span>Media viewer</span>
                                            <small>Existing animation style used when opening media.</small>
                                            <select
                                                value={globalSettings.animationStyle || 'simple'}
                                                onChange={(e) => updateGlobalSettings({ animationStyle: e.target.value })}
                                                className="appearance-select"
                                                disabled={!globalSettings.enableAnimations}
                                            >
                                                <option value="fancy">Fancy (Spring & Bounce)</option>
                                                <option value="simple">Simple (Zoom & Fade)</option>
                                                <option value="none">None (Instant Open)</option>
                                            </select>
                                        </label>

                                        <div className="appearance-animation-control appearance-animation-toggle-row">
                                            <div>
                                                <span>MY SPACE neon sweep</span>
                                                <small>Move the shared section-color glow across the brand wordmark.</small>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => updateGlobalSettings({ brandNeonAnimation: !(globalSettings.brandNeonAnimation ?? true) })}
                                                className={`settings-toggle ${(globalSettings.brandNeonAnimation ?? true) ? 'is-on' : ''}`}
                                                aria-pressed={globalSettings.brandNeonAnimation ?? true}
                                                disabled={!globalSettings.enableAnimations}
                                                title="Toggle MY SPACE neon sweep"
                                            >
                                                <span />
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div>
                                        <h4 className="font-medium text-lg">Show Welcome Screen</h4>
                                        <p className="text-sm text-slate-400 mt-1">If disabled, the app will instantly open the Gallery tab on launch.</p>
                                    </div>
                                    <button 
                                        onClick={() => updateGlobalSettings({ showWelcomeScreen: !globalSettings.showWelcomeScreen })}
                                        className={`w-14 h-8 rounded-full transition-colors relative ${globalSettings.showWelcomeScreen ? 'bg-indigo-600' : 'bg-slate-700'}`}
                                    >
                                        <span className={`absolute top-1 left-1 bg-white w-6 h-6 rounded-full transition-transform ${globalSettings.showWelcomeScreen ? 'translate-x-6' : 'translate-x-0'}`}></span>
                                    </button>
                                </div>
                            </div>

                            {/* ── Custom CSS ── */}
                            <div className="space-y-4 mt-6">
                                <h4 className="text-base font-semibold text-slate-300 border-b border-white/5 pb-2">⌨️ Custom CSS</h4>
                                <div className="bg-black/30 p-5 rounded-2xl border border-white/5 space-y-4">
                                    <div className="flex items-center justify-between">
                                        <div>
                                            <p className="text-sm font-medium text-white">Enable Custom CSS</p>
                                            <p className="text-xs text-slate-500 mt-0.5">Inject your own styles into the application.</p>
                                        </div>
                                        <button
                                            onClick={() => updateGlobalSettings({ customCSSEnabled: !globalSettings.customCSSEnabled })}
                                            className={`w-14 h-8 rounded-full transition-colors relative flex-shrink-0 ${globalSettings.customCSSEnabled ? 'bg-indigo-600' : 'bg-slate-700'}`}
                                        >
                                            <span className={`absolute top-1 left-1 bg-white w-6 h-6 rounded-full transition-transform ${globalSettings.customCSSEnabled ? 'translate-x-6' : 'translate-x-0'}`}></span>
                                        </button>
                                    </div>
                                    <textarea
                                        value={globalSettings.customCSS || ''}
                                        onChange={(e) => updateGlobalSettings({ customCSS: e.target.value })}
                                        placeholder={`/* Your custom CSS here */\n\n/* Example: change font size */\nbody { font-size: 14px; }\n\n/* Example: hide scrollbars */\n::-webkit-scrollbar { display: none; }`}
                                        rows={10}
                                        className="w-full bg-black/50 border border-slate-700/60 rounded-xl px-4 py-3 text-xs font-mono text-slate-200 placeholder-slate-600 resize-y outline-none focus:border-indigo-500/60 transition-colors"
                                        style={{ minHeight: 160 }}
                                        spellCheck={false}
                                    />
                                    {globalSettings.customCSSEnabled && (
                                        <div className="text-[11px] text-emerald-400 bg-emerald-400/10 px-3 py-1.5 rounded-lg border border-emerald-400/20">
                                            ✓ Custom CSS is active and injected into the document
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'gallery' && (
                        <div className="space-y-8 animate-fade-in">
                            <div className="flex justify-between items-end border-b border-white/10 pb-4">
                                <h3 className="text-2xl font-semibold ">Gallery Settings</h3>
                                <button onClick={resetGalleryBarSizes} className="text-sm text-red-400 hover:text-red-300 px-3 py-1 rounded bg-red-400/10">Reset Sizes</button>
                            </div>
                            
                            <div className="space-y-6">
                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-4">
                                    <h4 className="font-medium text-lg border-b border-white/5 pb-2">Top Bar Dimensions</h4>
                                    
                                    <div className="flex items-center gap-6 pb-6">
                                        <div className="flex-1">
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Gallery Custom Text</span>
                                                <span className="text-zinc-400">Word</span>
                                            </div>
                                            <input type="text" value={gallerySettings.galleryTitle || ''} onChange={e => updateGallerySettings({ galleryTitle: e.target.value })} placeholder="GALLERY" className="w-full h-10 bg-slate-800 rounded-lg px-3 outline-none focus:border focus:border-indigo-500" />
                                        </div>
                                    </div>
                                    
                                    <div className="flex items-center gap-6">
                                        <div className="flex-1">
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Width (px)</span>
                                                <span className="text-indigo-400">{gallerySettings.topBarWidth}px</span>
                                            </div>
                                            <input type="range" min="400" max="2000" step="10" value={gallerySettings.topBarWidth} onChange={e => updateGallerySettings({ topBarWidth: Number(e.target.value) })} className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-indigo-500" />
                                        </div>
                                        <div className="flex-1">
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Height (px)</span>
                                                <span className="text-emerald-400">{gallerySettings.topBarHeight}px</span>
                                            </div>
                                            <input type="range" min="40" max="200" step="2" value={gallerySettings.topBarHeight} onChange={e => updateGallerySettings({ topBarHeight: Number(e.target.value) })} className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-emerald-500" />
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-4">
                                    <h4 className="font-medium text-lg border-b border-white/5 pb-2">Bottom Bar Dimensions</h4>
                                    <div className="flex items-center gap-6">
                                        <div className="flex-1">
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Height (px)</span>
                                                <span className="text-amber-400">{gallerySettings.bottomBarHeight}px</span>
                                            </div>
                                            <input type="range" min="20" max="150" step="2" value={gallerySettings.bottomBarHeight} onChange={e => updateGallerySettings({ bottomBarHeight: Number(e.target.value) })} className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-amber-500" />
                                        </div>
                                        <div className="w-1/2 flex items-center justify-between pl-6 border-l border-white/5">
                                            <span className="text-slate-300">Show Bottom Bar</span>
                                            <button 
                                                onClick={() => updateGallerySettings({ showBottomBar: !gallerySettings.showBottomBar })}
                                                className={`w-12 h-6 rounded-full transition-colors relative ${gallerySettings.showBottomBar ? 'bg-indigo-600' : 'bg-slate-700'}`}
                                            >
                                                <span className={`absolute top-1 left-1 bg-white w-4 h-4 rounded-full transition-transform ${gallerySettings.showBottomBar ? 'translate-x-6' : 'translate-x-0'}`}></span>
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div className="flex-1 max-w-sm">
                                        <h4 className="font-medium text-lg">Media Border Radius</h4>
                                        <p className="text-sm text-slate-400 mt-1">Control the roundness of the image corners.</p>
                                    </div>
                                    <div className="flex-1">
                                        <div className="flex justify-between text-sm mb-2 text-slate-400">
                                            <span>Radius (px)</span>
                                            <span className="text-rose-400">{gallerySettings.mediaBorderRadius}px</span>
                                        </div>
                                        <input type="range" min="0" max="64" step="2" value={gallerySettings.mediaBorderRadius} onChange={e => updateGallerySettings({ mediaBorderRadius: Number(e.target.value) })} className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-rose-500" />
                                    </div>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div>
                                        <h4 className="font-medium text-lg">Show Media Filename</h4>
                                        <p className="text-sm text-slate-400 mt-1">Display the file name below each thumbnail.</p>
                                    </div>
                                    <button 
                                        onClick={() => updateGallerySettings({ showMediaName: !gallerySettings.showMediaName })}
                                        className={`w-14 h-8 rounded-full transition-colors relative ${gallerySettings.showMediaName ? 'bg-indigo-600' : 'bg-slate-700'}`}
                                    >
                                        <span className={`absolute top-1 left-1 bg-white w-6 h-6 rounded-full transition-transform ${gallerySettings.showMediaName ? 'translate-x-6' : 'translate-x-0'}`}></span>
                                    </button>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div>
                                        <h4 className="font-medium text-lg">Hover Autoplay</h4>
                                        <p className="text-sm text-slate-400 mt-1">Automatically play videos on hover (if applicable).</p>
                                    </div>
                                    <button 
                                        onClick={() => updateGallerySettings({ hoverAutoplay: !gallerySettings.hoverAutoplay })}
                                        className={`w-14 h-8 rounded-full transition-colors relative ${gallerySettings.hoverAutoplay ? 'bg-indigo-600' : 'bg-slate-700'}`}
                                    >
                                        <span className={`absolute top-1 left-1 bg-white w-6 h-6 rounded-full transition-transform ${gallerySettings.hoverAutoplay ? 'translate-x-6' : 'translate-x-0'}`}></span>
                                    </button>
                                </div>
                                
                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div className="flex-1 max-w-sm">
                                        <h4 className="font-medium text-lg">Grid Lazy Load Limit</h4>
                                        <p className="text-sm text-slate-400 mt-1">Initial count of elements loaded in the Gallery. Lower values improve load speed dramatically.</p>
                                    </div>
                                    <div className="flex-1">
                                        <div className="flex justify-between text-sm mb-2 text-slate-400">
                                            <span>Items</span>
                                            <span className="text-cyan-400">{gallerySettings.lazyLoadLimit}</span>
                                        </div>
                                        <input type="range" min="20" max="500" step="10" value={gallerySettings.lazyLoadLimit} onChange={e => updateGallerySettings({ lazyLoadLimit: Number(e.target.value) })} className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-cyan-500" />
                                    </div>
                                </div>

                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex justify-between items-center">
                                    <div>
                                        <h4 className="font-medium text-lg">Hover Quality</h4>
                                        <p className="text-sm text-slate-400 mt-1">Full Video provides better quality but consumes more GPU/RAM resources.</p>
                                    </div>
                                    <select 
                                        value={gallerySettings.hoverQuality || 'webm'}
                                        onChange={(e) => updateGallerySettings({ hoverQuality: e.target.value })}
                                        className="bg-neutral-800 border border-white/10 rounded-lg px-4 py-2 focus:border-indigo-500 outline-none"
                                    >
                                        <option value="webm">WebM Preview (Recommended)</option>
                                        <option value="full">Full Original Video</option>
                                    </select>
                                </div>

                            </div>
                        </div>
                    )}
                    {activeTab === 'home_dashboard' && (
                        <div className="space-y-8 animate-fade-in">
                            <h3 className="text-2xl font-semibold border-b border-white/10 pb-4">Home Welcome Dashboard</h3>
                            
                            {/* Welcome Text Config */}
                            <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-4">
                                <h4 className="font-medium text-lg border-b border-white/5 pb-2">Welcome Typography</h4>
                                <div className="space-y-4">
                                    <div>
                                        <label className="text-slate-400 text-sm mb-1 block">Main Title</label>
                                        <input 
                                            type="text" 
                                            value={homeConfig.welcomeTitle || 'Welcome to Workspace'}
                                            onChange={(e) => saveHomeConfig({ ...homeConfig, welcomeTitle: e.target.value })}
                                            className="w-full bg-neutral-900 border border-white/10 rounded-lg px-4 py-2 text-white outline-none focus:border-indigo-500"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-slate-400 text-sm mb-1 block">Subtitle</label>
                                        <input 
                                            type="text" 
                                            value={homeConfig.welcomeSubtitle || 'Immerse yourself in your infinite library'}
                                            onChange={(e) => saveHomeConfig({ ...homeConfig, welcomeSubtitle: e.target.value })}
                                            className="w-full bg-neutral-900 border border-white/10 rounded-lg px-4 py-2 text-white outline-none focus:border-indigo-500"
                                        />
                                    </div>
                                </div>
                            </div>
                            
                            {/* Background Config */}
                            <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-4">
                                <h4 className="font-medium text-lg border-b border-white/5 pb-2">Dynamic Background Effect</h4>
                                
                                <div className="space-y-4">
                                    <div className="flex justify-between items-center">
                                        <label className="text-slate-300">Animation Type / Style</label>
                                        <select 
                                            value={homeConfig.background?.type || 'particles'}
                                            onChange={(e) => saveHomeConfig({ ...homeConfig, background: { ...homeConfig.background, type: e.target.value } })}
                                            className="bg-neutral-800 border border-white/10 rounded-lg px-4 py-2 focus:border-indigo-500 outline-none"
                                        >
                                            <option value="none">Solid Color (None)</option>
                                            <option value="particles">Interactive Particles</option>
                                            <option value="video">Looping Video</option>
                                            <option value="gif">Animated GIF</option>
                                            <option value="album">Album Slideshow</option>
                                        </select>
                                    </div>
                                    
                                    {['video', 'gif', 'album'].includes(homeConfig.background?.type) && (
                                        <div>
                                            <label className="text-slate-400 text-sm mb-1 block">
                                                {homeConfig.background?.type === 'album' ? "Absolute Folder Path" : "Absolute File Path"}
                                            </label>
                                            <input 
                                                type="text" 
                                                placeholder={`e.g. C:/Wallpapers${homeConfig.background?.type === 'album' ? '' : '/bg.mp4'}`}
                                                value={homeConfig.background?.filePath || ''}
                                                onChange={(e) => saveHomeConfig({ ...homeConfig, background: { ...homeConfig.background, filePath: e.target.value } })}
                                                className="w-full bg-neutral-900 border border-white/10 rounded-lg px-4 py-2 text-white"
                                            />
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Horizontal Sections */}
                            <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-4">
                                <div className="flex justify-between items-center border-b border-white/5 pb-2">
                                    <h4 className="font-medium text-lg">Horizontal Carousels</h4>
                                    <button 
                                        onClick={() => {
                                            const newSections = [...(homeConfig.sections || []), { id: Date.now().toString(), rules: [{type: 'album', value: ''}], title: '' }];
                                            saveHomeConfig({ ...homeConfig, sections: newSections });
                                        }}
                                        className="bg-indigo-600 hover:bg-indigo-500 text-white px-3 py-1 rounded text-sm transition-colors"
                                    >
                                        + Add Section
                                    </button>
                                </div>
                                
                                <div className="space-y-4">
                                    {(homeConfig.sections || []).length === 0 ? (
                                        <p className="text-slate-500 text-center py-4">No sections added. Your Home Dashboard will be empty.</p>
                                    ) : (
                                        homeConfig.sections.map((sec, idx) => (
                                            <div key={sec.id} className="p-4 bg-white/5 rounded-xl border border-white/5 flex gap-4 items-start">
                                                <div className="flex-1 space-y-3">
                                                    <input 
                                                        type="text" 
                                                        value={sec.title}
                                                        onChange={(e) => {
                                                            const newSecs = [...homeConfig.sections];
                                                            newSecs[idx].title = e.target.value;
                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                        }}
                                                        placeholder="Section Title (e.g., Recent Wallpapers)"
                                                        className="w-full bg-transparent text-lg font-bold border-b border-white/20 focus:border-indigo-500 outline-none pb-1"
                                                    />
                                                    <div className="flex flex-col gap-2 flex-1 border-l border-white/10 pl-4 border-dashed relative">
                                                        {/* Map rules */}
                                                        {(sec.rules || [{type: sec.type || 'album', value: sec.value || ''}]).map((rule, ruleIdx) => (
                                                            <div key={ruleIdx} className="flex gap-2 items-center relative group">
                                                                <select 
                                                                    value={rule.type}
                                                                    onChange={(e) => {
                                                                        const newSecs = [...homeConfig.sections];
                                                                        if(!newSecs[idx].rules) newSecs[idx].rules = [{type: sec.type, value: sec.value}];
                                                                        newSecs[idx].rules[ruleIdx].type = e.target.value;
                                                                        newSecs[idx].rules[ruleIdx].value = ''; // reset val
                                                                        saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                    }}
                                                                    className="bg-neutral-800 border border-white/10 rounded-md px-2 py-1 text-sm outline-none w-1/3 text-indigo-200"
                                                                >
                                                                    <option value="album">Album</option>
                                                                    <option value="tag">Tag</option>
                                                                    <option value="folder">Scanned Folder</option>
                                                                    <option value="character">Character</option>
                                                                </select>
                                                                
                                                                {rule.type === 'album' ? (
                                                                    <select 
                                                                        value={rule.value}
                                                                        onChange={(e) => {
                                                                            const newSecs = [...homeConfig.sections];
                                                                            newSecs[idx].rules[ruleIdx].value = e.target.value;
                                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                        }}
                                                                        className="flex-1 bg-neutral-900 border border-white/10 rounded-md px-3 py-1 text-sm outline-none"
                                                                    >
                                                                        <option value="">Select an Album...</option>
                                                                        {availableAlbums.map(alb => <option key={alb} value={alb}>{alb}</option>)}
                                                                    </select>
                                                                ) : rule.type === 'tag' ? (
                                                                    <select 
                                                                        value={rule.value}
                                                                        onChange={(e) => {
                                                                            const newSecs = [...homeConfig.sections];
                                                                            newSecs[idx].rules[ruleIdx].value = e.target.value;
                                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                        }}
                                                                        className="flex-1 bg-neutral-900 border border-white/10 rounded-md px-3 py-1 text-sm outline-none"
                                                                    >
                                                                        <option value="">Select a Tag...</option>
                                                                        {availableTags.map(t => <option key={t} value={t}>{t}</option>)}
                                                                    </select>
                                                                ) : rule.type === 'folder' ? (
                                                                    <select 
                                                                        value={rule.value}
                                                                        onChange={(e) => {
                                                                            const newSecs = [...homeConfig.sections];
                                                                            newSecs[idx].rules[ruleIdx].value = e.target.value;
                                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                        }}
                                                                        className="flex-1 bg-neutral-900 border border-white/10 rounded-md px-3 py-1 text-sm outline-none font-mono"
                                                                    >
                                                                        <option value="">Select managed source...</option>
                                                                        {scanLocations.map(loc => <option key={loc.id} value={loc.path}>{loc.path}</option>)}
                                                                    </select>
                                                                ) : (
                                                                    <input 
                                                                        type="text" 
                                                                        value={rule.value}
                                                                        onChange={(e) => {
                                                                            const newSecs = [...homeConfig.sections];
                                                                            newSecs[idx].rules[ruleIdx].value = e.target.value;
                                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                        }}
                                                                        placeholder={`Exact ${rule.type} name`}
                                                                        className="flex-1 bg-neutral-900 border border-white/10 rounded-md px-3 py-1 text-sm outline-none"
                                                                    />
                                                                )}

                                                                {/* Remove Rule btn */}
                                                                {(sec.rules || [{}]).length > 1 && (
                                                                    <button 
                                                                        onClick={() => {
                                                                            const newSecs = [...homeConfig.sections];
                                                                            newSecs[idx].rules = newSecs[idx].rules.filter((_, i) => i !== ruleIdx);
                                                                            saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                        }}
                                                                        className="text-red-400 hover:text-red-300 opacity-0 group-hover:opacity-100 transition-opacity ml-1 text-xs"
                                                                    >
                                                                        ✕
                                                                    </button>
                                                                )}
                                                            </div>
                                                        ))}
                                                        
                                                        {/* Add constraint btn */}
                                                        {(sec.rules || [{}]).length < 2 && (
                                                            <button 
                                                                onClick={() => {
                                                                    const newSecs = [...homeConfig.sections];
                                                                    if(!newSecs[idx].rules) newSecs[idx].rules = [{type: sec.type || 'album', value: sec.value || ''}];
                                                                    newSecs[idx].rules.push({ type: 'tag', value: '' });
                                                                    saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                }}
                                                                className="text-xs text-indigo-400 hover:text-indigo-300 flex items-center gap-1 mt-1 w-max opacity-80"
                                                            >
                                                                <span>+ Add Constraint (AND)</span>
                                                            </button>
                                                        )}
                                                    </div>
                                                    
                                                    {/* Advanced Section Settings */}
                                                    <div className="flex flex-wrap gap-4 mt-2 p-3 bg-black/20 rounded-lg border border-white/5">
                                                        <div className="flex flex-col gap-1 w-[120px]">
                                                            <label className="text-[10px] text-white/50 uppercase tracking-wider">Layout Style</label>
                                                            <select 
                                                                value={sec.layout || 'marquee'}
                                                                onChange={(e) => {
                                                                    const newSecs = [...homeConfig.sections];
                                                                    newSecs[idx].layout = e.target.value;
                                                                    saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                }}
                                                                className="bg-neutral-900 border border-white/10 rounded px-2 py-1 text-xs outline-none"
                                                            >
                                                                <option value="marquee">Infinite Marquee</option>
                                                                <option value="carousel">Zoom Carousel</option>
                                                            </select>
                                                        </div>
                                                        <div className="flex flex-col gap-1 w-[100px]">
                                                            <label className="text-[10px] text-white/50 uppercase tracking-wider">Media Type</label>
                                                            <select 
                                                                value={sec.mediaType || 'all'}
                                                                onChange={(e) => {
                                                                    const newSecs = [...homeConfig.sections];
                                                                    newSecs[idx].mediaType = e.target.value;
                                                                    saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                }}
                                                                className="bg-neutral-900 border border-white/10 rounded px-2 py-1 text-xs outline-none"
                                                            >
                                                                <option value="all">Everything</option>
                                                                <option value="images">Images Only</option>
                                                                <option value="videos">Videos Only</option>
                                                            </select>
                                                        </div>
                                                        <div className="flex flex-col gap-1 w-[80px]">
                                                            <label className="text-[10px] text-white/50 uppercase tracking-wider">Speed</label>
                                                            <select 
                                                                value={sec.speed || 'normal'}
                                                                onChange={(e) => {
                                                                    const newSecs = [...homeConfig.sections];
                                                                    newSecs[idx].speed = e.target.value;
                                                                    saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                }}
                                                                className="bg-neutral-900 border border-white/10 rounded px-2 py-1 text-xs outline-none"
                                                            >
                                                                <option value="fast">Fast</option>
                                                                <option value="normal">Normal</option>
                                                                <option value="slow">Slow</option>
                                                            </select>
                                                        </div>
                                                        <div className="flex flex-col gap-1 w-[80px]">
                                                            <label className="text-[10px] text-white/50 uppercase tracking-wider">Limit (0=All)</label>
                                                            <input 
                                                                type="number" 
                                                                min="0"
                                                                value={sec.limit !== undefined ? sec.limit : 30}
                                                                onChange={(e) => {
                                                                    const newSecs = [...homeConfig.sections];
                                                                    newSecs[idx].limit = parseInt(e.target.value, 10);
                                                                    saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                                }}
                                                                className="bg-neutral-900 border border-white/10 rounded px-2 py-1 text-xs outline-none text-center"
                                                            />
                                                        </div>
                                                    </div>
                                                </div>
                                                <button 
                                                    onClick={() => {
                                                        const newSecs = homeConfig.sections.filter(s => s.id !== sec.id);
                                                        saveHomeConfig({ ...homeConfig, sections: newSecs });
                                                    }}
                                                    className="p-2 text-red-400 hover:bg-white/10 rounded-lg transition-colors"
                                                    title="Remove Section"
                                                >
                                                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                                </button>
                                            </div>
                                        ))
                                    )}
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'sources_manager' && (
                        <div className="space-y-12 animate-fade-in pb-12">
                            <div>
                                <h3 className="text-3xl font-bold tracking-tight text-white mb-2">Sources Manager</h3>
                                <p className="text-slate-400 text-sm">Govern all data pipelines including local directories, organizational albums, and metatags.</p>
                            </div>

                            {/* Section 1: Scan Locations */}
                            <div className="space-y-6">
                                <div className="flex justify-between items-end border-b border-white/10 pb-4">
                                    <h4 className="text-xl font-semibold text-white/90">Media Sources (Folders)</h4>
                                    <button 
                                        onClick={async () => {
                                            try {
                                                const res = await fetch(`${API_BASE}/api/browse_folder`);
                                                const data = await res.json();
                                                if (data.path) {
                                                    const addRes = await fetch(`${API_BASE}/api/manage/sources/scan_locations`, {
                                                        method: 'POST',
                                                        headers: { 'Content-Type': 'application/json' },
                                                        body: JSON.stringify({ path: data.path, images_enabled: true, videos_enabled: true, is_active: true })
                                                    });
                                                    const addData = await addRes.json();
                                                    if (addData.id) {
                                                        setScanLocations(prev => [{ id: addData.id, path: data.path, images_enabled: 1, videos_enabled: 1, is_active: 1 }, ...prev]);
                                                    }
                                                }
                                            } catch {
                                                // ignore
                                            }
                                        }}
                                        className="bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 rounded-lg text-sm font-medium transition-all"
                                    >
                                        + Add Folder Source
                                    </button>
                                </div>
                                <div className="grid grid-cols-1 gap-4">
                                    {scanLocations.map((loc) => (
                                        <div key={`loc-${loc.id}`} className={`bg-black/20 p-5 rounded-xl border flex flex-col gap-4 transition-all ${loc.is_active ? 'border-white/10' : 'border-red-500/20 opacity-60'}`}>
                                            <div className="flex justify-between items-center gap-4">
                                                <input 
                                                    type="text"
                                                    disabled
                                                    value={loc.path}
                                                    className="flex-1 bg-neutral-900 border border-transparent rounded-lg px-4 py-2 text-white font-mono text-sm opacity-80"
                                                />
                                                <div className="flex gap-2">
                                                    <button 
                                                        onClick={async () => {
                                                            const newActive = !loc.is_active;
                                                            await fetch(`${API_BASE}/api/manage/sources/scan_locations/${loc.id}`, {
                                                                method: 'PUT',
                                                                headers: { 'Content-Type': 'application/json' },
                                                                body: JSON.stringify({ ...loc, is_active: newActive })
                                                            });
                                                            setScanLocations(prev => prev.map(l => l.id === loc.id ? { ...l, is_active: newActive ? 1 : 0 } : l));
                                                        }}
                                                        className={`px-3 py-1.5 rounded-md text-xs font-semibold uppercase tracking-wider ${loc.is_active ? 'bg-indigo-500/20 text-indigo-400 hover:bg-indigo-500/30' : 'bg-red-500/20 text-red-500 hover:bg-red-500/30'}`}
                                                    >
                                                        {loc.is_active ? 'Active' : 'Disabled'}
                                                    </button>
                                                    <button 
                                                        onClick={async () => {
                                                            if (window.confirm("Delete this scan location? Associated media will NOT be deleted from the database until next sync.")) {
                                                                await fetch(`${API_BASE}/api/manage/sources/scan_locations/${loc.id}`, { method: 'DELETE' });
                                                                setScanLocations(prev => prev.filter(l => l.id !== loc.id));
                                                            }
                                                        }}
                                                        className="px-3 py-1.5 rounded-md text-xs font-semibold uppercase tracking-wider bg-white/5 text-slate-400 hover:bg-red-500/20 hover:text-red-400 transition-colors"
                                                    >
                                                        Delete Source
                                                    </button>
                                                </div>
                                            </div>
                                            {/* Sub-toggles */}
                                            <div className="flex gap-6 items-center bg-white/5 p-2 rounded-lg w-max px-4">
                                                <label className="flex items-center gap-2 cursor-pointer">
                                                    <input 
                                                        type="checkbox" 
                                                        checked={!!loc.images_enabled}
                                                        onChange={async (e) => {
                                                            const val = e.target.checked;
                                                            await fetch(`${API_BASE}/api/manage/sources/scan_locations/${loc.id}`, {
                                                                method: 'PUT',
                                                                headers: { 'Content-Type': 'application/json' },
                                                                body: JSON.stringify({ ...loc, images_enabled: val })
                                                            });
                                                            setScanLocations(prev => prev.map(l => l.id === loc.id ? { ...l, images_enabled: val ? 1 : 0 } : l));
                                                        }}
                                                        className="accent-indigo-500 w-3.5 h-3.5"
                                                    />
                                                    <span className="text-xs text-slate-300 uppercase tracking-widest font-semibold">Images</span>
                                                </label>
                                                <div className="w-px h-4 bg-white/10"></div>
                                                <label className="flex items-center gap-2 cursor-pointer">
                                                    <input 
                                                        type="checkbox" 
                                                        checked={!!loc.videos_enabled}
                                                        onChange={async (e) => {
                                                            const val = e.target.checked;
                                                            await fetch(`${API_BASE}/api/manage/sources/scan_locations/${loc.id}`, {
                                                                method: 'PUT',
                                                                headers: { 'Content-Type': 'application/json' },
                                                                body: JSON.stringify({ ...loc, videos_enabled: val })
                                                            });
                                                            setScanLocations(prev => prev.map(l => l.id === loc.id ? { ...l, videos_enabled: val ? 1 : 0 } : l));
                                                        }}
                                                        className="accent-rose-500 w-3.5 h-3.5"
                                                    />
                                                    <span className="text-xs text-slate-300 uppercase tracking-widest font-semibold">Videos</span>
                                                </label>
                                            </div>
                                        </div>
                                    ))}
                                    {scanLocations.length === 0 && <p className="text-slate-500 py-4 italic">No folder sources explicitly defined.</p>}
                                </div>
                            </div>

                            {/* Section 2: Relational Albums */}
                            <div className="space-y-6">
                                <div className="border-b border-white/10 pb-4">
                                    <h4 className="text-xl font-semibold text-white/90">Curated Albums</h4>
                                    <p className="text-xs text-slate-500 mt-1">Safely rename or globally disable albums without losing internal media integrity.</p>
                                </div>
                                <div className="flex flex-wrap gap-4">
                                    {manageAlbums.map((alb) => (
                                        <div key={`alb-${alb.id}`} className={`flex items-center gap-2 p-2 px-3 rounded-lg border bg-black/30 transition-all ${alb.is_active ? 'border-white/10 text-white' : 'border-red-500/20 text-slate-500 line-through'}`}>
                                            <input 
                                                type="text" 
                                                defaultValue={alb.name}
                                                onBlur={async (e) => {
                                                    const input = e.currentTarget;
                                                    const newName = e.target.value.trim();
                                                    if(newName && newName !== alb.name) {
                                                        try {
                                                            const response = await fetch(`${API_BASE}/api/manage/sources/albums/${alb.id}`, {
                                                                method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ name: newName })
                                                            });
                                                            await requireApiSuccess(response, 'Album rename failed');
                                                            setManageAlbums(prev => prev.map(a => a.id === alb.id ? { ...a, name: newName } : a));
                                                        } catch (error) {
                                                            input.value = alb.name;
                                                            console.error(error);
                                                            alert(error.message);
                                                        }
                                                    }
                                                }}
                                                className="bg-transparent border-none outline-none w-32 min-w-[100px] text-sm font-medium"
                                            />
                                            <div className="w-px h-4 bg-white/10 mx-1"></div>
                                            <button 
                                                onClick={async () => {
                                                    const newActive = !alb.is_active;
                                                    try {
                                                        const response = await fetch(`${API_BASE}/api/manage/sources/albums/${alb.id}`, {
                                                            method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ is_active: newActive })
                                                        });
                                                        await requireApiSuccess(response, 'Album visibility update failed');
                                                        setManageAlbums(prev => prev.map(a => a.id === alb.id ? { ...a, is_active: newActive ? 1 : 0 } : a));
                                                    } catch (error) {
                                                        console.error(error);
                                                        alert(error.message);
                                                    }
                                                }}
                                                className={`text-xs hover:text-white transition-colors ${alb.is_active ? 'text-indigo-400' : 'text-slate-500'}`}
                                            >
                                                {alb.is_active ? 'ON' : 'OFF'}
                                            </button>
                                            <button 
                                                onClick={async () => {
                                                    if(window.confirm(`Permanently wipe the album "${alb.name}"? Media will be unlinked but not deleted.`)) {
                                                        try {
                                                            const response = await fetch(`${API_BASE}/api/manage/sources/albums/${alb.id}`, { method: 'DELETE' });
                                                            await requireApiSuccess(response, 'Album delete failed');
                                                            setManageAlbums(prev => prev.filter(a => a.id !== alb.id));
                                                        } catch (error) {
                                                            console.error(error);
                                                            alert(error.message);
                                                        }
                                                    }
                                                }}
                                                className="text-xs text-red-500 hover:text-red-400 ml-1"
                                            >
                                                DEL
                                            </button>
                                        </div>
                                    ))}
                                    {manageAlbums.length === 0 && <p className="text-slate-500 italic text-sm">No albums created yet.</p>}
                                </div>
                            </div>

                            {/* Section 3: Relational Tags */}
                            <div className="space-y-6">
                                <div className="border-b border-white/10 pb-4">
                                    <h4 className="text-xl font-semibold text-white/90">Global Tags Registry</h4>
                                    <p className="text-xs text-slate-500 mt-1">Manage all custom tags injected into your media assets.</p>
                                </div>
                                <div className="flex flex-wrap gap-2">
                                    {manageTags.map((tag) => (
                                        <div key={`tag-${tag.id}`} className={`flex items-center gap-1.5 p-1.5 px-3 rounded-full text-sm font-medium transition-all ${tag.is_active ? 'bg-indigo-500/10 text-indigo-300 border border-indigo-500/20' : 'bg-red-500/5 text-slate-500 border border-red-500/10 line-through'}`}>
                                            <span className="opacity-50 select-none">#</span>
                                            <input 
                                                type="text" 
                                                defaultValue={tag.name}
                                                onBlur={async (e) => {
                                                    const input = e.currentTarget;
                                                    const newName = e.target.value.trim();
                                                    if(newName && newName !== tag.name) {
                                                        try {
                                                            const response = await fetch(`${API_BASE}/api/manage/sources/tags/${tag.id}`, {
                                                                method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ name: newName })
                                                            });
                                                            await requireApiSuccess(response, 'Tag rename failed');
                                                            setManageTags(prev => prev.map(t => t.id === tag.id ? { ...t, name: newName } : t));
                                                        } catch (error) {
                                                            input.value = tag.name;
                                                            console.error(error);
                                                            alert(error.message);
                                                        }
                                                    }
                                                }}
                                                className="bg-transparent border-none outline-none w-20 min-w-max text-sm"
                                            />
                                            <div className="flex items-center gap-1 ml-2">
                                                <button 
                                                    onClick={async () => {
                                                        const newActive = !tag.is_active;
                                                        try {
                                                            const response = await fetch(`${API_BASE}/api/manage/sources/tags/${tag.id}`, {
                                                                method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ is_active: newActive })
                                                            });
                                                            await requireApiSuccess(response, 'Tag visibility update failed');
                                                            setManageTags(prev => prev.map(t => t.id === tag.id ? { ...t, is_active: newActive ? 1 : 0 } : t));
                                                        } catch (error) {
                                                            console.error(error);
                                                            alert(error.message);
                                                        }
                                                    }}
                                                    className="w-4 h-4 rounded-full flex items-center justify-center hover:bg-white/10 transition-colors"
                                                    title="Toggle Visibility"
                                                >
                                                    <div className={`w-2 h-2 rounded-full ${tag.is_active ? 'bg-indigo-400' : 'bg-slate-600'}`}></div>
                                                </button>
                                                <button 
                                                    onClick={async () => {
                                                        if(window.confirm(`Delete tag #${tag.name} from all media?`)) {
                                                            try {
                                                                const response = await fetch(`${API_BASE}/api/manage/sources/tags/${tag.id}`, { method: 'DELETE' });
                                                                await requireApiSuccess(response, 'Tag delete failed');
                                                                setManageTags(prev => prev.filter(t => t.id !== tag.id));
                                                            } catch (error) {
                                                                console.error(error);
                                                                alert(error.message);
                                                            }
                                                        }
                                                    }}
                                                    className="w-4 h-4 flex items-center justify-center text-[10px] text-red-500 hover:bg-white/10 rounded-full font-bold"
                                                    title="Destroy Tag"
                                                >
                                                    ×
                                                </button>
                                            </div>
                                        </div>
                                    ))}
                                    {manageTags.length === 0 && <p className="text-slate-500 italic text-sm">No standard metadata tags assigned.</p>}
                                </div>
                            </div>
                            
                            <div className="pt-6 border-t border-white/5 flex gap-4">
                                <button
                                    onClick={async () => {
                                        await fetch(`${API_BASE}/api/scan`, { method: 'POST' });
                                        setActiveTab('tasks');
                                    }}
                                    className="flex-1 bg-emerald-600/20 text-emerald-400 hover:bg-emerald-600 hover:text-white border border-emerald-500/30 p-4 rounded-xl font-semibold uppercase tracking-widest transition-all"
                                >
                                    Force Rescan All Active Paths
                                </button>
                                <button
                                    onClick={() => alert('Wipes physical ghost files logic pending Task Queue integration.')}
                                    className="bg-red-500/10 text-red-400 hover:bg-red-500 hover:text-white border border-red-500/20 p-4 rounded-xl font-semibold transition-all"
                                >
                                    Clean Ghosts
                                </button>
                            </div>

                        </div>
                    )}

                    {activeTab === 'tasks' && (
                        <div className="space-y-8 animate-fade-in">
                            <div className="border-b border-white/10 pb-4">
                                <h3 className="text-2xl font-semibold mb-2">System Tasks</h3>
                                <p className="text-slate-400">Run heavy generation tasks manually without blocking your fast Library Scans.</p>
                            </div>
                            
                            <div className="space-y-6">
                                {/* Video Preview Generation Card */}
                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 space-y-6">
                                    <div className="flex flex-col md:flex-row justify-between items-start gap-6">
                                        <div className="flex-1">
                                            <h4 className="font-medium text-lg text-white mb-1">🎬 Video Hover Previews</h4>
                                            <p className="text-sm text-slate-400 leading-relaxed">
                                                Uses FFmpeg to extract N short clips from different points in each video and
                                                concatenate them into a single <code className="text-rose-400 text-xs">.webm</code> preview 
                                                file — like YouTube/Stash hover previews.
                                            </p>
                                        </div>
                                        <button 
                                            onClick={async () => {
                                                const clips = globalSettings.videoPreviewClips ?? 5;
                                                const dur = globalSettings.videoPreviewDuration ?? 2;
                                                await fetch(`${API_BASE}/api/tasks/generate_video_previews`, {
                                                    method: 'POST',
                                                    headers: { 'Content-Type': 'application/json' },
                                                    body: JSON.stringify({ num_clips: clips, clip_duration: dur })
                                                });
                                                setIsGenerating(true);
                                            }}
                                            disabled={isGenerating}
                                            className={`px-6 py-3 rounded-xl font-medium shadow-lg transition-all flex items-center gap-3 whitespace-nowrap flex-shrink-0 ${isGenerating ? 'bg-slate-700 text-slate-400 cursor-not-allowed' : 'bg-rose-600 hover:bg-rose-500 text-white hover:scale-105'}`}
                                        >
                                            {isGenerating ? (
                                                <>
                                                    <svg className="animate-spin h-5 w-5 text-slate-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path></svg>
                                                    Generating...
                                                </>
                                            ) : (
                                                <>▶ Generate Previews</>
                                            )}
                                        </button>
                                    </div>

                                    {/* Settings Sliders */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-2 border-t border-white/5">
                                        <div>
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Number of Clips</span>
                                                <span className="text-rose-400 font-bold">{globalSettings.videoPreviewClips ?? 5} clips</span>
                                            </div>
                                            <input 
                                                type="range" min="2" max="20" step="1"
                                                value={globalSettings.videoPreviewClips ?? 5}
                                                onChange={e => updateGlobalSettings({ videoPreviewClips: Number(e.target.value) })}
                                                className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-rose-500"
                                            />
                                            <p className="text-xs text-slate-500 mt-1">How many clip segments to extract from each video.</p>
                                        </div>
                                        <div>
                                            <div className="flex justify-between text-sm mb-2 text-slate-400">
                                                <span>Clip Duration</span>
                                                <span className="text-rose-400 font-bold">{globalSettings.videoPreviewDuration ?? 2}s each</span>
                                            </div>
                                            <input 
                                                type="range" min="1" max="8" step="0.5"
                                                value={globalSettings.videoPreviewDuration ?? 2}
                                                onChange={e => updateGlobalSettings({ videoPreviewDuration: Number(e.target.value) })}
                                                className="w-full h-1.5 bg-slate-700 rounded-lg appearance-none cursor-pointer accent-rose-500"
                                            />
                                            <p className="text-xs text-slate-500 mt-1">Duration (seconds) of each individual clip segment.</p>
                                        </div>
                                    </div>
                                    
                                    <div className="text-xs text-slate-600 bg-black/30 px-4 py-2 rounded-lg">
                                        Total preview length: ~<span className="text-slate-400 font-mono">{((globalSettings.videoPreviewClips ?? 5) * (globalSettings.videoPreviewDuration ?? 2)).toFixed(1)}s</span>
                                        &nbsp;per video. Requires FFmpeg installed and accessible in your system PATH.
                                    </div>
                                </div>

                                {/* Image Thumbnail Generation Card */}
                                <div className="bg-black/20 p-6 rounded-2xl border border-white/5 flex flex-col md:flex-row justify-between items-center gap-6">
                                    <div className="flex-1">
                                        <h4 className="font-medium text-lg text-white mb-1">🖼 Generate Image Thumbnails</h4>
                                        <p className="text-sm text-slate-400 leading-relaxed">
                                            Creates optimized WebP thumbnails for faster gallery rendering. Separated from scan for performance.
                                        </p>
                                    </div>
                                    <button 
                                        onClick={async () => {
                                            await fetch(`${API_BASE}/api/tasks/generate_thumbnails`, { method: 'POST' });
                                            setIsGenerating(true);
                                        }}
                                        disabled={isGenerating}
                                        className={`px-6 py-3 rounded-xl font-medium shadow-lg transition-all flex items-center gap-3 whitespace-nowrap ${isGenerating ? 'bg-slate-700 text-slate-400 cursor-not-allowed' : 'bg-indigo-600 hover:bg-indigo-500 text-white hover:scale-105'}`}
                                    >
                                        {isGenerating ? 'Running...' : '✓ Generate Thumbnails'}
                                    </button>
                                </div>

                                {/* Metadata Repair Card */}
                                <div className="bg-black/20 p-6 rounded-2xl border border-indigo-500/20 flex flex-col md:flex-row justify-between items-center gap-6 relative overflow-hidden">
                                    <div className="absolute top-0 left-0 w-1 h-full bg-indigo-500/50"></div>
                                    <div className="flex-1">
                                        <h4 className="font-medium text-lg text-white mb-1">🛠 Repair Dimensions & Metadata (Fast)</h4>
                                        <p className="text-sm text-slate-400 leading-relaxed">
                                            Performs a lightweight scan of existing database records to fill in missing dimensions, file sizes, and names. 
                                            Does not crawl the file system; only fixes data for known assets.
                                        </p>
                                    </div>
                                    <button 
                                        onClick={async () => {
                                            await fetch(`${API_BASE}/api/maintenance/repair_metadata`, { method: 'POST' });
                                            setIsGenerating(true);
                                        }}
                                        disabled={isGenerating}
                                        className={`px-6 py-3 rounded-xl font-medium shadow-lg transition-all flex items-center gap-3 whitespace-nowrap bg-indigo-600 hover:bg-indigo-500 text-white hover:scale-105 disabled:opacity-50 disabled:cursor-not-allowed`}
                                    >
                                        {isGenerating ? 'Running...' : '⚡ Rescan & Fix'}
                                    </button>
                                </div>

                                {/* Derived Cache Maintenance Card */}
                                <div className="bg-black/20 p-6 rounded-2xl border border-cyan-500/20 flex flex-col md:flex-row justify-between items-center gap-6">
                                    <div className="flex-1">
                                        <h4 className="font-medium text-lg text-white mb-1">🧹 Clear Generated Media Cache</h4>
                                        <p className="text-sm text-slate-400 leading-relaxed">
                                            Removes generated thumbnails, hover previews, browser-compatible image derivatives, and seekable video proxies only. Original media files and database records are untouched.
                                        </p>
                                    </div>
                                    <button
                                        onClick={async () => {
                                            if (!confirm('Clear generated media cache? Original media files and database records will not be touched.')) return;
                                            try {
                                                const response = await fetch(`${API_BASE}/api/maintenance/clear-derived-cache`, { method: 'POST' });
                                                const data = await response.json();
                                                if (!response.ok) throw new Error(data.detail || 'Cache cleanup failed');
                                                const removed = data.removed || {};
                                                alert(`Cache cleared. Thumbnails: ${removed.thumbnails || 0}, previews: ${removed.previews || 0}, browser images: ${removed.browser_images || 0}, browser videos: ${removed.browser_videos || 0}`);
                                            } catch (error) {
                                                alert(error.message || 'Cache cleanup failed');
                                            }
                                        }}
                                        className="px-6 py-3 rounded-xl font-medium shadow-lg transition-all whitespace-nowrap bg-cyan-700 hover:bg-cyan-600 text-white hover:scale-105"
                                    >
                                        Clear Cache
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}

                    {activeTab === 'data_integrity' && (
                        <div className="space-y-8 animate-fade-in">
                            <h3 className="text-2xl font-semibold border-b border-amber-500/20 pb-4 text-amber-500">Database Maintenance (Data Integrity)</h3>
                            
                            <div className="bg-amber-950/20 p-6 rounded-2xl border border-amber-500/20 space-y-6">
                                <p className="text-sm text-slate-300">
                                    The Masonry layout requires all media to have explicit dimensions (Width x Height). 
                                    Files missing this data will fallback to 512x512 and display a warning. Use these tools to clean up your database.
                                </p>

                                <div className="border border-white/5 bg-indigo-900/20 p-5 rounded-xl flex flex-col md:flex-row gap-6 justify-between items-center relative overflow-hidden">
                                    <div className="absolute top-0 left-0 w-1 h-full bg-indigo-500"></div>
                                    <div>
                                        <h4 className="text-white font-medium mb-1">🔍 Scan & Fix Missing Dimensions</h4>
                                        <p className="text-xs text-slate-400">
                                            Open the dedicated maintenance tool to find and repair media files missing width/height records and clean up corrupt data without breaking layout calculations.
                                        </p>
                                    </div>
                                    <button 
                                        onClick={() => setShowMissingDimsModal(true)}
                                        className="whitespace-nowrap bg-indigo-600 hover:bg-indigo-500 text-white px-5 py-2.5 rounded-lg text-sm font-bold shadow-lg"
                                    >
                                        Scan Gallery
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>

                {showMissingDimsModal && (
                    <MissingDimensionsModal onClose={() => setShowMissingDimsModal(false)} />
                )}
            </div>
        </div>
    );
};

export default SettingsDashboard;
