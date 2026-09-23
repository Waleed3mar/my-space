export const RELEASE_FEATURES = Object.freeze({
    mods: false,
});

export const APP_SURFACES = [
    { id: 'home', label: 'Home', color: 'var(--section-home)' },
    { id: 'gallery', label: 'Gallery', color: 'var(--section-gallery)' },
    { id: 'mods', label: 'Mod Manager', color: 'var(--section-mods)' },
    { id: 'tools', label: 'Creative Suite', color: 'var(--section-tools)' },
    { id: 'automation', label: 'Automation', color: 'var(--section-automation)' },
    { id: 'characters', label: 'Characters', color: 'var(--section-characters)' },
    { id: 'tags', label: 'Tags', color: 'var(--section-tags)' },
    { id: 'albums', label: 'Albums', color: 'var(--section-albums)' },
    { id: 'studios', label: 'Studios', color: 'var(--section-studios)' },
    { id: 'settings', label: 'Settings', color: 'var(--section-settings)' },
];

// Release visibility lives here so a later release can restore a surface
// without removing its implementation or touching navigation consumers.
export const APP_NAV_ITEMS = APP_SURFACES.filter(surface => RELEASE_FEATURES[surface.id] !== false);

// Keep Creative Suite sub-surfaces in one lightweight registry. The Home editor
// consumes the same list as the actual Creative Suite navigation, so adding a
// future tool only requires registering its surface once.
export const CREATIVE_SUITE_SURFACES = [
    { id: 'video-eater', label: 'Video Eater' },
    { id: 'perchance', label: 'Perchance Tools' },
];

export const HOME_SHORTCUT_ACTIONS = [
    { id: 'add-media', label: 'Add / Scan Media', destination: 'gallery' },
    { id: 'add-character', label: 'Add Character', destination: 'characters' },
    { id: 'add-tag', label: 'Add Tag', destination: 'gallery' },
    { id: 'add-album', label: 'Add Album', destination: 'albums' },
    { id: 'refresh-media', label: 'Refresh Media', destination: 'gallery' },
    { id: 'open-sources', label: 'Open Media Sources', destination: 'settings' },
];
