import { useEffect, useState } from 'react';
import {
    CUSTOM_FIELD_TYPES,
    createTypedCustomField,
    formatCustomFieldValue,
    getCustomFieldType,
    parseCustomFields,
} from '../utils/customFields';

function TypedValueInput({ type, value, onChange, className = '' }) {
    if (type === 'boolean') {
        return (
            <select value={String(value)} onChange={event => onChange(event.target.value)} className={className}>
                <option value="true">Yes</option>
                <option value="false">No</option>
            </select>
        );
    }

    const inputType = type === 'number' ? 'number' : type === 'date' ? 'date' : type === 'url' ? 'url' : 'text';
    return (
        <input
            type={inputType}
            value={value}
            onChange={event => onChange(event.target.value)}
            className={className}
            placeholder={type === 'url' ? 'https://...' : 'Value...'}
        />
    );
}

export function DynamicFieldsManager({ customFields, onSave, title = 'Custom Fields', inline = false }) {
    const [fields, setFields] = useState(() => parseCustomFields(customFields));
    const [isEditing, setIsEditing] = useState(false);
    const [newKey, setNewKey] = useState('');
    const [newType, setNewType] = useState('text');
    const [newValue, setNewValue] = useState('');
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState('');

    useEffect(() => {
        setFields(parseCustomFields(customFields));
    }, [customFields]);

    useEffect(() => {
        setNewValue(newType === 'boolean' ? 'true' : '');
    }, [newType]);

    const persistFields = async (updated, previous) => {
        setFields(updated);
        setSaving(true);
        setSaveError('');
        try {
            await onSave(updated);
            return true;
        } catch (error) {
            setFields(previous);
            setSaveError(error.message || 'Failed to save fields');
            return false;
        } finally {
            setSaving(false);
        }
    };

    const handleAdd = async () => {
        const key = newKey.trim();
        if (!key || saving) return;
        const previous = fields;
        const updated = { ...fields, [key]: createTypedCustomField(newType, newValue) };
        if (await persistFields(updated, previous)) {
            setNewKey('');
            setNewType('text');
            setNewValue('');
        }
    };

    const handleDelete = async (key) => {
        if (saving) return;
        const previous = fields;
        const updated = { ...fields };
        delete updated[key];
        await persistFields(updated, previous);
    };

    const renderField = (key, entry, compact = false) => (
        <div
            key={key}
            className={compact
                ? 'flex items-center bg-slate-900/60 backdrop-blur-md rounded-md border border-slate-700/50 shadow-sm overflow-hidden group'
                : 'flex flex-wrap items-center bg-slate-900/50 rounded-lg p-2 border border-slate-700/50 group'}
        >
            <span className={compact
                ? 'text-[10px] font-black text-slate-400 bg-slate-800/50 px-2 py-1 uppercase tracking-wider'
                : 'text-xs font-bold text-indigo-400 min-w-[30%] pr-2'}>
                {key}
            </span>
            <span className={compact
                ? 'text-xs text-slate-200 px-3 py-1 font-semibold'
                : 'text-xs text-slate-200 flex-1 break-all'}>
                {formatCustomFieldValue(entry)}
            </span>
            <span className={compact
                ? 'text-[9px] uppercase tracking-wider text-slate-500 pr-2'
                : 'text-[9px] uppercase tracking-wider text-slate-500 mr-2'}>
                {getCustomFieldType(entry)}
            </span>
            {isEditing && (
                <button
                    disabled={saving}
                    onClick={() => handleDelete(key)}
                    className={compact
                        ? 'bg-rose-500/20 text-rose-400 hover:bg-rose-500 hover:text-white transition-colors px-2 py-1 h-full flex items-center disabled:opacity-40 disabled:cursor-wait'
                        : 'text-rose-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity p-1 ml-2 disabled:opacity-40 disabled:cursor-wait'}
                    title={`Delete ${key}`}
                >
                    <svg viewBox="0 0 20 20" fill="currentColor" className={compact ? 'w-3.5 h-3.5' : 'w-4 h-4'}>
                        <path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" />
                    </svg>
                </button>
            )}
        </div>
    );

    const editor = (
        <div className={inline
            ? 'flex flex-wrap items-center gap-2 mt-1 bg-slate-900/80 backdrop-blur-xl border border-slate-700/60 p-2 rounded-lg shadow-xl w-max max-w-full'
            : 'mt-4 pt-3 border-t border-slate-700 flex flex-wrap gap-2'}>
            <input
                type="text"
                placeholder="Field name..."
                value={newKey}
                onChange={event => setNewKey(event.target.value)}
                className="min-w-[110px] flex-1 bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
            <select
                value={newType}
                onChange={event => setNewType(event.target.value)}
                className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
                title="Field type"
            >
                {CUSTOM_FIELD_TYPES.map(type => <option key={type} value={type}>{type}</option>)}
            </select>
            <TypedValueInput
                type={newType}
                value={newValue}
                onChange={setNewValue}
                className="min-w-[140px] flex-[2] bg-slate-950 border border-slate-700 rounded-md px-2 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
            />
            <button
                disabled={saving || !newKey.trim()}
                onClick={handleAdd}
                className="bg-indigo-600 hover:bg-indigo-500 text-white rounded-md px-3 py-1.5 text-xs font-bold transition-all disabled:opacity-40 disabled:cursor-wait"
                title="Add or replace field"
            >
                {saving ? 'Saving...' : 'Add / replace'}
            </button>
        </div>
    );

    if (inline) {
        return (
            <div className="flex flex-col gap-2 w-full">
                <div className="flex flex-wrap items-center gap-2">
                    <button
                        onClick={() => setIsEditing(!isEditing)}
                        className="text-[10px] bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/50 px-2 py-1 rounded-md text-slate-300 transition-colors uppercase tracking-widest font-bold shadow-sm"
                    >
                        {isEditing ? 'Done' : 'Edit Specs'}
                    </button>
                    {Object.keys(fields).length === 0 && !isEditing && <span className="text-xs text-slate-500 italic px-2">No specs</span>}
                    {Object.entries(fields).map(([key, entry]) => renderField(key, entry, true))}
                </div>
                {isEditing && editor}
                {saveError && <p className="text-xs text-rose-400">{saveError}</p>}
            </div>
        );
    }

    return (
        <div className="bg-slate-800/80 rounded-xl border border-slate-700 p-4 shadow-lg flex flex-col h-full">
            <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-300 uppercase tracking-widest">{title}</h3>
                <button
                    onClick={() => setIsEditing(!isEditing)}
                    className="text-xs bg-slate-700/50 hover:bg-slate-600 px-2 py-1 rounded text-slate-200 transition-colors"
                >
                    {isEditing ? 'Done' : 'Edit Fields'}
                </button>
            </div>

            <div className="flex-1 overflow-y-auto pr-2 space-y-2 max-h-[300px]">
                {Object.keys(fields).length === 0
                    ? <p className="text-xs text-slate-500 italic mt-2">No custom fields defined.</p>
                    : Object.entries(fields).map(([key, entry]) => renderField(key, entry))}
            </div>

            {isEditing && editor}
            {saveError && <p className="text-xs text-rose-400 mt-2">{saveError}</p>}
        </div>
    );
}
