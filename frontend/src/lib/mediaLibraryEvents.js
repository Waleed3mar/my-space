export const MEDIA_REFRESH_EVENT = 'media-needs-refresh';

export const requestMediaRefresh = ({ ids = null, removeMissing = false, catalogs = [] } = {}) => {
    const normalizedIds = Array.isArray(ids)
        ? [...new Set(ids.map(Number).filter(Number.isInteger))]
        : null;
    const normalizedCatalogs = [...new Set(
        (Array.isArray(catalogs) ? catalogs : [])
            .map(value => String(value || '').trim())
            .filter(Boolean)
    )];
    if (!normalizedIds?.length) {
        window.dispatchEvent(new Event(MEDIA_REFRESH_EVENT));
        return;
    }
    window.dispatchEvent(new CustomEvent(MEDIA_REFRESH_EVENT, {
        detail: {
            ids: normalizedIds,
            removeMissing: Boolean(removeMissing),
            catalogs: normalizedCatalogs,
        },
    }));
};
