export const CUSTOM_FIELD_TYPES = ['text', 'number', 'boolean', 'date', 'url'];

export function parseCustomFields(value) {
    if (!value) return {};
    if (typeof value === 'object' && !Array.isArray(value)) return value;
    try {
        const parsed = JSON.parse(value);
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

export function getCustomFieldType(entry) {
    if (
        entry
        && typeof entry === 'object'
        && !Array.isArray(entry)
        && typeof entry.type === 'string'
        && Object.prototype.hasOwnProperty.call(entry, 'value')
    ) {
        return CUSTOM_FIELD_TYPES.includes(entry.type) ? entry.type : 'text';
    }
    return 'text';
}

export function getCustomFieldValue(entry) {
    if (
        entry
        && typeof entry === 'object'
        && !Array.isArray(entry)
        && Object.prototype.hasOwnProperty.call(entry, 'value')
    ) {
        return entry.value;
    }
    return entry;
}

export function formatCustomFieldValue(entry) {
    const type = getCustomFieldType(entry);
    const value = getCustomFieldValue(entry);
    if (value == null || value === '') return '—';
    if (type === 'boolean') return value ? 'Yes' : 'No';
    return String(value);
}

export function createTypedCustomField(type, rawValue) {
    const fieldType = CUSTOM_FIELD_TYPES.includes(type) ? type : 'text';
    let value = rawValue;

    if (fieldType === 'number') {
        if (rawValue === '' || rawValue == null) value = null;
        else {
            const numeric = Number(rawValue);
            value = Number.isFinite(numeric) ? numeric : rawValue;
        }
    } else if (fieldType === 'boolean') {
        value = rawValue === true || String(rawValue).toLowerCase() === 'true';
    } else {
        value = rawValue == null ? '' : String(rawValue);
    }

    return { type: fieldType, value };
}
