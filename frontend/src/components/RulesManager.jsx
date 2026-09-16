
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { API_BASE } from '../config';
import { confirmActivity, notifyActivity } from '../lib/activityCenter';

const RULES_API = `${API_BASE}/api`;

export default function RulesManager({ enableAnimations = true }) {
  const [schema, setSchema] = useState(null);
  const [rules, setRules] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [executingScope, setExecutingScope] = useState(null);

  // Form State
  const [editingId, setEditingId] = useState(null);
  const [ruleName, setRuleName] = useState("");
  const [scope, setScope] = useState("Global");
  const [conditions, setConditions] = useState([]);
  const [actions, setActions] = useState([]);
  const [isCreating, setIsCreating] = useState(false);

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    try {
      const [resSchema, resRules] = await Promise.all([
        fetch(`${RULES_API}/rules/schema`),
        fetch(`${RULES_API}/rules`)
      ]);
      if (!resSchema.ok || !resRules.ok) throw new Error('Failed to load automation data');
      const schemaData = await resSchema.json();
      const rulesData = await resRules.json();
      setSchema(schemaData);
      setRules(rulesData);
    } catch (err) {
      console.error(err);
      notifyActivity({ level: 'error', source: 'Automation', title: 'Automation unavailable', message: err.message || 'Could not load rules.' });
    } finally {
      setIsLoading(false);
    }
  };

  const handleExecuteAll = async (targetScope) => {
      setExecutingScope(targetScope);
      try {
          const res = await fetch(`${RULES_API}/rules/execute_all`, {
              method: 'POST',
              headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({ scope: targetScope })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(data.detail || `Rule execution failed: HTTP ${res.status}`);
          notifyActivity({ level: 'info', source: 'Automation', title: 'Automation queued', message: data.message || `${targetScope} rules added to the task queue.` });
          window.dispatchEvent(new Event('my-space-task-queue-changed'));
      } catch (error) {
          notifyActivity({ level: 'error', source: 'Automation', title: 'Automation failed', message: error.message || 'Could not queue rule execution.' });
      } finally {
          setExecutingScope(null);
      }
  }

  // --- Form Logic ---

  const resetForm = () => {
      setEditingId(null);
      setRuleName("");
      setScope("Global");
      setConditions([]);
      setActions([]);
      setIsCreating(false);
  };

  const startEdit = (rule) => {
      setEditingId(rule.id);
      setRuleName(rule.name);
      setScope(rule.scope);
      setConditions(rule.conditions || []);
      setActions(rule.actions || []);
      setIsCreating(true);
  };

  const handleSave = async () => {
    if (!ruleName.trim()) {
      notifyActivity({ level: 'warning', source: 'Automation', title: 'Rule name required', message: 'Enter a rule name before saving.' });
      return;
    }
    
    const payload = {
      name: ruleName,
      scope,
      conditions,
      actions,
      active: true
    };

    try {
      const url = editingId ? `${RULES_API}/rules/${editingId}` : `${RULES_API}/rules`;
      const method = editingId ? 'PUT' : 'POST';
      
      const res = await fetch(url, {
        method: method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      
      if (res.ok) {
        resetForm();
        fetchData();
        notifyActivity({ level: 'success', source: 'Automation', title: editingId ? 'Rule updated' : 'Rule created', message: ruleName.trim() });
      } else {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || `Failed to save rule: HTTP ${res.status}`);
      }
    } catch (error) {
      notifyActivity({ level: 'error', source: 'Automation', title: 'Rule save failed', message: error.message || 'Could not save rule.' });
    }
  };
  
  const handleDuplicate = async (id) => {
      try {
          const res = await fetch(`${RULES_API}/rules/${id}/duplicate`, { method: 'POST' });
          if (!res.ok) throw new Error(`Duplicate failed: HTTP ${res.status}`);
          await fetchData();
          notifyActivity({ level: 'success', source: 'Automation', title: 'Rule duplicated', message: 'The copy was created inactive.' });
      } catch (error) {
          notifyActivity({ level: 'error', source: 'Automation', title: 'Duplicate failed', message: error.message || 'Could not duplicate rule.' });
      }
  }

  const handleToggle = async (id) => {
      try {
          const res = await fetch(`${RULES_API}/rules/${id}/toggle`, { method: 'PATCH' });
          if (!res.ok) throw new Error(`Toggle failed: HTTP ${res.status}`);
          await fetchData();
      } catch (error) {
          notifyActivity({ level: 'error', source: 'Automation', title: 'Rule toggle failed', message: error.message || 'Could not change rule state.' });
      }
  }

  const handleDelete = async (id) => {
      const confirmed = await confirmActivity('This removes the rule definition. Existing media and files are not changed.', {
          title: 'Delete automation rule?',
          confirmLabel: 'Delete rule',
          tone: 'danger',
      });
      if (!confirmed) return;
      try {
          const res = await fetch(`${RULES_API}/rules/${id}`, { method: 'DELETE' });
          if (!res.ok) throw new Error(`Delete failed: HTTP ${res.status}`);
          await fetchData();
          notifyActivity({ level: 'success', source: 'Automation', title: 'Rule deleted', message: 'Automation rule removed.' });
      } catch (error) {
          notifyActivity({ level: 'error', source: 'Automation', title: 'Rule delete failed', message: error.message || 'Could not delete rule.' });
      }
  };

  // --- Helpers ---
  const conditionFieldsForScope = (targetScope = scope) => (
      (schema?.conditions?.fields || []).filter(field => !field.scopes || field.scopes.includes(targetScope))
  );
  const conditionOperatorsForField = (fieldValue, targetScope = scope) => {
      const field = conditionFieldsForScope(targetScope).find(entry => entry.value === fieldValue);
      const allowed = field?.operators;
      return (schema?.conditions?.operators || []).filter(op => !allowed || allowed.includes(op.value));
  };
  const actionTargetsForCategory = (categoryValue, targetScope = scope) => {
      const category = (schema?.actions?.categories || []).find(entry => entry.value === categoryValue);
      return (category?.targets || []).filter(target => !target.scopes || target.scopes.includes(targetScope));
  };
  const actionCategoriesForScope = (targetScope = scope) => (
      (schema?.actions?.categories || []).filter(category => actionTargetsForCategory(category.value, targetScope).length > 0)
  );
  const normalizeActionForScope = (action, targetScope = scope) => {
      const categories = actionCategoriesForScope(targetScope);
      const category = categories.find(entry => entry.value === action.category) || categories[0];
      if (!category) return null;
      const targets = actionTargetsForCategory(category.value, targetScope);
      const target = targets.find(entry => entry.value === action.target) || targets[0];
      if (!target) return null;
      const operation = target.operations.includes(action.operation) ? action.operation : target.operations[0];
      return { ...action, category: category.value, target: target.value, operation };
  };
  const handleScopeChange = (nextScope) => {
      setScope(nextScope);
      setConditions(current => current.map(condition => {
          const fields = conditionFieldsForScope(nextScope);
          const field = fields.find(entry => entry.value === condition.field) || fields[0];
          if (!field) return null;
          const operators = conditionOperatorsForField(field.value, nextScope);
          const operator = operators.find(entry => entry.value === condition.operator) || operators[0];
          return operator ? { ...condition, field: field.value, operator: operator.value } : null;
      }).filter(Boolean));
      setActions(current => current.map(action => normalizeActionForScope(action, nextScope)).filter(Boolean));
  };

  const addCondition = () => {
      const field = conditionFieldsForScope()[0];
      if (!field) return;
      const operator = conditionOperatorsForField(field.value)[0];
      if (!operator) return;
      setConditions([...conditions, { field: field.value, operator: operator.value, value: "" }]);
  };
  const updateCondition = (i, k, v) => {
      const n = [...conditions];
      n[i] = { ...n[i], [k]: v };
      if (k === 'field') {
          const allowed = conditionOperatorsForField(v);
          if (!allowed.some(op => op.value === n[i].operator)) {
              n[i].operator = allowed[0]?.value || '';
          }
      }
      setConditions(n);
  };
  const removeCondition = (i) => {
       const n = [...conditions]; n.splice(i, 1); setConditions(n);
  };

  const addAction = () => {
      const category = actionCategoriesForScope()[0];
      if (!category) return;
      const target = actionTargetsForCategory(category.value)[0];
      if (!target) return;
      setActions([...actions, {
          category: category.value,
          target: target.value,
          operation: target.operations[0],
          parameter: "",
      }]);
  };
  const updateAction = (i, k, v) => {
      const n = [...actions];
      n[i] = { ...n[i], [k]: v };
      if (k === 'category') {
          const target = actionTargetsForCategory(v)[0];
          if (target) {
              n[i].target = target.value;
              n[i].operation = target.operations[0];
          }
      } else if (k === 'target') {
          const target = actionTargetsForCategory(n[i].category).find(entry => entry.value === v);
          if (target && !target.operations.includes(n[i].operation)) {
              n[i].operation = target.operations[0];
          }
      }
      setActions(n);
  };
  const removeAction = (i) => {
      const n = [...actions]; n.splice(i, 1); setActions(n);
  };


  if (isLoading || !schema) return <div className="section-theme-surface automation-theme-surface p-8">Loading Engine...</div>;

  return (
    <div className="section-theme-surface automation-theme-surface p-6 h-full overflow-y-auto pb-20">
      {/* Header */}
      <div className="flex justify-between items-center mb-8 bg-slate-800/50 p-4 rounded-xl border border-slate-700 backdrop-blur-sm sticky top-0 z-40">
        <div>
            <h1 className="text-2xl font-bold bg-clip-text text-transparent bg-gradient-to-r from-cyan-400 to-blue-500">
            Automation Engine
            </h1>
            <p className="text-xs text-slate-400">Define "Verb-Noun-Operation" Workflows</p>
        </div>
        <div className="flex gap-3">
            <button 
                onClick={() => handleExecuteAll(scope)} 
                disabled={executingScope}
                className="bg-emerald-600/20 hover:bg-emerald-600/40 text-emerald-400 border border-emerald-500/50 px-4 py-2 rounded-lg transition flex items-center gap-2"
            >
               {executingScope ? "Running..." : "▶ Run All Rules"}
            </button>
            <button 
            onClick={() => { resetForm(); setIsCreating(!isCreating); }}
            className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-lg transition shadow-lg shadow-blue-900/50"
            >
            {isCreating ? "Cancel" : "+ New Rule"}
            </button>
        </div>
      </div>

      <AnimatePresence>
        {isCreating && (
          <motion.div 
            initial={enableAnimations ? { opacity: 0, y: -20 } : false}
            animate={{ opacity: 1, y: 0 }}
            exit={enableAnimations ? { opacity: 0, y: -20 } : undefined}
            transition={{ duration: enableAnimations ? 0.18 : 0 }}
            className="bg-slate-800 p-6 rounded-xl border border-slate-600 mb-8 shadow-2xl relative"
          >
            <h2 className="text-lg font-bold text-white mb-4 border-b border-slate-700 pb-2">
                {editingId ? "Edit Rule" : "Create New Rule"}
            </h2>

            <div className="grid grid-cols-3 gap-6 mb-6">
              <div className="col-span-2">
                <label className="block text-xs font-bold text-slate-400 mb-1 uppercase tracking-wide">Rule Name</label>
                <input 
                  type="text" 
                  value={ruleName}
                  onChange={(e) => setRuleName(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 p-2.5 rounded text-white focus:border-blue-500 outline-none transition"
                  placeholder="e.g. Auto-Tag Screenshots"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-400 mb-1 uppercase tracking-wide">Scope</label>
                <select 
                  value={scope}
                  onChange={(e) => handleScopeChange(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 p-2.5 rounded text-white focus:border-blue-500 outline-none"
                >
                  {(schema.scopes || []).map(scopeDef => (
                    <option key={scopeDef.value} value={scopeDef.value}>{scopeDef.label}</option>
                  ))}
                </select>
              </div>
            </div>

            {/* Conditions */}
            <div className="mb-6 bg-slate-900/30 p-4 rounded-lg border border-slate-700/50">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-semibold text-cyan-400 uppercase tracking-widest flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-cyan-400"></span> Conditions
                </h3>
                <button onClick={addCondition} className="text-xs bg-slate-700 hover:bg-slate-600 px-3 py-1.5 rounded transition">
                  + Add Condition
                </button>
              </div>
              <div className="space-y-2">
                {conditions.map((cond, i) => (
                  <div key={i} className="flex gap-2 items-center bg-slate-900 p-2 rounded border border-slate-700 hover:border-slate-600 transition">
                    <select 
                        value={cond.field} onChange={(e) => updateCondition(i, 'field', e.target.value)}
                        className="bg-transparent border-none text-sm text-cyan-100 font-mono w-32 focus:ring-0"
                    >
                        {conditionFieldsForScope().map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                    </select>
                    <select 
                        value={cond.operator} onChange={(e) => updateCondition(i, 'operator', e.target.value)}
                        className="bg-slate-800 rounded px-2 py-1 text-xs text-slate-300 border border-slate-700"
                    >
                        {conditionOperatorsForField(cond.field).map(op => <option key={op.value} value={op.value}>{op.label}</option>)}
                    </select>
                    <input 
                        type="text" value={cond.value} onChange={(e) => updateCondition(i, 'value', e.target.value)}
                        placeholder="Value to match..."
                        className="bg-transparent border-b border-slate-700 focus:border-cyan-500 outline-none text-sm flex-1 px-2 py-1"
                    />
                    <button onClick={() => removeCondition(i)} className="text-slate-600 hover:text-red-400 px-2 transition">×</button>
                  </div>
                ))}
                {!conditions.length && <div className="text-slate-600 text-xs italic text-center py-2">Matches Everything</div>}
              </div>
            </div>

            {/* Actions */}
            <div className="mb-8 bg-slate-900/30 p-4 rounded-lg border border-slate-700/50">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-semibold text-purple-400 uppercase tracking-widest flex items-center gap-2">
                    <span className="w-2 h-2 rounded-full bg-purple-400"></span> Actions
                </h3>
                <button onClick={addAction} className="text-xs bg-slate-700 hover:bg-slate-600 px-3 py-1.5 rounded transition">
                  + Add Action
                </button>
              </div>
              <div className="space-y-3">
                {actions.map((act, i) => {
                    const categoryDef = actionCategoriesForScope().find(c => c.value === act.category);
                    const availableTargets = actionTargetsForCategory(act.category);
                    const targetDef = availableTargets.find(t => t.value === act.target);
                    return (
                        <div key={i} className="bg-slate-900 p-3 rounded border border-slate-700 flex flex-col gap-3 relative hover:border-purple-500/30 transition">
                            <div className="flex gap-2 items-center">
                                <span className="text-xs font-bold text-slate-500 select-none">DO</span>
                                <select 
                                    value={act.category} onChange={(e) => updateAction(i, 'category', e.target.value)}
                                    className="bg-purple-900/20 text-purple-300 border border-purple-500/30 rounded text-xs font-bold px-2 py-1 uppercase"
                                >
                                    {actionCategoriesForScope().map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
                                </select>
                                <span className="text-slate-600">to</span>
                                {categoryDef && (
                                    <select 
                                        value={act.target} onChange={(e) => updateAction(i, 'target', e.target.value)}
                                        className="bg-slate-800 text-slate-200 border border-slate-700 rounded text-xs px-2 py-1"
                                    >
                                        {availableTargets.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
                                    </select>
                                )}
                                <span className="text-slate-600">via</span>
                                {targetDef && (
                                    <select 
                                        value={act.operation} onChange={(e) => updateAction(i, 'operation', e.target.value)}
                                        className="bg-slate-800 text-slate-200 border border-slate-700 rounded text-xs px-2 py-1"
                                    >
                                        {targetDef.operations.map(op => <option key={op} value={op}>{op}</option>)}
                                    </select>
                                )}
                                <button onClick={() => removeAction(i)} className="absolute top-2 right-2 text-slate-600 hover:text-red-400">×</button>
                            </div>
                            <div className="relative">
                                <input 
                                    type="text" value={act.parameter} onChange={(e) => updateAction(i, 'parameter', e.target.value)}
                                    className="w-full bg-slate-950/50 border border-slate-800 rounded px-3 py-2 text-sm text-slate-300 focus:border-purple-500 outline-none"
                                    placeholder="Args..."
                                />
                                <div className="text-[10px] text-slate-500 mt-1 flex gap-2">
                                    <span>Variables:</span>
                                    {['{original_name}', '{date}', '{extension}', '{size_mb}'].map(v => (
                                        <span 
                                            key={v} 
                                            onClick={() => updateAction(i, 'parameter', act.parameter + v)}
                                            className="cursor-pointer hover:text-cyan-400 transition"
                                        >
                                            {v}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        </div>
                    );
                })}
              </div>
            </div>

            <div className="flex gap-4">
                <button onClick={handleSave} className="flex-1 bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 text-white font-bold py-2.5 rounded-lg shadow-lg">
                    {editingId ? "Update Rule" : "Create Rule"}
                </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Rules List Grid */}
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {rules.map(rule => (
          <motion.div 
            layout={enableAnimations}
            key={rule.id} 
            className={`p-4 rounded-xl border flex flex-col justify-between group relative overflow-hidden transition-all ${rule.active ? 'bg-slate-800 border-slate-700' : 'bg-slate-900/50 border-slate-800 opacity-60'}`}
          >
            <div className="absolute top-0 right-0 p-2 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1 bg-black/60 backdrop-blur rounded-bl-xl z-10">
                <button onClick={() => startEdit(rule)} title="Edit" className="p-1.5 hover:bg-slate-700 rounded text-cyan-400">✏️</button>
                <button onClick={() => handleDuplicate(rule.id)} title="Duplicate" className="p-1.5 hover:bg-slate-700 rounded text-yellow-400">📋</button>
                <button onClick={() => handleDelete(rule.id)} title="Delete" className="p-1.5 hover:bg-slate-700 rounded text-red-400">🗑️</button>
            </div>

            <div>
                <div className="flex justify-between items-start mb-2">
                    <h3 className="font-bold text-lg text-slate-100 truncate pr-16">{rule.name}</h3>
                </div>
                <div className="flex gap-2 mb-3">
                    <span className="text-[10px] uppercase font-bold tracking-wider bg-slate-700 text-slate-300 px-2 py-0.5 rounded">
                        {rule.scope}
                    </span>
                    <span className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded ${rule.active ? 'bg-emerald-900/30 text-emerald-400 border border-emerald-900' : 'bg-red-900/20 text-red-500'}`}>
                        {rule.active ? "Active" : "Inactive"}
                    </span>
                </div>
                
                <div className="space-y-1">
                    <div className="text-xs text-slate-400 flex items-center gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-cyan-500"></span>
                        {rule.conditions?.length || 0} Conditions
                    </div>
                    <div className="text-xs text-slate-400 flex items-center gap-2">
                        <span className="w-1.5 h-1.5 rounded-full bg-purple-500"></span>
                        {rule.actions?.length || 0} Actions
                    </div>
                </div>
            </div>

            <div className="mt-4 pt-3 border-t border-slate-700/50 flex justify-between items-center">
                <span className="text-[10px] text-slate-500">ID: {rule.id}</span>
                <label className="relative inline-flex items-center cursor-pointer">
                    <input type="checkbox" checked={!!rule.active} onChange={() => handleToggle(rule.id)} className="sr-only peer" />
                    <div className="w-9 h-5 bg-slate-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-600"></div>
                </label>
            </div>
          </motion.div>
        ))}
      </div>
    </div>
  );
}
