import { useState, useEffect } from 'react';

export function DynamicFieldsManager({ customFields, onSave, title = "Custom Fields", inline = false }) {
    // Parse initial fields safely
    const [fields, setFields] = useState(() => {
        try {
            return typeof customFields === 'string' ? JSON.parse(customFields || '{}') : (customFields || {});
        } catch {
            return {};
        }
    });
    
    /* eslint-disable react-hooks/set-state-in-effect -- this editable local draft intentionally follows the selected item's customFields prop */
    useEffect(() => {
        try {
            setFields(typeof customFields === 'string' ? JSON.parse(customFields || '{}') : (customFields || {}));
        } catch {
            setFields({});
        }
    }, [customFields]);
    /* eslint-enable react-hooks/set-state-in-effect */

    const [isEditing, setIsEditing] = useState(false);
    const [newKey, setNewKey] = useState('');
    const [newValue, setNewValue] = useState('');

    const handleAdd = () => {
        if (!newKey.trim()) return;
        const updated = { ...fields, [newKey.trim()]: newValue.trim() };
        setFields(updated);
        setNewKey('');
        setNewValue('');
        onSave(updated);
    };

    const handleDelete = (key) => {
        const updated = { ...fields };
        delete updated[key];
        setFields(updated);
        onSave(updated);
    };

    if (inline) {
        return (
            <div className="flex flex-col gap-2 w-full">
                {/* Horizontal Flow layout */}
                <div className="flex flex-wrap items-center gap-2">
                    {/* Header/Title optional in inline, or just an edit button */}
                    <button 
                        onClick={() => setIsEditing(!isEditing)} 
                        className="text-[10px] bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700/50 px-2 py-1 rounded-md text-slate-300 transition-colors uppercase tracking-widest font-bold shadow-sm"
                    >
                        {isEditing ? 'Done' : 'Edit Specs'}
                    </button>
                    {Object.keys(fields).length === 0 && !isEditing && (
                        <span className="text-xs text-slate-500 italic px-2">No specs</span>
                    )}
                    {Object.entries(fields).map(([key, val]) => (
                        <div key={key} className="flex items-center bg-slate-900/60 backdrop-blur-md rounded-md border border-slate-700/50 shadow-sm overflow-hidden group">
                            <span className="text-[10px] font-black text-slate-400 bg-slate-800/50 px-2 py-1 uppercase tracking-wider">{key}</span>
                            <span className="text-xs text-slate-200 px-3 py-1 font-semibold">{val}</span>
                            {isEditing && (
                                <button onClick={() => handleDelete(key)} className="bg-rose-500/20 text-rose-400 hover:bg-rose-500 hover:text-white transition-colors px-2 py-1 h-full flex items-center">
                                    <svg viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5"><path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" /></svg>
                                </button>
                            )}
                        </div>
                    ))}
                </div>

                {isEditing && (
                    <div className="flex flex-wrap items-center gap-2 mt-1 bg-slate-900/80 backdrop-blur-xl border border-slate-700/60 p-2 rounded-lg shadow-xl w-max max-w-full">
                        <input 
                            type="text" 
                            placeholder="Key..." 
                            value={newKey} 
                            onChange={e => setNewKey(e.target.value)}
                            className="bg-slate-950 border border-slate-700 rounded-md px-2 py-1 text-xs text-white focus:outline-none focus:border-pink-500 w-24"
                        />
                        <input 
                            type="text" 
                            placeholder="Value..." 
                            value={newValue} 
                            onKeyDown={e => e.key === 'Enter' && handleAdd()}
                            onChange={e => setNewValue(e.target.value)}
                            className="flex-1 min-w-[120px] bg-slate-950 border border-slate-700 rounded-md px-2 py-1 text-xs text-white focus:outline-none focus:border-pink-500"
                        />
                        <button onClick={handleAdd} className="bg-gradient-to-r from-pink-600 to-rose-600 hover:from-pink-500 hover:to-rose-500 text-white rounded-md px-3 py-1 font-bold transition-all shadow-md">
                            Add
                        </button>
                    </div>
                )}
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
                    {isEditing ? 'Done Tracking' : 'Edit Fields'}
                </button>
            </div>
            
            <div className="flex-1 overflow-y-auto pr-2 space-y-2 max-h-[300px]">
                {Object.keys(fields).length === 0 ? (
                    <p className="text-xs text-slate-500 italic mt-2">No custom fields defined.</p>
                ) : (
                    Object.entries(fields).map(([key, val]) => (
                        <div key={key} className="flex flex-wrap items-center bg-slate-900/50 rounded-lg p-2 border border-slate-700/50 group">
                            <span className="text-xs font-bold text-indigo-400 min-w-[30%] pr-2">{key}</span>
                            <span className="text-xs text-slate-200 flex-1 break-all">{val}</span>
                            {isEditing && (
                                <button onClick={() => handleDelete(key)} className="text-rose-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 transition-opacity p-1 ml-2">
                                    <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4"><path fillRule="evenodd" d="M9 2a1 1 0 00-.894.553L7.382 4H4a1 1 0 000 2v10a2 2 0 002 2h8a2 2 0 002-2V6a1 1 0 100-2h-3.382l-.724-1.447A1 1 0 0011 2H9zM7 8a1 1 0 012 0v6a1 1 0 11-2 0V8zm5-1a1 1 0 00-1 1v6a1 1 0 102 0V8a1 1 0 00-1-1z" clipRule="evenodd" /></svg>
                                </button>
                            )}
                        </div>
                    ))
                )}
            </div>

            {isEditing && (
                <div className="mt-4 pt-3 border-t border-slate-700 flex gap-2">
                    <input 
                        type="text" 
                        placeholder="Key (e.g. Height)" 
                        value={newKey} 
                        onChange={e => setNewKey(e.target.value)}
                        className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                    <input 
                        type="text" 
                        placeholder="Value" 
                        value={newValue} 
                        onKeyDown={e => e.key === 'Enter' && handleAdd()}
                        onChange={e => setNewValue(e.target.value)}
                        className="flex-[2] bg-slate-900 border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white focus:outline-none focus:border-indigo-500"
                    />
                    <button onClick={handleAdd} className="bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg px-3 py-1.5 font-bold transition-all">
                        <svg viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4"><path fillRule="evenodd" d="M10 3a1 1 0 011 1v5h5a1 1 0 110 2h-5v5a1 1 0 11-2 0v-5H4a1 1 0 110-2h5V4a1 1 0 011-1z" clipRule="evenodd" /></svg>
                    </button>
                </div>
            )}
        </div>
    );
}
