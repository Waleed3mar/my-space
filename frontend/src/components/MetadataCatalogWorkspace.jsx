import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { API_BASE } from '../config';
import EntityListView from './EntityListView.jsx';
import MetadataEntityEditor from './MetadataEntityEditor.jsx';
import SectionCommandBar from './SectionCommandBar.jsx';
import {
    ChevronIcon,
    CloseIcon,
    GridIcon,
    ListIcon,
    PlusIcon,
    SearchIcon,
} from './icons/ToolbarIcons.jsx';
import { useSettings } from '../context/SettingsContext';
import { getMediaPreviewSources, handleMediaPreviewError } from '../utils/mediaPreview';
import { confirmActivity } from '../lib/activityCenter';

const META = {
    tags: { title: 'Tags', singular: 'Tag', endpoint: 'tags', accent: 'var(--section-tags)' },
    albums: { title: 'Albums', singular: 'Album', endpoint: 'albums', accent: 'var(--section-albums)' },
    studios: { title: 'Studios', singular: 'Studio', endpoint: 'studios', accent: 'var(--section-studios)' },
};

async function requireJson(response, fallback) {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.detail || fallback || `HTTP ${response.status}`);
    return body;
}

const readDetailId = (kind) => {
    const match = window.location.hash.match(/^#metadata\/(tags|albums|studios)\/(\d+)$/i);
    if (!match || match[1].toLowerCase() !== kind) return null;
    return Number(match[2]);
};

const entityUrl = (kind, id) => {
    const url = new URL(window.location.href);
    url.hash = `metadata/${kind}/${id}`;
    return url.toString();
};

const setEntityHash = (kind, id, replace = false) => {
    const url = new URL(window.location.href);
    url.hash = id ? `metadata/${kind}/${id}` : '';
    window.history[replace ? 'replaceState' : 'pushState']({}, '', url.toString());
};

const parseListValue = (value) => {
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

const mediaForEntity = (kind, item, mediaList) => {
    const normalized = String(item?.name || '').trim().toLocaleLowerCase();
    if (!normalized) return [];
    return (Array.isArray(mediaList) ? mediaList : []).filter(media => {
        if (kind === 'studios') {
            return String(media?.studio || media?.studio_name || '').trim().toLocaleLowerCase() === normalized;
        }
        if (kind === 'albums') {
            return String(media?.album || media?.album_name || '').trim().toLocaleLowerCase() === normalized;
        }
        return parseListValue(media?.tags ?? media?.tag_names)
            .some(tag => String(tag).trim().toLocaleLowerCase() === normalized);
    });
};

const nextDuplicateName = (items, currentName) => {
    const original = String(currentName || '').trim() || 'Copy';
    const base = original.replace(/\s+\d+$/, '').trim() || original;
    const names = new Set((items || []).map(item => String(item?.name || '').trim().toLocaleLowerCase()));
    let index = 2;
    let candidate = `${base} ${index}`;
    while (names.has(candidate.toLocaleLowerCase())) {
        index += 1;
        candidate = `${base} ${index}`;
    }
    return candidate;
};

const buildMediaPlaceholder = (media) => {
    const ext = String(media?.file_name || '').split('.').pop()?.toUpperCase() || String(media?.file_type || 'MEDIA').toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="225" viewBox="0 0 400 225"><rect width="400" height="225" fill="#0f172a"/><path d="M170 78 L250 112.5 L170 147 Z" fill="#4f46e5"/><text x="200" y="183" font-family="sans-serif" font-weight="700" font-size="20" fill="#94a3b8" text-anchor="middle">${ext} FILE</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

const RefreshIcon = ({ className = '' }) => (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M20 11a8 8 0 10-2.34 5.66M20 11V5m0 6h-6" />
    </svg>
);

export default function MetadataCatalogWorkspace({ kind = 'tags', onOpenEntity, onSelectMedia, mediaList = [] }) {
    const meta = META[kind] || META.tags;
    const { globalSettings } = useSettings();
    const [items, setItems] = useState([]);
    const [query, setQuery] = useState('');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [sortBy, setSortBy] = useState('name');
    const [sortOrder, setSortOrder] = useState('asc');
    const [showCreate, setShowCreate] = useState(false);
    const [detailId, setDetailId] = useState(() => readDetailId(kind));
    const [viewMode, setViewMode] = useState(() => localStorage.getItem(`metadataView:${kind}`) || 'grid');
    const [toolbarCollapsed, setToolbarCollapsed] = useState(false);
    const [searchOpen, setSearchOpen] = useState(false);
    const [viewToolsExpanded, setViewToolsExpanded] = useState(false);
    const [editingItem, setEditingItem] = useState(null);
    const [mediaModalItem, setMediaModalItem] = useState(null);
    const [contextMenu, setContextMenu] = useState(null);

    const roundedUI = globalSettings?.roundedUI || {};
    const sectionToolbarOverride = roundedUI.overrides?.sectionToolbar || roundedUI.overrides?.galleryToolbar || 'inherit';
    const sectionToolbarRounded = sectionToolbarOverride === 'on' || (sectionToolbarOverride === 'inherit' && roundedUI.enabled);
    const sectionToolbarRadius = Math.max(0, Math.min(32, Number(roundedUI.radius ?? 16) || 0));
    const enableAnimations = globalSettings?.enableAnimations ?? true;
    const totalLinks = useMemo(
        () => items.reduce((sum, item) => sum + (Number(item.media_count) || 0), 0),
        [items]
    );

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/manage/sources/${meta.endpoint}`);
            const data = await requireJson(response, `Failed to load ${meta.title.toLowerCase()}`);
            const nextItems = Array.isArray(data) ? data : [];
            setItems(nextItems);
            return nextItems;
        } catch (loadError) {
            setError(loadError.message || `Failed to load ${meta.title.toLowerCase()}`);
            return [];
        } finally {
            setLoading(false);
        }
    }, [meta.endpoint, meta.title]);

    useEffect(() => {
        const handleMediaRefresh = (event) => {
            if (Array.isArray(event?.detail?.ids) && !event.detail?.catalogs?.includes(kind)) return;
            void load();
        };
        load();
        window.addEventListener('media-needs-refresh', handleMediaRefresh);
        return () => window.removeEventListener('media-needs-refresh', handleMediaRefresh);
    }, [kind, load]);

    useEffect(() => {
        const syncRoute = () => setDetailId(readDetailId(kind));
        window.addEventListener('hashchange', syncRoute);
        window.addEventListener('popstate', syncRoute);
        return () => {
            window.removeEventListener('hashchange', syncRoute);
            window.removeEventListener('popstate', syncRoute);
        };
    }, [kind]);

    useEffect(() => {
        localStorage.setItem(`metadataView:${kind}`, viewMode);
    }, [kind, viewMode]);

    useEffect(() => {
        if (!contextMenu) return undefined;
        const close = () => setContextMenu(null);
        const onKeyDown = event => event.key === 'Escape' && close();
        window.addEventListener('pointerdown', close);
        window.addEventListener('blur', close);
        window.addEventListener('resize', close);
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('pointerdown', close);
            window.removeEventListener('blur', close);
            window.removeEventListener('resize', close);
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [contextMenu]);

    const visibleItems = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase();
        const filtered = normalizedQuery
            ? items.filter(item => [item.name, item.description, item.parent_name, ...(item.aliases || [])]
                .some(value => String(value || '').toLowerCase().includes(normalizedQuery)))
            : [...items];
        filtered.sort((left, right) => {
            let result = 0;
            if (sortBy === 'media_count') result = (Number(left.media_count) || 0) - (Number(right.media_count) || 0);
            else if (sortBy === 'state') result = Number(Boolean(left.is_active)) - Number(Boolean(right.is_active));
            else if (sortBy === 'favorite') result = Number(Boolean(left.favorite)) - Number(Boolean(right.favorite));
            else result = String(left.name || '').localeCompare(String(right.name || ''), undefined, { sensitivity: 'base' });
            return sortOrder === 'desc' ? -result : result;
        });
        return filtered;
    }, [items, query, sortBy, sortOrder]);

    const selectedItem = useMemo(
        () => items.find(item => Number(item.id) === Number(detailId)) || null,
        [items, detailId]
    );

    const createItem = async (payload) => {
        if (busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/manage/sources/${meta.endpoint}`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
            });
            const created = await requireJson(response, `${meta.singular} creation failed`);
            setShowCreate(false);
            await load();
            return created;
        } catch (createError) {
            setError(createError.message || `${meta.singular} creation failed`);
            return null;
        } finally {
            setBusy(false);
        }
    };

    const duplicateItem = async (item) => {
        if (kind === 'albums') {
            await createItem({
                name: nextDuplicateName(items, item.name),
                is_active: item.is_active !== false && item.is_active !== 0,
            });
            return;
        }
        const payload = {
            name: nextDuplicateName(items, item.name),
            aliases: Array.isArray(item.aliases) ? [...item.aliases] : [],
            description: item.description || '',
            favorite: Boolean(item.favorite),
            is_active: item.is_active !== false && item.is_active !== 0,
            parent_id: item.parent_id ?? null,
        };
        if (kind === 'studios') {
            payload.url = item.url || '';
            payload.image_id = item.image_id ?? null;
        } else {
            payload.avatar_id = item.avatar_id ?? null;
        }
        await createItem(payload);
    };

    const openMediaModal = (item, event = null) => {
        const openNew = event?.button === 1 || event?.ctrlKey || event?.metaKey;
        if (openNew) {
            event?.preventDefault?.();
            window.open(entityUrl(kind, item.id), '_blank', 'noopener,noreferrer');
            return;
        }
        setMediaModalItem(item);
    };

    const openContextMenu = (event, item) => {
        event.preventDefault();
        event.stopPropagation();
        const menuWidth = 220;
        const menuHeight = 260;
        setContextMenu({
            item,
            x: Math.max(8, Math.min(event.clientX, window.innerWidth - menuWidth - 8)),
            y: Math.max(8, Math.min(event.clientY, window.innerHeight - menuHeight - 8)),
        });
    };

    const patchItem = async (item, patch) => {
        setBusy(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/manage/sources/${meta.endpoint}/${item.id}`, {
                method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
            });
            await requireJson(response, `${meta.singular} update failed`);
            await load();
            window.dispatchEvent(new Event('media-needs-refresh'));
            return true;
        } catch (updateError) {
            setError(updateError.message || `${meta.singular} update failed`);
            return false;
        } finally {
            setBusy(false);
        }
    };

    const removeItem = async (item) => {
        if (!(await confirmActivity(`Delete ${meta.singular.toLowerCase()} “${item.name}”?`, { title: 'Delete item?', confirmLabel: 'Yes, delete', tone: 'danger' }))) return false;
        setBusy(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/manage/sources/${meta.endpoint}/${item.id}`, { method: 'DELETE' });
            await requireJson(response, `${meta.singular} delete failed`);
            if (Number(detailId) === Number(item.id)) {
                setDetailId(null);
                setEntityHash(kind, null, true);
            }
            await load();
            window.dispatchEvent(new Event('media-needs-refresh'));
            return true;
        } catch (deleteError) {
            setError(deleteError.message || `${meta.singular} delete failed`);
            return false;
        } finally {
            setBusy(false);
        }
    };

    const openDetail = (item, event = null) => {
        if (event?.button === 2) {
            event.preventDefault?.();
            return;
        }
        const openNew = event?.button === 1 || event?.ctrlKey || event?.metaKey;
        if (openNew) {
            event?.preventDefault?.();
            window.open(entityUrl(kind, item.id), '_blank', 'noopener,noreferrer');
            return;
        }
        setDetailId(item.id);
        setEntityHash(kind, item.id);
    };

    const closeDetail = () => {
        setDetailId(null);
        setEntityHash(kind, null);
    };

    const standardColumns = [
        {
            id: 'name', label: 'Name', width: 300, minWidth: 160, grow: true, sortKey: 'name',
            render: item => (
                <div className="metadata-catalog-name-cell">
                    {(kind === 'tags' ? item.avatar_id : kind === 'studios' ? item.image_id : null) ? (
                        <img src={`${API_BASE}/api/thumbnail/${kind === 'tags' ? item.avatar_id : item.image_id}`} alt="" />
                    ) : <span className="metadata-catalog-name-cell__fallback">{String(item.name || '?').slice(0, 1).toUpperCase()}</span>}
                    <div><strong className="entity-list-primary-text">{item.name}</strong>{item.parent_name && <small>↳ {item.parent_name}</small>}</div>
                </div>
            ),
        },
        { id: 'media_count', label: 'Media', width: 105, minWidth: 82, align: 'right', sortKey: 'media_count', render: item => Number(item.media_count) || 0 },
        { id: 'aliases', label: 'Aliases', width: 240, minWidth: 130, render: item => (item.aliases?.length ? item.aliases.join(', ') : '—') },
        { id: 'favorite', label: 'Fav', width: 74, minWidth: 62, align: 'center', sortKey: 'favorite', render: item => item.favorite ? '★' : '—' },
        { id: 'state', label: 'State', width: 100, minWidth: 82, sortKey: 'state', render: item => <span className={`metadata-catalog-state ${item.is_active ? 'is-active' : ''}`}>{item.is_active ? 'Active' : 'Hidden'}</span> },
        {
            id: 'actions', label: 'Actions', width: 210, minWidth: 190,
            render: item => (
                <div className="metadata-catalog-actions" onClick={event => event.stopPropagation()}>
                    <button type="button" onClick={() => setEditingItem(item)}>Edit</button>
                    <button type="button" title="Open in new tab" onClick={() => window.open(entityUrl(kind, item.id), '_blank', 'noopener,noreferrer')}>↗</button>
                    <button type="button" onClick={() => openMediaModal(item)}>Media</button>
                    <button type="button" disabled={busy} onClick={() => patchItem(item, { is_active: !item.is_active })}>{item.is_active ? 'Hide' : 'Show'}</button>
                </div>
            ),
        },
    ];

    const albumColumns = [
        standardColumns[0],
        standardColumns[1],
        standardColumns[4],
        standardColumns[5],
    ];
    const columns = kind === 'albums' ? albumColumns : standardColumns;

    if (detailId) {
        if (!selectedItem && loading) {
            return <section className="metadata-catalog metadata-catalog--detail" style={{ '--metadata-accent': meta.accent }}><div className="metadata-catalog__loading">Loading {meta.singular.toLowerCase()}…</div></section>;
        }
        if (!selectedItem) {
            return <section className="metadata-catalog metadata-catalog--detail" style={{ '--metadata-accent': meta.accent }}><div className="metadata-catalog__loading">{meta.singular} not found. <button type="button" onClick={closeDetail}>Back</button></div></section>;
        }
        return (
            <section className="metadata-catalog metadata-catalog--detail" style={{ '--metadata-accent': meta.accent }}>
                <MetadataEntityEditor
                    kind={kind}
                    item={selectedItem}
                    items={items}
                    mediaList={mediaList}
                    mode="page"
                    busy={busy}
                    error={error}
                    onSave={payload => patchItem(selectedItem, payload)}
                    onCancel={closeDetail}
                    onDelete={removeItem}
                    onOpenMedia={item => onOpenEntity?.(kind, item.name)}
                />
            </section>
        );
    }

    return (
        <section className="metadata-catalog" style={{ '--metadata-accent': meta.accent }}>
            <SectionCommandBar
                collapsed={toolbarCollapsed}
                minimized={toolbarCollapsed}
                rounded={sectionToolbarRounded}
                radius={sectionToolbarRadius}
                width="calc(100% - 32px)"
                minWidth="0"
                maxWidth="calc(100% - 32px)"
                className="section-command-bar--flow metadata-command-bar entity-command-bar"
                onToggleCollapse={() => setToolbarCollapsed(value => !value)}
                collapseTitle={toolbarCollapsed ? `Show ${meta.title} Toolbar` : `Hide ${meta.title} Toolbar`}
            >
                <div className={`entity-toolbar ${toolbarCollapsed ? 'hidden' : ''}`}>
                    <div className="entity-toolbar__zone entity-toolbar__zone--scope">
                        <div className="metadata-command-title" title={`${items.length} ${meta.title.toLowerCase()} · ${totalLinks} media links`}>
                            <strong>{meta.title}</strong>
                            <span>{items.length}</span>
                        </div>
                        <button
                            type="button"
                            className="gallery-toolbar-action entity-toolbar__icon-button"
                            onClick={() => { setError(''); setShowCreate(true); }}
                            title={`Add ${meta.singular}`}
                            aria-label={`Add ${meta.singular}`}
                        >
                            <PlusIcon />
                        </button>
                    </div>

                    <div className="entity-toolbar__zone entity-toolbar__zone--work">
                        <button
                            type="button"
                            className={`gallery-toolbar-action entity-toolbar__icon-button ${searchOpen || query ? 'is-active' : ''}`}
                            onClick={() => setSearchOpen(value => !value)}
                            title={`Search ${meta.title}`}
                            aria-label={`Search ${meta.title}`}
                            aria-pressed={searchOpen}
                        >
                            <SearchIcon />
                        </button>
                        {searchOpen && (
                            <div className="entity-toolbar__search metadata-command-search">
                                <input
                                    autoFocus
                                    value={query}
                                    onChange={event => setQuery(event.target.value)}
                                    placeholder={`Search ${meta.title.toLowerCase()}…`}
                                />
                                {query && (
                                    <button type="button" onClick={() => setQuery('')} title="Clear search" aria-label="Clear search">
                                        <CloseIcon className="w-3.5 h-3.5" />
                                    </button>
                                )}
                            </div>
                        )}
                        <div className="entity-toolbar__work-actions">
                            <button
                                type="button"
                                className="gallery-toolbar-action entity-toolbar__icon-button"
                                onClick={load}
                                disabled={loading}
                                title="Refresh"
                                aria-label={`Refresh ${meta.title}`}
                            >
                                <RefreshIcon />
                            </button>
                        </div>
                    </div>

                    <div className="entity-toolbar__zone entity-toolbar__zone--view">
                        <button
                            type="button"
                            className={`entity-toolbar__trigger ${viewToolsExpanded ? 'is-active' : ''}`}
                            onClick={() => setViewToolsExpanded(value => !value)}
                            title={`${viewMode === 'grid' ? 'Grid' : 'List'} · View tools`}
                            aria-label={`${viewMode === 'grid' ? 'Grid' : 'List'} · View tools`}
                            aria-expanded={viewToolsExpanded}
                        >
                            {viewMode === 'grid' ? <GridIcon /> : <ListIcon />}
                            <ChevronIcon className="entity-toolbar__chevron entity-toolbar__chevron--left" />
                        </button>
                        {viewToolsExpanded && (
                            <div className="entity-toolbar__expander entity-toolbar__expander--view">
                                {viewMode !== 'grid' && (
                                    <button type="button" className="gallery-toolbar-action entity-toolbar__icon-button" onClick={() => setViewMode('grid')} title="Grid view" aria-label="Grid view">
                                        <GridIcon />
                                    </button>
                                )}
                                {viewMode !== 'list' && (
                                    <button type="button" className="gallery-toolbar-action entity-toolbar__icon-button" onClick={() => setViewMode('list')} title="List view" aria-label="List view">
                                        <ListIcon />
                                    </button>
                                )}
                            </div>
                        )}
                    </div>
                </div>
            </SectionCommandBar>

            {error && !showCreate && <div className="metadata-catalog__error" role="alert">{error}</div>}

            <div className={`metadata-catalog__content is-${viewMode}`}>
                {viewMode === 'list' ? (
                    <EntityListView
                        items={visibleItems}
                        columns={columns}
                        storageKey={`metadata-${kind}`}
                        rowHeight={58}
                        sortBy={sortBy}
                        sortOrder={sortOrder}
                        onSort={(field, order) => { setSortBy(field); setSortOrder(order); }}
                        onRowClick={(event, item) => openMediaModal(item, event)}
                        onRowAuxClick={(event, item) => openDetail(item, event)}
                        onRowContextMenu={(event, item) => openContextMenu(event, item)}
                        emptyMessage={loading ? `Loading ${meta.title.toLowerCase()}…` : `No ${meta.title.toLowerCase()} yet`}
                    />
                ) : visibleItems.length ? (
                    <div className="metadata-catalog-grid">
                        {visibleItems.map(item => {
                            const imageId = kind === 'tags' ? item.avatar_id : kind === 'studios' ? item.image_id : null;
                            return (
                                <article key={item.id} className="metadata-catalog-card" tabIndex="0" onClick={event => openMediaModal(item, event)} onAuxClick={event => openDetail(item, event)} onContextMenu={event => openContextMenu(event, item)}>
                                    <div className="metadata-catalog-card__visual">
                                        {imageId ? <img src={`${API_BASE}/api/thumbnail/${imageId}`} alt="" loading="lazy" /> : <span>{String(item.name || '?').slice(0, 2).toUpperCase()}</span>}
                                        {item.favorite && <b className="metadata-catalog-card__favorite">★</b>}
                                    </div>
                                    <div className="metadata-catalog-card__body">
                                        <div className="metadata-catalog-card__title"><strong>{item.name}</strong><span className={item.is_active ? 'is-active' : ''}>{item.is_active ? 'Active' : 'Hidden'}</span></div>
                                        {item.parent_name && <small>Parent: {item.parent_name}</small>}
                                        <p>{kind === 'albums' ? `${Number(item.media_count) || 0} linked media in this album.` : (item.description || 'No description yet.')}</p>
                                        {kind !== 'albums' && item.aliases?.length > 0 && <div className="metadata-catalog-card__aliases">{item.aliases.slice(0, 4).map(alias => <span key={alias}>{alias}</span>)}</div>}
                                        <div className="metadata-catalog-card__footer">
                                            <span>{Number(item.media_count) || 0} media</span>
                                            <div><button type="button" title="Open details in new tab" onClick={event => { event.stopPropagation(); window.open(entityUrl(kind, item.id), '_blank', 'noopener,noreferrer'); }}>↗</button><button type="button" onClick={event => { event.stopPropagation(); openMediaModal(item); }}>View media</button></div>
                                        </div>
                                    </div>
                                </article>
                            );
                        })}
                    </div>
                ) : (
                    <div className="metadata-catalog__empty">{loading ? `Loading ${meta.title.toLowerCase()}…` : `No ${meta.title.toLowerCase()} yet`}</div>
                )}
            </div>

            {showCreate && (
                <MetadataEntityEditor
                    kind={kind}
                    items={items}
                    mediaList={mediaList}
                    busy={busy}
                    error={error}
                    onSave={createItem}
                    onCancel={() => { if (!busy) { setShowCreate(false); setError(''); } }}
                />
            )}

            {editingItem && (
                <MetadataEntityEditor
                    kind={kind}
                    item={items.find(item => Number(item.id) === Number(editingItem.id)) || editingItem}
                    items={items}
                    mediaList={mediaList}
                    busy={busy}
                    error={error}
                    onSave={async payload => {
                        const saved = await patchItem(editingItem, payload);
                        if (saved) setEditingItem(null);
                    }}
                    onCancel={() => { if (!busy) { setEditingItem(null); setError(''); } }}
                    onDelete={async item => {
                        const deleted = await removeItem(item);
                        if (deleted) setEditingItem(null);
                    }}
                    onOpenMedia={item => {
                        setEditingItem(null);
                        setMediaModalItem(item);
                    }}
                />
            )}

            <AnimatePresence>
                {mediaModalItem && (() => {
                    const scopedMedia = mediaForEntity(kind, mediaModalItem, mediaList);
                    return (
                        <motion.div
                            key={`metadata-media-${mediaModalItem.id}`}
                            className="metadata-media-modal"
                            initial={enableAnimations ? { opacity: 0 } : false}
                            animate={{ opacity: 1 }}
                            exit={enableAnimations ? { opacity: 0 } : undefined}
                            transition={{ duration: enableAnimations ? 0.16 : 0 }}
                            onMouseDown={event => event.target === event.currentTarget && setMediaModalItem(null)}
                        >
                            <motion.section
                                className="metadata-media-modal__dialog"
                                initial={enableAnimations ? { opacity: 0, y: 14, scale: 0.985 } : false}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={enableAnimations ? { opacity: 0, y: 8, scale: 0.99 } : undefined}
                                transition={{ duration: enableAnimations ? 0.18 : 0 }}
                            >
                                <header className="metadata-media-modal__header">
                                    <div>
                                        <span>{meta.singular} media</span>
                                        <h2>{mediaModalItem.name}</h2>
                                        <small>{scopedMedia.length} linked media</small>
                                    </div>
                                    <div>
                                        <button type="button" onClick={() => { setMediaModalItem(null); onOpenEntity?.(kind, mediaModalItem.name); }}>Open in Gallery</button>
                                        <button type="button" onClick={() => setMediaModalItem(null)} aria-label="Close media modal">×</button>
                                    </div>
                                </header>
                                <div className="metadata-media-modal__body">
                                    {scopedMedia.length ? (
                                        <div className="metadata-media-modal__grid">
                                            {scopedMedia.map(media => {
                                                const preview = getMediaPreviewSources(media, API_BASE);
                                                return (
                                                    <button
                                                        type="button"
                                                        key={media.id}
                                                        className="metadata-media-modal__item"
                                                        onClick={() => {
                                                            setMediaModalItem(null);
                                                            onSelectMedia?.(media, scopedMedia);
                                                        }}
                                                        title={media.file_name || media.name || ''}
                                                    >
                                                        <img
                                                            src={preview.primary || buildMediaPlaceholder(media)}
                                                            data-fallback-src={preview.fallback || undefined}
                                                            onError={event => handleMediaPreviewError(event, media, buildMediaPlaceholder)}
                                                            alt=""
                                                            loading="lazy"
                                                        />
                                                        <span>{media.file_name || media.name || `Media ${media.id}`}</span>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    ) : (
                                        <div className="metadata-media-modal__empty">No media linked to this {meta.singular.toLowerCase()} yet.</div>
                                    )}
                                </div>
                            </motion.section>
                        </motion.div>
                    );
                })()}
            </AnimatePresence>

            <AnimatePresence>
                {contextMenu && (
                    <motion.div
                        key={`metadata-context-${contextMenu.item.id}`}
                        className="metadata-catalog-context-menu"
                        style={{ left: contextMenu.x, top: contextMenu.y }}
                        initial={enableAnimations ? { opacity: 0, scale: 0.96, y: -4 } : false}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={enableAnimations ? { opacity: 0, scale: 0.98 } : undefined}
                        transition={{ duration: enableAnimations ? 0.12 : 0 }}
                        onPointerDown={event => event.stopPropagation()}
                        onContextMenu={event => event.preventDefault()}
                    >
                        <button type="button" onClick={() => { openMediaModal(contextMenu.item); setContextMenu(null); }}>View media <span>{Number(contextMenu.item.media_count) || 0}</span></button>
                        <button type="button" onClick={() => { onOpenEntity?.(kind, contextMenu.item.name); setContextMenu(null); }}>Open in Gallery <span>↗</span></button>
                        <span className="metadata-catalog-context-menu__divider" />
                        <button type="button" onClick={() => { setEditingItem(contextMenu.item); setContextMenu(null); }}>Edit <span>✎</span></button>
                        <button type="button" disabled={busy} onClick={async () => { const item = contextMenu.item; setContextMenu(null); await duplicateItem(item); }}>Duplicate <span>＋</span></button>
                        <button type="button" disabled={busy} onClick={async () => { const item = contextMenu.item; setContextMenu(null); await patchItem(item, { is_active: !item.is_active }); }}>{contextMenu.item.is_active ? 'Hide' : 'Show'} <span>{contextMenu.item.is_active ? '◌' : '●'}</span></button>
                        <span className="metadata-catalog-context-menu__divider" />
                        <button type="button" className="is-danger" disabled={busy} onClick={async () => { const item = contextMenu.item; setContextMenu(null); await removeItem(item); }}>Delete <span>⌫</span></button>
                    </motion.div>
                )}
            </AnimatePresence>
        </section>
    );
}
