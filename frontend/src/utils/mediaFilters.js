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

// Normalizes the filters once and returns a fast per-item predicate, so large
// lists are not re-normalized (and the keyword re-lowercased) for every item.
export const createMediaFilterPredicate = (filterValue) => {
  const filters = normalizeFilters(filterValue);
  const trimmedKeyword = filters.keyword ? filters.keyword.trim() : '';
  const kw = trimmedKeyword.length >= 3 ? trimmedKeyword.toLowerCase() : '';
  const extClean = filters.ext ? filters.ext.toLowerCase().replace('.', '') : '';

  return (item) => {
    if (filters.type === 'video' && item.file_type !== 'video') return false;
    if (filters.type === 'image' && item.file_type !== 'image') return false;
    if (filters.type === 'animated' && (!item.file_name || !item.file_name.toLowerCase().endsWith('.gif'))) return false;

    if (kw) {
      const tags = getItemTags(item);
      const matchedName = item.file_name && item.file_name.toLowerCase().includes(kw);
      const matchedDomain = item.source_domain && item.source_domain.toLowerCase().includes(kw);
      const matchedTags = tags.some(tag => String(tag).toLowerCase().includes(kw));

      if (!matchedName && !matchedDomain && !matchedTags) return false;
    }

    if (filters.domain && item.source_domain !== filters.domain) return false;

    if (filters.album && String(item.album || item.album_name || '') !== String(filters.album)) return false;
    if (filters.studio && String(item.studio || item.studio_name || '') !== String(filters.studio)) return false;

    if (extClean) {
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
};

export const itemMatchesFilters = (item, filterValue) => createMediaFilterPredicate(filterValue)(item);

export const filtersEqual = (left, right) => (
  JSON.stringify(normalizeFilters(left)) === JSON.stringify(normalizeFilters(right))
);
