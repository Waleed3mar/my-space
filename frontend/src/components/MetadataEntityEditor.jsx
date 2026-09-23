import { useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { API_BASE } from '../config';
import { MediaSelectorModal } from './MediaSelectorModal';
import { useSettings } from '../context/SettingsContext';

const splitAliases = (value) => [...new Set(
    String(value || '')
        .split(/[,\n]/)
        .map(alias => alias.trim())
        .filter(Boolean)
)];

const initialDraft = (kind, item) => ({
    name: item?.name || '',
    aliases: Array.isArray(item?.aliases) ? item.aliases.join(', ') : '',
    description: item?.description || '',
    url: kind === 'studios' ? (item?.url || '') : '',
    parentId: item?.parent_id ? String(item.parent_id) : '',
    imageId: kind === 'albums' ? null : kind === 'studios' ? (item?.image_id ?? null) : (item?.avatar_id ?? null),
    favorite: Boolean(item?.favorite),
    active: item?.is_active !== false && item?.is_active !== 0,
});

const ImageIcon = () => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <rect x="3" y="3" width="18" height="18" rx="3" />
        <circle cx="8.5" cy="8.5" r="1.5" />
        <path d="M4 17l5-5 4 4 2-2 5 5" />
    </svg>
);

export default function MetadataEntityEditor({
    kind,
    item = null,
    items = [],
    mediaList = [],
    mode = 'modal',
    busy = false,
    error = '',
    onSave,
    onCancel,
    onDelete,
    onOpenMedia,
}) {
    const singular = kind === 'studios' ? 'Studio' : kind === 'albums' ? 'Album' : 'Tag';
    const isAlbum = kind === 'albums';
    const { globalSettings } = useSettings();
    const enableAnimations = globalSettings?.enableAnimations ?? true;
    const [draft, setDraft] = useState(() => initialDraft(kind, item));
    const [showMediaSelector, setShowMediaSelector] = useState(false);

    useEffect(() => {
        setDraft(initialDraft(kind, item));
    }, [kind, item]);

    const parentOptions = useMemo(
        () => items.filter(candidate => Number(candidate.id) !== Number(item?.id)),
        [items, item?.id]
    );

    const submit = async (event) => {
        event.preventDefault();
        const name = draft.name.trim();
        if (!name || busy) return;
        if (isAlbum) {
            await onSave?.({ name, is_active: draft.active });
            return;
        }
        const payload = {
            name,
            aliases: splitAliases(draft.aliases),
            description: draft.description.trim(),
            favorite: draft.favorite,
            is_active: draft.active,
            parent_id: draft.parentId ? Number(draft.parentId) : null,
        };
        if (kind === 'studios') {
            payload.url = draft.url.trim();
            payload.image_id = draft.imageId;
        } else {
            payload.avatar_id = draft.imageId;
        }
        await onSave?.(payload);
    };

    const imageId = draft.imageId;
    const content = (
        <form className={`metadata-entity-editor ${mode === 'page' ? 'is-page' : 'is-modal'}`} onSubmit={submit}>
            <div className="metadata-entity-editor__topbar">
                <div>
                    <span>{item ? `Edit ${singular}` : `Create ${singular}`}</span>
                    <h2>{item?.name || `New ${singular}`}</h2>
                </div>
                <div className="metadata-entity-editor__top-actions">
                    {item && onOpenMedia && (
                        <button type="button" onClick={() => onOpenMedia(item)}>View media</button>
                    )}
                    {item && onDelete && (
                        <button type="button" className="is-danger" onClick={() => onDelete(item)} disabled={busy}>Delete</button>
                    )}
                    <button type="button" onClick={onCancel} disabled={busy}>{mode === 'page' ? 'Back' : 'Cancel'}</button>
                    <button type="submit" className="is-primary" disabled={busy || !draft.name.trim()}>{busy ? 'Saving…' : 'Save'}</button>
                </div>
            </div>

            <div className="metadata-entity-editor__layout">
                <aside className="metadata-entity-editor__visual">
                    {!isAlbum && (
                        <>
                            <button type="button" className="metadata-entity-editor__image" onClick={() => setShowMediaSelector(true)}>
                                {imageId ? (
                                    <img src={`${API_BASE}/api/thumbnail/${imageId}`} alt="" />
                                ) : (
                                    <span><ImageIcon /><b>Choose image</b></span>
                                )}
                            </button>
                            {imageId && (
                                <button type="button" className="metadata-entity-editor__clear-image" onClick={() => setDraft(current => ({ ...current, imageId: null }))}>Remove image</button>
                            )}
                        </>
                    )}
                    <div className="metadata-entity-editor__status-card">
                        {!isAlbum && (
                            <label>
                                <input type="checkbox" checked={draft.favorite} onChange={event => setDraft(current => ({ ...current, favorite: event.target.checked }))} />
                                <span>Favorite</span>
                            </label>
                        )}
                        <label>
                            <input type="checkbox" checked={draft.active} onChange={event => setDraft(current => ({ ...current, active: event.target.checked }))} />
                            <span>Active</span>
                        </label>
                        {item && <small>{Number(item.media_count) || 0} linked media</small>}
                    </div>
                </aside>

                <div className="metadata-entity-editor__fields">
                    <label className="metadata-entity-editor__field">
                        <span>Name *</span>
                        <input autoFocus value={draft.name} onChange={event => setDraft(current => ({ ...current, name: event.target.value }))} placeholder={`${singular} name`} />
                    </label>

                    {!isAlbum && (
                        <>
                            <label className="metadata-entity-editor__field">
                                <span>Aliases</span>
                                <input value={draft.aliases} onChange={event => setDraft(current => ({ ...current, aliases: event.target.value }))} placeholder="Alias one, Alias two" />
                            </label>

                            <label className="metadata-entity-editor__field">
                                <span>Parent {singular}</span>
                                <select value={draft.parentId} onChange={event => setDraft(current => ({ ...current, parentId: event.target.value }))}>
                                    <option value="">None</option>
                                    {parentOptions.map(parent => <option key={parent.id} value={parent.id}>{parent.name}</option>)}
                                </select>
                            </label>
                        </>
                    )}

                    {kind === 'studios' && (
                        <label className="metadata-entity-editor__field">
                            <span>Website / URL</span>
                            <input type="url" value={draft.url} onChange={event => setDraft(current => ({ ...current, url: event.target.value }))} placeholder="https://…" />
                        </label>
                    )}

                    {!isAlbum && (
                        <label className="metadata-entity-editor__field is-wide">
                            <span>Description</span>
                            <textarea rows="8" value={draft.description} onChange={event => setDraft(current => ({ ...current, description: event.target.value }))} placeholder={`Notes, description and details for this ${singular.toLowerCase()}…`} />
                        </label>
                    )}

                    {error && <div className="metadata-entity-editor__error">{error}</div>}
                </div>
            </div>

            {!isAlbum && (
                <MediaSelectorModal
                    mediaList={mediaList}
                    isOpen={showMediaSelector}
                    onClose={() => setShowMediaSelector(false)}
                    onSelect={(id) => {
                        setDraft(current => ({ ...current, imageId: id }));
                        setShowMediaSelector(false);
                    }}
                    title={`Choose ${singular} image`}
                />
            )}
        </form>
    );

    if (mode === 'page') return content;
    return (
        <motion.div
            className="metadata-entity-modal"
            initial={enableAnimations ? { opacity: 0 } : false}
            animate={{ opacity: 1 }}
            transition={{ duration: enableAnimations ? 0.16 : 0 }}
            onMouseDown={event => event.target === event.currentTarget && !busy && onCancel?.()}
        >
            <motion.div
                className="metadata-entity-modal__dialog"
                initial={enableAnimations ? { opacity: 0, y: 14, scale: 0.985 } : false}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: enableAnimations ? 0.18 : 0 }}
            >
                {content}
            </motion.div>
        </motion.div>
    );
}
