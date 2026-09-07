import { lazy, Suspense, useState, useEffect, useRef, useCallback } from 'react';
import { HomeDashboard } from './components/HomeDashboard'
import { GlobalStatusBar } from './components/GlobalStatusBar'
import { SettingsProvider, useSettings } from './context/SettingsContext'
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { API_BASE } from './config';
import './index.css';

const MediaGrid = lazy(() => import('./components/MediaGrid'));
const MediaModal = lazy(() => import('./components/MediaModal').then(module => ({ default: module.MediaModal })));
const ModsDashboard = lazy(() => import('./components/ModsDashboard').then(module => ({ default: module.ModsDashboard })));
const ToolsDashboard = lazy(() => import('./components/tools/ToolsDashboard').then(module => ({ default: module.ToolsDashboard })));
const RulesManager = lazy(() => import('./components/RulesManager'));
const SettingsDashboard = lazy(() => import('./components/SettingsDashboard'));
const CharactersDashboard = lazy(() => import('./components/CharactersDashboard').then(module => ({ default: module.CharactersDashboard })));

const NAV_ITEMS = [
  { id: 'home', label: 'Home', color: 'var(--section-home)' },
  { id: 'gallery', label: 'Gallery', color: 'var(--section-gallery)' },
  { id: 'mods', label: 'Mod Manager', color: 'var(--section-mods)' },
  { id: 'tools', label: 'Creative Suite', color: 'var(--section-tools)' },
  { id: 'automation', label: 'Automation', color: 'var(--section-automation)' },
  { id: 'characters', label: 'Characters', color: 'var(--section-characters)' },
  { id: 'settings', label: 'Settings', color: 'var(--section-settings)' },
];

const NAV_INDEX = Object.fromEntries(NAV_ITEMS.map((item, index) => [item.id, index]));

const PAGE_SLIDE_VARIANTS = {
  enter: direction => ({ opacity: 0, x: direction > 0 ? '9%' : '-9%' }),
  center: { opacity: 1, x: 0 },
  exit: direction => ({ opacity: 0, x: direction > 0 ? '-9%' : '9%' }),
};

function TabLoadingFallback() {
  return (
    <div className="h-full w-full flex items-center justify-center text-sm text-slate-500">
      Loading...
    </div>
  );
}

function AppContent() {
  const { globalSettings, galleryUIState } = useSettings();
  const enableAnimations = globalSettings?.enableAnimations ?? true;
  const navCardAnimation = enableAnimations ? (globalSettings?.navCardAnimation || 'slide') : 'none';
  const pageTransitionAnimation = enableAnimations ? (globalSettings?.pageTransitionAnimation || 'slide') : 'none';
  const brandNeonAnimation = enableAnimations && (globalSettings?.brandNeonAnimation ?? true);
  const showWelcomeScreen = globalSettings?.showWelcomeScreen ?? true;
  const hasNativeWindowControls = Boolean(window.electronAPI?.closeWindow);
  
  const { sortBy, sortOrder, groupMode } = galleryUIState;
  
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [mediaList, setMediaList] = useState([]);
  const [groupedMedia, setGroupedMedia] = useState(null);
  
  const [selectedMedia, setSelectedMedia] = useState(null);
  const [activeTab, setActiveTab] = useState(showWelcomeScreen ? "home" : "gallery");
  const [pageDirection, setPageDirection] = useState(1);
  const activeTabRef = useRef(activeTab);

  const activateTab = useCallback((nextTab) => {
    const currentTab = activeTabRef.current;
    if (!nextTab || nextTab === currentTab) return;
    setPageDirection((NAV_INDEX[nextTab] ?? 0) >= (NAV_INDEX[currentTab] ?? 0) ? 1 : -1);
    activeTabRef.current = nextTab;
    setActiveTab(nextTab);
  }, []);

  const lastFetchedDataRef = useRef("");

  useEffect(() => {
    const fetchMedia = async () => {
      try {
        const url = new URL(`${API_BASE}/api/media`);
        url.searchParams.append('sort_by', sortBy);
        url.searchParams.append('order', sortOrder);
        url.searchParams.append('group_by', groupMode);
        
        const response = await fetch(url.toString());
        const data = await response.json();
        
        // Only update state if data actually changed
        const dataStr = JSON.stringify(data);
        if (dataStr === lastFetchedDataRef.current) return;
        lastFetchedDataRef.current = dataStr;

        if (data.grouped) {
           setGroupedMedia(data.groups);
           setMediaList(data.groups.flatMap(g => g.items));
        } else {
           setGroupedMedia(null);
           setMediaList(data);
        }
      } catch (error) {
        console.error('Error fetching media:', error);
      }
    };

    // Initial fetch
    fetchMedia();
    // Refresh when sort/group changes OR explicit refresh events (scan, delete, rename, etc.)
    window.addEventListener('media-needs-refresh', fetchMedia);
    
    const handleSwitchToGallery = () => activateTab('gallery');
    window.addEventListener('switch-to-gallery', handleSwitchToGallery);
    
    return () => {
      window.removeEventListener('media-needs-refresh', fetchMedia);
      window.removeEventListener('switch-to-gallery', handleSwitchToGallery);
    };
  }, [refreshTrigger, sortBy, sortOrder, groupMode, activateTab]);

  const handleScan = async () => {
    try {
      await fetch(`${API_BASE}/api/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: ".." }), 
      });
      setRefreshTrigger(prev => prev + 1);
    } catch (error) {
      console.error('Error triggering scan:', error);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'F5') {
        e.preventDefault();
        handleScan();
      } else if (e.key === 'F6') {
        e.preventDefault();
        window.location.reload();
      } else if (e.key === 'Escape') {
        if (!selectedMedia) {
          // Let MediaGrid catch this for selection mode clearing
          window.dispatchEvent(new Event('escape-pressed-global'));
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedMedia]);

  const handleSelect = (media) => setSelectedMedia(media);

  const handleDeleteMedia = async (id) => {
      if(!confirm("Delete this file?")) return;
      try {
          const response = await fetch(`${API_BASE}/api/media/${id}`, { method: 'DELETE' });
          if (!response.ok) {
              let detail = `HTTP ${response.status}`;
              try {
                  const body = await response.json();
                  detail = body.detail || detail;
              } catch {
                  // Keep the HTTP status when the error body is not JSON.
              }
              throw new Error(detail);
          }
          setMediaList(prev => prev.filter(m => m.id !== id));
          if(selectedMedia?.id === id) setSelectedMedia(null);
      } catch(error) {
          console.error("Delete error:", error);
          alert("Delete failed");
      }
  };
  
  const handleNext = () => {
      if (!mediaList.length || !selectedMedia) return;
      const currentIndex = mediaList.findIndex(m => m.id === selectedMedia.id);
      const nextIndex = (currentIndex + 1) % mediaList.length;
      setSelectedMedia(mediaList[nextIndex]);
  };

  const handlePrev = () => {
      if (!mediaList.length || !selectedMedia) return;
      const currentIndex = mediaList.findIndex(m => m.id === selectedMedia.id);
      const prevIndex = (currentIndex - 1 + mediaList.length) % mediaList.length;
      setSelectedMedia(mediaList[prevIndex]);
  };

  const mainContent = (
    <div className="h-full w-full overflow-hidden relative">
      {activeTab === 'home' && (
           <HomeDashboard 
               mediaList={mediaList} 
               enableAnimations={enableAnimations}
               onSelectMedia={(m) => {
                   activateTab('gallery');
                   setSelectedMedia(m);
               }} 
           />
      )}
      <Suspense fallback={<TabLoadingFallback />}>
        {activeTab === 'gallery' && (
             <div className="h-full w-full overflow-hidden">
                <MediaGrid 
                    mediaList={mediaList} 
                    groupedMedia={groupedMedia}
                    onSelect={handleSelect}  
                    onDelete={handleDeleteMedia}
                    onScan={handleScan}
                    isActive={activeTab === 'gallery'}
                    isViewerOpen={!!selectedMedia}
                    enableAnimations={enableAnimations}
                />
             </div>
        )}
        {activeTab === 'mods' && (
             <ModsDashboard isActive={activeTab === 'mods'} />
        )}
        {activeTab === 'tools' && (
             <ToolsDashboard isActive={activeTab === 'tools'} />
        )}
        {activeTab === 'automation' && (
             <div className="h-full overflow-y-auto scrollbar-thin scrollbar-thumb-white/20">
                <RulesManager />
             </div>
        )}
        {activeTab === 'characters' && (
             <div className="h-full w-full overflow-hidden">
                <CharactersDashboard isActive={activeTab === 'characters'} mediaList={mediaList} onSelect={handleSelect} />
             </div>
        )}
        {activeTab === 'settings' && (
             <div className="h-full w-full overflow-hidden">
                <SettingsDashboard />
             </div>
        )}
      </Suspense>
    </div>
  );

  const pageStage = (
    <div className="flex-1 min-h-0 relative overflow-hidden">
      {pageTransitionAnimation === 'none' ? (
        <div className="absolute inset-0">{mainContent}</div>
      ) : (
        <AnimatePresence initial={false} mode="sync" custom={pageDirection}>
          <motion.div
            key={activeTab}
            className="absolute inset-0 overflow-hidden"
            custom={pageDirection}
            variants={pageTransitionAnimation === 'slide' ? PAGE_SLIDE_VARIANTS : undefined}
            initial={pageTransitionAnimation === 'slide' ? 'enter' : { opacity: 0 }}
            animate={pageTransitionAnimation === 'slide' ? 'center' : { opacity: 1 }}
            exit={pageTransitionAnimation === 'slide' ? 'exit' : { opacity: 0 }}
            transition={pageTransitionAnimation === 'slide'
              ? { duration: 0.32, ease: [0.22, 1, 0.36, 1] }
              : { duration: 0.18, ease: 'easeOut' }}
          >
            {mainContent}
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );

  const viewerOverlay = (
    <AnimatePresence>
      {selectedMedia && (
          <Suspense fallback={null}>
            <MediaModal 
                media={selectedMedia} 
                onClose={() => setSelectedMedia(null)} 
                mediaList={mediaList}
                onNext={handleNext}
                onPrev={handlePrev}
                onSelect={handleSelect}
                enableAnimations={enableAnimations}
            />
          </Suspense>
      )}
    </AnimatePresence>
  );

  return (
    <div className="h-screen bg-neutral-900 text-white flex flex-col overflow-hidden relative">
      
      {hasNativeWindowControls && <div className="app-window-drag-strip" aria-hidden="true" />}
      {hasNativeWindowControls && (
        <button
          type="button"
          className="app-window-close"
          onClick={() => window.electronAPI.closeWindow()}
          title="Close My Space"
          aria-label="Close My Space"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25">
            <path strokeLinecap="round" strokeLinejoin="round" d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      )}

      {/* Navbar */}
      <div className="w-full z-50 flex-shrink-0 relative h-[54px]">
        <div className={`app-top-shell px-2 md:px-3 flex items-center gap-2 absolute top-0 w-full h-[54px] ${hasNativeWindowControls ? 'pr-12 md:pr-14' : ''}`}>
          <h1
            className={`app-brand hidden sm:block text-sm md:text-base font-bold tracking-[0.16em] shrink-0 ${brandNeonAnimation ? 'is-animated' : 'is-static'}`}
            data-text="MY SPACE"
          >MY SPACE</h1>

          <div className="app-nav-bookmarks flex overflow-x-auto hide-scrollbar max-w-full flex-1 scroll-smooth">
            {NAV_ITEMS.map(({ id, label, color }) => {
              const isActive = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => activateTab(id)}
                  className={`app-nav-bookmark shrink-0 px-2.5 md:px-3 text-[11px] md:text-xs font-semibold ${isActive ? 'is-active' : ''}`}
                  style={{ '--nav-tab-color': color }}
                >
                  {isActive && navCardAnimation === 'slide' && (
                    <motion.span
                      layoutId="app-nav-neon-indicator"
                      className="app-nav-neon-indicator"
                      transition={{ type: 'spring', stiffness: 430, damping: 34, mass: 0.72 }}
                    />
                  )}
                  {navCardAnimation === 'fade' && (
                    <motion.span
                      className="app-nav-neon-indicator"
                      initial={false}
                      animate={{ opacity: isActive ? 1 : 0, scale: isActive ? 1 : 0.96 }}
                      transition={{ duration: 0.18, ease: 'easeOut' }}
                    />
                  )}
                  {isActive && navCardAnimation === 'none' && <span className="app-nav-neon-indicator" />}
                  <span className="app-nav-bookmark__label">{label}</span>
                </button>
              );
            })}
          </div>

        </div>
      </div>

      {/* Main Content Area - conditionally wrap with LayoutGroup */}
      {enableAnimations ? (
        <LayoutGroup>
          {pageStage}
          {viewerOverlay}
        </LayoutGroup>
      ) : (
        <>
          {pageStage}
          {viewerOverlay}
        </>
      )}

      {/* Global Status Bar */}
      <GlobalStatusBar />

    </div>
  );
}

export default function App() {
  return (
    <SettingsProvider>
      <AppContent />
    </SettingsProvider>
  );
}
