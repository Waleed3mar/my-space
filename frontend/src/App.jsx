import { lazy, Suspense, useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { SettingsProvider, useSettings } from './context/SettingsContext'
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { API_BASE } from './config';
import { APP_NAV_ITEMS } from './config/appSurfaces';
import { getOpenSurfaceMode } from './utils/openSurfaceMotion';
import { NavSurfaceIcon, WindowCloseIcon, WindowMaximizeIcon, WindowMinimizeIcon, WindowRestoreIcon } from './components/icons/ToolbarIcons.jsx';
import CommandPalette from './components/CommandPalette.jsx';
import { MEDIA_REFRESH_EVENT } from './lib/mediaLibraryEvents';
import { confirmActivity, notifyActivity } from './lib/activityCenter';
import './index.css';

const MediaGrid = lazy(() => import('./components/MediaGrid'));
const HomeDashboard = lazy(() => import('./components/HomeDashboard').then(module => ({ default: module.HomeDashboard })));
const GlobalStatusBar = lazy(() => import('./components/GlobalStatusBar').then(module => ({ default: module.GlobalStatusBar })));
let mediaModalModulePromise = null;
const loadMediaModalModule = () => {
  if (!mediaModalModulePromise) mediaModalModulePromise = import('./components/MediaModal');
  return mediaModalModulePromise;
};
const MediaModal = lazy(() => loadMediaModalModule().then(module => ({ default: module.MediaModal })));
const ModsDashboard = lazy(() => import('./components/ModsDashboard').then(module => ({ default: module.ModsDashboard })));
const ToolsDashboard = lazy(() => import('./components/tools/ToolsDashboard').then(module => ({ default: module.ToolsDashboard })));
const RulesManager = lazy(() => import('./components/RulesManager'));
const SettingsDashboard = lazy(() => import('./components/SettingsDashboard'));
const CharactersDashboard = lazy(() => import('./components/CharactersDashboard').then(module => ({ default: module.CharactersDashboard })));
const MetadataCatalogDashboard = lazy(() => import('./components/MetadataCatalogWorkspace'));
const CharacterVisualDetailEditor = lazy(() => import('./components/CharacterVisualDetailEditor'));

// Props for a tab wrapper that stays mounted while hidden. visibility (not display:none)
// keeps virtualized lists measured, so scroll position survives the round trip.
const keepAliveProps = (active) => (active ? {
  style: { opacity: 1, visibility: 'visible', transition: 'opacity 150ms ease-out' },
} : {
  style: { opacity: 0, visibility: 'hidden', pointerEvents: 'none', transition: 'opacity 150ms ease-out, visibility 0s linear 150ms' },
  'aria-hidden': 'true',
  inert: true,
});

const NAV_INDEX = Object.fromEntries(APP_NAV_ITEMS.map((item, index) => [item.id, index]));

const metadataTabFromHash = () => {
  const match = window.location.hash.match(/^#metadata\/(tags|albums|studios)\/\d+$/i);
  return match ? match[1].toLowerCase() : null;
};

const parseMediaListValue = (value) => {
  if (Array.isArray(value)) return value.map(String);
  if (!value) return [];
  if (typeof value === 'string') {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.map(String);
    } catch {
      return value.split(',').map(entry => entry.trim()).filter(Boolean);
    }
  }
  return [String(value)];
};

const shortcutMediaScope = (shortcut, mediaList) => {
  const detailType = shortcut?.detailType || 'none';
  const detailValue = String(shortcut?.detailValue || '').trim();
  if (!detailValue || detailType === 'none') return [];
  const normalized = detailValue.toLowerCase();
  return (Array.isArray(mediaList) ? mediaList : []).filter(media => {
    if (!media || media.is_hidden || media.source_available === false) return false;
    if (detailType === 'media') return String(media.id) === detailValue;
    if (detailType === 'album') return String(media.album || media.album_name || '').toLowerCase() === normalized;
    if (detailType === 'tag') return parseMediaListValue(media.tags ?? media.tag_names).some(value => value.toLowerCase() === normalized);
    if (detailType === 'character') return parseMediaListValue(media.characters ?? media.character_list).some(value => value.toLowerCase() === normalized);
    return false;
  });
};

const PAGE_SLIDE_VARIANTS = {
  enter: direction => ({ opacity: 0, x: direction > 0 ? '9%' : '-9%' }),
  center: { opacity: 1, x: 0 },
  exit: direction => ({ opacity: 0, x: direction > 0 ? '-9%' : '9%' }),
};

function TabLoadingFallback() {
  return (
    <div role="status" aria-live="polite" className="h-full w-full flex items-center justify-center text-sm text-slate-500">
      Loading...
    </div>
  );
}

function AppContent() {
  const { globalSettings } = useSettings();
  const enableAnimations = globalSettings?.enableAnimations ?? true;
  const topNavDisplayMode = globalSettings?.topNavBar?.displayMode === 'icons' ? 'icons' : 'text';
  const topNavExpandOnHover = globalSettings?.topNavBar?.expandOnHover ?? true;
  const topNavHoverLabelBelow = globalSettings?.topNavBar?.hoverLabelBelow ?? false;
  const topNavShowActiveLabel = globalSettings?.topNavBar?.showActiveLabel ?? true;
  const isIconsNavMode = topNavDisplayMode === 'icons';
  const inlineHoverExpand = isIconsNavMode && topNavExpandOnHover && !topNavHoverLabelBelow;
  const floatingHoverBelow = isIconsNavMode && topNavExpandOnHover && topNavHoverLabelBelow;
  const [hoveredNavTooltip, setHoveredNavTooltip] = useState(null);
  const configuredNavCardAnimation = enableAnimations ? (globalSettings?.navCardAnimation || 'slide') : 'none';
  const navCardAnimation = isIconsNavMode && configuredNavCardAnimation === 'slide' ? 'none' : configuredNavCardAnimation;
  const pageTransitionAnimation = enableAnimations ? (globalSettings?.pageTransitionAnimation || 'slide') : 'none';
  const openSurfaceAnimation = getOpenSurfaceMode(globalSettings, enableAnimations);
  const brandNeonAnimation = enableAnimations && (globalSettings?.brandNeonAnimation ?? true);
  const brandAnimationMode = ['sweep', 'glow'].includes(globalSettings?.brandAnimationMode) ? globalSettings.brandAnimationMode : 'sweep';
  const brandAnimationDuration = Math.min(60, Math.max(3, Number(globalSettings?.brandAnimationDuration) || 14));
  const brandText = globalSettings?.brandText ?? 'MY SPACE';
  const brandFontId = globalSettings?.brandFontId || 'system';
  const showWelcomeScreen = globalSettings?.showWelcomeScreen ?? true;
  
  const [mediaList, setMediaList] = useState([]);
  const [groupedMedia, setGroupedMedia] = useState(null);
  
  const [selectedMedia, setSelectedMedia] = useState(null);
  const [viewerMediaScope, setViewerMediaScope] = useState(null);
  const [visualDetailEditor, setVisualDetailEditor] = useState(null);
  const [galleryExternalRequest, setGalleryExternalRequest] = useState(null);
  const [charactersExternalRequest, setCharactersExternalRequest] = useState(null);
  const [toolsExternalRequest, setToolsExternalRequest] = useState(null);
  const [activeTab, setActiveTab] = useState(() => metadataTabFromHash() || (showWelcomeScreen ? "home" : "gallery"));
  // Gallery/Characters stay mounted after their first visit so scroll position,
  // selection and caches survive tab switches.
  const [visitedTabs, setVisitedTabs] = useState(() => new Set([activeTab]));
  const [pageDirection, setPageDirection] = useState(1);
  const [brandFontFamily, setBrandFontFamily] = useState('');
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);
  const activeTabRef = useRef(activeTab);
  const homeFlushPromiseRef = useRef(null);
  const settingsFlushPromiseRef = useRef(null);
  const navBookmarksRef = useRef(null);

  useEffect(() => {
    const activeNavItem = navBookmarksRef.current?.querySelector('[aria-current="page"]');
    activeNavItem?.scrollIntoView({
      block: 'nearest',
      inline: 'nearest',
      behavior: enableAnimations ? 'smooth' : 'auto',
    });
  }, [activeTab, enableAnimations]);

  useEffect(() => {
    const warmViewer = () => loadMediaModalModule().catch(() => {});
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warmViewer, { timeout: 1200 });
      return () => window.cancelIdleCallback?.(id);
    }
    const id = window.setTimeout(warmViewer, 450);
    return () => window.clearTimeout(id);
  }, []);

  useEffect(() => {
    const controls = window.electronAPI?.windowControls;
    if (!controls) return undefined;

    let mounted = true;
    controls.isMaximized?.().then(value => {
      if (mounted) setIsWindowMaximized(Boolean(value));
    }).catch(() => {});
    const unsubscribe = controls.onMaximizedChange?.(value => {
      if (mounted) setIsWindowMaximized(Boolean(value));
    });

    return () => {
      mounted = false;
      unsubscribe?.();
    };
  }, []);

  useEffect(() => {
    if (!brandFontId || brandFontId === 'system' || typeof FontFace === 'undefined') {
      setBrandFontFamily('');
      return undefined;
    }

    let cancelled = false;
    const familyName = `MySpaceBrand_${brandFontId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
    let objectUrl = '';
    fetch(`${API_BASE}/api/fonts/${encodeURIComponent(brandFontId)}`)
      .then((response) => {
        if (!response.ok) throw new Error(`Font request failed (${response.status})`);
        return response.blob();
      })
      .then((blob) => {
        if (cancelled) return null;
        objectUrl = URL.createObjectURL(blob);
        const fontFace = new FontFace(familyName, `url("${objectUrl}")`);
        return fontFace.load();
      })
      .then((loadedFont) => {
        if (cancelled || !loadedFont) return;
        document.fonts.add(loadedFont);
        setBrandFontFamily(`"${familyName}"`);
      })
      .catch((error) => {
        if (!cancelled) {
          console.error('Failed to load brand font:', error);
          setBrandFontFamily('');
        }
      });

    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [brandFontId]);

  const flushHomeBeforeLeave = useCallback(() => {
    if (homeFlushPromiseRef.current) return homeFlushPromiseRef.current;
    const promise = new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        resolve(result !== false);
      };
      const detail = { handled: false, complete: finish };
      window.dispatchEvent(new CustomEvent('home-flush-request', { detail }));
      if (!detail.handled) finish(true);
    }).finally(() => {
      homeFlushPromiseRef.current = null;
    });
    homeFlushPromiseRef.current = promise;
    return promise;
  }, []);

  const flushSettingsBeforeLeave = useCallback(() => {
    if (settingsFlushPromiseRef.current) return settingsFlushPromiseRef.current;
    const promise = new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        resolve(result !== false);
      };
      const detail = { handled: false, complete: finish };
      window.dispatchEvent(new CustomEvent('settings-flush-request', { detail }));
      if (!detail.handled) finish(true);
    }).finally(() => {
      settingsFlushPromiseRef.current = null;
    });
    settingsFlushPromiseRef.current = promise;
    return promise;
  }, []);

  const activateTab = useCallback(async (nextTab) => {
    const currentTab = activeTabRef.current;
    if (!nextTab || nextTab === currentTab) return;
    if (!APP_NAV_ITEMS.some(item => item.id === nextTab)) return;
    if (currentTab === 'home') {
      const saved = await flushHomeBeforeLeave();
      if (!saved || activeTabRef.current !== currentTab) return;
    }
    if (currentTab === 'settings') {
      const saved = await flushSettingsBeforeLeave();
      if (!saved || activeTabRef.current !== currentTab) return;
    }
    if (currentTab === 'gallery') setGalleryExternalRequest(null);
    if (currentTab === 'characters') setCharactersExternalRequest(null);
    if (currentTab === 'tools') setToolsExternalRequest(null);
    // Viewers/editors belong to the section they were opened from. Close them
    // before the page transition so a fixed overlay cannot leak into the next tab.
    setSelectedMedia(null);
    setViewerMediaScope(null);
    setVisualDetailEditor(null);
    const metadataTab = metadataTabFromHash();
    if (metadataTab && metadataTab !== nextTab) {
      const url = new URL(window.location.href);
      url.hash = '';
      window.history.replaceState({}, '', url.toString());
    }
    setPageDirection((NAV_INDEX[nextTab] ?? 0) >= (NAV_INDEX[currentTab] ?? 0) ? 1 : -1);
    activeTabRef.current = nextTab;
    setVisitedTabs(prev => (prev.has(nextTab) ? prev : new Set(prev).add(nextTab)));
    setActiveTab(nextTab);
  }, [flushHomeBeforeLeave, flushSettingsBeforeLeave]);

  useEffect(() => {
    const controls = window.electronAPI?.windowControls;
    if (!controls?.onBeforeClose || !controls?.respondToCloseRequest) return undefined;
    return controls.onBeforeClose(async () => {
      let allowClose = true;
      if (activeTabRef.current === 'home') allowClose = await flushHomeBeforeLeave();
      if (activeTabRef.current === 'settings') allowClose = await flushSettingsBeforeLeave();
      controls.respondToCloseRequest(allowClose).catch(error => {
        console.error('Could not respond to desktop close request:', error);
      });
    });
  }, [flushHomeBeforeLeave, flushSettingsBeforeLeave]);

  const mediaFetchRequestRef = useRef(0);
  const hasLoadedMediaRef = useRef(false);

  useEffect(() => {
    let disposed = false;
    const fetchMedia = async () => {
      const requestId = ++mediaFetchRequestRef.current;
      try {
        const pageSize = 750;
        let offset = 0;
        const collected = [];

        for (;;) {
          const url = new URL(`${API_BASE}/api/media`);
          url.searchParams.append('sort_by', 'date_added');
          url.searchParams.append('order', 'desc');
          url.searchParams.append('group_by', 'none');
          url.searchParams.append('limit', String(pageSize));
          url.searchParams.append('offset', String(offset));

          const response = await fetch(url.toString());
          if (!response.ok) throw new Error(`Media request failed (${response.status})`);
          const data = await response.json();
          if (disposed || requestId !== mediaFetchRequestRef.current) return;

          // Backward compatibility with an older backend that still returns the
          // whole array. Current backends return a paged object.
          if (Array.isArray(data)) {
            collected.push(...data);
            break;
          }

          const items = Array.isArray(data.items) ? data.items : [];
          collected.push(...items);
          // First load only: show page 1 immediately instead of waiting for the
          // whole library. Later refreshes keep the old list until the new one is complete.
          if (offset === 0 && !hasLoadedMediaRef.current) {
            setGroupedMedia(null);
            setMediaList(items.slice());
          }
          if (!data.has_more || items.length === 0) break;
          offset += items.length;
        }

        if (disposed || requestId !== mediaFetchRequestRef.current) return;
        setGroupedMedia(null);
        setMediaList(collected);
        hasLoadedMediaRef.current = true;
      } catch (error) {
        if (!disposed && requestId === mediaFetchRequestRef.current) {
          console.error('Error fetching media:', error);
        }
      }
    };

    const refreshMedia = async (event) => {
      const ids = Array.isArray(event?.detail?.ids)
        ? [...new Set(event.detail.ids.map(Number).filter(Number.isInteger))]
        : [];
      if (!ids.length || ids.length > 200) {
        await fetchMedia();
        return;
      }

      const requestId = ++mediaFetchRequestRef.current;
      try {
        const response = await fetch(`${API_BASE}/api/media/items?ids=${encodeURIComponent(ids.join(','))}`);
        if (!response.ok) throw new Error(`Media item refresh failed (${response.status})`);
        const data = await response.json();
        if (disposed || requestId !== mediaFetchRequestRef.current) return;
        const items = Array.isArray(data.items) ? data.items : [];
        const replacements = new Map(items.map(item => [Number(item.id), item]));
        const missing = new Set(Array.isArray(data.missing) ? data.missing.map(Number) : []);
        const removeMissing = Boolean(event?.detail?.removeMissing);
        const mergeList = (current) => current
          .filter(item => !(removeMissing && missing.has(Number(item.id))))
          .map(item => replacements.get(Number(item.id)) || item);

        setMediaList(mergeList);
        setViewerMediaScope(current => Array.isArray(current) ? mergeList(current) : current);
        setSelectedMedia(current => current ? (replacements.get(Number(current.id)) || current) : current);
      } catch (error) {
        console.warn('Precise media refresh failed; falling back to full library refresh.', error);
        await fetchMedia();
      }
    };

    // Initial fetch
    fetchMedia();
    // Small mutations refresh only their canonical rows. Scans/imports and legacy
    // callers still emit an unscoped event, which deliberately falls back to a
    // full library reload.
    window.addEventListener(MEDIA_REFRESH_EVENT, refreshMedia);

    // Deleted items disappear immediately; a failed delete is restored by the
    // task_complete -> media-needs-refresh flow.
    const handleOptimisticRemove = (event) => {
      const ids = new Set((event?.detail?.ids || []).map(Number));
      if (!ids.size) return;
      const keep = (item) => !ids.has(Number(item.id));
      setMediaList(prev => prev.filter(keep));
      setViewerMediaScope(cur => Array.isArray(cur) ? cur.filter(keep) : cur);
      setSelectedMedia(cur => cur && ids.has(Number(cur.id)) ? null : cur);
    };
    window.addEventListener('media-optimistic-remove', handleOptimisticRemove);
    
    const handleSwitchToGallery = (event) => {
      if (event?.detail?.type === 'openGallery') {
        setGalleryExternalRequest({
          ...event.detail,
          requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        });
      }
      activateTab('gallery');
    };
    const handleInternalNavigate = (event) => {
      const nextTab = String(event?.detail?.tab || '').trim();
      if (NAV_INDEX[nextTab] === undefined) return;
      activateTab(nextTab);
    };
    window.addEventListener('switch-to-gallery', handleSwitchToGallery);
    window.addEventListener('my-space-navigate', handleInternalNavigate);
    
    return () => {
      disposed = true;
      mediaFetchRequestRef.current += 1;
      window.removeEventListener(MEDIA_REFRESH_EVENT, refreshMedia);
      window.removeEventListener('media-optimistic-remove', handleOptimisticRemove);
      window.removeEventListener('switch-to-gallery', handleSwitchToGallery);
      window.removeEventListener('my-space-navigate', handleInternalNavigate);
    };
  }, [activateTab]);

  const handleScan = useCallback(async () => {
    try {
      await fetch(`${API_BASE}/api/scan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          num_clips: globalSettings.videoPreviewClips ?? 5,
          clip_duration: globalSettings.videoPreviewDuration ?? 2,
        }),
      });
    } catch (error) {
      console.error('Error triggering scan:', error);
    }
  }, [globalSettings.videoPreviewClips, globalSettings.videoPreviewDuration]);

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
  }, [selectedMedia, handleScan]);

  const handleSelect = useCallback((media, scopeList = null) => {
      setViewerMediaScope(Array.isArray(scopeList) ? scopeList : null);
      setSelectedMedia(media);
  }, []);

  const handleCloseViewer = () => {
      setSelectedMedia(null);
      setViewerMediaScope(null);
  };

  const openVisualDetailFromMedia = useCallback((media) => {
      if (!media || media.file_type === 'video') return;
      setVisualDetailEditor({ characterId: null, media, existingDetail: null });
  }, []);

  const openVisualDetailForCharacter = useCallback((characterId, existingDetail = null) => {
      const sourceMedia = existingDetail
        ? mediaList.find(item => Number(item.id) === Number(existingDetail.media_asset_id)) || null
        : null;
      setVisualDetailEditor({ characterId, media: sourceMedia, existingDetail });
  }, [mediaList]);

  const closeVisualDetailEditor = useCallback(() => {
      setVisualDetailEditor(null);
  }, []);

  const openMetadataEntity = useCallback((kind, name) => {
      const entityType = kind === 'studios' ? 'studio' : kind === 'albums' ? 'album' : 'tag';
      setGalleryExternalRequest({ type: 'openGallery', entityType, value: name, requestId: `${Date.now()}-${Math.random()}` });
      activateTab('gallery');
  }, [activateTab]);

  const openPaletteMedia = useCallback((media) => {
      if (!media?.id) return;
      setGalleryExternalRequest({
          type: 'openGallery',
          mediaId: Number(media.id),
          requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
      activateTab('gallery');
  }, [activateTab]);

  const openPaletteCharacter = useCallback((character) => {
      const name = String(character?.name || '').trim();
      if (!name) return;
      setCharactersExternalRequest({
          type: 'character',
          name,
          behavior: 'profile',
          requestId: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
      activateTab('characters');
  }, [activateTab]);

  const openPaletteMetadata = useCallback((kind, item) => {
      const tab = ['tags', 'albums', 'studios'].includes(kind) ? kind : 'tags';
      if (!item?.id) return;
      const url = new URL(window.location.href);
      url.hash = `metadata/${tab}/${item.id}`;
      window.history.pushState({}, '', url.toString());
      activateTab(tab);
      window.dispatchEvent(new Event('popstate'));
  }, [activateTab]);

  const openPaletteAlbum = useCallback((album) => {
      openPaletteMetadata('albums', album);
  }, [openPaletteMetadata]);

  const handleDeleteMedia = async (id) => {
      const confirmed = await confirmActivity('The file will be removed from disk.', {
          title: 'Delete this file?',
          confirmLabel: 'Yes, delete',
          tone: 'danger',
      });
      if (!confirmed) return;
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
          if(selectedMedia?.id === id) handleCloseViewer();
      } catch(error) {
          console.error("Delete error:", error);
          notifyActivity({
              level: 'error',
              source: 'Gallery',
              title: 'Delete failed',
              message: error.message || 'Could not delete the file',
          });
      }
  };
  
  const handleNext = () => {
      if (!selectedMedia) return;
      const scopedList = viewerMediaScope?.length ? viewerMediaScope : mediaList;
      if (!scopedList.length) return;
      const currentIndex = scopedList.findIndex(m => m.id === selectedMedia.id);
      if (currentIndex < 0) return;
      const nextIndex = (currentIndex + 1) % scopedList.length;
      setSelectedMedia(scopedList[nextIndex]);
  };

  const handlePrev = () => {
      if (!selectedMedia) return;
      const scopedList = viewerMediaScope?.length ? viewerMediaScope : mediaList;
      if (!scopedList.length) return;
      const currentIndex = scopedList.findIndex(m => m.id === selectedMedia.id);
      if (currentIndex < 0) return;
      const prevIndex = (currentIndex - 1 + scopedList.length) % scopedList.length;
      setSelectedMedia(scopedList[prevIndex]);
  };

  const handleHomeShortcut = useCallback((shortcut = {}) => {
      const targetKind = shortcut.targetKind || 'internal';
      if (targetKind === 'url') {
          const target = String(shortcut.target || '').trim();
          if (!target) return;
          if (window.electronAPI?.openExternal) {
              window.electronAPI.openExternal(target).catch(error => console.error('Could not open external link:', error));
              return;
          }
          if (shortcut.openInNewWindow) window.open(target, '_blank', 'noopener,noreferrer');
          else window.location.assign(target);
          return;
      }
      if (targetKind === 'path') {
          const target = String(shortcut.target || '').trim();
          if (!target) return;
          fetch(`${API_BASE}/api/tools/open_file`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ file_path: target }),
          }).catch(error => console.error('Could not open shortcut path:', error));
          return;
      }
      if (targetKind === 'action') {
          const actionId = shortcut.actionId || 'add-media';
          if (actionId === 'add-media') {
              handleScan();
              activateTab('gallery');
              return;
          }
          if (actionId === 'refresh-media') {
              window.dispatchEvent(new Event('media-needs-refresh'));
              activateTab('gallery');
              return;
          }
          if (actionId === 'add-character') {
              setCharactersExternalRequest({ type: 'action', actionId, requestId: `${Date.now()}-${Math.random()}` });
              activateTab('characters');
              return;
          }
          if (actionId === 'add-tag' || actionId === 'add-album') {
              setGalleryExternalRequest({ type: 'action', actionId, requestId: `${Date.now()}-${Math.random()}` });
              activateTab('gallery');
              return;
          }
          if (actionId === 'open-sources') {
              activateTab('settings');
          }
          return;
      }

      const target = String(shortcut.target || 'gallery').trim();
      const behavior = shortcut.behavior || 'navigate';
      const detailType = shortcut.detailType || 'none';
      const detailValue = String(shortcut.detailValue || '').trim();
      const scope = shortcutMediaScope(shortcut, mediaList);

      if (behavior === 'viewer-home' && scope.length) {
          handleSelect(scope[0], scope);
          return;
      }
      if (behavior === 'viewer-destination' && scope.length) {
          activateTab(target === 'home' ? 'home' : target);
          handleSelect(scope[0], scope);
          return;
      }
      if (behavior === 'gallery' && detailType === 'character' && detailValue) {
          setGalleryExternalRequest({ type: 'openGallery', entityType: 'character', value: detailValue, requestId: `${Date.now()}-${Math.random()}` });
          activateTab('gallery');
          return;
      }
      if (target === 'gallery') {
          setGalleryExternalRequest({
              type: detailType === 'none' ? 'openGallery' : 'openGallery',
              entityType: detailType === 'media' ? null : detailType,
              value: detailValue,
              mediaId: detailType === 'media' ? Number(detailValue) || null : null,
              requestId: `${Date.now()}-${Math.random()}`,
          });
          activateTab('gallery');
          if (detailType === 'media' && scope.length && behavior !== 'filter') handleSelect(scope[0], scope);
          return;
      }
      if (target === 'characters') {
          setCharactersExternalRequest({
              type: 'character',
              name: detailType === 'character' ? detailValue : '',
              behavior,
              requestId: `${Date.now()}-${Math.random()}`,
          });
          activateTab('characters');
          return;
      }
      if (target === 'tools') {
          setToolsExternalRequest({
              type: 'tool',
              subTab: detailType === 'tool' ? detailValue : '',
              requestId: `${Date.now()}-${Math.random()}`,
          });
          activateTab('tools');
          return;
      }
      activateTab(target);
  }, [activateTab, handleScan, handleSelect, mediaList]);

  const mainContent = (
    <div className="h-full w-full overflow-hidden relative">
      {activeTab === 'home' && (
        <Suspense fallback={<TabLoadingFallback />}>
           <HomeDashboard 
               mediaList={mediaList} 
               enableAnimations={enableAnimations}
               onSelectMedia={handleSelect}
               onShortcutInvoke={handleHomeShortcut}
           />
        </Suspense>
      )}
      <Suspense fallback={<TabLoadingFallback />}>
        {activeTab === 'mods' && (
             <ModsDashboard isActive={activeTab === 'mods'} enableAnimations={enableAnimations} />
        )}
        {activeTab === 'tools' && (
             <ToolsDashboard key={toolsExternalRequest?.requestId || 'tools-default'} isActive={activeTab === 'tools'} enableAnimations={enableAnimations} externalRequest={toolsExternalRequest} />
        )}
        {activeTab === 'automation' && (
             <div className="h-full overflow-y-auto scrollbar-thin scrollbar-thumb-white/20">
                <RulesManager enableAnimations={enableAnimations} />
             </div>
        )}
        {activeTab === 'tags' && (
             <MetadataCatalogDashboard kind="tags" onOpenEntity={openMetadataEntity} onSelectMedia={handleSelect} mediaList={mediaList} />
        )}
        {activeTab === 'albums' && (
             <MetadataCatalogDashboard kind="albums" onOpenEntity={openMetadataEntity} onSelectMedia={handleSelect} mediaList={mediaList} />
        )}
        {activeTab === 'studios' && (
             <MetadataCatalogDashboard kind="studios" onOpenEntity={openMetadataEntity} onSelectMedia={handleSelect} mediaList={mediaList} />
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
    <Suspense fallback={null}>
      <AnimatePresence>
        {selectedMedia && (
            <MediaModal
                key="media-viewer"
                media={selectedMedia}
                onClose={handleCloseViewer}
                mediaList={viewerMediaScope?.length ? viewerMediaScope : mediaList}
                onNext={handleNext}
                onPrev={handlePrev}
                onSelect={handleSelect}
                enableAnimations={enableAnimations}
                openAnimationMode={openSurfaceAnimation}
                onCreateVisualDetail={openVisualDetailFromMedia}
                suspendShortcuts={Boolean(visualDetailEditor)}
            />
        )}
      </AnimatePresence>
    </Suspense>
  );

  // Gallery and Characters stay mounted (hidden) after their first visit. They live
  // outside the keyed page-transition wrapper below, which remounts per tab.
  const keepAliveTabs = (
    <>
        {(activeTab === 'gallery' || visitedTabs.has('gallery')) && (
          <Suspense fallback={activeTab === 'gallery' ? <TabLoadingFallback /> : null}>
             <div className="absolute inset-0 overflow-hidden" {...keepAliveProps(activeTab === 'gallery')}>
                <MediaGrid 
                    mediaList={mediaList} 
                    groupedMedia={groupedMedia}
                    onSelect={handleSelect}  
                    onDelete={handleDeleteMedia}
                    onScan={handleScan}
                    isActive={activeTab === 'gallery'}
                    isViewerOpen={!!selectedMedia}
                    enableAnimations={enableAnimations}
                    externalRequest={galleryExternalRequest}
                />
             </div>
          </Suspense>
        )}
        {(activeTab === 'characters' || visitedTabs.has('characters')) && (
          <Suspense fallback={activeTab === 'characters' ? <TabLoadingFallback /> : null}>
             <div className="absolute inset-0 overflow-hidden" {...keepAliveProps(activeTab === 'characters')}>
                <CharactersDashboard
                    isActive={activeTab === 'characters'}
                    mediaList={mediaList}
                    onSelect={handleSelect}
                    onCreateVisualDetail={openVisualDetailForCharacter}
                    externalRequest={charactersExternalRequest}
                />
             </div>
          </Suspense>
        )}
    </>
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
      {keepAliveTabs}
      {viewerOverlay}
    </div>
  );

  const activeFloatingTooltip = floatingHoverBelow
    && hoveredNavTooltip
    && !(topNavShowActiveLabel && hoveredNavTooltip.id === activeTab)
    ? hoveredNavTooltip
    : null;

  const showFloatingNavTooltip = (event, item) => {
    if (!floatingHoverBelow) return;
    if (topNavShowActiveLabel && activeTab === item.id) {
      setHoveredNavTooltip(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const clampedLeft = Math.min(Math.max(rect.left + rect.width / 2, 56), window.innerWidth - 56);
    setHoveredNavTooltip({
      id: item.id,
      label: item.label,
      color: item.color,
      left: clampedLeft,
      top: rect.bottom + 10,
    });
  };

  const clearFloatingNavTooltip = (id) => {
    setHoveredNavTooltip((prev) => (prev?.id === id ? null : prev));
  };

  return (
    <div className="app-window-shell h-screen w-screen relative overflow-hidden">
      <div className="app-window-surface bg-neutral-900 text-white flex flex-col overflow-hidden relative">
      {/* Navbar */}
      <div className="w-full z-50 flex-shrink-0 relative h-[54px]">
        <div className="app-top-shell px-2 md:px-3 flex items-center gap-2 absolute top-0 w-full h-[54px]">
          <h1
            className={`app-brand hidden sm:block text-sm md:text-base font-bold tracking-[0.16em] shrink-0 ${brandNeonAnimation ? `is-animated brand-animation-${brandAnimationMode}` : 'is-static'}`}
            data-text={brandText}
            dir="auto"
            style={{
              '--brand-animation-duration': `${brandAnimationDuration}s`,
              ...(brandFontFamily ? { fontFamily: brandFontFamily } : {}),
            }}
          >{brandText}</h1>

          <div
            ref={navBookmarksRef}
            className="app-nav-bookmarks flex overflow-x-auto hide-scrollbar max-w-full flex-1 scroll-smooth"
            aria-label="Primary navigation"
            data-nav-display={topNavDisplayMode}
            data-nav-expand-hover={inlineHoverExpand ? 'true' : 'false'}
            onScroll={() => setHoveredNavTooltip(null)}
            data-nav-active-label={topNavShowActiveLabel ? 'true' : 'false'}
            data-animations={enableAnimations ? 'true' : 'false'}
          >
            {APP_NAV_ITEMS.map(({ id, label, color }) => {
              const isActive = activeTab === id;
              const showTooltip = isIconsNavMode && !topNavExpandOnHover && !(isActive && topNavShowActiveLabel);
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => activateTab(id)}
                  className={`app-nav-bookmark shrink-0 ${isIconsNavMode ? '' : 'px-2.5 md:px-3 '}text-[11px] md:text-xs font-semibold ${isActive ? 'is-active' : ''}`}
                  style={{ '--nav-tab-color': color }}
                  aria-current={isActive ? 'page' : undefined}
                  aria-label={isIconsNavMode ? label : undefined}
                  title={showTooltip ? label : undefined}
                  onMouseEnter={(e) => showFloatingNavTooltip(e, { id, label, color })}
                  onMouseLeave={() => clearFloatingNavTooltip(id)}
                  onFocus={(e) => showFloatingNavTooltip(e, { id, label, color })}
                  onBlur={() => clearFloatingNavTooltip(id)}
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
                  {isIconsNavMode ? (
                    <>
                      <NavSurfaceIcon surfaceId={id} className="app-nav-bookmark__icon" />
                      <span className="app-nav-bookmark__label-wrap" aria-hidden="true">
                        <span className="app-nav-bookmark__label">{label}</span>
                      </span>
                    </>
                  ) : (
                    <span className="app-nav-bookmark__label">{label}</span>
                  )}
                </button>
              );
            })}
          </div>

          {window.electronAPI?.windowControls && (
            <div className="app-window-controls" aria-label="Window controls">
              <button
                type="button"
                onClick={() => window.electronAPI.windowControls.minimize()}
                className="app-window-control"
                title="Minimize"
                aria-label="Minimize window"
              >
                <WindowMinimizeIcon className="app-window-control__icon" />
              </button>
              <button
                type="button"
                onClick={() => window.electronAPI.windowControls.toggleMaximize()}
                className="app-window-control"
                title={isWindowMaximized ? 'Restore' : 'Maximize'}
                aria-label={isWindowMaximized ? 'Restore window' : 'Maximize window'}
              >
                {isWindowMaximized
                  ? <WindowRestoreIcon className="app-window-control__icon" />
                  : <WindowMaximizeIcon className="app-window-control__icon" />}
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (activeTabRef.current === 'home' && !(await flushHomeBeforeLeave())) return;
                  if (activeTabRef.current === 'settings' && !(await flushSettingsBeforeLeave())) return;
                  window.electronAPI.windowControls.close();
                }}
                className="app-window-control app-window-control--close"
                title="Close"
                aria-label="Close window"
              >
                <WindowCloseIcon className="app-window-control__icon" />
              </button>
            </div>
          )}

        </div>
        {activeFloatingTooltip && typeof document !== 'undefined' && createPortal(
          <div
            key={activeFloatingTooltip.id}
            role="tooltip"
            className="app-nav-floating-tooltip"
            data-animations={enableAnimations ? 'true' : 'false'}
            style={{
              left: `${activeFloatingTooltip.left}px`,
              top: `${activeFloatingTooltip.top}px`,
              '--nav-tab-color': activeFloatingTooltip.color,
            }}
          >
            {activeFloatingTooltip.label}
          </div>,
          document.body
        )}
      </div>

      {/* Main Content Area - conditionally wrap with LayoutGroup */}
      {enableAnimations ? (
        <LayoutGroup>
          {pageStage}
        </LayoutGroup>
      ) : pageStage}

      <Suspense fallback={null}>
        <CharacterVisualDetailEditor
          isOpen={Boolean(visualDetailEditor)}
          characterId={visualDetailEditor?.characterId ?? null}
          media={visualDetailEditor?.media ?? null}
          mediaList={mediaList}
          existingDetail={visualDetailEditor?.existingDetail ?? null}
          onClose={closeVisualDetailEditor}
          onSaved={() => {}}
        />
      </Suspense>

      <CommandPalette
        mediaList={mediaList}
        onNavigate={activateTab}
        onOpenMedia={openPaletteMedia}
        onOpenCharacter={openPaletteCharacter}
        onOpenMetadata={openPaletteMetadata}
        onOpenAlbum={openPaletteAlbum}
      />


      {/* Global Status Bar */}
      <Suspense fallback={null}>
        <GlobalStatusBar inFlow={!!selectedMedia} />
      </Suspense>

      </div>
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
