import React, { useMemo } from 'react';
import { API_BASE } from '../config';
import EntityListView from './EntityListView.jsx';
import { getMediaPreviewSources, handleMediaPreviewError } from '../utils/mediaPreview';

const formatBytes = (bytes) => {
    if (bytes === 0) return '0 Bytes';
    const k = 1024, sizes = ['Bytes', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
};

const formatDate = (dateStr) => {
    if (!dateStr) return 'N/A';
    try {
        return new Date(dateStr).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    } catch {
        return dateStr;
    }
};

const buildMediaPlaceholder = (item) => {
    const ext = (item.file_name?.split('.').pop() || item.file_type || 'MEDIA').toUpperCase();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="90" viewBox="0 0 120 90"><rect width="120" height="90" fill="#0f172a"/><path d="M48 30 L76 45 L48 60 Z" fill="#4f46e5"/><text x="60" y="78" font-family="sans-serif" font-size="9" font-weight="bold" fill="#94a3b8" text-anchor="middle">${ext}</text></svg>`;
    return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
};

export const DataGridView = ({
    items,
    sortBy,
    sortOrder,
    onSort,
    selectedAssetIds,
    onAssetClick,
    onAssetMouseDown,
    onAssetMouseEnter,
    onAssetContextMenu,
}) => {
    const columns = useMemo(() => [
        {
            id: 'thumbnail', label: 'Thumb', width: 72, minWidth: 58, maxWidth: 140,
            render: item => {
                const previewSources = getMediaPreviewSources(item, API_BASE);
                return (
                    <img
                        src={previewSources.primary || buildMediaPlaceholder(item)}
                        data-fallback-src={previewSources.fallback || undefined}
                        className="entity-list-thumbnail"
                        alt=""
                        loading="lazy"
                        decoding="async"
                        onError={(event) => handleMediaPreviewError(event, item, buildMediaPlaceholder)}
                    />
                );
            },
        },
        { id: 'name', label: 'Name', width: 320, minWidth: 150, grow: true, sortKey: 'name', render: item => <strong className="entity-list-primary-text">{item.file_name}</strong> },
        { id: 'dimensions', label: 'Dimensions', width: 130, minWidth: 96, align: 'center', render: item => (item.width && item.height) ? `${item.width}×${item.height}` : (item.resolution || 'N/A') },
        { id: 'size', label: 'Size', width: 105, minWidth: 82, align: 'right', sortKey: 'size', render: item => formatBytes(item.size || 0) },
        {
            id: 'tags', label: 'Tags', width: 200, minWidth: 120, render: item => {
                if (!item.tags) return '—';
                try {
                    const tags = Array.isArray(item.tags) ? item.tags : JSON.parse(item.tags || '[]');
                    return tags.slice(0, 3).join(', ') || '—';
                } catch {
                    return String(item.tags || '—');
                }
            },
        },
        { id: 'path', label: 'Path', width: 260, minWidth: 150, sortKey: 'path', title: item => item.file_path, render: item => item.file_path || '—' },
        { id: 'date', label: 'Date Added', width: 132, minWidth: 105, align: 'right', sortKey: 'date_added', render: item => formatDate(item.created_at) },
        { id: 'type', label: 'Type', width: 96, minWidth: 72, defaultVisible: false, sortKey: 'type', render: item => item.file_type || item.type || '—' },
        { id: 'extension', label: 'Extension', width: 96, minWidth: 72, defaultVisible: false, render: item => item.ext || item.extension || item.file_name?.split('.').pop()?.toUpperCase() || '—' },
        { id: 'duration', label: 'Duration', width: 105, minWidth: 82, defaultVisible: false, align: 'right', render: item => item.duration ?? '—' },
        { id: 'frameRate', label: 'Frame Rate', width: 112, minWidth: 90, defaultVisible: false, align: 'right', render: item => item.frame_rate ?? item.fps ?? '—' },
        { id: 'album', label: 'Album', width: 150, minWidth: 100, defaultVisible: false, render: item => item.album || '—' },
        { id: 'favorite', label: 'Favorite', width: 90, minWidth: 76, defaultVisible: false, align: 'center', render: item => item.favorite ? '★' : '—' },
        { id: 'hidden', label: 'Hidden', width: 82, minWidth: 70, defaultVisible: false, align: 'center', render: item => item.hidden ? 'Yes' : 'No' },
    ], []);

    return (
        <EntityListView
            items={items}
            columns={columns}
            storageKey="media"
            rowHeight={64}
            sortBy={sortBy}
            sortOrder={sortOrder}
            onSort={onSort}
            isRowSelected={item => selectedAssetIds?.has(item.id)}
            onRowAuxClick={(event, item) => onAssetClick?.(event, item)}
            onRowClick={(event, item) => onAssetClick?.(event, item)}
            onRowMouseDown={(event, item) => onAssetMouseDown?.(event, item)}
            onRowMouseEnter={(event, item) => onAssetMouseEnter?.(event, item)}
            onRowContextMenu={(event, item) => onAssetContextMenu?.(event, item)}
        />
    );
};
