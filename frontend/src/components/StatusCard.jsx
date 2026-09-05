import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';

const StatusCard = () => {
  const [status, setStatus] = useState({ status: 'Connecting...', message: 'Waiting for Engine...' });

  useEffect(() => {
    const fetchStatus = async () => {
      try {
        const response = await fetch('/api/status');
        const data = await response.json();
        setStatus(data);
      } catch (error) {
        console.error("Failed to fetch status:", error);
        setStatus({ status: 'Error', message: 'Backend Unavailable' });
        // Retry logic could go here
      }
    };

    // Poll every 2 seconds until connected
    const interval = setInterval(fetchStatus, 2000);
    fetchStatus(); // Initial check

    return () => clearInterval(interval);
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0, y: 50, scale: 0.9 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={{ duration: 0.8, type: "spring" }}
      className="p-8 max-w-sm mx-auto bg-slate-800 rounded-xl shadow-2xl flex flex-col items-center gap-4 border border-slate-700 hover:border-blue-500 transition-colors"
    >
      <div className={`w-4 h-4 rounded-full ${status.status === 'alive' ? 'bg-green-500 shadow-[0_0_10px_#22c55e]' : 'bg-red-500 animate-pulse'}`} />
      
      <h2 className="text-2xl font-bold bg-gradient-to-r from-blue-400 to-purple-500 text-transparent bg-clip-text">
        System Status
      </h2>
      
      <p className="text-slate-300 text-center font-medium">
        {status.message}
      </p>

      {status.status === 'alive' && (
        <motion.div 
            initial={{ width: 0 }} 
            animate={{ width: "100%" }} 
            className="h-1 bg-gradient-to-r from-green-400 to-blue-500 rounded-full mt-2" 
        />
      )}
    </motion.div>
  );
};

export default StatusCard;
