import { useState, useEffect } from 'react';
import { API_BASE } from '../config';
import { DynamicBackground } from './DynamicBackground';
import { motion } from 'framer-motion';

const normalizeFsPath = (value = '') => value.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

const isPathInsideFolder = (filePath, folderPath) => {
    const file = normalizeFsPath(filePath);
    const folder = normalizeFsPath(folderPath);
    return Boolean(folder) && (file === folder || file.startsWith(`${folder}/`));
};

const ZoomCarousel = ({ media, onSelectMedia, section, enableAnimations }) => {
    const [currentIndex, setCurrentIndex] = useState(0);
    const delays = { slow: 4000, normal: 2500, fast: 1500 };
    const intervalTime = delays[section.speed || 'normal'] || 2500;

    useEffect(() => {
        if (!enableAnimations || media.length <= 1) return;
        const timer = setInterval(() => {
            setCurrentIndex((prev) => (prev + 1) % media.length);
        }, intervalTime);
        return () => clearInterval(timer);
    }, [media.length, intervalTime, enableAnimations]);

    return (
        <div className="relative w-full h-[280px] flex items-center justify-center overflow-hidden mb-6">
            {media.map((m, idx) => {
                const diff = (idx - currentIndex + media.length) % media.length;
                let offset = diff;
                if (diff > media.length / 2) offset = diff - media.length;

                if (Math.abs(offset) > 4) return null;

                let scale = 1;
                let opacity = 1;
                let zIndex = 30;

                if (offset === 0) {
                    scale = 1.3;
                    opacity = 1;
                    zIndex = 40;
                } else if (Math.abs(offset) === 1) {
                    scale = 0.95;
                    opacity = 0.8;
                    zIndex = 30;
                } else if (Math.abs(offset) === 2) {
                    scale = 0.75;
                    opacity = 0.5;
                    zIndex = 20;
                } else {
                    scale = 0.5;
                    opacity = 0;
                    zIndex = 10;
                }

                const xPos = offset * 260;

                return (
                    <motion.div
                        key={m.id}
                        initial={false}
                        animate={{
                            x: xPos,
                            scale: scale,
                            opacity: opacity,
                            zIndex: zIndex
                        }}
                        transition={enableAnimations ? { duration: 0.7, ease: [0.32, 0.72, 0, 1] } : { duration: 0 }}
                        className="absolute w-72 h-44 rounded-2xl overflow-hidden cursor-pointer shadow-[0_0_30px_rgba(0,0,0,0.6)]"
                        onClick={() => {
                            if (offset === 0) onSelectMedia(m);
                            else setCurrentIndex(idx);
                        }}
                    >
                        <img 
                            src={m.file_type === 'video' ? `${API_BASE}/api/thumbnail/${m.id}` : `${API_BASE}/api/media/${m.id}/image`}
                            className="w-full h-full object-cover"
                            alt={m.file_name}
                            loading="lazy"
                        />
                        <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black via-black/80 to-transparent">
                            <p className="text-xs text-white/95 truncate font-bold tracking-wide drop-shadow-md">{m.file_name}</p>
                        </div>
                        {offset !== 0 && <div className="absolute inset-0 bg-black/40 transition-colors hover:bg-black/20" />}
                    </motion.div>
                );
            })}
        </div>
    );
};

// Main Section Dispatcher
const MediaSectionRenderer = ({ section, allMedia, onSelectMedia, enableAnimations }) => {
    const filteredMedia = allMedia.filter(m => {
        if (!m.file_path) return false;
        
        // Media Type Filter
        const tFilter = section.mediaType || 'all';
        if (tFilter === 'images' && m.file_type !== 'image') return false;
        if (tFilter === 'videos' && m.file_type !== 'video') return false;
        
        const rules = section.rules || [{ type: section.type, value: section.value }];
        
        // Must pass ALL rules (AND logic)
        return rules.every(rule => {
            if (!rule || !rule.type || !rule.value) return true; // skip empty rules
            
            if (rule.type === 'folder') {
                return isPathInsideFolder(m.file_path, rule.value);
            }
            if (rule.type === 'album') {
                return (m.album && m.album.toLowerCase() === rule.value.toLowerCase());
            }
            if (rule.type === 'tag' && m.tags) {
                try {
                    const parsedTags = typeof m.tags === 'string' ? JSON.parse(m.tags) : m.tags;
                    if (Array.isArray(parsedTags) && parsedTags.map(t=>t.toLowerCase()).includes(rule.value.toLowerCase())) return true;
                } catch {
                    // Malformed legacy tag data simply does not match this section.
                }
                return false;
            }
            if (rule.type === 'character' && m.characters) {
                try {
                    const parsedChars = typeof m.characters === 'string' ? JSON.parse(m.characters) : m.characters;
                    if (Array.isArray(parsedChars) && parsedChars.map(c=>c.toLowerCase()).includes(rule.value.toLowerCase())) return true;
                } catch {
                    // Malformed legacy character data simply does not match this section.
                }
                return false;
            }
            return false;
        });
    });

    // Custom limit
    const limit = section.limit !== undefined ? section.limit : 30;
    const cappedMedia = limit > 0 ? filteredMedia.slice(0, limit) : filteredMedia;
    const displayTitle = section.title || (section.type === 'folder' ? section.value.split(/\/|\\/).pop() || section.value : section.value) || 'Unnamed Section';

    const layout = section.layout || 'marquee';

    return (
        <div className="mb-14 relative w-full overflow-hidden">
            <h2 className="text-2xl font-black mb-6 px-8 text-white/95 tracking-tight drop-shadow-lg flex items-center gap-4">
                {displayTitle}
                <div className="flex gap-2">
                    {(section.rules || [{type: section.type, value: section.value}]).map((r, idx) => r.type && r.value && (
                        <span key={idx} className="text-[10px] uppercase font-bold text-white/40 tracking-widest border border-white/10 rounded-full px-3 py-1 bg-white/5">
                            {r.type}: {r.value.split(/\/|\\/).pop()}
                        </span>
                    ))}
                </div>
                <span className="text-[10px] uppercase font-bold text-indigo-300/60 tracking-widest border border-indigo-500/20 rounded-full px-3 py-1 bg-indigo-500/10">
                    {cappedMedia.length} {cappedMedia.length === 1 ? 'Item' : 'Items'}
                </span>
            </h2>
            
            {cappedMedia.length === 0 ? (
                <div className="px-8 h-32 flex items-center justify-center border-2 border-dashed border-white/10 rounded-3xl mx-8 bg-black/20 text-white/30 backdrop-blur-sm">
                    <p className="font-medium tracking-wide">No {section.mediaType !== 'all' ? section.mediaType : 'media'} found for this {section.type}</p>
                </div>
            ) : layout === 'carousel' ? (
                <ZoomCarousel media={cappedMedia} onSelectMedia={onSelectMedia} section={section} enableAnimations={enableAnimations} />
            ) : (
                <div className={`group w-full ${enableAnimations ? 'overflow-hidden' : 'overflow-x-auto custom-scrollbar'}`}>
                    <div 
                        className={`flex gap-4 px-4 w-max ${enableAnimations ? 'animate-marquee-dynamic group-hover:[animation-play-state:paused]' : ''}`}
                        style={enableAnimations ? {
                            animationDuration: `${cappedMedia.length * (section.speed === 'fast' ? 1.5 : section.speed === 'slow' ? 4 : 2.5)}s` 
                        } : undefined}
                    >
                        {(enableAnimations ? [...cappedMedia, ...cappedMedia, ...cappedMedia] : cappedMedia).map((media, idx) => (
                            <div 
                                key={`${media.id}-${idx}`} 
                                onClick={() => onSelectMedia(media)}
                                className={`w-64 h-40 flex-shrink-0 rounded-2xl overflow-hidden cursor-pointer border border-white/5 hover:border-white/30 shadow-xl hover:shadow-[0_0_25px_rgba(255,255,255,0.15)] relative bg-neutral-900 ${enableAnimations ? 'transition-all hover:scale-105 duration-300' : ''}`}
                            >
                                <img 
                                    src={media.file_type === 'video' ? `${API_BASE}/api/thumbnail/${media.id}` : `${API_BASE}/api/media/${media.id}/image`}
                                    className="w-full h-full object-cover"
                                    alt={media.file_name}
                                    loading="lazy"
                                />
                                <div className="absolute inset-x-0 bottom-0 p-3 bg-gradient-to-t from-black/95 to-transparent">
                                    <p className="text-xs text-white/90 truncate font-semibold drop-shadow">{media.file_name}</p>
                                </div>
                                {media.file_type === 'video' && (
                                    <div className="absolute top-2 right-2 bg-black/60 backdrop-blur-md rounded-full p-1 border border-white/10">
                                        <svg className="w-3 h-3 text-white" fill="currentColor" viewBox="0 0 20 20"><path d="M4 4l12 6-12 6z"/></svg>
                                    </div>
                                )}
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

export const HomeDashboard = ({ onSelectMedia, mediaList, enableAnimations = true }) => {
    const [config, setConfig] = useState({ 
        background: { type: 'particles' }, 
        sections: [],
        welcomeTitle: 'Welcome to Workspace',
        welcomeSubtitle: 'Immerse yourself in your infinite library'
    });
    // Keep track of random refreshing
    const [mountKey, setMountKey] = useState(0);
    const [scrolled, setScrolled] = useState(false);

    useEffect(() => {
        const handleScroll = (e) => {
            setScrolled(e.target.scrollTop > 50);
        };
        const container = document.getElementById('home-scroll-container');
        if (container) container.addEventListener('scroll', handleScroll);
        return () => container && container.removeEventListener('scroll', handleScroll);
    }, []);

    useEffect(() => {
        const fetchRemoteSettings = async () => {
            try {
                const res = await fetch(`${API_BASE}/api/settings/home_config`);
                const data = await res.json();
                if (data && data.value) {
                    setConfig(JSON.parse(data.value));
                }
            } catch {
                // Keep the local/default dashboard config if the remote value is unavailable.
            }
        };
        fetchRemoteSettings();
    }, [mountKey]);

    const handleAddSectionBrowser = async () => {
        try {
            const res = await fetch(`${API_BASE}/api/browse_folder`);
            const data = await res.json();
            if (data.path) {
                const newSections = [...(config.sections || []), { id: Date.now().toString(), type: 'folder', value: data.path, title: '' }];
                const newConfig = { ...config, sections: newSections };
                
                await fetch(`${API_BASE}/api/settings/home_config`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ value: JSON.stringify(newConfig) })
                });
                
                setConfig(newConfig);
                setMountKey(k => k + 1);
            }
        } catch (e) {
            console.error("Browse failed", e);
        }
    };

    return (
        <div id="home-scroll-container" className="relative w-full h-full text-white overflow-y-auto overflow-x-hidden min-h-screen custom-scrollbar">
            {/* Dynamic Interactive Background */}
            <div className="fixed inset-0 z-0 pointer-events-none">
                <DynamicBackground config={config.background} mediaList={mediaList} />
            </div>

            {/* Sticky Shrinking Header */}
            <div className={`sticky top-0 z-50 backdrop-blur-md border-b flex justify-between items-center px-8 ${enableAnimations ? 'transition-all duration-500' : ''} ${scrolled ? 'py-4 bg-black/60 border-white/10 shadow-2xl' : 'py-16 bg-transparent border-transparent'}`}>
                <div className={`${enableAnimations ? 'transition-all duration-500' : ''} ${scrolled ? 'scale-75 origin-left' : 'scale-100 origin-center mx-auto text-center'}`}>
                    <h1 className={`font-extrabold tracking-tight bg-clip-text text-transparent bg-gradient-to-r from-white to-white/50 drop-shadow-lg ${enableAnimations ? 'transition-all duration-500' : ''} ${scrolled ? 'text-4xl' : 'text-6xl mb-4'}`}>
                        {config.welcomeTitle || 'Welcome to Workspace'}
                    </h1>
                    <p className={`text-white/70 tracking-wide font-light drop-shadow ${enableAnimations ? 'transition-all duration-500' : ''} ${scrolled ? 'text-sm opacity-0 hidden' : 'text-xl opacity-100'}`}>
                        {config.welcomeSubtitle || 'Immerse yourself in your infinite library'}
                    </p>
                </div>
            </div>

            {/* Content Layer */}
            <div className="relative z-10 w-full pb-32 pt-8">
                <div className="w-full space-y-4">
                    {config.sections && config.sections.length > 0 ? (
                        config.sections.map((section, idx) => (
                            <motion.div 
                                initial={enableAnimations ? { opacity: 0, x: -50 } : false}
                                animate={{ opacity: 1, x: 0 }}
                                transition={enableAnimations ? { delay: 0.1 * idx } : { duration: 0 }}
                                key={`${section.id}-${mountKey}-${idx}`}
                            >
                                <MediaSectionRenderer 
                                    section={section} 
                                    allMedia={mediaList} 
                                    onSelectMedia={onSelectMedia} 
                                    enableAnimations={enableAnimations}
                                />
                            </motion.div>
                        ))
                    ) : (
                        <div className="flex flex-col items-center justify-center h-64 text-white/40 border-2 border-dashed border-white/10 rounded-2xl mx-8 bg-black/20">
                            <svg className="w-12 h-12 mb-4 opacity-50" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 002-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"></path></svg>
                            <p>No sections configured. Browse to add one!</p>
                        </div>
                    )}
                </div>

                <div className="w-full flex justify-center mt-16">
                    <button 
                        onClick={handleAddSectionBrowser}
                        className="bg-white/5 hover:bg-white/10 border border-white/10 px-5 py-2.5 rounded-full text-white/80 font-medium flex items-center gap-2 transition-all hover:scale-105 shadow-md text-sm"
                    >
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M12 4v16m8-8H4"></path></svg>
                        Quick Add Folder Section
                    </button>
                </div>
            </div>
            
            <style jsx="true">{`
                @keyframes marqueeDynamic {
                    0% { transform: translateX(0%); }
                    100% { transform: translateX(-33.33%); }
                }
                .animate-marquee-dynamic {
                    animation-name: marqueeDynamic;
                    animation-timing-function: linear;
                    animation-iteration-count: infinite;
                }
            `}</style>
        </div>
    );
};
