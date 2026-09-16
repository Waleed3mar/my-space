export const getMediaPreviewSources = (asset, apiBase) => {
    if (!asset || asset.source_available === false) {
        return { primary: null, fallback: null };
    }

    const versionQuery = asset.thumbnail_version
        ? `?v=${encodeURIComponent(asset.thumbnail_version)}`
        : '';
    const thumbnail = `${apiBase}/api/thumbnail/${asset.id}${versionQuery}`;

    if (asset.file_type !== 'image') {
        return { primary: thumbnail, fallback: null };
    }

    const browserImage = `${apiBase}/api/media/${asset.id}/image`;
    if (!asset.thumbnail_version) {
        return { primary: browserImage, fallback: null };
    }

    return { primary: thumbnail, fallback: browserImage };
};

export const handleMediaPreviewError = (event, asset, placeholderBuilder) => {
    const image = event.currentTarget;
    const fallback = image.dataset.fallbackSrc;

    if (fallback) {
        delete image.dataset.fallbackSrc;
        image.src = fallback;
        return;
    }

    image.onerror = null;
    image.src = placeholderBuilder(asset);
};
