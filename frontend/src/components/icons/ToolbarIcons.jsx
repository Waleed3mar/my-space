import React from 'react';

const iconClass = (className) => className || 'w-5 h-5';

export const SearchIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="8" />
        <line x1="21" y1="21" x2="16.65" y2="16.65" />
    </svg>
);

export const ChevronIcon = ({ className }) => (
    <svg viewBox="0 0 16 16" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="1.8">
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 3.5L10.5 8 6 12.5" />
    </svg>
);

export const MediaAllIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </svg>
);

export const MediaImageIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <circle cx="8.5" cy="9" r="1.5" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M5 17l4-4 3 3 2.5-2.5L19 18" />
    </svg>
);

export const MediaVideoIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="3" y="5" width="14" height="14" rx="2" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 10l4-2v8l-4-2z" />
    </svg>
);

export const MediaGifIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path strokeLinecap="round" d="M7 9.5h3v5H7v-2h1.5M12.5 9.5v5M15.5 14.5v-5H19" />
    </svg>
);

export const SortIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <path strokeLinecap="round" d="M4 6h12M4 12h8M4 18h4" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M17 10l3-3 3 3M20 7v10" />
    </svg>
);

export const GroupIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="7" height="7" rx="1.5" />
        <rect x="14" y="4" width="7" height="7" rx="1.5" />
        <rect x="3" y="15" width="18" height="5" rx="1.5" />
    </svg>
);

export const TagsIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v5l8.5 8.5a2 2 0 002.8 0l6.2-6.2a2 2 0 000-2.8L12 3H7a4 4 0 00-4 4z" />
        <circle cx="7.5" cy="7.5" r="1" />
    </svg>
);

export const CharactersIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <circle cx="9" cy="8" r="3" />
        <path strokeLinecap="round" d="M3.5 19c.6-3.2 2.4-5 5.5-5s4.9 1.8 5.5 5" />
        <circle cx="17" cy="9" r="2.2" />
        <path strokeLinecap="round" d="M15 14.5c3.2-.5 5.1 1 5.5 4.5" />
    </svg>
);

export const FilterIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3" />
    </svg>
);

export const GridIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="3" width="7" height="7" rx="1" />
        <rect x="14" y="14" width="7" height="7" rx="1" />
        <rect x="3" y="14" width="7" height="7" rx="1" />
    </svg>
);

export const MasonryIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="3" y="3" width="7" height="9" rx="1" />
        <rect x="14" y="3" width="7" height="5" rx="1" />
        <rect x="14" y="12" width="7" height="9" rx="1" />
        <rect x="3" y="16" width="7" height="5" rx="1" />
    </svg>
);

export const ListIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <line x1="8" y1="6" x2="21" y2="6" />
        <line x1="8" y1="12" x2="21" y2="12" />
        <line x1="8" y1="18" x2="21" y2="18" />
        <line x1="3" y1="6" x2="3.01" y2="6" />
        <line x1="3" y1="12" x2="3.01" y2="12" />
        <line x1="3" y1="18" x2="3.01" y2="18" />
    </svg>
);

export const PlusIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2.4">
        <line x1="12" y1="5" x2="12" y2="19" />
        <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
);

export const MetadataIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <circle cx="11" cy="11" r="6.5" />
        <path strokeLinecap="round" d="M16 16l4 4" />
        <path strokeLinecap="round" d="M8 8.5h6M8 11.5h4" />
    </svg>
);

export const CollectionIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="4" y="5" width="16" height="14" rx="2" />
        <path d="M8 5V3h8v2" />
        <path d="M8 10h8M8 14h5" />
    </svg>
);

export const DisplaySettingsIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <path strokeLinecap="round" d="M4 6h10M4 12h16M4 18h7" />
        <path strokeLinecap="round" d="M18 4v4M9 10v4M15 16v4" />
    </svg>
);

export const CardStyleIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="4" y="4" width="16" height="16" rx="4" />
        <path strokeLinecap="round" d="M8 9h8M8 13h5" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.5 16.5l1.5-1.5 1.5 1.5-1.5 1.5-1.5-1.5z" />
    </svg>
);

export const FullProfileIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="4" y="4" width="16" height="16" rx="2" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M13 8h3v3M16 8l-5 5" />
        <path strokeLinecap="round" d="M8 16h8" />
    </svg>
);

export const ExpandIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 3H3v5M3 3l6 6M16 3h5v5m0-5-6 6M8 21H3v-5m0 5 6-6M16 21h5v-5m0 5-6-6" />
    </svg>
);

export const CollapseIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <path strokeLinecap="round" strokeLinejoin="round" d="M9 9H4V4m0 5 5-5M15 9h5V4m0 5-5-5M9 15H4v5m0-5 5 5M15 15h5v5m0-5-5 5" />
    </svg>
);

export const EditIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <path strokeLinecap="round" strokeLinejoin="round" d="M15.2 5.2l3.6 3.6M4 20l4.2-1 10.6-10.6a2.5 2.5 0 10-3.5-3.5L4.7 15.5 4 20z" />
    </svg>
);

export const AddMediaIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="3" y="5" width="14" height="14" rx="2" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 15l3-3 2.5 2.5L14 12l3 3" />
        <path strokeLinecap="round" d="M20 8v6M17 11h6" />
    </svg>
);

export const VisualDetailIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <path strokeLinecap="round" strokeLinejoin="round" d="M8 3H4a1 1 0 00-1 1v4M16 3h4a1 1 0 011 1v4M8 21H4a1 1 0 01-1-1v-4M16 21h4a1 1 0 001-1v-4" />
        <rect x="7" y="7" width="10" height="10" rx="2" />
        <path strokeLinecap="round" d="M9.5 14l2-2 1.5 1.5 1.5-2 1.5 2" />
    </svg>
);

export const CloseIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2.2">
        <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
    </svg>
);

export const ShowcaseIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="18" height="16" rx="2" />
        <path d="M8 8h8M7 16l3-3 2 2 3-4 2 3" />
    </svg>
);

export const PortraitIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="7" y="3" width="10" height="18" rx="2" />
        <circle cx="12" cy="9" r="2.2" />
        <path d="M9 16c.8-2 2-3 3-3s2.2 1 3 3" />
    </svg>
);

export const CompactIcon = ({ className }) => (
    <svg viewBox="0 0 24 24" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="8" height="7" rx="1" />
        <rect x="13" y="4" width="8" height="7" rx="1" />
        <rect x="3" y="13" width="8" height="7" rx="1" />
        <rect x="13" y="13" width="8" height="7" rx="1" />
        <path d="M5 8h4M15 8h4M5 17h4M15 17h4" />
    </svg>
);

export const WindowMinimizeIcon = ({ className }) => (
    <svg viewBox="0 0 16 16" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="1.25">
        <path d="M3 8.5h10" />
    </svg>
);

export const WindowMaximizeIcon = ({ className }) => (
    <svg viewBox="0 0 16 16" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="1.25">
        <rect x="3.25" y="3.25" width="9.5" height="9.5" rx="0.5" />
    </svg>
);

export const WindowRestoreIcon = ({ className }) => (
    <svg viewBox="0 0 16 16" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="1.15">
        <rect x="5.25" y="3.25" width="7.5" height="7.5" rx="0.5" />
        <path d="M3.25 5.25v7.5h7.5" />
    </svg>
);

export const WindowCloseIcon = ({ className }) => (
    <svg viewBox="0 0 16 16" fill="none" className={iconClass(className)} stroke="currentColor" strokeWidth="1.35">
        <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
    </svg>
);

export const NavSurfaceIcon = ({ surfaceId, className }) => {
    const svgProps = {
        viewBox: '0 0 24 24',
        fill: 'none',
        className: iconClass(className),
        stroke: 'currentColor',
        strokeWidth: '1.9',
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        focusable: 'false',
    };

    switch (surfaceId) {
        case 'home':
            return (
                <svg {...svgProps}>
                    <path d="M3 10.5L12 3l9 7.5" />
                    <path d="M5 9.5V20a1 1 0 001 1h4.5v-5.5h3V21H18a1 1 0 001-1V9.5" />
                </svg>
            );
        case 'gallery':
            return (
                <svg {...svgProps}>
                    <rect x="3" y="4" width="18" height="16" rx="2" />
                    <circle cx="8.5" cy="9" r="1.5" />
                    <path d="M5 17l4-4 3 3 2.5-2.5L19 18" />
                </svg>
            );
        case 'mods':
            return (
                <svg {...svgProps}>
                    <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
                    <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
                </svg>
            );
        case 'tools':
            return (
                <svg {...svgProps}>
                    <path d="M14.5 4.5l5 5L8 21H3v-5L14.5 4.5z" />
                    <path d="M12.5 6.5l5 5" />
                    <path d="M5 3v3M3.5 4.5h3M19 15v3M17.5 16.5h3" />
                </svg>
            );
        case 'automation':
            return (
                <svg {...svgProps}>
                    <polygon points="13 2 4 14 11 14 10 22 20 10 13 10 13 2" />
                </svg>
            );
        case 'characters':
            return (
                <svg {...svgProps}>
                    <circle cx="9" cy="8" r="3" />
                    <path d="M3.5 19c.6-3.2 2.4-5 5.5-5s4.9 1.8 5.5 5" />
                    <circle cx="17" cy="9" r="2.2" />
                    <path d="M15 14.5c3.2-.5 5.1 1 5.5 4.5" />
                </svg>
            );
        case 'tags':
            return (
                <svg {...svgProps}>
                    <path d="M3 7v5l8.5 8.5a2 2 0 002.8 0l6.2-6.2a2 2 0 000-2.8L12 3H7a4 4 0 00-4 4z" />
                    <circle cx="7.5" cy="7.5" r="1" />
                </svg>
            );
        case 'albums':
            return (
                <svg {...svgProps}>
                    <path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
                    <path d="M8 13h8" />
                </svg>
            );
        case 'studios':
            return (
                <svg {...svgProps}>
                    <rect x="3" y="6" width="18" height="14" rx="2" />
                    <path d="M3 10h18" />
                    <path d="M7.5 6l2 4M13.5 6l2 4" />
                </svg>
            );
        case 'settings':
            return (
                <svg {...svgProps}>
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 01-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 01-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 01-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 010-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 012.83-2.83l.06.06a1.65 1.65 0 001.82.33h.09a1.65 1.65 0 001-1.51V3a2 2 0 014 0v.09a1.65 1.65 0 001 1.51 1.65 1.65 0 001.82-.33l.06-.06a2 2 0 012.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82v.09a1.65 1.65 0 001.51 1H21a2 2 0 010 4h-.09a1.65 1.65 0 00-1.51 1z" />
                </svg>
            );
        default:
            return (
                <svg {...svgProps}>
                    <rect x="3" y="3" width="7" height="7" rx="1.5" />
                    <rect x="14" y="3" width="7" height="7" rx="1.5" />
                    <rect x="3" y="14" width="7" height="7" rx="1.5" />
                    <rect x="14" y="14" width="7" height="7" rx="1.5" />
                </svg>
            );
    }
};

