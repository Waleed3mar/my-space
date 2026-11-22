import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import MediaGrid from './MediaGrid.jsx';
import { API_BASE } from '../config';
import { AddMediaIcon, CloseIcon } from './icons/ToolbarIcons.jsx';
import { notifyActivity } from '../lib/activityCenter';
import { useDialogFocus } from '../hooks/useDialogFocus';

export default function CharacterMediaPicker({
    isOpen,
    character,
    mediaList = [],
    linkedMedia = [],
    onClose,
    onLinked,
}) {
    const dialogRef = useRef(null);
    const [selectedIds, setSelectedIds] = useState([]);
    const [submitting, setSubmitting] = useState(false);

    const linkedIds = useMemo(() => new Set(linkedMedia.map(item => item.id)), [linkedMedia]);
    const newSelectionCount = selectedIds.filter(id => !linkedIds.has(id)).length;

    useEffect(() => {
        if (isOpen) setSelectedIds([]);
    }, [isOpen, character?.id]);

    const requestClose = () => {
        if (!submitting) onClose?.();
    };

    useDialogFocus({
        isOpen: isOpen && Boolean(character),
        containerRef: dialogRef,
        onClose: requestClose,
    });

    const handleAdd = async () => {
        const mediaIds = selectedIds.filter(id => !linkedIds.has(id));
        if (!character?.id || mediaIds.length === 0 || submitting) return;
        try {
            setSubmitting(true);
            const response = await fetch(`${API_BASE}/api/characters/${character.id}/media`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ media_ids: mediaIds }),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.detail || 'Could not link selected media');
            notifyActivity({
                level: 'success',
                source: 'Characters',
                title: 'Media linked',
                message: `${data.added ?? mediaIds.length} item${mediaIds.length === 1 ? '' : 's'} added to ${character.name}.`,
            });
            onLinked?.({ ...data, media_ids: mediaIds });
            onClose?.();
        } catch (error) {
            notifyActivity({
                level: 'error',
                source: 'Characters',
                title: 'Could not add media',
                message: error.message || 'The selected media could not be linked.',
            });
        } finally {
            setSubmitting(false);
        }
    };

    if (!isOpen || !character) return null;

    return (
        <AnimatePresence>
            <div
                className="fixed inset-0 z-[220] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md"
                onMouseDown={(event) => event.target === event.currentTarget && requestClose()}
            >
                <motion.div
                    ref={dialogRef}
                    initial={{ opacity: 0, scale: 0.985, y: 8 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.985, y: 8 }}
                    className="character-media-picker"
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="character-media-picker-title"
                    tabIndex={-1}
                >
                    <header className="character-media-picker__header">
                        <div className="min-w-0">
                            <div className="character-media-picker__eyebrow">ADD MEDIA</div>
                            <h2 id="character-media-picker-title">Choose media for {character.name}</h2>
                            <p>Use the Gallery filters, views, search and display controls. Existing links are safe to select; only new links are added.</p>
                        </div>
                        <button type="button" className="character-surface-icon-button" onClick={requestClose} disabled={submitting} title="Close media picker" aria-label="Close media picker">
                            <CloseIcon />
                        </button>
                    </header>

                    <div className="character-media-picker__body">
                        <MediaGrid
                            mediaList={mediaList}
                            groupedMedia={null}
                            onSelect={() => {}}
                            pickerMode
                            onPickerSelectionChange={setSelectedIds}
                            enableAnimations={false}
                        />
                    </div>

                    <footer className="character-media-picker__footer">
                        <div>
                            <strong>{selectedIds.length}</strong> selected
                            {selectedIds.length !== newSelectionCount && <span> · {newSelectionCount} new</span>}
                        </div>
                        <div className="flex items-center gap-2">
                            <button type="button" className="character-media-picker__cancel" onClick={requestClose} disabled={submitting}>Cancel</button>
                            <button
                                type="button"
                                className="character-media-picker__confirm"
                                onClick={handleAdd}
                                disabled={newSelectionCount === 0 || submitting}
                                title="Add selected media to Character"
                            >
                                <AddMediaIcon className="w-4 h-4" />
                                <span>{submitting ? 'Adding…' : `Add ${newSelectionCount || ''}`.trim()}</span>
                            </button>
                        </div>
                    </footer>
                </motion.div>
            </div>
        </AnimatePresence>
    );
}
