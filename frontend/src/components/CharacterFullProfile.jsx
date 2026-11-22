import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { API_BASE } from '../config';
import MediaGrid from './MediaGrid';
import { VisualDetailPreview } from './CharacterVisualDetailEditor.jsx';
import { AddMediaIcon, CloseIcon, EditIcon, MetadataIcon, VisualDetailIcon } from './icons/ToolbarIcons.jsx';

const PROFILE_TABS = ['Overview', 'Media', 'Details', 'Albums', 'Tags', 'Relations', 'Notes', 'Activity'];

const safeList = (value) => {
    if (Array.isArray(value)) return value;
    if (!value) return [];
    try {
        const parsed = JSON.parse(value);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const apiRequest = async (url, options) => {
    const res = await fetch(url, options);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.detail || `Request failed: HTTP ${res.status}`);
    return data;
};

const SurfaceButton = ({ active = false, className = '', ...props }) => (
    <button
        {...props}
        className={`px-3 py-2 rounded-[var(--ui-radius-md)] border text-sm font-semibold transition-all ${active
            ? 'bg-[color-mix(in_srgb,var(--ui-accent)_18%,var(--ui-surface-raised))] border-[color-mix(in_srgb,var(--ui-accent)_55%,var(--ui-stroke))] text-[var(--ui-text)]'
            : 'bg-[var(--ui-surface-soft)] border-[var(--ui-hairline)] text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] hover:border-[var(--ui-stroke)]'} ${className}`}
    />
);

const EmptyState = ({ children }) => (
    <div className="min-h-40 flex items-center justify-center text-sm text-[var(--ui-text-muted)] border border-dashed border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-soft)]">
        {children}
    </div>
);

export default function CharacterFullProfile({
    character,
    linkedMedia = [],
    linkedMediaLoading = false,
    characters = [],
    collections = [],
    onClose,
    onSelectMedia,
    onCharacterPatched,
    onCollectionsChanged,
    onEdit,
    onMetadata,
    onAddMedia,
    onAddVisualDetail,
    onEditVisualDetail,
    onOpenVisualDetail,
    initialTab = 'Overview',
    initialMediaType = 'all',
}) {
    const [tab, setTab] = useState(initialTab);
    const [featured, setFeatured] = useState([]);
    const [notes, setNotes] = useState([]);
    const [relations, setRelations] = useState([]);
    const [activity, setActivity] = useState([]);
    const [visualDetails, setVisualDetails] = useState([]);
    const [loadingExtras, setLoadingExtras] = useState(false);
    const [error, setError] = useState('');
    const [manageFeatured, setManageFeatured] = useState(false);
    const [featuredIds, setFeaturedIds] = useState([]);
    const [noteDraft, setNoteDraft] = useState('');
    const [editingNoteId, setEditingNoteId] = useState(null);
    const [editingNoteBody, setEditingNoteBody] = useState('');
    const [relationTarget, setRelationTarget] = useState('');
    const [relationType, setRelationType] = useState('Related');
    const [relationNote, setRelationNote] = useState('');
    const [profileMediaType, setProfileMediaType] = useState(initialMediaType || 'all');

    useEffect(() => {
        setTab(initialTab);
        setProfileMediaType(initialMediaType || 'all');
    }, [character.id, initialTab, initialMediaType]);

    const refreshExtras = useCallback(async () => {
        setLoadingExtras(true);
        setError('');
        try {
            const [featuredData, notesData, relationData, activityData, visualDetailData] = await Promise.all([
                apiRequest(`${API_BASE}/api/characters/${character.id}/featured-media`),
                apiRequest(`${API_BASE}/api/characters/${character.id}/notes`),
                apiRequest(`${API_BASE}/api/characters/${character.id}/relations`),
                apiRequest(`${API_BASE}/api/characters/${character.id}/activity`),
                apiRequest(`${API_BASE}/api/characters/${character.id}/visual-details`),
            ]);
            setFeatured(Array.isArray(featuredData) ? featuredData : []);
            setFeaturedIds(Array.isArray(featuredData) ? featuredData.map(item => item.id) : []);
            setNotes(Array.isArray(notesData) ? notesData : []);
            setRelations(Array.isArray(relationData) ? relationData : []);
            setActivity(Array.isArray(activityData) ? activityData : []);
            setVisualDetails(Array.isArray(visualDetailData) ? visualDetailData : []);
        } catch (e) {
            setError(e.message);
        } finally {
            setLoadingExtras(false);
        }
    }, [character.id]);

    useEffect(() => {
        let secondFrame = null;
        const firstFrame = window.requestAnimationFrame(() => {
            secondFrame = window.requestAnimationFrame(() => refreshExtras());
        });
        return () => {
            window.cancelAnimationFrame(firstFrame);
            if (secondFrame !== null) window.cancelAnimationFrame(secondFrame);
        };
    }, [refreshExtras]);

    useEffect(() => {
        const handleVisualDetailsUpdated = (event) => {
            if (Number(event.detail?.characterId) === Number(character.id)) refreshExtras();
        };
        window.addEventListener('character-visual-details-updated', handleVisualDetailsUpdated);
        return () => window.removeEventListener('character-visual-details-updated', handleVisualDetailsUpdated);
    }, [character.id, refreshExtras]);

    const albums = useMemo(() => {
        const grouped = new Map();
        linkedMedia.forEach(item => {
            const key = item.album_name?.trim();
            if (!key) return;
            if (!grouped.has(key)) grouped.set(key, []);
            grouped.get(key).push(item);
        });
        return [...grouped.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    }, [linkedMedia]);

    const characterTags = useMemo(() => safeList(character.tags), [character.tags]);
    const mediaTags = useMemo(() => {
        const values = new Set();
        linkedMedia.forEach(item => safeList(item.tag_list).forEach(tag => tag && values.add(tag)));
        return [...values].sort((a, b) => String(a).localeCompare(String(b)));
    }, [linkedMedia]);

    const groupedVisualDetails = useMemo(() => {
        const groups = new Map();
        visualDetails.forEach(detail => {
            const label = String(detail.group_name || 'General').trim() || 'General';
            const key = label.toLowerCase();
            if (!groups.has(key)) groups.set(key, { label, items: [] });
            groups.get(key).items.push(detail);
        });
        return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
    }, [visualDetails]);

    const collectionMembership = useMemo(
        () => new Set(collections.filter(item => (item.character_ids || []).includes(character.id)).map(item => item.id)),
        [collections, character.id],
    );

    const patchCharacter = async (patch) => {
        setError('');
        try {
            await apiRequest(`${API_BASE}/api/characters/${character.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(patch),
            });
            onCharacterPatched?.(patch);
            await refreshExtras();
        } catch (e) {
            setError(e.message);
        }
    };

    const toggleFeatured = (mediaId) => {
        setFeaturedIds(prev => {
            if (prev.includes(mediaId)) return prev.filter(id => id !== mediaId);
            if (prev.length >= 6) return prev;
            return [...prev, mediaId];
        });
    };

    const saveFeatured = async () => {
        setError('');
        try {
            await apiRequest(`${API_BASE}/api/characters/${character.id}/featured-media`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ media_ids: featuredIds }),
            });
            setManageFeatured(false);
            await refreshExtras();
        } catch (e) {
            setError(e.message);
        }
    };

    const addNote = async () => {
        if (!noteDraft.trim()) return;
        setError('');
        try {
            await apiRequest(`${API_BASE}/api/characters/${character.id}/notes`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ body: noteDraft.trim() }),
            });
            setNoteDraft('');
            await refreshExtras();
        } catch (e) {
            setError(e.message);
        }
    };

    const saveNote = async (noteId) => {
        if (!editingNoteBody.trim()) return;
        try {
            await apiRequest(`${API_BASE}/api/characters/${character.id}/notes/${noteId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ body: editingNoteBody.trim() }),
            });
            setEditingNoteId(null);
            setEditingNoteBody('');
            await refreshExtras();
        } catch (e) {
            setError(e.message);
        }
    };

    const deleteNote = async (noteId) => {
        try {
            await apiRequest(`${API_BASE}/api/characters/${character.id}/notes/${noteId}`, { method: 'DELETE' });
            await refreshExtras();
        } catch (e) {
            setError(e.message);
        }
    };

    const addRelation = async () => {
        if (!relationTarget) return;
        try {
            await apiRequest(`${API_BASE}/api/characters/${character.id}/relations`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    related_character_id: Number(relationTarget),
                    relation_type: relationType || 'Related',
                    note: relationNote || null,
                }),
            });
            setRelationTarget('');
            setRelationType('Related');
            setRelationNote('');
            await refreshExtras();
        } catch (e) {
            setError(e.message);
        }
    };

    const deleteRelation = async (relationId) => {
        try {
            await apiRequest(`${API_BASE}/api/characters/${character.id}/relations/${relationId}`, { method: 'DELETE' });
            await refreshExtras();
        } catch (e) {
            setError(e.message);
        }
    };

    const deleteVisualDetail = async (detailId) => {
        setError('');
        try {
            await apiRequest(`${API_BASE}/api/characters/${character.id}/visual-details/${detailId}`, { method: 'DELETE' });
            await refreshExtras();
        } catch (e) {
            setError(e.message);
        }
    };

    const toggleCollection = async (collection) => {
        const isMember = collectionMembership.has(collection.id);
        try {
            await apiRequest(`${API_BASE}/api/character-collections/${collection.id}/characters/${character.id}`, {
                method: isMember ? 'DELETE' : 'POST',
            });
            onCollectionsChanged?.();
        } catch (e) {
            setError(e.message);
        }
    };

    const avatarId = character.avatar_id || character.fallback_avatar_id;
    const bannerId = character.banner_id || character.fallback_banner_id;
    const mediaBaseQuery = { type: profileMediaType };

    return (
        <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-xl p-3 md:p-6"
            onMouseDown={(event) => event.target === event.currentTarget && onClose?.()}
        >
            <motion.section
                initial={{ opacity: 0, y: 20, scale: 0.985 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 12, scale: 0.99 }}
                className="w-full h-full overflow-hidden border border-[var(--ui-stroke)] rounded-[var(--ui-radius-xl)] bg-[var(--ui-surface-drawer)] shadow-[var(--ui-shadow-floating)] flex flex-col"
            >
                <header className="relative min-h-[220px] border-b border-[var(--ui-hairline)] overflow-hidden">
                    {bannerId ? (
                        <img src={`${API_BASE}/api/serve_by_id/${bannerId}`} alt="" className="absolute inset-0 w-full h-full object-cover opacity-50" />
                    ) : (
                        <div className="absolute inset-0 bg-[radial-gradient(circle_at_20%_20%,color-mix(in_srgb,var(--ui-accent)_22%,transparent),transparent_55%)]" />
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/45 to-black/20" />
                    <div className="relative z-10 p-5 md:p-7 h-full flex items-end gap-5">
                        <div className="w-28 h-36 md:w-36 md:h-44 rounded-[var(--ui-radius-xl)] overflow-hidden border border-white/20 bg-black/30 shadow-2xl flex-shrink-0">
                            {avatarId ? <img src={`${API_BASE}/api/thumbnail/${avatarId}`} alt={character.name} className="w-full h-full object-cover" /> : null}
                        </div>
                        <div className="min-w-0 flex-1 pb-1">
                            <div className="flex flex-wrap items-center gap-2 mb-2">
                                {character.favorite ? <span className="text-xs px-2 py-1 rounded-full bg-amber-400/15 text-amber-300 border border-amber-300/20">Favorite</span> : null}
                                {character.hidden ? <span className="text-xs px-2 py-1 rounded-full bg-sky-400/15 text-sky-300 border border-sky-300/20">Hidden</span> : null}
                                {character.archived ? <span className="text-xs px-2 py-1 rounded-full bg-slate-400/15 text-slate-300 border border-slate-300/20">Archived</span> : null}
                            </div>
                            <h1 className="text-3xl md:text-5xl font-black text-white truncate">{character.name}</h1>
                            <p className="text-sm md:text-base text-white/65 mt-1">{character.alias || 'No alias'} · {character.nationality || 'Unknown nationality'} · {character.gender || 'Unknown gender'}</p>
                            <div className="flex flex-wrap gap-2 mt-4">
                                <SurfaceButton active={!!character.favorite} onClick={() => patchCharacter({ favorite: !character.favorite })}>★ Favorite</SurfaceButton>
                                <SurfaceButton active={!!character.hidden} onClick={() => patchCharacter({ hidden: !character.hidden })}>◉ Hidden</SurfaceButton>
                                <SurfaceButton active={!!character.archived} onClick={() => patchCharacter({ archived: !character.archived })}>Archive</SurfaceButton>
                            </div>
                        </div>
                    </div>
                    <div className="absolute top-4 right-4 z-20 flex items-center gap-2">
                        <button onClick={onMetadata} className="character-surface-icon-button" title="Search Metadata" aria-label="Search Metadata"><MetadataIcon /></button>
                        <button onClick={onAddMedia} className="character-surface-icon-button text-cyan-200" title="Add Media" aria-label="Add Media"><AddMediaIcon /></button>
                        <button onClick={onAddVisualDetail} className="character-surface-icon-button text-cyan-200" title="Add Visual Detail" aria-label="Add Visual Detail"><VisualDetailIcon /></button>
                        <button onClick={onEdit} className="character-surface-icon-button" title="Edit Character" aria-label="Edit Character"><EditIcon /></button>
                        <button onClick={onClose} className="character-surface-icon-button character-surface-icon-button--danger" title="Close Full Profile" aria-label="Close Full Profile"><CloseIcon /></button>
                    </div>
                </header>

                <div className="flex items-center gap-1 px-3 md:px-5 py-3 overflow-x-auto border-b border-[var(--ui-hairline)] bg-[var(--ui-surface-bar)]">
                    {PROFILE_TABS.map(item => (
                        <SurfaceButton key={item} active={tab === item} onClick={() => setTab(item)} className="whitespace-nowrap">
                            {item}
                        </SurfaceButton>
                    ))}
                </div>

                {error ? <div className="mx-4 mt-3 px-4 py-2 rounded-[var(--ui-radius-md)] border border-rose-500/30 bg-rose-500/10 text-sm text-rose-200">{error}</div> : null}

                <main className="flex-1 min-h-0 overflow-y-auto p-4 md:p-6 text-[var(--ui-text)]">
                    <AnimatePresence mode="wait">
                        <motion.div key={tab} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -4 }} transition={{ duration: 0.15 }}>
                            {tab === 'Overview' && (
                                <div className="space-y-5">
                                    <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                        {[
                                            ['Media', character.media_count || linkedMedia.length],
                                            ['Images', character.image_count || 0],
                                            ['Videos', character.video_count || 0],
                                            ['Details', visualDetails.length],
                                        ].map(([label, value]) => (
                                            <div key={label} className="p-4 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                                <div className="text-2xl font-black">{value}</div>
                                                <div className="text-xs uppercase tracking-widest text-[var(--ui-text-muted)] mt-1">{label}</div>
                                            </div>
                                        ))}
                                    </section>

                                    <section className="p-4 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                        <div className="flex items-center justify-between gap-3 mb-4">
                                            <div>
                                                <h2 className="font-black text-lg">Featured Media</h2>
                                                <p className="text-xs text-[var(--ui-text-muted)]">Pin up to 6 linked items to the character hub.</p>
                                            </div>
                                            <SurfaceButton onClick={() => setManageFeatured(value => !value)} active={manageFeatured}>{manageFeatured ? 'Done selecting' : 'Manage'}</SurfaceButton>
                                        </div>
                                        {manageFeatured ? (
                                            <>
                                                <div className="grid grid-cols-3 md:grid-cols-6 gap-2 max-h-80 overflow-y-auto">
                                                    {linkedMedia.map(item => {
                                                        const selected = featuredIds.includes(item.id);
                                                        return (
                                                            <button key={item.id} onClick={() => toggleFeatured(item.id)} className={`relative aspect-[4/5] overflow-hidden rounded-[var(--ui-radius-md)] border-2 ${selected ? 'border-[var(--ui-accent)]' : 'border-[var(--ui-hairline)]'} bg-black/20`}>
                                                                <img src={`${API_BASE}/api/thumbnail/${item.id}${item.thumbnail_version ? `?v=${encodeURIComponent(item.thumbnail_version)}` : ''}`} loading="lazy" decoding="async" alt={item.file_name} className="w-full h-full object-cover" />
                                                                <span className="absolute top-1 right-1 text-[10px] px-1.5 py-0.5 rounded-full bg-black/70 text-white">{selected ? `${featuredIds.indexOf(item.id) + 1}` : '+'}</span>
                                                            </button>
                                                        );
                                                    })}
                                                </div>
                                                <div className="flex items-center justify-between mt-3">
                                                    <span className="text-xs text-[var(--ui-text-muted)]">{featuredIds.length}/6 selected</span>
                                                    <SurfaceButton active onClick={saveFeatured}>Save Featured</SurfaceButton>
                                                </div>
                                            </>
                                        ) : featured.length ? (
                                            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                                                {featured.map(item => (
                                                    <button key={item.id} onClick={() => onSelectMedia?.(item, linkedMedia)} className="aspect-[4/5] overflow-hidden rounded-[var(--ui-radius-md)] border border-[var(--ui-hairline)] bg-black/20 group">
                                                        <img src={`${API_BASE}/api/thumbnail/${item.id}${item.thumbnail_version ? `?v=${encodeURIComponent(item.thumbnail_version)}` : ''}`} loading="lazy" decoding="async" alt={item.file_name} className="w-full h-full object-cover transition-transform group-hover:scale-105" />
                                                    </button>
                                                ))}
                                            </div>
                                        ) : <EmptyState>No featured media yet.</EmptyState>}
                                    </section>

                                    <section className="grid lg:grid-cols-[2fr_1fr] gap-4">
                                        <div className="p-4 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                            <h2 className="font-black mb-2">About</h2>
                                            <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--ui-text-secondary)]">{character.bio || 'No biography yet.'}</p>
                                        </div>
                                        <div className="p-4 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                            <h2 className="font-black mb-3">Collections</h2>
                                            <div className="flex flex-wrap gap-2">
                                                {collections.length ? collections.map(collection => (
                                                    <SurfaceButton key={collection.id} active={collectionMembership.has(collection.id)} onClick={() => toggleCollection(collection)}>
                                                        {collection.name}
                                                    </SurfaceButton>
                                                )) : <span className="text-sm text-[var(--ui-text-muted)]">No collections yet.</span>}
                                            </div>
                                        </div>
                                    </section>
                                </div>
                            )}

                            {tab === 'Media' && (
                                <div className="h-[calc(100vh-410px)] min-h-[420px] -m-2 relative overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-hairline)]">
                                    {linkedMediaLoading ? <EmptyState>Loading linked media…</EmptyState> : (
                                        <MediaGrid
                                            mediaList={linkedMedia}
                                            groupedMedia={null}
                                            onSelect={(media) => onSelectMedia?.(media, linkedMedia)}
                                            enableAnimations={false}
                                            characterContextId={character.id}
                                            mediaType={profileMediaType}
                                            onMediaTypeChange={setProfileMediaType}
                                            baseQuery={mediaBaseQuery}
                                        />
                                    )}
                                </div>
                            )}

                            {tab === 'Details' && (
                                <div className="space-y-5">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                            <h2 className="text-xl font-black">Visual Details</h2>
                                            <p className="mt-1 text-xs text-[var(--ui-text-muted)]">Reusable cropped references such as face, hand, tattoo, shoes, or any identifying detail.</p>
                                        </div>
                                        <SurfaceButton active onClick={onAddVisualDetail}>+ Add Detail</SurfaceButton>
                                    </div>

                                    {groupedVisualDetails.length ? groupedVisualDetails.map(group => (
                                        <section key={group.label} className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-hairline)] bg-[var(--ui-surface-raised)] p-4">
                                            <div className="mb-3 flex items-center justify-between gap-3">
                                                <h3 className="font-black">{group.label}</h3>
                                                <span className="text-xs text-[var(--ui-text-muted)]">{group.items.length} reference{group.items.length === 1 ? '' : 's'}</span>
                                            </div>
                                            <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
                                                {group.items.map(detail => {
                                                    return (
                                                        <article key={detail.id} className="group overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-hairline)] bg-[var(--ui-surface-soft)]">
                                                            <button type="button" onClick={() => onOpenVisualDetail?.(detail)} className="block w-full text-left">
                                                                <VisualDetailPreview detail={detail} className="w-full transition-transform duration-300 group-hover:scale-[1.02]" />
                                                            </button>
                                                            <div className="space-y-2 p-3">
                                                                <div className="truncate text-xs font-bold text-[var(--ui-text)]" title={detail.file_name}>{detail.file_name}</div>
                                                                {detail.note ? <p className="line-clamp-2 text-[11px] leading-relaxed text-[var(--ui-text-muted)]">{detail.note}</p> : null}
                                                                <div className="flex justify-end gap-1.5">
                                                                    <button type="button" onClick={() => onEditVisualDetail?.(detail)} className="character-surface-icon-button !h-7 !w-7" title="Edit crop" aria-label={`Edit ${detail.label || 'visual detail'}`}><EditIcon className="h-3.5 w-3.5" /></button>
                                                                    <button type="button" onClick={() => deleteVisualDetail(detail.id)} className="character-surface-icon-button character-surface-icon-button--danger !h-7 !w-7" title="Remove detail" aria-label={`Remove ${detail.label || 'visual detail'}`}><CloseIcon className="h-3.5 w-3.5" /></button>
                                                                </div>
                                                            </div>
                                                        </article>
                                                    );
                                                })}
                                            </div>
                                        </section>
                                    )) : (
                                        <EmptyState>No visual details yet. Add a cropped reference from this profile or directly from an open image.</EmptyState>
                                    )}
                                </div>
                            )}

                            {tab === 'Albums' && (
                                albums.length ? <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{albums.map(([name, items]) => (
                                    <div key={name} className="p-3 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                        <div className="flex items-center justify-between mb-3"><h3 className="font-black truncate">{name}</h3><span className="text-xs text-[var(--ui-text-muted)]">{items.length}</span></div>
                                        <div className="grid grid-cols-4 gap-1.5">
                                            {items.slice(0, 8).map(item => <button key={item.id} onClick={() => onSelectMedia?.(item, linkedMedia)} className="aspect-square overflow-hidden rounded-md bg-black/20"><img src={`${API_BASE}/api/thumbnail/${item.id}`} alt="" className="w-full h-full object-cover" /></button>)}
                                        </div>
                                    </div>
                                ))}</div> : <EmptyState>No albums in this character yet.</EmptyState>
                            )}

                            {tab === 'Tags' && (
                                <div className="grid lg:grid-cols-2 gap-4">
                                    <section className="p-4 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                        <h2 className="font-black mb-1">Character Tags</h2><p className="text-xs text-[var(--ui-text-muted)] mb-4">Tags stored directly on the character.</p>
                                        <div className="flex flex-wrap gap-2">{characterTags.length ? characterTags.map(tag => <span key={tag} className="px-3 py-1.5 rounded-full border border-[var(--ui-hairline)] bg-[var(--ui-surface-soft)] text-sm">{tag}</span>) : <span className="text-sm text-[var(--ui-text-muted)]">No character tags.</span>}</div>
                                    </section>
                                    <section className="p-4 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                        <h2 className="font-black mb-1">Linked Media Tags</h2><p className="text-xs text-[var(--ui-text-muted)] mb-4">Tags derived from media linked to this character.</p>
                                        <div className="flex flex-wrap gap-2">{mediaTags.length ? mediaTags.map(tag => <span key={tag} className="px-3 py-1.5 rounded-full border border-[var(--ui-hairline)] bg-[var(--ui-surface-soft)] text-sm">#{tag}</span>) : <span className="text-sm text-[var(--ui-text-muted)]">No media tags.</span>}</div>
                                    </section>
                                </div>
                            )}

                            {tab === 'Relations' && (
                                <div className="space-y-4">
                                    <section className="grid md:grid-cols-[1fr_180px_1fr_auto] gap-2 p-4 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                        <select value={relationTarget} onChange={e => setRelationTarget(e.target.value)} className="bg-[var(--ui-surface-drawer)] border border-[var(--ui-stroke)] rounded-[var(--ui-radius-md)] px-3 py-2 text-sm">
                                            <option value="">Choose character…</option>
                                            {characters.filter(item => item.id !== character.id).map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
                                        </select>
                                        <input value={relationType} onChange={e => setRelationType(e.target.value)} placeholder="Relation type" className="bg-[var(--ui-surface-drawer)] border border-[var(--ui-stroke)] rounded-[var(--ui-radius-md)] px-3 py-2 text-sm" />
                                        <input value={relationNote} onChange={e => setRelationNote(e.target.value)} placeholder="Optional note" className="bg-[var(--ui-surface-drawer)] border border-[var(--ui-stroke)] rounded-[var(--ui-radius-md)] px-3 py-2 text-sm" />
                                        <SurfaceButton active onClick={addRelation}>Add</SurfaceButton>
                                    </section>
                                    {relations.length ? relations.map(item => (
                                        <div key={item.id} className="flex items-center gap-3 p-3 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                            <div className="w-11 h-11 rounded-full overflow-hidden bg-black/20 flex-shrink-0">{item.other_character_avatar_id ? <img src={`${API_BASE}/api/thumbnail/${item.other_character_avatar_id}`} alt="" className="w-full h-full object-cover" /> : null}</div>
                                            <div className="min-w-0 flex-1"><div className="font-bold truncate">{item.other_character_name}</div><div className="text-xs text-[var(--ui-text-muted)]">{item.relation_type}{item.note ? ` · ${item.note}` : ''}</div></div>
                                            <SurfaceButton onClick={() => deleteRelation(item.id)}>Remove</SurfaceButton>
                                        </div>
                                    )) : <EmptyState>No relations yet.</EmptyState>}
                                </div>
                            )}

                            {tab === 'Notes' && (
                                <div className="space-y-4">
                                    <section className="p-4 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                        <textarea value={noteDraft} onChange={e => setNoteDraft(e.target.value)} placeholder="Write a private note about this character…" className="w-full min-h-28 resize-y bg-[var(--ui-surface-drawer)] border border-[var(--ui-stroke)] rounded-[var(--ui-radius-md)] px-3 py-3 text-sm" />
                                        <div className="flex justify-end mt-2"><SurfaceButton active onClick={addNote}>Add Note</SurfaceButton></div>
                                    </section>
                                    {notes.length ? notes.map(note => (
                                        <article key={note.id} className="p-4 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-lg)] bg-[var(--ui-surface-raised)]">
                                            {editingNoteId === note.id ? (
                                                <textarea value={editingNoteBody} onChange={e => setEditingNoteBody(e.target.value)} className="w-full min-h-24 bg-[var(--ui-surface-drawer)] border border-[var(--ui-stroke)] rounded-[var(--ui-radius-md)] p-3 text-sm" />
                                            ) : <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--ui-text-secondary)]">{note.body}</p>}
                                            <div className="flex items-center justify-between gap-3 mt-3 text-xs text-[var(--ui-text-muted)]">
                                                <span>{note.updated_at || note.created_at}</span>
                                                <div className="flex gap-2">{editingNoteId === note.id ? <><SurfaceButton onClick={() => setEditingNoteId(null)}>Cancel</SurfaceButton><SurfaceButton active onClick={() => saveNote(note.id)}>Save</SurfaceButton></> : <><SurfaceButton onClick={() => { setEditingNoteId(note.id); setEditingNoteBody(note.body); }}>Edit</SurfaceButton><SurfaceButton onClick={() => deleteNote(note.id)}>Delete</SurfaceButton></>}</div>
                                            </div>
                                        </article>
                                    )) : <EmptyState>No notes yet.</EmptyState>}
                                </div>
                            )}

                            {tab === 'Activity' && (
                                loadingExtras ? <EmptyState>Loading activity…</EmptyState> : activity.length ? (
                                    <div className="space-y-2">{activity.map((item, index) => (
                                        <div key={`${item.type}-${item.entity_id || index}-${item.timestamp}`} className="grid grid-cols-[12px_1fr_auto] gap-3 items-start p-3 border border-[var(--ui-hairline)] rounded-[var(--ui-radius-md)] bg-[var(--ui-surface-raised)]">
                                            <span className="w-2 h-2 mt-1.5 rounded-full bg-[var(--ui-accent)] shadow-[0_0_12px_var(--ui-accent-soft)]" />
                                            <div><div className="font-semibold text-sm">{item.label}</div>{item.detail ? <div className="text-xs text-[var(--ui-text-muted)] mt-0.5">{item.detail}</div> : null}</div>
                                            <span className="text-[10px] text-[var(--ui-text-muted)] whitespace-nowrap">{item.timestamp}</span>
                                        </div>
                                    ))}</div>
                                ) : <EmptyState>No recorded activity yet.</EmptyState>
                            )}
                        </motion.div>
                    </AnimatePresence>
                </main>
            </motion.section>
        </motion.div>
    );
}
