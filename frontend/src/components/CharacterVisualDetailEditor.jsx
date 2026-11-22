import React, { useEffect, useMemo, useRef, useState } from 'react';
import { API_BASE } from '../config';
import { notifyActivity } from '../lib/activityCenter';
import { CloseIcon, PlusIcon, VisualDetailIcon } from './icons/ToolbarIcons.jsx';
import { useDialogFocus } from '../hooks/useDialogFocus';

const MIN_CROP_SIZE = 0.04;

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const normalizeCrop = (crop) => ({
    x: clamp(Number(crop?.x ?? crop?.crop_x ?? 0), 0, 1),
    y: clamp(Number(crop?.y ?? crop?.crop_y ?? 0), 0, 1),
    width: clamp(Number(crop?.width ?? crop?.crop_width ?? 1), MIN_CROP_SIZE, 1),
    height: clamp(Number(crop?.height ?? crop?.crop_height ?? 1), MIN_CROP_SIZE, 1),
});

const CharacterChoice = ({ character, active, onClick }) => {
    const avatarId = character.avatar_id || character.fallback_avatar_id;
    return (
        <button
            type="button"
            onClick={onClick}
            className={`flex items-center gap-3 rounded-[var(--ui-radius-lg)] border p-3 text-left transition-all ${active
                ? 'border-[var(--ui-accent)] bg-[color-mix(in_srgb,var(--ui-accent)_12%,var(--ui-surface-raised))]'
                : 'border-[var(--ui-hairline)] bg-[var(--ui-surface-raised)] hover:border-[var(--ui-stroke)]'}`}
        >
            <div className="h-12 w-10 flex-shrink-0 overflow-hidden rounded-[var(--ui-radius-md)] bg-black/25">
                {avatarId ? <img src={`${API_BASE}/api/thumbnail/${avatarId}`} alt="" className="h-full w-full object-cover" /> : null}
            </div>
            <div className="min-w-0">
                <div className="truncate text-sm font-black text-[var(--ui-text)]">{character.name}</div>
                <div className="truncate text-[11px] text-[var(--ui-text-muted)]">{character.alias || 'Character'}</div>
            </div>
        </button>
    );
};

export function VisualDetailPreview({ detail, className = '' }) {
    const crop = normalizeCrop(detail);
    const mediaWidth = Number(detail.media_width) || 1;
    const mediaHeight = Number(detail.media_height) || 1;
    const ratio = Math.max(0.2, (mediaWidth * crop.width) / (mediaHeight * crop.height));
    const [failedMediaId, setFailedMediaId] = useState(null);
    const sourceUnavailable = detail.source_available === false || failedMediaId === detail.media_asset_id;
    const derivativeUrl = detail.id && detail.character_id
        ? `${API_BASE}/api/characters/${detail.character_id}/visual-details/${detail.id}/image`
        : null;

    return (
        <div className={`relative overflow-hidden bg-black/30 ${className}`} style={{ aspectRatio: ratio }}>
            {sourceUnavailable ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--ui-surface-raised)] px-3 text-center text-[var(--ui-text-muted)]">
                    <VisualDetailIcon className="h-6 w-6 opacity-60" />
                    <span className="text-[10px] font-black uppercase tracking-[0.12em]">Source unavailable</span>
                </div>
            ) : derivativeUrl ? (
                <img
                    src={derivativeUrl}
                    alt={detail.label || detail.file_name || 'Visual detail'}
                    className="absolute inset-0 h-full w-full object-contain"
                    draggable="false"
                    onError={() => setFailedMediaId(detail.media_asset_id)}
                />
            ) : (
                <img
                    src={`${API_BASE}/api/media/${detail.media_asset_id}/image`}
                    alt={detail.label || detail.file_name || 'Visual detail'}
                    className="absolute max-w-none select-none"
                    draggable="false"
                    onError={() => setFailedMediaId(detail.media_asset_id)}
                    style={{
                        width: `${100 / crop.width}%`,
                        height: `${100 / crop.height}%`,
                        left: `${-(crop.x / crop.width) * 100}%`,
                        top: `${-(crop.y / crop.height) * 100}%`,
                    }}
                />
            )}
        </div>
    );
}

export default function CharacterVisualDetailEditor({
    isOpen,
    characterId = null,
    media = null,
    mediaList = [],
    existingDetail = null,
    onClose,
    onSaved,
}) {
    const dialogRef = useRef(null);
    const imageRef = useRef(null);
    const dragRef = useRef(null);
    const [characters, setCharacters] = useState([]);
    const [selectedCharacterId, setSelectedCharacterId] = useState(characterId);
    const [selectedMedia, setSelectedMedia] = useState(media);
    const [linkedCharacterIds, setLinkedCharacterIds] = useState([]);
    const [crop, setCrop] = useState(() => existingDetail ? normalizeCrop(existingDetail) : null);
    const [shape, setShape] = useState(existingDetail?.shape || 'rect');
    const [label, setLabel] = useState(existingDetail?.label || '');
    const [note, setNote] = useState(existingDetail?.note || '');
    const [visualDetailGroups, setVisualDetailGroups] = useState([]);
    const [selectedGroupId, setSelectedGroupId] = useState(existingDetail?.group_id || 1);
    const [showGroupCreator, setShowGroupCreator] = useState(false);
    const [newGroupName, setNewGroupName] = useState('');
    const [creatingGroup, setCreatingGroup] = useState(false);
    const [labelSuggestions, setLabelSuggestions] = useState([]);
    const [mediaSearch, setMediaSearch] = useState('');
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        if (!isOpen) return;
        setSelectedCharacterId(characterId || existingDetail?.character_id || null);
        setSelectedMedia(media || (existingDetail ? mediaList.find(item => item.id === existingDetail.media_asset_id) : null) || null);
        setCrop(existingDetail ? normalizeCrop(existingDetail) : null);
        setShape(existingDetail?.shape || 'rect');
        setLabel(existingDetail?.label || '');
        setNote(existingDetail?.note || '');
        setSelectedGroupId(existingDetail?.group_id || 1);
        setShowGroupCreator(false);
        setNewGroupName('');
        setMediaSearch('');
        setError('');
    }, [isOpen, characterId, media, existingDetail, mediaList]);

    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;
        setLoading(true);
        Promise.all([
            fetch(`${API_BASE}/api/characters`).then(async response => {
                const data = await response.json().catch(() => []);
                if (!response.ok) throw new Error(data.detail || 'Failed to load characters');
                return Array.isArray(data) ? data : [];
            }),
            media?.id
                ? fetch(`${API_BASE}/api/media/${media.id}/characters`).then(async response => {
                    const data = await response.json().catch(() => []);
                    if (!response.ok) throw new Error(data.detail || 'Failed to load media characters');
                    return Array.isArray(data) ? data : [];
                })
                : Promise.resolve([]),
            fetch(`${API_BASE}/api/character-visual-detail-groups`).then(async response => {
                const data = await response.json().catch(() => []);
                if (!response.ok) throw new Error(data.detail || 'Failed to load visual-detail groups');
                return Array.isArray(data) ? data : [];
            }).catch(() => [{ id: 1, name: 'General', is_system: 1 }]),
        ])
            .then(([characterRows, mediaCharacters, groupRows]) => {
                if (cancelled) return;
                setCharacters(characterRows);
                setVisualDetailGroups(groupRows);
                const general = groupRows.find(item => item.is_system || String(item.name).toLowerCase() === 'general');
                if (!existingDetail?.group_id) setSelectedGroupId(general?.id || 1);
                const ids = mediaCharacters.map(item => item.id);
                setLinkedCharacterIds(ids);
                if (!characterId && !existingDetail && media?.id && ids.length === 1) {
                    setSelectedCharacterId(ids[0]);
                }
            })
            .catch(e => {
                if (!cancelled) setError(e.message);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => { cancelled = true; };
    }, [isOpen, characterId, existingDetail, media]);

    useEffect(() => {
        if (!isOpen || !selectedCharacterId) {
            setLabelSuggestions([]);
            return;
        }
        let cancelled = false;
        fetch(`${API_BASE}/api/characters/${selectedCharacterId}/visual-details`)
            .then(async response => {
                const data = await response.json().catch(() => []);
                if (!response.ok) throw new Error(data.detail || 'Failed to load visual details');
                return Array.isArray(data) ? data : [];
            })
            .then(items => {
                if (cancelled) return;
                const seen = new Set();
                const labels = [];
                items.forEach(item => {
                    const text = String(item.label || '').trim();
                    const key = text.toLowerCase();
                    if (text && !seen.has(key)) {
                        seen.add(key);
                        labels.push(text);
                    }
                });
                setLabelSuggestions(labels);
            })
            .catch(() => {
                if (!cancelled) setLabelSuggestions([]);
            });
        return () => { cancelled = true; };
    }, [isOpen, selectedCharacterId]);

    const requestClose = () => {
        if (!saving) onClose?.();
    };

    useDialogFocus({
        isOpen,
        containerRef: dialogRef,
        onClose: requestClose,
    });

    const selectedCharacter = characters.find(item => item.id === Number(selectedCharacterId));
    const imageCandidates = useMemo(() => {
        const query = mediaSearch.trim().toLowerCase();
        return mediaList
            .filter(item => item.file_type === 'image' && item.source_available !== false)
            .filter(item => !query || String(item.file_name || '').toLowerCase().includes(query))
            .slice(0, 240);
    }, [mediaList, mediaSearch]);

    const beginCropInteraction = (event) => {
        if (!imageRef.current || ![0, 1, 2].includes(event.button)) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        const rect = imageRef.current.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const startX = clamp((event.clientX - rect.left) / rect.width, 0, 1);
        const startY = clamp((event.clientY - rect.top) / rect.height, 0, 1);
        const nextShape = event.button === 1 ? 'circle' : event.button === 2 ? 'square' : 'rect';
        setShape(nextShape);
        setCrop({ x: startX, y: startY, width: 0, height: 0 });
        dragRef.current = {
            pointerId: event.pointerId,
            startX,
            startY,
            shape: nextShape,
        };
    };

    const updateCropInteraction = (event) => {
        const drag = dragRef.current;
        if (!drag || !imageRef.current) return;
        const rect = imageRef.current.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const currentX = clamp((event.clientX - rect.left) / rect.width, 0, 1);
        const currentY = clamp((event.clientY - rect.top) / rect.height, 0, 1);
        let endX = currentX;
        let endY = currentY;

        if (drag.shape === 'square' || drag.shape === 'circle') {
            const dxPixels = (currentX - drag.startX) * rect.width;
            const dyPixels = (currentY - drag.startY) * rect.height;
            const maxWidthPixels = (dxPixels >= 0 ? 1 - drag.startX : drag.startX) * rect.width;
            const maxHeightPixels = (dyPixels >= 0 ? 1 - drag.startY : drag.startY) * rect.height;
            const sizePixels = Math.min(Math.abs(dxPixels), Math.abs(dyPixels), maxWidthPixels, maxHeightPixels);
            endX = drag.startX + Math.sign(dxPixels || 1) * (sizePixels / rect.width);
            endY = drag.startY + Math.sign(dyPixels || 1) * (sizePixels / rect.height);
        }

        const left = Math.min(drag.startX, endX);
        const top = Math.min(drag.startY, endY);
        const right = Math.max(drag.startX, endX);
        const bottom = Math.max(drag.startY, endY);
        const nextCrop = { x: left, y: top, width: right - left, height: bottom - top };
        dragRef.current.latestCrop = nextCrop;
        setCrop(nextCrop);
    };

    const finishCropInteraction = (event) => {
        if (dragRef.current?.pointerId !== event.pointerId) return;
        const finalCrop = dragRef.current.latestCrop;
        if (!finalCrop || finalCrop.width < MIN_CROP_SIZE || finalCrop.height < MIN_CROP_SIZE) setCrop(null);
        dragRef.current = null;
    };

    const createGroupInline = async () => {
        const name = newGroupName.trim();
        if (!name || creatingGroup) return;
        setCreatingGroup(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/character-visual-detail-groups`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name }),
            });
            const created = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(created.detail || `Group creation failed (${response.status})`);
            setVisualDetailGroups(current => [...current, created].sort((a, b) => String(a.name).localeCompare(String(b.name))));
            setSelectedGroupId(created.id);
            setNewGroupName('');
            setShowGroupCreator(false);
        } catch (e) {
            setError(e.message);
        } finally {
            setCreatingGroup(false);
        }
    };

    const saveDetail = async ({ addMore = false } = {}) => {
        if (!selectedCharacterId || !selectedMedia?.id || !label.trim() || !crop) return;
        setSaving(true);
        setError('');
        try {
            const payload = {
                media_id: selectedMedia.id,
                label: label.trim(),
                group_id: Number(selectedGroupId) || 1,
                shape,
                crop_x: crop.x,
                crop_y: crop.y,
                crop_width: crop.width,
                crop_height: crop.height,
                note: note.trim() || null,
            };
            const isEditing = Boolean(existingDetail?.id);
            const endpoint = isEditing
                ? `${API_BASE}/api/characters/${selectedCharacterId}/visual-details/${existingDetail.id}`
                : `${API_BASE}/api/characters/${selectedCharacterId}/visual-details`;
            const response = await fetch(endpoint, {
                method: isEditing ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const saved = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(saved.detail || `Save failed: HTTP ${response.status}`);
            window.dispatchEvent(new CustomEvent('character-visual-details-updated', {
                detail: { characterId: Number(selectedCharacterId) },
            }));
            notifyActivity({
                level: 'success',
                source: 'Characters',
                title: isEditing ? 'Visual detail updated' : 'Visual detail saved',
                message: `${label.trim()} · ${selectedCharacter?.name || 'Character'} > Details`,
            });
            onSaved?.(saved);
            if (addMore && !isEditing) {
                // Keep the same character/source/group so the user can capture a
                // series of references from one image without reopening the editor.
                setCrop(null);
                setShape('rect');
                setLabel('');
                setNote('');
            } else {
                onClose?.();
            }
        } catch (e) {
            setError(e.message);
        } finally {
            setSaving(false);
        }
    };

    if (!isOpen) return null;

    const needsCharacter = !selectedCharacterId;
    const needsMedia = Boolean(selectedCharacterId) && !selectedMedia;
    const canSave = Boolean(selectedCharacterId && selectedMedia?.id && label.trim() && crop && crop.width >= MIN_CROP_SIZE && crop.height >= MIN_CROP_SIZE);

    return (
        <div
            className="fixed inset-0 z-[320] flex items-center justify-center bg-black/80 p-3 backdrop-blur-xl md:p-6"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) requestClose();
            }}
        >
            <section
                ref={dialogRef}
                className="flex h-full w-full max-w-[1500px] flex-col overflow-hidden rounded-[var(--ui-radius-xl)] border border-[var(--ui-stroke)] bg-[var(--ui-surface-drawer)] shadow-[var(--ui-shadow-floating)]"
                role="dialog"
                aria-modal="true"
                aria-labelledby="visual-detail-editor-title"
                tabIndex={-1}
            >
                <header className="flex items-center gap-3 border-b border-[var(--ui-hairline)] bg-[var(--ui-surface-bar)] px-4 py-3">
                    <div className="flex h-9 w-9 items-center justify-center rounded-[var(--ui-radius-md)] bg-[color-mix(in_srgb,var(--ui-accent)_16%,transparent)] text-[var(--ui-accent)]">
                        <VisualDetailIcon />
                    </div>
                    <div className="min-w-0 flex-1">
                        <h2 id="visual-detail-editor-title" className="truncate text-base font-black text-[var(--ui-text)]">{existingDetail ? 'Edit Visual Detail' : 'Create Visual Detail'}</h2>
                        <p className="truncate text-xs text-[var(--ui-text-muted)]">
                            {selectedCharacter ? selectedCharacter.name : 'Choose a character'}
                            {selectedMedia ? ` · ${selectedMedia.file_name}` : ''}
                        </p>
                    </div>
                    <button type="button" onClick={requestClose} disabled={saving} className="character-surface-icon-button character-surface-icon-button--danger" title="Cancel" aria-label="Cancel"><CloseIcon /></button>
                </header>

                {error ? <div className="mx-4 mt-3 rounded-[var(--ui-radius-md)] border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-sm text-rose-200">{error}</div> : null}

                <div className="min-h-0 flex-1 overflow-hidden">
                    {loading && characters.length === 0 ? (
                        <div className="flex h-full items-center justify-center text-sm text-[var(--ui-text-muted)]">Loading…</div>
                    ) : needsCharacter ? (
                        <div className="h-full overflow-y-auto p-5">
                            <div className="mb-4">
                                <h3 className="text-lg font-black text-[var(--ui-text)]">Who does this detail belong to?</h3>
                                <p className="mt-1 text-xs text-[var(--ui-text-muted)]">
                                    {linkedCharacterIds.length > 1 ? 'This image is linked to multiple characters. Choose one.' : 'Choose the character for this reference.'}
                                </p>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                                {characters.map(character => (
                                    <CharacterChoice
                                        key={character.id}
                                        character={character}
                                        active={linkedCharacterIds.includes(character.id)}
                                        onClick={() => setSelectedCharacterId(character.id)}
                                    />
                                ))}
                            </div>
                        </div>
                    ) : needsMedia ? (
                        <div className="flex h-full flex-col p-5">
                            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
                                <div>
                                    <h3 className="text-lg font-black text-[var(--ui-text)]">Choose an image</h3>
                                    <p className="mt-1 text-xs text-[var(--ui-text-muted)]">The image will be linked to {selectedCharacter?.name || 'this character'} automatically when you save.</p>
                                </div>
                                <input
                                    value={mediaSearch}
                                    onChange={event => setMediaSearch(event.target.value)}
                                    placeholder="Search images…"
                                    className="w-72 max-w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-stroke)] bg-[var(--ui-surface-soft)] px-3 py-2 text-sm outline-none focus:border-[var(--ui-accent)]"
                                />
                            </div>
                            <div className="grid min-h-0 flex-1 auto-rows-max grid-cols-2 gap-3 overflow-y-auto pr-1 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
                                {imageCandidates.map(item => {
                                    const linked = Array.isArray(item.characters) && item.characters.includes(selectedCharacter?.name);
                                    return (
                                        <button key={item.id} type="button" onClick={() => setSelectedMedia(item)} className="group overflow-hidden rounded-[var(--ui-radius-lg)] border border-[var(--ui-hairline)] bg-[var(--ui-surface-raised)] text-left hover:border-[var(--ui-accent)]">
                                            <div className="relative aspect-square overflow-hidden bg-black/25">
                                                <img src={`${API_BASE}/api/media/${item.id}/image`} alt={item.file_name} className="h-full w-full object-cover transition-transform group-hover:scale-105" loading="lazy" />
                                                {linked ? <span className="absolute right-2 top-2 rounded-full bg-emerald-500/85 px-2 py-0.5 text-[9px] font-black text-white">LINKED</span> : null}
                                            </div>
                                            <div className="truncate px-2.5 py-2 text-xs font-semibold text-[var(--ui-text-secondary)]">{item.file_name}</div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ) : (
                        <div className="grid h-full min-h-0 lg:grid-cols-[minmax(0,1fr)_340px]">
                            <div className="flex min-h-0 items-center justify-center overflow-auto bg-black/35 p-4 md:p-6">
                                <div
                                    className="relative inline-block max-h-full max-w-full touch-none select-none"
                                    onPointerDown={beginCropInteraction}
                                    onPointerMove={updateCropInteraction}
                                    onPointerUp={finishCropInteraction}
                                    onPointerCancel={finishCropInteraction}
                                    onContextMenu={event => event.preventDefault()}
                                >
                                    <img
                                        ref={imageRef}
                                        src={`${API_BASE}/api/media/${selectedMedia.id}/image`}
                                        alt={selectedMedia.file_name}
                                        className="block max-h-[calc(100vh-190px)] max-w-full select-none object-contain"
                                        draggable="false"
                                    />
                                    <div className="pointer-events-none absolute inset-0 bg-black/35" />
                                    {crop ? (
                                        <div
                                            className="pointer-events-none absolute border-2 border-cyan-300 bg-transparent shadow-[0_0_0_9999px_rgba(0,0,0,0.18),0_0_22px_rgba(34,211,238,0.35)]"
                                            style={{
                                                left: `${crop.x * 100}%`,
                                                top: `${crop.y * 100}%`,
                                                width: `${crop.width * 100}%`,
                                                height: `${crop.height * 100}%`,
                                                borderRadius: shape === 'circle' ? '9999px' : 'var(--ui-radius-sm)',
                                            }}
                                        >
                                            <span className="absolute left-2 top-2 rounded bg-black/65 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-cyan-100">{shape}</span>
                                        </div>
                                    ) : null}
                                    <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full border border-white/10 bg-black/70 px-3 py-1.5 text-[10px] font-bold text-white/80 shadow-xl backdrop-blur-md">
                                        Left drag · Rectangle&nbsp;&nbsp; Right drag · Square&nbsp;&nbsp; Middle drag · Circle
                                    </div>
                                </div>
                            </div>

                            <aside className="min-h-0 overflow-y-auto border-l border-[var(--ui-hairline)] bg-[var(--ui-surface-raised)] p-4">
                                <div className="space-y-5">
                                    <div>
                                        <div className="mb-2 flex items-center justify-between gap-2">
                                            <label className="block text-[10px] font-black uppercase tracking-[0.16em] text-[var(--ui-text-muted)]">Group</label>
                                            <button type="button" onClick={() => setShowGroupCreator(value => !value)} className="text-[10px] font-black text-cyan-300 hover:text-cyan-100">+ New group</button>
                                        </div>
                                        <select
                                            value={selectedGroupId}
                                            onChange={event => setSelectedGroupId(Number(event.target.value))}
                                            className="w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-stroke)] bg-[var(--ui-surface-drawer)] px-3 py-2.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                                        >
                                            {visualDetailGroups.map(group => <option key={group.id} value={group.id}>{group.name}</option>)}
                                        </select>
                                        {showGroupCreator ? (
                                            <div className="mt-2 flex gap-2">
                                                <input
                                                    value={newGroupName}
                                                    onChange={event => setNewGroupName(event.target.value)}
                                                    onKeyDown={event => {
                                                        if (event.key === 'Enter') {
                                                            event.preventDefault();
                                                            createGroupInline();
                                                        }
                                                    }}
                                                    placeholder="Face, Hands, Tattoos…"
                                                    className="min-w-0 flex-1 rounded-[var(--ui-radius-md)] border border-[var(--ui-stroke)] bg-[var(--ui-surface-drawer)] px-3 py-2 text-xs outline-none focus:border-[var(--ui-accent)]"
                                                />
                                                <button type="button" disabled={!newGroupName.trim() || creatingGroup} onClick={createGroupInline} className="rounded-[var(--ui-radius-md)] border border-cyan-300/30 bg-cyan-400/15 px-3 py-2 text-xs font-black text-cyan-100 disabled:opacity-40">{creatingGroup ? '…' : 'Add'}</button>
                                            </div>
                                        ) : null}
                                    </div>

                                    <div>
                                        <label className="mb-2 block text-[10px] font-black uppercase tracking-[0.16em] text-[var(--ui-text-muted)]">Detail name</label>
                                        <input
                                            autoFocus
                                            value={label}
                                            onChange={event => setLabel(event.target.value)}
                                            placeholder="Hand, Left Eye, Tattoo…"
                                            className="w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-stroke)] bg-[var(--ui-surface-drawer)] px-3 py-2.5 text-sm outline-none focus:border-[var(--ui-accent)]"
                                        />
                                        {labelSuggestions.length ? (
                                            <div className="mt-2 flex flex-wrap gap-1.5">
                                                {labelSuggestions.slice(0, 12).map(item => (
                                                    <button key={item} type="button" onClick={() => setLabel(item)} className="rounded-full border border-[var(--ui-hairline)] bg-[var(--ui-surface-soft)] px-2 py-1 text-[10px] text-[var(--ui-text-secondary)] hover:border-[var(--ui-accent)] hover:text-[var(--ui-text)]">{item}</button>
                                                ))}
                                            </div>
                                        ) : null}
                                    </div>

                                    <div>
                                        <label className="mb-2 block text-[10px] font-black uppercase tracking-[0.16em] text-[var(--ui-text-muted)]">Note <span className="normal-case tracking-normal opacity-60">optional</span></label>
                                        <textarea value={note} onChange={event => setNote(event.target.value)} placeholder="Angle, pose, identifying mark…" className="min-h-24 w-full resize-y rounded-[var(--ui-radius-md)] border border-[var(--ui-stroke)] bg-[var(--ui-surface-drawer)] px-3 py-2.5 text-sm outline-none focus:border-[var(--ui-accent)]" />
                                    </div>

                                    <div className="rounded-[var(--ui-radius-lg)] border border-[var(--ui-hairline)] bg-[var(--ui-surface-soft)] p-3 text-xs text-[var(--ui-text-secondary)]">
                                        <div className="font-black text-[var(--ui-text)]">Source</div>
                                        <div className="mt-1 break-words">{selectedMedia.file_name}</div>
                                        {crop ? <div className="mt-2 font-mono text-[10px] text-[var(--ui-text-muted)]">
                                            {shape.toUpperCase()} · X {(crop.x * 100).toFixed(1)}% · Y {(crop.y * 100).toFixed(1)}% · W {(crop.width * 100).toFixed(1)}% · H {(crop.height * 100).toFixed(1)}%
                                        </div> : <div className="mt-2 text-[10px] font-bold text-cyan-200/80">Draw a crop directly on the image.</div>}
                                    </div>

                                    <button type="button" onClick={() => setCrop(null)} className="w-full rounded-[var(--ui-radius-md)] border border-[var(--ui-hairline)] bg-[var(--ui-surface-soft)] px-3 py-2 text-xs font-bold text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)]">Clear crop</button>
                                </div>
                            </aside>
                        </div>
                    )}
                </div>

                <footer className="flex items-center justify-between gap-3 border-t border-[var(--ui-hairline)] bg-[var(--ui-surface-bar)] px-4 py-3">
                    <div className="text-xs text-[var(--ui-text-muted)]">
                        {needsCharacter ? 'Step 1 · Character' : needsMedia ? 'Step 2 · Source image' : 'Step 3 · Crop & label'}
                    </div>
                    <div className="flex items-center gap-2">
                        {!needsCharacter && !existingDetail && (
                            <button type="button" onClick={() => selectedMedia ? setSelectedMedia(null) : setSelectedCharacterId(null)} className="rounded-[var(--ui-radius-md)] border border-[var(--ui-hairline)] bg-[var(--ui-surface-soft)] px-4 py-2 text-sm font-bold text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)]">Back</button>
                        )}
                        <button type="button" onClick={requestClose} disabled={saving} className="rounded-[var(--ui-radius-md)] border border-[var(--ui-hairline)] bg-[var(--ui-surface-soft)] px-4 py-2 text-sm font-bold text-[var(--ui-text-secondary)] hover:text-[var(--ui-text)] disabled:cursor-not-allowed disabled:opacity-40">Cancel</button>
                        {!needsCharacter && !needsMedia && (
                            <>
                                {!existingDetail && (
                                    <button
                                        type="button"
                                        disabled={!canSave || saving}
                                        onClick={() => saveDetail({ addMore: true })}
                                        className="flex items-center gap-2 rounded-[var(--ui-radius-md)] border border-emerald-300/30 bg-emerald-400/15 px-4 py-2 text-sm font-black text-emerald-100 transition-all hover:bg-emerald-400/25 disabled:cursor-not-allowed disabled:opacity-40"
                                        title="Save this crop and keep the editor open for another one"
                                    >
                                        <PlusIcon className="h-4 w-4" />
                                        {saving ? 'Saving…' : 'Save & Add More'}
                                    </button>
                                )}
                                <button type="button" disabled={!canSave || saving} onClick={() => saveDetail()} className="rounded-[var(--ui-radius-md)] border border-cyan-300/30 bg-cyan-400/15 px-5 py-2 text-sm font-black text-cyan-100 transition-all hover:bg-cyan-400/25 disabled:cursor-not-allowed disabled:opacity-40">{saving ? 'Saving…' : existingDetail ? 'Save Changes' : 'Save Detail'}</button>
                            </>
                        )}
                    </div>
                </footer>
            </section>
        </div>
    );
}
