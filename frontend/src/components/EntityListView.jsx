import React, { useMemo, useState } from 'react';
import { Virtuoso } from 'react-virtuoso';
import { useSettings } from '../context/SettingsContext';

const SortIcon = ({ active, ascending }) => {
    if (!active) return <span className="entity-list-sort entity-list-sort--idle">↕</span>;
    return <span className="entity-list-sort entity-list-sort--active">{ascending ? '↑' : '↓'}</span>;
};

const ColumnsIcon = () => (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M9 4v16M15 4v16" />
    </svg>
);

const readSavedLayout = (storageKey) => {
    if (!storageKey) return {};
    try {
        return JSON.parse(localStorage.getItem(`entityList:${storageKey}`) || '{}');
    } catch {
        return {};
    }
};

export default function EntityListView({
    items,
    columns,
    storageKey,
    rowHeight = 64,
    sortBy,
    sortOrder,
    onSort,
    getRowKey = (item) => item.id,
    isRowSelected,
    onRowClick,
    onRowAuxClick,
    onRowMouseDown,
    onRowMouseEnter,
    onRowContextMenu,
    emptyMessage = 'No items to display',
}) {
    const { globalSettings } = useSettings();
    const saved = useMemo(() => readSavedLayout(storageKey), [storageKey]);
    const [columnWidths, setColumnWidths] = useState(() => saved.widths || {});
    const [hiddenColumns, setHiddenColumns] = useState(() => {
        if (Array.isArray(saved.hidden)) return new Set(saved.hidden);
        return new Set(columns.filter(column => column.defaultVisible === false).map(column => column.id));
    });
    const [showColumns, setShowColumns] = useState(false);

    const contentSettings = globalSettings?.entityContainers || {};
    const padded = Boolean(contentSettings.padded);
    const padding = padded ? Math.max(0, Math.min(40, Number(contentSettings.padding ?? 12) || 0)) : 0;
    const radius = padded ? Math.max(0, Math.min(32, Number(globalSettings?.roundedUI?.radius ?? 16) || 0)) : 0;

    const visibleColumns = columns.filter(column => !hiddenColumns.has(column.id));
    const tableMinWidth = visibleColumns.reduce((total, column) => {
        const width = Number(columnWidths[column.id] ?? column.width ?? 140);
        return total + Math.max(column.minWidth || 56, width);
    }, 0) + 42;

    const persistLayout = (nextWidths, nextHidden) => {
        if (!storageKey) return;
        localStorage.setItem(`entityList:${storageKey}`, JSON.stringify({
            widths: nextWidths,
            hidden: Array.from(nextHidden),
        }));
    };

    const resizeColumn = (event, column) => {
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        const startWidth = Number(columnWidths[column.id] ?? column.width ?? 140);
        const minWidth = column.minWidth || 56;
        const maxWidth = column.maxWidth || 720;

        const onMove = (moveEvent) => {
            const nextWidth = Math.max(minWidth, Math.min(maxWidth, startWidth + moveEvent.clientX - startX));
            setColumnWidths(current => ({ ...current, [column.id]: nextWidth }));
        };
        const onUp = (upEvent) => {
            const nextWidth = Math.max(minWidth, Math.min(maxWidth, startWidth + upEvent.clientX - startX));
            setColumnWidths(current => {
                const next = { ...current, [column.id]: nextWidth };
                persistLayout(next, hiddenColumns);
                return next;
            });
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
    };

    const toggleColumn = (columnId) => {
        setHiddenColumns(current => {
            const next = new Set(current);
            if (next.has(columnId)) next.delete(columnId);
            else next.add(columnId);
            if (columns.every(column => next.has(column.id))) next.delete(columnId);
            persistLayout(columnWidths, next);
            return next;
        });
    };

    const handleSort = (column) => {
        if (!column.sortKey || !onSort) return;
        const field = column.sortKey;
        onSort(field, sortBy === field && sortOrder === 'asc' ? 'desc' : 'asc');
    };

    const columnStyle = (column) => {
        const width = Math.max(column.minWidth || 56, Number(columnWidths[column.id] ?? column.width ?? 140));
        return {
            width,
            minWidth: width,
            flex: column.grow ? `1 1 ${width}px` : `0 0 ${width}px`,
            textAlign: column.align || 'left',
        };
    };

    return (
        <div
            className={`entity-list-shell ${padded ? 'entity-list-shell--padded' : 'entity-list-shell--flush'}`}
            style={{ padding }}
        >
            <div className="entity-list-frame" style={{ borderRadius: radius }}>
                <button
                    type="button"
                    className={`entity-list-columns-button ${showColumns ? 'is-active' : ''}`}
                    onClick={() => setShowColumns(value => !value)}
                    title="Choose columns"
                    aria-label="Choose visible columns"
                    aria-expanded={showColumns}
                >
                    <ColumnsIcon />
                </button>

                {showColumns && (
                    <div className="entity-list-columns-menu">
                        <div className="entity-list-columns-menu__title">Columns</div>
                        {columns.map(column => (
                            <label key={column.id}>
                                <input
                                    type="checkbox"
                                    checked={!hiddenColumns.has(column.id)}
                                    onChange={() => toggleColumn(column.id)}
                                />
                                <span>{column.label}</span>
                            </label>
                        ))}
                    </div>
                )}

                <div className="entity-list-scroll">
                    <div className="entity-list-table" style={{ minWidth: `${tableMinWidth}px` }}>
                        <div className="entity-list-header">
                            {visibleColumns.map(column => (
                                <div
                                    key={column.id}
                                    className={`entity-list-cell entity-list-header-cell ${column.sortKey ? 'is-sortable' : ''}`}
                                    style={columnStyle(column)}
                                    onClick={() => handleSort(column)}
                                    role={column.sortKey ? 'button' : undefined}
                                    tabIndex={column.sortKey ? 0 : undefined}
                                    aria-sort={column.sortKey && sortBy === column.sortKey
                                        ? (sortOrder === 'asc' ? 'ascending' : 'descending')
                                        : undefined}
                                    onKeyDown={column.sortKey ? (event) => {
                                        if (event.key === 'Enter' || event.key === ' ') {
                                            event.preventDefault();
                                            handleSort(column);
                                        }
                                    } : undefined}
                                >
                                    <span className="entity-list-header-label">{column.label}</span>
                                    {column.sortKey && <SortIcon active={sortBy === column.sortKey} ascending={sortOrder === 'asc'} />}
                                    <button
                                        type="button"
                                        className="entity-list-resizer"
                                        onPointerDown={(event) => resizeColumn(event, column)}
                                        onClick={event => event.stopPropagation()}
                                        aria-label={`Resize ${column.label} column`}
                                        title={`Resize ${column.label}`}
                                    />
                                </div>
                            ))}
                            <div className="entity-list-header-spacer" aria-hidden="true" />
                        </div>

                        <div className="entity-list-body">
                            {items.length === 0 ? (
                                <div className="entity-list-empty">{emptyMessage}</div>
                            ) : (
                                <Virtuoso
                                    className="h-full w-full"
                                    data={items}
                                    fixedItemHeight={rowHeight}
                                    overscan={256}
                                    computeItemKey={(index, item) => getRowKey(item, index)}
                                    itemContent={(index, item) => (
                                        <div
                                            className={`entity-list-row ${isRowSelected?.(item) ? 'is-selected' : ''}`}
                                            style={{ height: rowHeight }}
                                            onClick={(event) => onRowClick?.(event, item, index)}
                                            onAuxClick={(event) => onRowAuxClick?.(event, item, index)}
                                            onMouseDown={(event) => onRowMouseDown?.(event, item, index)}
                                            onMouseEnter={(event) => onRowMouseEnter?.(event, item, index)}
                                            onContextMenu={(event) => onRowContextMenu?.(event, item, index)}
                                            role={onRowClick ? 'button' : undefined}
                                            tabIndex={onRowClick ? 0 : undefined}
                                            aria-pressed={isRowSelected ? Boolean(isRowSelected(item)) : undefined}
                                            onKeyDown={onRowClick ? (event) => {
                                                if (event.key === 'Enter' || event.key === ' ') {
                                                    event.preventDefault();
                                                    onRowClick(event, item, index);
                                                }
                                            } : undefined}
                                        >
                                            {visibleColumns.map(column => (
                                                <div
                                                    key={column.id}
                                                    className={`entity-list-cell entity-list-row-cell ${column.className || ''}`}
                                                    style={columnStyle(column)}
                                                    title={typeof column.title === 'function' ? column.title(item) : undefined}
                                                >
                                                    {column.render ? column.render(item, index) : item[column.id] ?? '—'}
                                                </div>
                                            ))}
                                            <div className="entity-list-row-spacer" aria-hidden="true" />
                                        </div>
                                    )}
                                />
                            )}
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
