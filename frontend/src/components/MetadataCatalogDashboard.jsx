import { useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE } from '../config';
import EntityListView from './EntityListView.jsx';
import { confirmActivity } from '../lib/activityCenter';

const META = {
    tags: { title: 'Tags', singular: 'Tag', endpoint: 'tags', accent: 'var(--section-tags)' },
    studios: { title: 'Studios', singular: 'Studio', endpoint: 'studios', accent: 'var(--section-studios)' },
};

async function requireJson(response, fallback) {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.detail || fallback || `HTTP ${response.status}`);
    return body;
}

export default function MetadataCatalogDashboard({ kind = 'tags', onOpenEntity }) {
    const meta = META[kind] || META.tags;
    const [items, setItems] = useState([]);
    const [query, setQuery] = useState('');
    const [newName, setNewName] = useState('');
    const [loading, setLoading] = useState(true);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [sortBy, setSortBy] = useState('name');
    const [sortOrder, setSortOrder] = useState('asc');

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/manage/sources/${meta.endpoint}`);
            const data = await requireJson(response, `Failed to load ${meta.title.toLowerCase()}`);
            setItems(Array.isArray(data) ? data : []);
        } catch (loadError) {
            setError(loadError.message || `Failed to load ${meta.title.toLowerCase()}`);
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

    const visibleItems = useMemo(() => {
        const normalizedQuery = query.trim().toLowerCase();
        const filtered = normalizedQuery
            ? items.filter(item => String(item.name || '').toLowerCase().includes(normalizedQuery)
                || (item.aliases || []).some(alias => String(alias).toLowerCase().includes(normalizedQuery)))
            : [...items];
        filtered.sort((left, right) => {
            let result = 0;
            if (sortBy === 'media_count') result = (Number(left.media_count) || 0) - (Number(right.media_count) || 0);
            else if (sortBy === 'state') result = Number(Boolean(left.is_active)) - Number(Boolean(right.is_active));
            else result = String(left.name || '').localeCompare(String(right.name || ''), undefined, { sensitivity: 'base' });
            return sortOrder === 'desc' ? -result : result;
        });
        return filtered;
    }, [items, query, sortBy, sortOrder]);

    const createItem = async () => {
        const name = newName.trim();
        if (!name || busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/manage/sources/${meta.endpoint}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name, aliases: [] }),
            });
            await requireJson(response, `${meta.singular} creation failed`);
            setNewName('');
            await load();
        } catch (createError) {
            setError(createError.message || `${meta.singular} creation failed`);
        } finally {
            setBusy(false);
        }
    };

    const patchItem = async (item, patch) => {
        setBusy(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/manage/sources/${meta.endpoint}/${item.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(patch),
            });
            await requireJson(response, `${meta.singular} update failed`);
            await load();
            window.dispatchEvent(new Event('media-needs-refresh'));
        } catch (updateError) {
            setError(updateError.message || `${meta.singular} update failed`);
        } finally {
            setBusy(false);
        }
    };

    const removeItem = async (item) => {
        if (!(await confirmActivity(`Delete ${meta.singular.toLowerCase()} “${item.name}”?`, { title: 'Delete item?', confirmLabel: 'Yes, delete', tone: 'danger' }))) return;
        setBusy(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/manage/sources/${meta.endpoint}/${item.id}`, { method: 'DELETE' });
            await requireJson(response, `${meta.singular} delete failed`);
            await load();
            window.dispatchEvent(new Event('media-needs-refresh'));
        } catch (deleteError) {
            setError(deleteError.message || `${meta.singular} delete failed`);
        } finally {
            setBusy(false);
        }
    };

    const columns = [
        {
            id: 'name', label: 'Name', width: 320, minWidth: 160, grow: true, sortKey: 'name',
            render: item => <strong className="entity-list-primary-text">{item.name}</strong>,
        },
        {
            id: 'media_count', label: 'Media', width: 110, minWidth: 86, align: 'right', sortKey: 'media_count',
            render: item => Number(item.media_count) || 0,
        },
        {
            id: 'aliases', label: 'Aliases', width: 280, minWidth: 140,
            render: item => (Array.isArray(item.aliases) && item.aliases.length ? item.aliases.join(', ') : '—'),
        },
        {
            id: 'state', label: 'State', width: 110, minWidth: 88, sortKey: 'state',
            render: item => <span className={`metadata-catalog-state ${item.is_active ? 'is-active' : ''}`}>{item.is_active ? 'Active' : 'Hidden'}</span>,
        },
        {
            id: 'actions', label: 'Actions', width: 245, minWidth: 220,
            render: item => (
                <div className="metadata-catalog-actions" onClick={event => event.stopPropagation()}>
                    <button type="button" disabled={busy} onClick={() => {
                        const nextName = window.prompt(`Rename ${meta.singular}`, item.name);
                        if (nextName && nextName.trim() && nextName.trim() !== item.name) patchItem(item, { name: nextName.trim() });
                    }}>Rename</button>
                    <button type="button" disabled={busy} onClick={() => patchItem(item, { is_active: !item.is_active })}>{item.is_active ? 'Hide' : 'Show'}</button>
                    <button type="button" className="is-danger" disabled={busy} onClick={() => removeItem(item)}>Delete</button>
                </div>
            ),
        },
    ];

    return (
        <section className="metadata-catalog" style={{ '--metadata-accent': meta.accent }}>
            <header className="metadata-catalog__header">
                <div>
                    <span>Library metadata</span>
                    <h2>{meta.title}</h2>
                </div>
                <div className="metadata-catalog__summary"><b>{items.length}</b> {meta.title.toLowerCase()} · <b>{items.reduce((sum, item) => sum + (Number(item.media_count) || 0), 0)}</b> links</div>
            </header>
            <div className="metadata-catalog__toolbar">
                <input value={query} onChange={event => setQuery(event.target.value)} placeholder={`Search ${meta.title.toLowerCase()}…`} />
                <div className="metadata-catalog__create">
                    <input value={newName} onChange={event => setNewName(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') createItem(); }} placeholder={`New ${meta.singular.toLowerCase()} name`} />
                    <button type="button" disabled={busy || !newName.trim()} onClick={createItem}>＋ Add {meta.singular}</button>
                </div>
                <button type="button" onClick={load} disabled={loading}>↻</button>
            </div>
            {error && <div className="metadata-catalog__error">{error}</div>}
            <div className="metadata-catalog__list">
                <EntityListView
                    items={visibleItems}
                    columns={columns}
                    storageKey={`metadata-${kind}`}
                    rowHeight={54}
                    sortBy={sortBy}
                    sortOrder={sortOrder}
                    onSort={(field, order) => { setSortBy(field); setSortOrder(order); }}
                    onRowClick={(_event, item) => onOpenEntity?.(kind, item.name)}
                    emptyMessage={loading ? `Loading ${meta.title.toLowerCase()}…` : `No ${meta.title.toLowerCase()} yet`}
                />
            </div>
        </section>
    );
}
