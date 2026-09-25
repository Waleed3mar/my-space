import { useCallback, useEffect, useMemo, useState } from 'react';
import { API_BASE } from '../config';
import { confirmActivity, notifyActivity } from '../lib/activityCenter';

const readApi = async (response, fallback) => {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.detail || fallback || `Request failed (${response.status})`);
    return data;
};

const formatSeen = (value) => {
    if (!value) return 'Never connected';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
};

const isRecentlySeen = (value, maxAgeMs = 45000) => {
    const timestamp = Date.parse(value || '');
    return Number.isFinite(timestamp) && Date.now() - timestamp <= maxAgeMs;
};

export default function DesktopSyncSettings() {
    const [status, setStatus] = useState(null);
    const [transport, setTransport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [busyAction, setBusyAction] = useState('');
    const [error, setError] = useState('');

    const loadStatus = useCallback(async () => {
        setError('');
        try {
            const transportPromise = window.electronAPI?.sync?.getDesktopTransport
                ? window.electronAPI.sync.getDesktopTransport()
                : fetch(`${API_BASE}/api/sync/usb-status`, { cache: 'no-store' })
                    .then(response => readApi(response, 'Could not inspect USB sync status.'))
                    .then(value => ({
                        apiPort: value.port,
                        usbTunnelReady: Boolean(value.ready),
                        adbAvailable: Boolean(value.adbAvailable),
                        usbDeviceConnected: Boolean(value.deviceConnected),
                        usbError: value.error || '',
                    }));
            await Promise.all([
                fetch(`${API_BASE}/api/sync/desktop-status`)
                    .then(response => readApi(response, 'Could not load desktop sync status.'))
                    .then(setStatus),
                transportPromise
                    .catch(() => null)
                    .then(setTransport),
            ]);
        } catch (loadError) {
            setError(loadError.message || 'Could not load desktop sync status.');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadStatus();
        const timer = window.setInterval(loadStatus, 5000);
        return () => window.clearInterval(timer);
    }, [loadStatus]);

    const endpoints = useMemo(() => {
        const values = new Set(status?.lanEndpoints || []);
        for (const address of transport?.lanAddresses || []) {
            values.add(`http://${address}:${status?.apiPort || transport?.apiPort || 18472}`);
        }
        return [...values];
    }, [status, transport]);

    const copyText = async (value, label) => {
        try {
            await navigator.clipboard.writeText(value);
            notifyActivity({ level: 'success', source: 'Sync', title: `${label} copied`, message: value });
        } catch {
            notifyActivity({ level: 'error', source: 'Sync', title: 'Copy failed', message: value });
        }
    };

    const togglePairing = async () => {
        if (!status) return;
        setBusyAction('pairing');
        try {
            const result = await readApi(await fetch(`${API_BASE}/api/sync/desktop-settings`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ pairingEnabled: !status.pairingEnabled }),
            }), 'Could not update pairing access.');
            setStatus(current => ({ ...current, pairingEnabled: result.pairingEnabled }));
        } catch (actionError) {
            notifyActivity({ level: 'error', source: 'Sync', title: 'Pairing setting failed', message: actionError.message });
        } finally {
            setBusyAction('');
        }
    };

    const refreshCode = async () => {
        setBusyAction('code');
        try {
            const result = await readApi(await fetch(`${API_BASE}/api/sync/pairing-code/refresh`, { method: 'POST' }), 'Could not create a new pairing code.');
            setStatus(current => ({ ...current, ...result }));
        } catch (actionError) {
            notifyActivity({ level: 'error', source: 'Sync', title: 'Pairing code failed', message: actionError.message });
        } finally {
            setBusyAction('');
        }
    };

    const retryUsb = async () => {
        setBusyAction('usb');
        try {
            const result = window.electronAPI?.sync?.retryUsbTunnel
                ? await window.electronAPI.sync.retryUsbTunnel()
                : await readApi(
                    await fetch(`${API_BASE}/api/sync/usb-retry`, { method: 'POST' }),
                    'Could not retry the USB sync tunnel.',
                );
            const ready = Boolean(result?.ready);
            setTransport(current => ({
                ...(current || {}),
                usbTunnelReady: ready,
                adbAvailable: result?.adbAvailable ?? current?.adbAvailable,
                usbDeviceConnected: result?.deviceConnected ?? current?.usbDeviceConnected,
                usbError: result?.error || '',
            }));
            notifyActivity({
                level: ready ? 'success' : 'warning',
                source: 'Sync',
                title: ready ? 'USB sync is ready' : 'USB sync is unavailable',
                message: ready
                    ? 'ADB reverse is active on tablet port 18472.'
                    : (result?.error || 'Connect an Android device with USB debugging enabled, then retry.'),
            });
        } catch (actionError) {
            setTransport(current => ({ ...(current || {}), usbTunnelReady: false }));
            notifyActivity({ level: 'error', source: 'Sync', title: 'USB sync is unavailable', message: actionError.message });
        } finally {
            setBusyAction('');
        }
    };

    const revokePeer = async (peer) => {
        const confirmed = await confirmActivity(`Remove sync access for ${peer.name}? The device can pair again later with a new code.`, {
            title: 'Revoke paired device?',
            confirmLabel: 'Revoke access',
            tone: 'danger',
        });
        if (!confirmed) return;
        try {
            await readApi(await fetch(`${API_BASE}/api/sync/peers/${encodeURIComponent(peer.deviceId)}`, { method: 'DELETE' }), 'Could not revoke this device.');
            setStatus(current => ({ ...current, peers: current.peers.filter(item => item.deviceId !== peer.deviceId) }));
            notifyActivity({ level: 'success', source: 'Sync', title: 'Device access revoked', message: peer.name });
        } catch (actionError) {
            notifyActivity({ level: 'error', source: 'Sync', title: 'Device revoke failed', message: actionError.message });
        }
    };

    const decideRequest = async (request, decision) => {
        setBusyAction(`request:${request.requestId}`);
        try {
            await readApi(await fetch(`${API_BASE}/api/sync/pairing-requests/${encodeURIComponent(request.requestId)}/decision`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ decision }),
            }), 'Could not update this connection request.');
            await loadStatus();
            notifyActivity({
                level: decision === 'approve' ? 'success' : decision === 'blacklist' ? 'warning' : 'info',
                source: 'Sync',
                title: decision === 'approve' ? 'Device approved' : decision === 'blacklist' ? 'Device blocked' : 'Connection rejected',
                message: request.name,
            });
        } catch (actionError) {
            notifyActivity({ level: 'error', source: 'Sync', title: 'Device decision failed', message: actionError.message });
        } finally {
            setBusyAction('');
        }
    };

    const unblockDevice = async (device) => {
        setBusyAction(`unblock:${device.deviceId}`);
        try {
            await readApi(await fetch(`${API_BASE}/api/sync/blacklist/${encodeURIComponent(device.deviceId)}`, { method: 'DELETE' }), 'Could not unblock this device.');
            await loadStatus();
            notifyActivity({ level: 'success', source: 'Sync', title: 'Device unblocked', message: device.name || device.deviceId });
        } catch (actionError) {
            notifyActivity({ level: 'error', source: 'Sync', title: 'Unblock failed', message: actionError.message });
        } finally {
            setBusyAction('');
        }
    };

    if (loading) return <div className="settings-sync-loading" role="status">Loading desktop sync…</div>;

    return (
        <div className="settings-page settings-sync-page space-y-8 animate-fade-in">
            <header className="settings-page-header">
                <span>System</span>
                <h3>Desktop Sync</h3>
                <p>My Space discovers Android devices over USB or Wi-Fi, asks once before trusting a new device, then reconnects automatically.</p>
            </header>

            {error && <div className="settings-sync-alert is-error">{error}</div>}

            <section className="settings-sync-grid">
                <article className="settings-sync-card">
                    <div className="settings-sync-card__head">
                        <div><span className="settings-sync-kicker">DISCOVERY</span><h4>New devices</h4></div>
                        <button type="button" className={`settings-sync-switch ${status?.pairingEnabled ? 'is-on' : ''}`} onClick={togglePairing} disabled={busyAction === 'pairing'} aria-pressed={Boolean(status?.pairingEnabled)}>
                            <span />{status?.pairingEnabled ? 'Allowed' : 'Closed'}
                        </button>
                    </div>
                    <p>Leave this open to receive one-time approval requests. Trusted devices reconnect without another endpoint or code.</p>
                    <details className="settings-sync-manual">
                        <summary>Manual pairing fallback</summary>
                        <div className="settings-sync-code-row">
                            <button type="button" className="settings-sync-code" onClick={() => copyText(status?.pairingCode || '', 'Pairing code')} title="Copy pairing code">{status?.pairingCode || '------'}</button>
                            <button type="button" className="settings-sync-action" onClick={refreshCode} disabled={busyAction === 'code'}>New code</button>
                        </div>
                    </details>
                </article>

                <article className="settings-sync-card">
                    <div className="settings-sync-card__head">
                        <div><span className="settings-sync-kicker">USB</span><h4>Cable transport</h4></div>
                        <span className={`settings-sync-status ${transport?.usbTunnelReady ? 'is-ready' : 'is-muted'}`}>{transport?.usbTunnelReady ? 'Ready' : 'Not detected'}</span>
                    </div>
                    <p>Uses ADB reverse so the tablet can reach this PC at <code>127.0.0.1:18472</code>.</p>
                    <button type="button" className="settings-sync-action" onClick={retryUsb} disabled={busyAction === 'usb'}>Retry USB tunnel</button>
                    {!transport?.usbTunnelReady && transport?.usbError ? <span className="settings-sync-note">{transport.usbError}</span> : null}
                </article>

                <article className="settings-sync-card settings-sync-card--wide">
                    <div className="settings-sync-card__head">
                        <div><span className="settings-sync-kicker">WI-FI LAN</span><h4>Automatic network discovery</h4></div>
                        <span className="settings-sync-status is-ready">Port {status?.apiPort || 18472}</span>
                    </div>
                    <p>Android scans the local network automatically. Addresses stay available below only for diagnostics or manual fallback.</p>
                    <details className="settings-sync-manual">
                        <summary>Show LAN endpoints</summary>
                        <div className="settings-sync-endpoints">
                            {endpoints.length ? endpoints.map(endpoint => (
                                <button key={endpoint} type="button" onClick={() => copyText(endpoint, 'Wi-Fi endpoint')}><code>{endpoint}</code><span>Copy</span></button>
                            )) : <span className="settings-sync-note">No LAN IPv4 address was detected. Check the active Windows network adapter.</span>}
                        </div>
                    </details>
                </article>
            </section>

            {status?.pendingRequests?.length ? (
                <section className="settings-sync-devices settings-sync-requests">
                    <div className="settings-sync-section-head"><div><span className="settings-sync-kicker">AWAITING APPROVAL</span><h4>New connection requests</h4></div></div>
                    {status.pendingRequests.map(request => (
                        <div className="settings-sync-device settings-sync-request" key={request.requestId}>
                            <span className="settings-sync-device__dot is-pending" />
                            <div>
                                <strong>{request.name}</strong>
                                <small>{request.deviceType} · {request.platform} · {String(request.transport || 'wifi').toUpperCase()} · {request.clientHost || 'local network'}</small>
                            </div>
                            <div className="settings-sync-request-actions">
                                <button type="button" disabled={busyAction === `request:${request.requestId}`} onClick={() => decideRequest(request, 'approve')}>Accept & save</button>
                                <button type="button" disabled={busyAction === `request:${request.requestId}`} onClick={() => decideRequest(request, 'reject')}>Reject</button>
                                <button type="button" className="is-danger" disabled={busyAction === `request:${request.requestId}`} onClick={() => decideRequest(request, 'blacklist')}>Blacklist</button>
                            </div>
                        </div>
                    ))}
                </section>
            ) : null}

            <section className="settings-sync-devices">
                <div className="settings-sync-section-head"><div><span className="settings-sync-kicker">TRUSTED DEVICES</span><h4>Phones & tablets</h4></div><button type="button" className="settings-sync-action" onClick={loadStatus}>Refresh</button></div>
                {status?.peers?.length ? status.peers.map(peer => (
                    <div className="settings-sync-device" key={peer.deviceId}>
                        <span className={`settings-sync-device__dot ${isRecentlySeen(peer.lastSeenAt) ? 'is-online' : ''}`} />
                        <div>
                            <strong>{peer.name}</strong>
                            <small>{peer.deviceType} · {peer.platform} · {isRecentlySeen(peer.lastSeenAt) ? 'Connected now' : `Last seen ${formatSeen(peer.lastSeenAt)}`}</small>
                            {peer.presence?.state ? <small>{peer.presence.transport || 'auto'} · {peer.presence.state.desktopSynced ? 'desktop synced' : 'not synced'} · media {peer.presence.state.media?.local || 0} local / {peer.presence.state.media?.remote || 0} remote · {peer.presence.state.pendingChanges || 0} pending</small> : null}
                        </div>
                        <button type="button" onClick={() => revokePeer(peer)}>Revoke</button>
                    </div>
                )) : <div className="settings-sync-empty">No devices are paired with this PC yet.</div>}
            </section>

            {status?.blacklist?.length ? (
                <section className="settings-sync-devices">
                    <div className="settings-sync-section-head"><div><span className="settings-sync-kicker">BLACKLIST</span><h4>Blocked devices</h4></div></div>
                    {status.blacklist.map(device => (
                        <div className="settings-sync-device" key={device.deviceId}>
                            <span className="settings-sync-device__dot is-blocked" />
                            <div><strong>{device.name || device.deviceId}</strong><small>{device.deviceType || 'device'} · blocked {formatSeen(device.blockedAt)}</small></div>
                            <button type="button" disabled={busyAction === `unblock:${device.deviceId}`} onClick={() => unblockDevice(device)}>Unblock</button>
                        </div>
                    ))}
                </section>
            ) : null}

            <div className="settings-sync-alert">
                Sync currently exchanges the media catalog, metadata changes, and on-demand files. Media stays local on each device until it is requested or downloaded there.
            </div>
        </div>
    );
}
