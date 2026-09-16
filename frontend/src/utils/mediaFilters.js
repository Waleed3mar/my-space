export const DEFAULT_FILTERS = {
  type: 'all',
  keyword: '',
  tags: [],
  characters: [],
  album: '',
  studio: '',
  domain: '',
  ext: '',
  showHidden: false,
};

export const normalizeFilters = (value) => {
  const next = value && typeof value === 'object' ? value : {};
  return {
    ...DEFAULT_FILTERS,
    ...next,
    tags: Array.isArray(next.tags) ? next.tags : [],
    characters: Array.isArray(next.characters) ? next.characters : [],
    showHidden: Boolean(next.showHidden),
  };
};

const getItemTags = (item) => {
  try {
    return Array.isArray(item.tags) ? item.tags : JSON.parse(item.tags || '[]');
  } catch {
    return [];
  }
};

export const itemMatchesFilters = (item, filterValue) => {
  const filters = normalizeFilters(filterValue);

  if (filters.type === 'video' && item.file_type !== 'video') return false;
  if (filters.type === 'image' && item.file_type !== 'image') return false;
  if (filters.type === 'animated' && (!item.file_name || !item.file_name.toLowerCase().endsWith('.gif'))) return false;

  if (filters.keyword && filters.keyword.trim().length >= 3) {
    const kw = filters.keyword.trim().toLowerCase();
    const tags = getItemTags(item);
    const matchedName = item.file_name && item.file_name.toLowerCase().includes(kw);
    const matchedPath = item.file_path && item.file_path.toLowerCase().includes(kw);
    const matchedDomain = item.source_domain && item.source_domain.toLowerCase().includes(kw);
    const matchedTags = tags.some(tag => String(tag).toLowerCase().includes(kw));

    if (!matchedName && !matchedPath && !matchedDomain && !matchedTags) return false;
  }

  if (filters.domain && item.source_domain !== filters.domain) return false;

  if (filters.album && String(item.album || item.album_name || '') !== String(filters.album)) return false;
  if (filters.studio && String(item.studio || item.studio_name || '') !== String(filters.studio)) return false;

  if (filters.ext) {
    const extClean = filters.ext.toLowerCase().replace('.', '');
    const itemExt = (item.file_name || '').split('.').pop().toLowerCase();
    if (itemExt !== extClean) return false;
  }

  const itemTags = getItemTags(item);
  if (filters.tags.length > 0 && !filters.tags.every(tag => itemTags.includes(tag))) return false;

  const itemCharacters = Array.isArray(item.characters) ? item.characters : [];
  if (filters.characters.length > 0 && !filters.characters.every(character => itemCharacters.includes(character))) return false;

  if (filters.showHidden === false && item.is_hidden) return false;

  return true;
};

export const filtersEqual = (left, right) => (
  JSON.stringify(normalizeFilters(left)) === JSON.stringify(normalizeFilters(right))
);
