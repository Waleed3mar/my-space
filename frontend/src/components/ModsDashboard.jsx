import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";

export function ModsDashboard({ isActive }) {
  const [games, setGames] = useState({});
  const [selectedGame, setSelectedGame] = useState("");
  const [history, setHistory] = useState([]);
  const [status, setStatus] = useState("Ready");
  const [isDragging, setIsDragging] = useState(false);

  const fetchGames = async () => {
    try {
      const res = await fetch("http://localhost:8000/api/rules");
      const data = await res.json();
      setGames(data.games || {});
      // Auto-select first game if available
      if (data.games && Object.keys(data.games).length > 0) {
        setSelectedGame(Object.keys(data.games)[0]);
      }
    } catch (err) {
      console.error("Failed to fetch games", err);
    }
  };

  const fetchHistory = async () => {
    try {
      const res = await fetch("http://localhost:8000/api/mods/history");
      const data = await res.json();
      setHistory(data);
    } catch (err) {
      console.error("Failed to fetch history", err);
    }
  };

  // Fetch games and history when this dashboard becomes active.
  useEffect(() => {
    if (isActive) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- refresh dashboard data on activation
      fetchGames();
      fetchHistory();
    }
  }, [isActive]);

  const handleDrop = async (e) => {
    e.preventDefault();
    setIsDragging(false);
    
    if (!selectedGame) {
      setStatus("Error: No game selected!");
      return;
    }

    const files = Array.from(e.dataTransfer.files);
    if (files.length === 0) return;

    const file = files[0];
    // In Electron, file.path gives the absolute path
    const filePath = file.path; 

    if (!filePath) {
        setStatus("Error: Could not get file path. Are you running in browser?");
        return;
    }

    setStatus(`Installing ${file.name}...`);
    
    try {
      const res = await fetch("http://localhost:8000/api/mods/install", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ file_path: filePath, game: selectedGame }),
      });
      
      const data = await res.json();
      if (res.ok) {
        setStatus(`Success: ${data.message}`);
        fetchHistory(); // Refresh history
      } else {
        setStatus(`Error: ${data.detail}`);
      }
    } catch (err) {
      setStatus(`System Error: ${err.message}`);
    }
  };

  return (
    <div className="flex flex-col h-full bg-gray-900 text-white p-6 gap-6">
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
                {Object.keys(games).map(g => (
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
        animate={{ scale: isDragging ? 1.02 : 1 }}
      >
        <div className="text-center z-10 pointer-events-none">
            <motion.div 
                className="text-6xl mb-4 text-emerald-500/50 group-hover:text-emerald-400 transition-colors"
                animate={{ y: isDragging ? -10 : 0 }}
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
                            initial={{ opacity: 0, x: -20 }}
                            animate={{ opacity: 1, x: 0 }}
                            className="hover:bg-gray-700/50 transition-colors"
                        >
                            <td className="px-4 py-2 font-medium text-white">{mod.mod_name}</td>
                            <td className="px-4 py-2 text-emerald-400">{mod.mod_type}</td>
                            <td className="px-4 py-2 text-gray-400 font-mono text-xs truncate max-w-[150px]" title={mod.install_path}>
                                ...{mod.install_path.slice(-30)}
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
