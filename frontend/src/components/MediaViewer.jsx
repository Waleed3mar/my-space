import { motion, AnimatePresence } from 'framer-motion';
import { createPortal } from 'react-dom';
import { useEffect, useState, useRef, useCallback, Component } from 'react';
import { API_BASE } from '../config';
import { VideoPlayerWithMarkers } from './VideoPlayerWithMarkers';
import { useSettings } from '../context/SettingsContext';

// ─── Icons ────────────────────────────────────────────────────────────────
const InfoIcon    = () => <svg viewBox="0 0 24 24" fill="none" className="w-5 h-5" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/></svg>;
const FolderIcon  = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>;
const LinkIcon    = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"/></svg>;
const EyeOffIcon  = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"/></svg>;

// Zoom mode SVG icons (original style)
const FitIcon    = () => <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l-5 5M4 16v4m0 0h4m-4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4"/></svg>;
const ExpandIcon = () => <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M4 4h16v16H4V4z"/></svg>;
const ActualIcon = () => <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0zM10 7v3m0 0v3m0-3h3m-3 0H7"/></svg>;
const CloseIcon  = () => <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.5" d="M6 18L18 6M6 6l12 12"/></svg>;

const parseTags  = (tags) => { if (!tags) return []; if (Array.isArray(tags)) return tags; try { return JSON.parse(tags); } catch { return []; } };
const formatSize = (bytes) => { if (!bytes) return 'Unknown'; const mb = bytes / (1024 * 1024); return mb < 1 ? (bytes / 1024).toFixed(1) + ' KB' : mb.toFixed(2) + ' MB'; };

// ─── Error Boundary ────────────────────────────────────────────────────────
class ViewerErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { hasError: false }; }
  static getDerivedStateFromError() { return { hasError: true }; }
  componentDidCatch(err) { console.error('[MediaViewer] crash:', err); }
  render() {
    if (this.state.hasError) return (
      <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90">
        <div className="text-center text-white p-8">
          <p className="text-3xl mb-4">⚠️</p>
          <p className="text-lg font-semibold mb-2">Could not display this file</p>
          <button onClick={() => { this.setState({ hasError: false }); this.props.onClose?.(); }} className="mt-4 px-6 py-2 bg-indigo-600 hover:bg-indigo-500 rounded-lg text-sm font-medium transition-colors">Close</button>
        </div>
      </div>
    );
    return this.props.children;
  }
}

// ─── Main Viewer ──────────────────────────────────────────────────────────
const MediaViewerInner = ({ media, onClose, onNext, onPrev, enableAnimations = true }) => {
  const { globalSettings, updateGlobalSettings } = useSettings();
  const viewMode   = globalSettings?.viewerZoomMode || 'fit';
  const setViewMode = (mode) => updateGlobalSettings({ viewerZoomMode: mode });

  const [isZoomed, setIsZoomed]       = useState(false);
  const [showControls, setShowControls] = useState(true); // zoom panel + nav
  const [portalTarget, setPortalTarget] = useState(null);
  const navHideRef = useRef(null);

  useEffect(() => {
    const el = document.getElementById('status-bar-portal-target');
    if (el) setPortalTarget(el);
  }, []);

  // Reset double-click zoom on media change (viewMode persists)
  useEffect(() => { setIsZoomed(false); }, [media?.id]);

  // Mouse-idle timeout: hide controls after 2.5s of no movement
  const handleMouseMove = useCallback(() => {
    setShowControls(true);
    clearTimeout(navHideRef.current);
    navHideRef.current = setTimeout(() => setShowControls(false), 2500);
  }, []);

  useEffect(() => () => clearTimeout(navHideRef.current), []);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e) => {
      switch (e.key) {
        case 'Escape':      onClose(); break;
        case 'ArrowRight':  onNext();  break;
        case 'ArrowLeft':   onPrev();  break;
        case 'f':           setViewMode('fit');    break;
        case 'e':           setViewMode('expand'); break;
        case '1':           setViewMode('actual'); break;
        default: break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onClose, onNext, onPrev]);

  if (!media) return null;

  const imageSrcUrl = `${API_BASE}/api/media/${media.id}/image`;
  const videoSrcUrl = `${API_BASE}/api/media/${media.id}/video`;
  const tags   = parseTags(media.tags);

  // Image container style based on viewMode
  const imageContainerStyle = (() => {
    if (viewMode === 'expand') return { width: '100%', height: '100%', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' };
    if (viewMode === 'actual') return { overflow: 'auto', maxWidth: '88vw', maxHeight: '80vh', display: 'block', cursor: 'zoom-in' };
    return { display: 'flex', alignItems: 'center', justifyContent: 'center', maxHeight: '82vh' };
  })();

  const imageClass = viewMode === 'expand' ? 'w-full h-full object-contain'
    : viewMode === 'actual' ? '' // natural pixel size
    : 'max-h-[80vh] w-auto h-auto object-contain';

  const backdropAnim = (() => {
    if (globalSettings.animationStyle === 'none') return { initial: { opacity: 1 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0 } };
    if (!enableAnimations || globalSettings.animationStyle === 'simple') return { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 }, transition: { duration: 0.2 } };
    return { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } };
  })();

  const contentAnim = (() => {
    const style = globalSettings.animationStyle || 'simple';
    if (style === 'none') {
      return { initial: { opacity: 1, scale: 1 }, animate: { opacity: 1, scale: 1 }, exit: { opacity: 1, scale: 1 }, transition: { duration: 0 } };
    }
    if (style === 'simple' || !enableAnimations) {
      return { 
        initial: { opacity: 0, scale: 0.96 }, 
        animate: { opacity: 1, scale: 1 }, 
        exit: { opacity: 0, scale: 0.96 }, 
        transition: { duration: 0.2, ease: [0.23, 1, 0.32, 1] } 
      };
    }
    // Fancy (Default)
    return { 
      initial: { opacity: 0, scale: 0.97 }, 
      animate: { opacity: 1, scale: 1 }, 
      exit: { opacity: 0, scale: 0.97 }, 
      transition: { type: 'spring', stiffness: 350, damping: 30 } 
    };
  })();

  const ZOOM_MODES = [
    { id: 'fit',    label: 'Fit',    title: 'Fit to screen (F)',            Icon: FitIcon    },
    { id: 'expand', label: 'Expand', title: 'Fill screen — no padding (E)', Icon: ExpandIcon },
    { id: 'actual', label: '1:1',    title: 'Actual pixel size — scroll (1)', Icon: ActualIcon },
  ];

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center" onMouseMove={handleMouseMove}>

      {/* Backdrop */}
      <motion.div {...backdropAnim} onClick={onClose} className="absolute inset-0 bg-black/92 backdrop-blur-md cursor-pointer" />

      {/* Top-right floating controls — show on mouse move */}
      <AnimatePresence>
        {showControls && (
          <motion.div
            key="zoom-controls"
            initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18 }}
            className="absolute top-2 md:top-4 right-2 md:right-4 z-[130] flex flex-wrap items-center gap-1 bg-black/75 backdrop-blur-xl rounded-2xl px-2 py-1.5 md:px-3 md:py-2 border border-white/10 shadow-2xl pointer-events-auto max-w-[calc(100vw-32px)]"
          >
            {ZOOM_MODES.map(({ id, title, Icon }) => (
              <button
                key={id}
                onClick={(e) => { e.stopPropagation(); setViewMode(id); }}
                title={title}
                className={`flex items-center px-2.5 py-1.5 rounded-xl transition-all ${
                  viewMode === id
                    ? 'bg-indigo-600 text-white shadow-md shadow-indigo-900/60'
                    : 'text-white/50 hover:text-white hover:bg-white/10'
                }`}
              >
                <Icon />
              </button>
            ))}
            <div className="w-px h-5 bg-white/10 mx-1" />
            <button
              onClick={onClose}
              title="Close (Esc)"
              className="flex items-center gap-1 px-2 py-1.5 rounded-xl text-[10px] font-bold text-rose-400/70 hover:text-rose-300 hover:bg-rose-500/10 transition-all"
            >
              <CloseIcon />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Nav Arrows — hidden on idle */}
      <AnimatePresence>
        {showControls && (
          <>
            <motion.button key="prev" initial={{ opacity: 0, x: -20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -20 }} transition={{ duration: 0.15 }}
              onClick={(e) => { e.stopPropagation(); onPrev(); }}
              className="absolute left-4 top-1/2 -translate-y-1/2 z-[120] w-14 h-14 rounded-full bg-black/60 hover:bg-indigo-600/80 border border-white/10 hover:border-indigo-500/50 backdrop-blur-md flex items-center justify-center text-white text-2xl shadow-2xl transition-colors"
            >❮</motion.button>
            <motion.button key="next" initial={{ opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }} transition={{ duration: 0.15 }}
              onClick={(e) => { e.stopPropagation(); onNext(); }}
              className="absolute right-4 top-1/2 -translate-y-1/2 z-[120] w-14 h-14 rounded-full bg-black/60 hover:bg-indigo-600/80 border border-white/10 hover:border-indigo-500/50 backdrop-blur-md flex items-center justify-center text-white text-2xl shadow-2xl transition-colors"
            >❯</motion.button>
          </>
        )}
      </AnimatePresence>

      {/* Main Content */}
      <div className={`relative w-full h-full flex flex-col items-center justify-center pointer-events-none z-40 ${viewMode === 'expand' ? 'p-0' : 'p-2 md:p-8 pb-16 md:pb-16'}`}>

        {media.file_type === 'image' && !isZoomed && viewMode === 'fit' && (
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }}
            className="absolute top-16 bg-black/50 text-white text-xs px-2 py-1 rounded backdrop-blur pointer-events-none z-50"
          >Double click to zoom</motion.div>
        )}

        <AnimatePresence mode="wait">
          <motion.div
            key={media.id}
            layoutId={enableAnimations ? `media-${media.id}` : undefined}
            {...contentAnim}
            className={`relative shadow-2xl pointer-events-auto flex-shrink min-h-0 bg-transparent ${
              viewMode === 'expand' ? 'w-full h-full rounded-none overflow-hidden'
              : viewMode === 'actual' ? 'rounded-lg'
              : 'rounded-lg overflow-hidden'
            }`}
          >
            {media.file_type === 'image' ? (
              <div style={imageContainerStyle}>
                <motion.img
                  src={imageSrcUrl}
                  alt={media.file_name}
                  className={imageClass}
                  onDoubleClick={() => viewMode === 'fit' && setIsZoomed(!isZoomed)}
                  drag={isZoomed}
                  dragConstraints={{ left: -500, right: 500, top: -500, bottom: 500 }}
                  animate={isZoomed ? { scale: 2 } : { scale: 1 }}
                  transition={{ duration: 0.3 }}
                />
              </div>
            ) : (
              <div className="relative w-full flex justify-center items-center pointer-events-auto">
                <VideoPlayerWithMarkers media={media} srcUrl={videoSrcUrl} viewMode={viewMode} />
              </div>
            )}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Footer HUD — Portal to GlobalStatusBar */}
      {portalTarget && createPortal(
          <div className="w-full h-full flex items-center justify-between px-6 pointer-events-auto">
            <div className="flex gap-6 items-center flex-1 overflow-hidden h-full">
              <div className="flex flex-col justify-center min-w-0 flex-shrink-0 max-w-[250px] md:max-w-[400px]">
                <h2 className="text-[11px] font-bold text-white drop-shadow-md truncate tracking-wide" title={media.file_name}>{media.file_name}</h2>
                <p className="text-[9px] text-slate-400 font-mono w-full truncate" title={media.file_path}>{media.file_path}</p>
              </div>
              <div className="w-px h-6 bg-slate-700/60 mx-2 hidden sm:block" />
              <div className="flex flex-wrap gap-x-6 items-center flex-1 overflow-hidden hidden sm:flex">
                {[
                  { label: 'Size', value: formatSize(media.size), cls: 'text-cyan-300' },
                  { label: 'Dimensions', value: media.width ? `${media.width}x${media.height}` : (media.resolution || 'N/A'), cls: 'text-fuchsia-300 font-mono' },
                  { label: 'Type', value: media.file_type, cls: 'text-amber-300 capitalize' },
                ].map(({ label, value, cls }) => (
                  <div key={label} className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-[9px] uppercase tracking-widest text-slate-500 font-bold">{label}</span>
                    <span className={`text-xs font-medium ${cls}`}>{value}</span>
                  </div>
                ))}
                {media.album && (
                  <div className="flex items-center gap-2 flex-shrink-0 border-l border-white/10 pl-6">
                    <span className="text-[9px] uppercase tracking-widest text-slate-500 font-bold">Album</span>
                    <span className="text-xs text-indigo-300 flex items-center gap-1 font-medium"><FolderIcon /> {media.album}</span>
                  </div>
                )}
                {media.source_domain && (
                  <div className="flex items-center gap-2 flex-shrink-0 border-l border-white/10 pl-6">
                    <span className="text-[9px] uppercase tracking-widest text-slate-500 font-bold">Source</span>
                    <span className="text-xs text-emerald-300 flex items-center gap-1 font-medium"><LinkIcon /> {media.source_domain}</span>
                  </div>
                )}
                {tags.length > 0 && (
                  <div className="flex items-center gap-2 flex-shrink-0 border-l border-white/10 pl-6">
                    <span className="text-[9px] uppercase tracking-widest text-slate-500 font-bold">Tags</span>
                    <div className="flex gap-1 text-[10px] font-bold text-rose-200">
                      {tags.map(t => <span key={t} className="bg-rose-500/20 px-2 py-0.5 rounded">{t}</span>)}
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
      , portalTarget)}
    </div>
  );
};

const MediaViewer = (props) => (
  <ViewerErrorBoundary onClose={props.onClose}>
    <MediaViewerInner {...props} />
  </ViewerErrorBoundary>
);

export default MediaViewer;
