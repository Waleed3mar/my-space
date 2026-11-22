import { useRef } from 'react';
import { API_BASE } from '../config';
import { CloseIcon } from './icons/ToolbarIcons.jsx';
import { useDialogFocus } from '../hooks/useDialogFocus';

export default function VisualDetailViewer({ detail, onClose, onOpenSource }) {
    const dialogRef = useRef(null);
    useDialogFocus({
        isOpen: Boolean(detail),
        containerRef: dialogRef,
        onClose,
    });

    if (!detail) return null;

    const version = detail.updated_at || detail.created_at || detail.id;
    const imageUrl = `${API_BASE}/api/characters/${detail.character_id}/visual-details/${detail.id}/image?v=${encodeURIComponent(version)}`;

    return (
        <div className="fixed inset-0 z-[180] flex items-center justify-center bg-black/90 p-4" onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose?.();
        }}>
            <div
                ref={dialogRef}
                className="relative flex max-h-[92vh] max-w-[92vw] flex-col overflow-hidden rounded-[var(--ui-radius-xl)] border border-[var(--ui-stroke)] bg-[var(--ui-surface-drawer)] shadow-2xl"
                role="dialog"
                aria-modal="true"
                aria-labelledby="visual-detail-viewer-title"
                tabIndex={-1}
            >
                <div className="flex items-center justify-between gap-4 border-b border-[var(--ui-hairline)] px-4 py-3">
                    <div className="min-w-0">
                        <div id="visual-detail-viewer-title" className="truncate text-sm font-black text-[var(--ui-text)]">{detail.label || 'Visual detail'}</div>
                        <div className="truncate text-[10px] uppercase tracking-wider text-[var(--ui-text-muted)]">{detail.group_name || 'General'} · {detail.file_name || 'Source image'}</div>
                    </div>
                    <div className="flex items-center gap-2">
                        {onOpenSource && (
                            <button type="button" onClick={() => onOpenSource(detail)} className="gallery-toolbar-action px-3 py-1.5 text-xs font-bold" title="Open source media">
                                Source
                            </button>
                        )}
                        <button type="button" onClick={onClose} className="character-surface-icon-button character-surface-icon-button--danger" title="Close visual detail" aria-label="Close visual detail">
                            <CloseIcon />
                        </button>
                    </div>
                </div>
                <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto bg-black p-3">
                    <img src={imageUrl} alt={detail.label || detail.file_name || 'Visual detail'} className="max-h-[80vh] max-w-[86vw] object-contain" draggable="false" />
                </div>
                {detail.note ? <div className="border-t border-[var(--ui-hairline)] px-4 py-3 text-xs text-[var(--ui-text-secondary)]">{detail.note}</div> : null}
            </div>
        </div>
    );
}
