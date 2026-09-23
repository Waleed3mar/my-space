import { useEffect, useMemo, useState } from 'react';
import { API_BASE } from '../config';

const CLIENT_ID_KEY = 'mySpaceLanClientIdV1';

const getClientId = () => {
    let value = window.localStorage.getItem(CLIENT_ID_KEY);
    if (!value) {
        value = typeof crypto?.randomUUID === 'function'
            ? crypto.randomUUID()
            : `browser-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        window.localStorage.setItem(CLIENT_ID_KEY, value);
    }
    return value;
};

const platformName = () => {
    const source = String(navigator.userAgentData?.platform || navigator.platform || 'browser').trim();
    return source || 'browser';
};

export default function LanAccessGate({ children }) {
    const [state, setState] = useState('checking');
    const [pairingCode, setPairingCode] = useState('');
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const deviceName = useMemo(() => {
        const label = String(navigator.userAgentData?.platform || navigator.platform || 'Browser').trim();
        return `My Space Browser · ${label || 'Device'}`;
    }, []);

    const checkAccess = async () => {
        try {
            const response = await fetch(`${API_BASE}/api/lan-access/status`, { cache: 'no-store' });
            if (!response.ok) throw new Error(`Backend returned ${response.status}`);
            const data = await response.json();
            setState(data.authenticated ? 'ready' : 'pairing');
            setError('');
        } catch (accessError) {
            setState('offline');
            setError(accessError.message || 'Could not reach My Space on this PC.');
        }
    };

    useEffect(() => {
        checkAccess();
    }, []);

    const pair = async (event) => {
        event.preventDefault();
        const code = pairingCode.replace(/\D/g, '').slice(0, 6);
        if (code.length !== 6 || busy) return;
        setBusy(true);
        setError('');
        try {
            const response = await fetch(`${API_BASE}/api/sync/pair`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    pairingCode: code,
                    device: {
                        deviceId: getClientId(),
                        name: deviceName,
                        deviceType: 'browser',
                        platform: platformName(),
                        capabilities: ['lan_browser'],
                        protocolVersion: 1,
                    },
                }),
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok) throw new Error(data.detail || 'Pairing failed.');
            await checkAccess();
        } catch (pairError) {
            setError(pairError.message || 'Pairing failed.');
        } finally {
            setBusy(false);
        }
    };

    if (state === 'ready') return children;

    return (
        <div className="min-h-screen bg-[#050505] text-slate-100 flex items-center justify-center p-6">
            <div className="w-full max-w-md rounded-3xl border border-white/10 bg-white/[0.04] p-7 shadow-2xl">
                <div className="text-xs uppercase tracking-[0.3em] text-indigo-300 mb-3">My Space · LAN Access</div>
                <h1 className="text-2xl font-semibold mb-2">
                    {state === 'checking' ? 'Checking trusted access…' : state === 'offline' ? 'PC connection unavailable' : 'Pair this browser'}
                </h1>
                <p className="text-sm leading-6 text-slate-400 mb-6">
                    {state === 'pairing'
                        ? 'Open Settings → Desktop Sync on the main PC and enter the current six-digit pairing code here. This browser will then be remembered as a trusted device.'
                        : state === 'offline'
                            ? 'Make sure My Space is running on the PC and that this device can reach it over the same network.'
                            : 'Verifying this device with the My Space desktop service.'}
                </p>

                {state === 'pairing' && (
                    <form onSubmit={pair} className="space-y-4">
                        <input
                            value={pairingCode}
                            onChange={(event) => setPairingCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                            inputMode="numeric"
                            autoComplete="one-time-code"
                            placeholder="000000"
                            aria-label="Pairing code"
                            className="w-full rounded-2xl border border-white/10 bg-black/40 px-5 py-4 text-center font-mono text-3xl tracking-[0.35em] outline-none focus:border-indigo-400/60"
                        />
                        <button
                            type="submit"
                            disabled={busy || pairingCode.length !== 6}
                            className="w-full rounded-2xl bg-indigo-500 px-5 py-3 font-semibold text-white transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            {busy ? 'Pairing…' : 'Trust this browser'}
                        </button>
                    </form>
                )}

                {error && <div className="mt-4 rounded-xl border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-300">{error}</div>}
                {state === 'offline' && (
                    <button onClick={checkAccess} className="mt-4 rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-300 hover:bg-white/5">
                        Retry connection
                    </button>
                )}
            </div>
        </div>
    );
}
