import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';
import MediaGrid from './MediaGrid';
import { DynamicFieldsManager } from './DynamicFieldsManager';
import { MediaSelectorModal } from './MediaSelectorModal';
import CharacterCreator from './CharacterCreator.jsx';

const UserIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-12 h-12"><path strokeLinecap="round" strokeLinejoin="round" d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>;
const PlusIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-5 h-5"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>;
const StarIcon = ({ filled }) => <svg viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" className="w-4 h-4"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>;
const XIcon = () => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className="w-5 h-5"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>;
const TagIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" /></svg>;
const HashIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M7 20l4-16m2 16l4-16M6 9h14M4 15h14" /></svg>;
const ImageIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>;
const AlbumIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" /></svg>;
const VideoIcon = ({ className }) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={className}><path strokeLinecap="round" strokeLinejoin="round" d="M15 10l4.553-2.276A1 1 0 0121 8.618v6.764a1 1 0 01-1.447.894L15 14M5 18h8a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v8a2 2 0 002 2z" /></svg>;

const GenderIcon = ({ gender, className = "w-5 h-5" }) => {
    if (!gender) return null;
    const g = gender.toLowerCase();
    if (g === 'female') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`${className} text-pink-400`}><circle cx="12" cy="9" r="6"/><path d="M12 15v7m-3-3h6"/></svg>;
    if (g === 'male') return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`${className} text-blue-400`}><circle cx="9" cy="15" r="6"/><path d="M14.5 9.5L21 3m0 0h-5m5 0v5"/></svg>;
    return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" className={`${className} text-indigo-400`}><circle cx="12" cy="12" r="10"/><path d="M12 8v8m-4-4h8"/></svg>;
};

export function CharactersDashboard({ mediaList, onSelect }) {
    const [characters, setCharacters] = useState([]);
    const [isAdding, setIsAdding] = useState(false);
    const [loading, setLoading] = useState(true);
    
    // Modal State
    const [selectedCharId, setSelectedCharId] = useState(null);
    const [isExtended, setIsExtended] = useState(false);
    const selectedChar = characters.find(c => c.id === selectedCharId);
    

    const fetchCharacters = async () => {
        try {
            setLoading(true);
            const res = await fetch(`${API_BASE}/api/characters`);
            const data = await res.json();
            setCharacters(data);
        } catch (e) {
            console.error("Failed to fetch characters", e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchCharacters();
    }, []);

    const onCharacterCreated = (char) => {
        setCharacters(prev => [...prev, char]);
        setIsAdding(false);
    };

    const handleDelete = async (e, id) => {
        e.stopPropagation();
        if (!confirm("Are you sure you want to delete this character and all its media links?")) return;
        try {
            const res = await fetch(`${API_BASE}/api/characters/${id}`, { method: 'DELETE' });
            if (!res.ok) throw new Error("Delete failed");
            fetchCharacters();
        } catch(err) {
            alert(err.message);
        }
    }

    return (
        <div className="w-full h-full flex flex-col p-6 bg-neutral-900 overflow-y-auto min-h-0 relative">
            <div className="flex justify-between items-center mb-8 sticky top-0 z-10 bg-neutral-900/90 backdrop-blur-xl py-4 border-b border-white/5 mx-[-24px] px-6">
                <div>
                    <h1 className="text-3xl font-black text-transparent bg-clip-text bg-gradient-to-r from-pink-400 to-rose-600 tracking-tighter shadow-sm">
                        CHARACTERS SQUAD
                    </h1>
                    <p className="text-slate-400 text-sm tracking-widest uppercase mt-1">Manage personalities and their linked media</p>
                </div>
                <button 
                    onClick={() => setIsAdding(true)}
                    className="flex justify-center flex-shrink-0 items-center gap-2 bg-gradient-to-r from-pink-600 to-rose-600 hover:from-pink-500 hover:to-rose-500 text-white px-5 py-2.5 rounded-xl font-bold tracking-widest shadow-lg shadow-pink-900/50 transition-all hover:scale-105 active:scale-95 border border-pink-400/50"
                >
                    <PlusIcon /> <span className="hidden sm:inline">Add Character</span>
                </button>
            </div>

            {loading ? (
                <div className="flex-1 flex items-center justify-center">
                    <div className="w-10 h-10 border-4 border-pink-500/30 border-t-pink-500 rounded-full animate-spin"></div>
                </div>
            ) : characters.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-slate-500 opacity-60">
                    <UserIcon />
                    <h2 className="text-xl font-bold mt-4 tracking-widest">NO CHARACTERS FOUND</h2>
                    <p className="text-sm mt-2">Click Add Character to start building your cast.</p>
                </div>
            ) : (
                <div className={`grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-6 pb-24 ${isExtended ? 'hidden' : 'block'}`}>
                    <AnimatePresence>
                        {characters.map(char => (
                            <motion.div 
                                key={char.id}
                                layoutId={`char-${char.id}`}
                                initial={{ opacity: 0, scale: 0.9 }}
                                animate={{ opacity: 1, scale: 1 }}
                                exit={{ opacity: 0, scale: 0.9 }}
                                onClick={() => setSelectedCharId(char.id)}
                                className="group relative bg-slate-800/80 hover:bg-slate-700/80 border-2 border-slate-700/50 hover:border-pink-500/50 transition-all duration-300 rounded-2xl overflow-hidden shadow-xl cursor-pointer flex flex-col"
                            >
                                <button onClick={(e) => handleDelete(e, char.id)} className="absolute top-2 right-2 bg-black/60 hover:bg-rose-600 p-1.5 rounded-lg opacity-0 group-hover:opacity-100 transition-all z-10 text-white backdrop-blur-md">
                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                                </button>
                                
                                <div className="aspect-[4/5] bg-slate-900 w-full relative flex items-center justify-center overflow-hidden">
                                    {char.avatar_id ? (
                                        <img src={`${API_BASE}/api/thumbnail/${char.avatar_id}`} alt={char.name} className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110" loading="lazy" />
                                    ) : char.fallback_avatar_id ? (
                                        <img src={`${API_BASE}/api/thumbnail/${char.fallback_avatar_id}`} alt={char.name} className="w-full h-full object-cover transition-transform duration-700 group-hover:scale-110" loading="lazy" />
                                    ) : (
                                        <div className="text-slate-700 group-hover:scale-110 transition-transform duration-500"><UserIcon /></div>
                                    )}
                                    <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-transparent to-transparent opacity-90"></div>
                                    <div className="absolute bottom-3 left-3 right-3">
                                        <div className="flex items-center gap-2 mb-0.5 min-w-0">
                                            <h3 className="text-white font-black text-lg truncate drop-shadow-md flex-1">{char.name}</h3>
                                            <div className="flex-shrink-0">
                                                <GenderIcon gender={char.gender} className="w-4 h-4 shadow-sm" />
                                            </div>
                                        </div>
                                        <div className="flex justify-between items-center">
                                            <span className="text-pink-300 text-xs font-bold bg-pink-900/50 px-2 py-0.5 rounded-full border border-pink-500/20 truncate max-w-[100px]">{char.alias || 'No Alias'}</span>
                                            <div className="flex gap-0.5 text-amber-400">
                                                {Array.from({length: 5}).map((_, i) => <StarIcon key={i} filled={i < char.rating} />)}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                                
                                <div className="flex border-t border-slate-700/50 bg-slate-900/40 divide-x divide-slate-700/50">
                                    <div className="flex-1 py-2 flex flex-col items-center group/stat" title="Personal Tags">
                                        <TagIcon className="w-3.5 h-3.5 text-indigo-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">
                                            {(() => {
                                                try {
                                                    const tgs = Array.isArray(char.tags) ? char.tags : JSON.parse(char.tags || '[]');
                                                    return tgs.length;
                                                } catch { return 0; }
                                            })()}
                                        </span>
                                    </div>
                                    <div className="flex-1 py-2 flex flex-col items-center group/stat" title="Media Tags">
                                        <HashIcon className="w-3.5 h-3.5 text-pink-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">{char.media_tag_count || 0}</span>
                                    </div>
                                    <div className="flex-1 py-2 flex flex-col items-center group/stat" title="Photos">
                                        <ImageIcon className="w-3.5 h-3.5 text-emerald-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">{char.image_count || 0}</span>
                                    </div>
                                    <div className="flex-1 py-2 flex flex-col items-center group/stat" title="Albums">
                                        <AlbumIcon className="w-3.5 h-3.5 text-amber-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">{char.album_count || 0}</span>
                                    </div>
                                    <div className="flex-1 py-2 flex flex-col items-center group/stat" title="Videos">
                                        <VideoIcon className="w-3.5 h-3.5 text-rose-400 group-hover/stat:scale-110 transition-transform" />
                                        <span className="text-[10px] font-black text-slate-200 mt-0.5">{char.video_count || 0}</span>
                                    </div>
                                </div>
                            </motion.div>
                        ))}
                    </AnimatePresence>
                </div>
            )}

            {/* Smart Character Modal */}
            <AnimatePresence>
                {selectedChar && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
                        <motion.div 
                            layoutId={`char-${selectedChar.id}`}
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            transition={{ type: "spring", stiffness: 300, damping: 30 }}
                            className={`bg-slate-900 border border-slate-700/50 shadow-2xl relative flex flex-col overflow-hidden transition-all duration-300 ${
                                isExtended 
                                    ? 'w-full h-full rounded-none fixed inset-0 z-50' 
                                    : 'w-11/12 max-w-6xl h-[85vh] rounded-3xl'
                            }`}
                        >
                            {/* Modal Header/Banner */}
                            {/* Modal Header/Banner */}
                            <div className="relative flex-shrink-0 w-full overflow-hidden bg-slate-800">
                                {/* Banner BG */}
                                <div className="absolute inset-0 z-0">
                                    {selectedChar.banner_id ? (
                                        <img src={`${API_BASE}/api/serve_by_id/${selectedChar.banner_id}`} className="w-full h-full object-cover opacity-60" alt="Banner" />
                                    ) : selectedChar.fallback_banner_id ? (
                                        <img src={`${API_BASE}/api/serve_by_id/${selectedChar.fallback_banner_id}`} className="w-full h-full object-cover opacity-40 blur-sm mix-blend-luminosity" alt="Fallback Banner" />
                                    ) : (
                                        <div className="w-full h-full bg-gradient-to-br from-slate-800 to-pink-900/20" />
                                    )}
                                    <div className="absolute inset-0 bg-gradient-to-t from-slate-900 via-slate-900/80 to-transparent" />
                                </div>
                                
                                {/* Header Controls */}
                                <div className="absolute top-4 right-4 flex gap-2 z-20">
                                    <button onClick={() => setIsExtended(!isExtended)} className="bg-black/40 hover:bg-white/20 backdrop-blur-md p-2 rounded-xl text-white transition-all border border-white/10" title="Toggle Fullscreen">
                                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="w-5 h-5">
                                            {isExtended ? <path strokeLinecap="round" strokeLinejoin="round" d="M9 9L4 4m0 0v4m0-4h4m6 16l5-5m0 0v-4m0 4h-4" /> : <path strokeLinecap="round" strokeLinejoin="round" d="M4 8V4m0 0h4M4 4l5 5m11-1V4m0 0h-4m4 0l5-5m11 5l-5-5m5 5v-4m0 4h-4" />}
                                        </svg>
                                    </button>
                                    <button onClick={() => { setSelectedCharId(null); setIsExtended(false); }} className="bg-rose-500/80 hover:bg-rose-600 backdrop-blur-md p-2 rounded-xl text-white transition-all shadow-lg border border-rose-400/50">
                                        <XIcon />
                                    </button>
                                </div>

                                {/* Character Info Overlay - Stash Style */}
                                 <div className="relative z-10 p-6 pt-16 flex flex-col gap-4">
                                    <div className="flex items-end gap-6">
                                        <div className="w-24 h-24 md:w-32 md:h-32 rounded-2xl overflow-hidden border-2 border-slate-700/50 shadow-[0_20px_50px_rgba(0,0,0,0.5)] bg-slate-800 flex-shrink-0 relative">
                                            {selectedChar.avatar_id ? (
                                                <img src={`${API_BASE}/api/thumbnail/${selectedChar.avatar_id}`} className="w-full h-full object-cover" alt="Avatar" />
                                            ) : selectedChar.fallback_avatar_id ? (
                                                <img src={`${API_BASE}/api/thumbnail/${selectedChar.fallback_avatar_id}`} className="w-full h-full object-cover" alt="Fallback Avatar" />
                                            ) : (
                                                <div className="w-full h-full flex items-center justify-center text-slate-500"><UserIcon /></div>
                                            )}
                                        </div>
                                        <div className="flex-1 pb-2">
                                            <h1 className="text-3xl md:text-5xl font-black text-white drop-shadow-lg flex items-center gap-4">
                                                {selectedChar.name}
                                                <GenderIcon gender={selectedChar.gender} className="w-6 h-6 md:w-8 md:h-8" />
                                                <span className="text-sm md:text-base font-bold bg-pink-600/80 px-3 py-1 rounded-full text-pink-50">{selectedChar.alias || 'No Alias'}</span>
                                            </h1>
                                            <div className="flex gap-4 mt-2 text-slate-300 text-sm font-semibold">
                                                <span>{selectedChar.age || '?'} Years Old</span>
                                                <span>•</span>
                                                <span>{selectedChar.gender || 'Unknown'}</span>
                                                <div className="flex gap-0.5 text-amber-400 ml-4 border-l border-white/20 pl-4">
                                                    {Array.from({length: 5}).map((_, i) => <StarIcon key={i} filled={i < selectedChar.rating} />)}
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                    
                                    {/* Glassmorphism Metadata Row */}
                                    <div className="flex flex-col gap-3 ml-0 md:ml-[152px]"> {/* Offset by avatar width 32*4 + gap 24 */}
                                        {selectedChar.bio && (
                                            <p className="text-sm text-slate-200 bg-slate-900/60 backdrop-blur-md p-3 rounded-lg border border-slate-700/50 max-w-4xl leading-relaxed whitespace-pre-wrap">
                                                {selectedChar.bio}
                                            </p>
                                        )}
                                        <DynamicFieldsManager 
                                            inline={true}
                                            customFields={selectedChar.custom_fields}
                                            onSave={(newFields) => {
                                                fetch(`${API_BASE}/api/characters/${selectedChar.id}`, {
                                                    method: 'PUT',
                                                    headers: { 'Content-Type': 'application/json' },
                                                    body: JSON.stringify({ custom_fields: JSON.stringify(newFields) })
                                                });
                                                setCharacters(characters.map(c => c.id === selectedChar.id ? {...c, custom_fields: JSON.stringify(newFields)} : c));
                                            }}
                                            title="Specs"
                                        />
                                    </div>
                                </div>
                            </div>
                            
                            {/* Layout below header */}
                            <div className="flex-1 overflow-y-auto flex flex-col md:flex-row bg-slate-950">
                                {/* Embedded MediaGrid Body -> takes full space now */}
                                <div className="flex-1 relative overflow-hidden">
                                    <MediaGrid
                                        mediaList={mediaList || []}
                                        groupedMedia={[]}
                                        onSelect={onSelect}
                                        onDelete={() => {}}
                                        enableAnimations={false}
                                        baseQuery={{ tags: [selectedChar.name] }}
                                    />
                                </div>
                            </div>
                        </motion.div>
                    </div>
                )}
            </AnimatePresence>

            {/* Add Character Modal */}
            <CharacterCreator 
                isOpen={isAdding} 
                onClose={() => setIsAdding(false)} 
                onCreated={onCharacterCreated} 
                mediaList={mediaList}
            />
        </div>
    );
}

