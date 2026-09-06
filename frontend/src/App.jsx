import { lazy, Suspense, useState, useEffect, useRef } from 'react';
import { HomeDashboard } from './components/HomeDashboard'
import { GlobalStatusBar } from './components/GlobalStatusBar'
import { SettingsProvider, useSettings } from './context/SettingsContext'
import { AnimatePresence, LayoutGroup } from 'framer-motion';
import { API_BASE } from './config';
import './index.css';

const MediaGrid = lazy(() => import('./components/MediaGrid'));
const MediaModal = lazy(() => import('./components/MediaModal').then(module => ({ default: module.MediaModal })));
const ModsDashboard = lazy(() => import('./components/ModsDashboard').then(module => ({ default: module.ModsDashboard })));
const ToolsDashboard = lazy(() => import('./components/tools/ToolsDashboard').then(module => ({ default: module.ToolsDashboard })));
const RulesManager = lazy(() => import('./components/RulesManager'));
const SettingsDashboard = lazy(() => import('./components/SettingsDashboard'));
const CharactersDashboard = lazy(() => import('./components/CharactersDashboard').then(module => ({ default: module.CharactersDashboard })));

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
  const showWelcomeScreen = globalSettings?.showWelcomeScreen ?? true;
  
  const { sortBy, sortOrder, groupMode } = galleryUIState;
  
  const [refreshTrigger, setRefreshTrigger] = useState(0);
  const [mediaList, setMediaList] = useState([]);
  const [groupedMedia, setGroupedMedia] = useState(null);
  
  const [selectedMedia, setSelectedMedia] = useState(null);
  const [activeTab, setActiveTab] = useState(showWelcomeScreen ? "home" : "gallery");
  const [isNavOpen, setIsNavOpen] = useState(true);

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
    
    const handleSwitchToGallery = () => setActiveTab('gallery');
    window.addEventListener('switch-to-gallery', handleSwitchToGallery);
    
    return () => {
      window.removeEventListener('media-needs-refresh', fetchMedia);
      window.removeEventListener('switch-to-gallery', handleSwitchToGallery);
    };
  }, [refreshTrigger, sortBy, sortOrder, groupMode]);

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
    <div className="flex-1 overflow-hidden relative">
      {activeTab === 'home' && (
           <HomeDashboard 
               mediaList={mediaList} 
               enableAnimations={enableAnimations}
               onSelectMedia={(m) => {
                   setActiveTab('gallery');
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
      
      {/* Navbar */}
      <div className={`w-full transition-all duration-500 z-50 flex-shrink-0 relative ${isNavOpen ? 'h-[60px] md:h-[73px]' : 'h-0 -translate-y-[80px]'}`}>
        <div className="p-2 md:p-4 border-b border-white/10 flex justify-between items-center gap-2 bg-black/40 backdrop-blur-md absolute top-0 w-full h-[60px] md:h-[73px]">
          <h1 className="hidden sm:block text-lg md:text-xl font-bold tracking-widest text-white/90 shrink-0">MY SPACE</h1>
          
          <div className="flex gap-2 md:gap-4 bg-white/5 rounded-full p-1 overflow-x-auto hide-scrollbar max-w-full flex-1 sm:flex-none scroll-smooth">
              <button onClick={() => setActiveTab("home")} className={`shrink-0 px-3 md:px-4 py-1.5 rounded-full text-xs md:text-sm font-medium transition-all ${activeTab === 'home' ? 'bg-purple-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}>Home</button>
              <button onClick={() => setActiveTab("gallery")} className={`shrink-0 px-3 md:px-4 py-1.5 rounded-full text-xs md:text-sm font-medium transition-all ${activeTab === 'gallery' ? 'bg-indigo-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}>Gallery</button>
              <button onClick={() => setActiveTab("mods")} className={`shrink-0 px-3 md:px-4 py-1.5 rounded-full text-xs md:text-sm font-medium transition-all ${activeTab === 'mods' ? 'bg-emerald-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}>Mod Manager</button>
              <button onClick={() => setActiveTab("tools")} className={`shrink-0 px-3 md:px-4 py-1.5 rounded-full text-xs md:text-sm font-medium transition-all ${activeTab === 'tools' ? 'bg-rose-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}>Creative Suite</button>
              <button onClick={() => setActiveTab("automation")} className={`shrink-0 px-3 md:px-4 py-1.5 rounded-full text-xs md:text-sm font-medium transition-all ${activeTab === 'automation' ? 'bg-blue-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}>Automation</button>
              <button onClick={() => setActiveTab("characters")} className={`shrink-0 px-3 md:px-4 py-1.5 rounded-full text-xs md:text-sm font-medium transition-all ${activeTab === 'characters' ? 'bg-pink-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}>Characters</button>
              <div className="w-px bg-white/20 mx-1 md:mx-2 my-1 shrink-0"></div>
              <button onClick={() => setActiveTab("settings")} className={`shrink-0 px-3 md:px-4 py-1.5 rounded-full text-xs md:text-sm font-medium transition-all ${activeTab === 'settings' ? 'bg-amber-600 text-white shadow-lg' : 'text-gray-400 hover:text-white'}`}>Settings</button>
          </div>

          <button onClick={handleScan} className="bg-white/10 hover:bg-white/20 text-white px-3 md:px-4 py-1.5 md:py-2 rounded-lg text-xs md:text-sm font-medium transition-colors shrink-0">
            Scan Library
          </button>
        </div>
      </div>

      {/* Toggle Navbar */}
      <div className="absolute top-0 right-2 md:right-4 z-[60]">
        <button 
          onClick={() => setIsNavOpen(!isNavOpen)}
          className={`bg-black/30 hover:bg-black/60 backdrop-blur-md text-slate-400 hover:text-white p-1 px-4 rounded-b-lg border-b border-x border-white/5 shadow-md transition-transform duration-500 ${isNavOpen ? 'translate-y-[60px] md:translate-y-[73px]' : 'translate-y-0'}`}
          title={isNavOpen ? "Hide Navbar" : "Show Navbar"}
        >
          <svg className={`w-3.5 h-3.5 transition-transform duration-500 ${isNavOpen ? '' : 'rotate-180'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
             <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M5 15l7-7 7 7" />
          </svg>
        </button>
      </div>

      {/* Main Content Area - conditionally wrap with LayoutGroup */}
      {enableAnimations ? (
        <LayoutGroup>
          {mainContent}
          {viewerOverlay}
        </LayoutGroup>
      ) : (
        <>
          {mainContent}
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
