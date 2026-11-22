import React, { useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';

export function ContextMenu({ menuState, onClose, onAction, characterContextId = null }) {
    const menuRef = useRef(null);
    const returnFocusRef = useRef(null);
    const onCloseRef = useRef(onClose);

    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    // Close on outside click
    useEffect(() => {
        if (!menuState?.asset) return undefined;
        returnFocusRef.current = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;
        const frame = window.requestAnimationFrame(() => {
            menuRef.current?.querySelector('[role="menuitem"]')?.focus();
        });
        const handleClickOutside = (e) => {
            if (menuRef.current && !menuRef.current.contains(e.target)) {
                onCloseRef.current?.();
            }
        };
        // Use capture to ensure it fires before other element click handlers
        document.addEventListener('mousedown', handleClickOutside, true);
        return () => {
            window.cancelAnimationFrame(frame);
            document.removeEventListener('mousedown', handleClickOutside, true);
            const target = returnFocusRef.current;
            if (target?.isConnected) target.focus();
        };
    }, [menuState]);

    if (!menuState || !menuState.asset) return null;

    const { x, y, asset, selectionCount = 1, hasCharacterLinks = false } = menuState;
    const isMultiSelection = selectionCount > 1;

    // Prevent rendering offscreen (assuming max menu size ~200x300)
    const renderX = x + 250 > window.innerWidth ? x - 250 : x;
    const renderY = y + 350 > window.innerHeight ? y - 350 : y;

    return (
        <AnimatePresence>
            <motion.div
                ref={menuRef}
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.95 }}
                className="fixed z-[99999] bg-slate-900 border border-slate-700/60 shadow-2xl rounded-lg py-2 w-64 backdrop-blur-xl"
                style={{ top: renderY, left: renderX }}
                onContextMenu={(e) => e.preventDefault()}
                role="menu"
                aria-label={isMultiSelection ? `${selectionCount} selected media actions` : `${asset.file_name} actions`}
                onKeyDown={(event) => {
                    const items = [...menuRef.current.querySelectorAll('[role="menuitem"]')];
                    if (!items.length) return;
                    if (event.key === 'Escape') {
                        event.preventDefault();
                        onClose();
                        return;
                    }
                    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                    event.preventDefault();
                    const index = Math.max(0, items.indexOf(document.activeElement));
                    const nextIndex = event.key === 'Home' ? 0
                        : event.key === 'End' ? items.length - 1
                        : event.key === 'ArrowDown' ? (index + 1) % items.length
                        : (index - 1 + items.length) % items.length;
                    items[nextIndex]?.focus();
                }}
            >
                {/* Header Context */}
                <div className="px-4 py-2 border-b border-slate-800 mb-1">
                    <p className="text-xs text-slate-400 font-medium truncate" title={asset.file_name}>
                        {isMultiSelection ? `${selectionCount} selected items` : asset.file_name}
                    </p>
                </div>

                {!isMultiSelection && (
                    <>
                        <MenuItem label="View" icon={EyeIcon} onClick={() => onAction('view', asset)} />
                        <MenuItem label="Copy" icon={CopyIcon} onClick={() => onAction('copy', asset)} />
                        <div className="h-px bg-slate-800 my-1 mx-2"></div>
                    </>
                )}

                <MenuItem label={isMultiSelection ? "Tag+ Selected" : "Tag+"} icon={TagIcon} onClick={() => onAction('prompt_tag', asset)} />
                <MenuItem label={isMultiSelection ? "Album+ Selected" : "Album+"} icon={FolderIcon} onClick={() => onAction('prompt_album', asset)} />
                <MenuItem label={isMultiSelection ? "Studio Selected" : "Studio"} icon={BuildingIcon} onClick={() => onAction('prompt_studio', asset)} />
                {isMultiSelection && <MenuItem label="Edit Metadata" icon={PencilIcon} onClick={() => onAction('bulk_metadata', asset)} />}
                <MenuItem label={isMultiSelection ? "Character+ Selected" : "Character+"} icon={UserPlusIcon} onClick={() => onAction('prompt_character', asset)} />
                {hasCharacterLinks && <MenuItem label={isMultiSelection ? "Character- Selected" : "Character-"} icon={UserMinusIcon} onClick={() => onAction('prompt_unlink_character', asset)} />}
                {characterContextId && !isMultiSelection && <MenuItem label="Unlink from this Character" icon={UserMinusIcon} onClick={() => onAction('unlink_character', asset)} />}

                <div className="h-px bg-slate-800 my-1 mx-2"></div>

                <MenuItem label={isMultiSelection ? "Add Selected to Favorites" : (asset.is_favorite ? "Remove from Favorite" : "Add to Favorite")} icon={HeartIcon} onClick={() => onAction('fav', asset)} />
                <MenuItem label={isMultiSelection ? "Hide Selected" : (asset.is_hidden ? "Unhide" : "Hide")} icon={EyeOffIcon} onClick={() => onAction('hide', asset)} />

                {!isMultiSelection && (
                    <>
                        <MenuItem label="Rename" icon={PencilIcon} onClick={() => onAction('rename', asset)} />
                        <MenuItem label="Download" icon={DownloadIcon} onClick={() => onAction('download', asset)} />
                        <div className="h-px bg-slate-800 my-1 mx-2"></div>
                        <MenuItem label="Open Location" icon={FolderOpenIcon} onClick={() => onAction('open_location', asset)} />
                    </>
                )}
            </motion.div>
        </AnimatePresence>
    );
}

function MenuItem({ label, icon: IconComponent, onClick }) {
    return (
        <button 
            onClick={onClick}
            role="menuitem"
            className="w-full text-left px-4 py-2 text-sm text-slate-300 hover:bg-gradient-to-r hover:from-indigo-600 hover:to-indigo-500 hover:text-white flex items-center gap-3 transition-all duration-200"
        >
            <IconComponent className="w-4 h-4 opacity-70" />
            <span className="font-semibold tracking-wide">{label}</span>
        </button>
    );
}

// Icons
const EyeIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>;
const CopyIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z"/></svg>;
const PathIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1"/></svg>;
const FolderOpenIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M5 19a2 2 0 01-2-2V7a2 2 0 012-2h4l2 2h4a2 2 0 012 2v1M5 19h14a2 2 0 002-2v-5a2 2 0 00-2-2H9a2 2 0 00-2 2v5a2 2 0 01-2 2z"/></svg>;
const HeartIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z"/></svg>;
const TagIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"/></svg>;
const FolderIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"/></svg>;
const BuildingIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M3 21h18M5 21V5a2 2 0 012-2h6a2 2 0 012 2v16m4 0V9a2 2 0 00-2-2h-2M8 7h2m-2 4h2m-2 4h2" /></svg>;
const PencilIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z"/></svg>;
const DownloadIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>;
const EyeOffIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21"/></svg>;
const UserPlusIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" /></svg>;
const UserMinusIcon = (props) => <svg {...props} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M16 11h6m-10-4a4 4 0 110 8 4 4 0 010-8zM4 21a8 8 0 0116 0" /></svg>;
