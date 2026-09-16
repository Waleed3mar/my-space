import React, { useCallback, useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { API_BASE } from "../config";
import { notifyActivity } from "../lib/activityCenter";

async function readJsonResponse(res) {
  let data = null;
  try {
    data = await res.json();
  } catch {
    // Keep a useful HTTP error even when the backend returned no JSON body.
  }
  if (!res.ok) {
    throw new Error(data?.detail || data?.message || `Request failed (${res.status})`);
  }
  return data;
}

export function ModsDashboard({ isActive, enableAnimations = true }) {
  const [games, setGames] = useState([]);
  const [selectedGame, setSelectedGame] = useState("");
  const [history, setHistory] = useState([]);
  const [status, setStatus] = useState("Ready");
  const [isDragging, setIsDragging] = useState(false);
  const [pendingTask, setPendingTask] = useState(null);

  const fetchGames = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/mods/config`);
      const data = await readJsonResponse(res);
      const availableGames = Array.isArray(data?.games) ? data.games : [];
      setGames(availableGames);
      // Auto-select first game if available
      if (availableGames.length > 0) {
        setSelectedGame((current) => availableGames.includes(current) ? current : availableGames[0]);
      } else {
        setSelectedGame("");
      }
    } catch (err) {
      console.error("Failed to fetch games", err);
      setGames([]);
      setSelectedGame("");
      setStatus(`Error: ${err.message}`);
      notifyActivity({ level: 'error', source: 'Mod Manager', title: 'Game configuration unavailable', message: err.message || 'Could not load configured games.' });
    }
  }, []);

  const fetchHistory = useCallback(async () => {
    try {
      const res = await fetch(`${API_BASE}/api/mods/history`);
      const data = await readJsonResponse(res);
      const rows = Array.isArray(data) ? data : [];
      setHistory(rows);
      return rows;
    } catch (err) {
      console.error("Failed to fetch history", err);
      setStatus(`Error: ${err.message}`);
      notifyActivity({ level: 'error', source: 'Mod Manager', title: 'Mod history unavailable', message: err.message || 'Could not load installation history.' });
      return [];
    }
  }, []);

  // Fetch games and history when this dashboard becomes active.
  useEffect(() => {
    if (isActive) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- refresh dashboard data on activation
      fetchGames();
      fetchHistory();
    }
  }, [isActive, fetchGames, fetchHistory]);

  useEffect(() => {
    if (!isActive || !pendingTask) return undefined;
    let disposed = false;

    const checkTask = async () => {
      if (document.hidden || disposed) return;
      try {
        const res = await fetch(`${API_BASE}/api/tasks`);
        const data = await readJsonResponse(res);
        const current = data?.current_task;
        const queued = Array.isArray(data?.queue) ? data.queue : [];
        const isRunning = current?.id === pendingTask.id;
        const isQueued = queued.some(task => task.id === pendingTask.id);

        if (isRunning) {
          setStatus(`Installing ${pendingTask.name}...`);
          return;
        }
        if (isQueued) {
          setStatus(`Queued: ${pendingTask.name}`);
          return;
        }

        const rows = await fetchHistory();
        if (disposed) return;
        const knownIds = new Set(pendingTask.existingHistoryIds || []);
        const installed = rows.some(row => row.mod_name === pendingTask.name && !knownIds.has(row.id));
        setPendingTask(null);
        if (installed) {
          setStatus(`Installed: ${pendingTask.name}`);
          notifyActivity({ level: 'success', source: 'Mod Manager', title: 'Mod installed', message: pendingTask.name });
        } else {
          setStatus(`Finished without an install record: ${pendingTask.name}`);
          notifyActivity({ level: 'warning', source: 'Mod Manager', title: 'Mod task finished with no install record', message: `${pendingTask.name} may have failed, been cancelled, or matched no rule. Check Activity Center logs.` });
        }
      } catch (err) {
        if (!disposed) {
          setStatus(`Task status unavailable: ${err.message}`);
        }
      }
    };

    checkTask();
    const interval = window.setInterval(checkTask, 1500);
    document.addEventListener('visibilitychange', checkTask);
    return () => {
      disposed = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', checkTask);
    };
  }, [isActive, pendingTask, fetchHistory]);

  const handleDrop = async (e) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (!selectedGame) {
      setStatus("Error: No game selected!");
      return;
    }

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;
    if (files.length > 1) {
      notifyActivity({ level: 'info', source: 'Mod Manager', title: 'One archive at a time', message: `Using ${files[0].name}; ${files.length - 1} additional file(s) were ignored.` });
    }

    const file = files[0];
    // In Electron, file.path gives the absolute path
    const filePath = file.path;

    setStatus(`Queueing ${file.name}...`);
    
    try {
      let res;
      if (filePath) {
        res = await fetch(`${API_BASE}/api/mods/install`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ file_path: filePath, game: selectedGame }),
        });
      } else {
        const formData = new FormData();
        formData.append("game", selectedGame);
        formData.append("file", file, file.name);
        res = await fetch(`${API_BASE}/api/mods/install/upload`, {
          method: "POST",
          body: formData,
        });
      }

      const data = await readJsonResponse(res);
      setStatus(`Queued: ${data.message}`);
      setPendingTask({ id: data.task_id, name: file.name, existingHistoryIds: history.map(row => row.id) });
      notifyActivity({ level: 'info', source: 'Mod Manager', title: 'Mod install queued', message: data.message || file.name });
      window.dispatchEvent(new Event('my-space-task-queue-changed'));
    } catch (err) {
      setStatus(`System Error: ${err.message}`);
      notifyActivity({ level: 'error', source: 'Mod Manager', title: 'Mod install failed to queue', message: err.message || 'Could not queue the mod archive.' });
    }
  };

  return (
    <div className="section-theme-surface mods-theme-surface flex flex-col h-full p-6 gap-6">
      {/* Header & Controls */}
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold tracking-tighter text-emerald-400">MOD ENGINE STATUS</h2>
        <div className="flex gap-4 items-center">
            <span className="text-gray-400 text-sm">Target Game:</span>
            <select 
                className="bg-gray-800 border border-gray-700 rounded px-3 py-1 text-white focus:outline-none focus:border-emerald-500"
                value={selectedGame}
                onChange={(e) => setSelectedGame(e.target.value)}
            >
                {games.map(g => (
                    <option key={g} value={g}>{g}</option>
                ))}
            </select>
        </div>
      </div>

      {/* Drop Zone */}
      <motion.div
        className={`flex-1 border-2 border-dashed rounded-xl flex flex-col items-center justify-center transition-colors relative overflow-hidden group 
            ${isDragging ? "border-emerald-500 bg-emerald-500/10" : "border-gray-700 bg-gray-800/50 hover:border-gray-500"}`}
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        animate={{ scale: enableAnimations && isDragging ? 1.02 : 1 }}
        transition={{ duration: enableAnimations ? 0.16 : 0 }}
      >
        <div className="text-center z-10 pointer-events-none">
            <motion.div 
                className="text-6xl mb-4 text-emerald-500/50 group-hover:text-emerald-400 transition-colors"
                animate={{ y: enableAnimations && isDragging ? -10 : 0 }}
                transition={{ duration: enableAnimations ? 0.16 : 0 }}
            >
                ⬇️
            </motion.div>
            <h3 className="text-xl font-bold text-gray-200">Drop Mod Archive Here</h3>
            <p className="text-gray-400 mt-2 text-sm">{selectedGame ? `Installing for ${selectedGame}` : "Select a game first"}</p>
        </div>
        {/* Status Overlay */}
        <div className="absolute bottom-4 left-0 right-0 text-center">
            <p className="text-emerald-400 font-mono text-sm">{status}</p>
        </div>
      </motion.div>

      {/* History Table */}
      <div className="h-1/3 bg-gray-800/80 rounded-xl overflow-hidden backdrop-blur-sm border border-gray-700">
        <div className="bg-gray-800 px-4 py-2 border-b border-gray-700 font-bold text-gray-400 text-xs uppercase tracking-wider">
            Installation History
        </div>
        <div className="overflow-y-auto h-full pb-8">
            <table className="w-full text-left text-sm opacity-80">
                <thead>
                    <tr className="border-b border-gray-700 text-gray-500">
                        <th className="px-4 py-2">Mod Name</th>
                        <th className="px-4 py-2">Type</th>
                        <th className="px-4 py-2">Target</th>
                        <th className="px-4 py-2">Time</th>
                    </tr>
                </thead>
                <tbody className="divide-y divide-gray-700/50">
                    <AnimatePresence>
                    {history.map((mod) => (
                        <motion.tr 
                            key={mod.id} 
                            initial={enableAnimations ? { opacity: 0, x: -20 } : false}
                            animate={{ opacity: 1, x: 0 }}
                            transition={{ duration: enableAnimations ? 0.16 : 0 }}
                            className="hover:bg-gray-700/50 transition-colors"
                        >
                            <td className="px-4 py-2 font-medium text-white">{mod.mod_name}</td>
                            <td className="px-4 py-2 text-emerald-400">{mod.mod_type}</td>
                            <td className="px-4 py-2 text-gray-400 font-mono text-xs truncate max-w-[150px]" title={mod.install_path}>
                                {mod.install_path ? `...${mod.install_path.slice(-30)}` : "—"}
                            </td>
                            <td className="px-4 py-2 text-gray-500">{new Date(mod.installed_at).toLocaleTimeString()}</td>
                        </motion.tr>
                    ))}
                    </AnimatePresence>
                </tbody>
            </table>
            {history.length === 0 && (
                <div className="p-8 text-center text-gray-600">No mods installed yet.</div>
            )}
        </div>
      </div>
    </div>
  );
}
