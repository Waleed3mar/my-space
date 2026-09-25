import { useCallback, useEffect, useState } from 'react';

import { API_BASE } from '../config';
import { notifyActivity } from '../lib/activityCenter';

const readApi = async (response, fallback) => {
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || fallback || `Request failed (${response.status})`);
  return data;
};

export default function SyncPairingRequestPrompt() {
  const [request, setRequest] = useState(null);
  const [busy, setBusy] = useState('');

  const refresh = useCallback(async () => {
    try {
      const result = await readApi(
        await fetch(`${API_BASE}/api/sync/pairing-requests`, { cache: 'no-store' }),
        'Could not inspect device requests.',
      );
      setRequest(result.requests?.[0] || null);
    } catch {
      // The backend may still be starting; the next poll will retry quietly.
    }
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 2500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const decide = async (decision) => {
    if (!request || busy) return;
    setBusy(decision);
    try {
      await readApi(await fetch(`${API_BASE}/api/sync/pairing-requests/${encodeURIComponent(request.requestId)}/decision`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      }), 'Could not update this connection request.');
      notifyActivity({
        level: decision === 'approve' ? 'success' : decision === 'blacklist' ? 'warning' : 'info',
        source: 'Sync',
        title: decision === 'approve' ? 'Device approved' : decision === 'blacklist' ? 'Device blocked' : 'Connection rejected',
        message: request.name,
      });
      setRequest(null);
      await refresh();
    } catch (error) {
      notifyActivity({ level: 'error', source: 'Sync', title: 'Device decision failed', message: error.message });
    } finally {
      setBusy('');
    }
  };

  if (!request) return null;

  return (
    <aside className="sync-pairing-prompt" role="dialog" aria-live="polite" aria-label="New My Space device connection request">
      <div className="sync-pairing-prompt__dot" />
      <div className="sync-pairing-prompt__body">
        <span>NEW DEVICE</span>
        <strong>{request.name} wants to connect</strong>
        <small>{request.deviceType} · {request.platform} · {String(request.transport || 'wifi').toUpperCase()} · {request.clientHost || 'local network'}</small>
      </div>
      <div className="sync-pairing-prompt__actions">
        <button type="button" className="is-primary" disabled={Boolean(busy)} onClick={() => decide('approve')}>Accept & save</button>
        <button type="button" disabled={Boolean(busy)} onClick={() => decide('reject')}>Reject</button>
        <button type="button" className="is-danger" disabled={Boolean(busy)} onClick={() => decide('blacklist')}>Blacklist</button>
      </div>
    </aside>
  );
}
