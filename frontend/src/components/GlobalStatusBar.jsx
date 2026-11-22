import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { API_BASE } from '../config';
import { useSettings } from '../context/SettingsContext';
import { ACTIVITY_EVENT, ACTIVITY_OPEN_EVENT, confirmActivity } from '../lib/activityCenter';

const MAX_NOTIFICATIONS = 50;
const DEVICE_LINK_FRESH_MS = 45_000;
const NOTICE_PRIORITY = {
    info: 1,
    success: 2,
    warning: 3,
    error: 4,
    action: 5,
    critical: 6,
};

const ChevronUpIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><polyline points="18 15 12 9 6 15" /></svg>;
const XIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" /></svg>;
const PlayIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><polygon points="5 3 19 12 5 21 5 3" /></svg>;
const PauseIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><rect x="6" y="4" width="4" height="16" /><rect x="14" y="4" width="4" height="16" /></svg>;
const Trash2Icon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /><line x1="10" y1="11" x2="10" y2="17" /><line x1="14" y1="11" x2="14" y2="17" /></svg>;
const OctagonIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2.5"><polygon points="7.86 2 16.14 2 22 7.86 22 16.14 16.14 22 7.86 22 2 16.14 2 7.86 7.86 2" /><line x1="15" y1="9" x2="9" y2="15" /><line x1="9" y1="9" x2="15" y2="15" /></svg>;
const InfoIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><circle cx="12" cy="12" r="9" /><line x1="12" y1="11" x2="12" y2="16" /><circle cx="12" cy="8" r="0.7" fill="currentColor" stroke="none" /></svg>;
const ActivityIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M4 12h3l2-5 4 10 2-5h5" /></svg>;
const LinkIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M10.5 13.5l3-3" /><path strokeLinecap="round" strokeLinejoin="round" d="M7.2 15.8l-1.5 1.5a3.5 3.5 0 01-5-5l3-3a3.5 3.5 0 014.9 0" transform="translate(4 0)" /><path strokeLinecap="round" strokeLinejoin="round" d="M16.8 8.2l1.5-1.5a3.5 3.5 0 015 5l-3 3a3.5 3.5 0 01-4.9 0" transform="translate(-4 0)" /></svg>;
const UsbIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" strokeLinejoin="round" d="M12 3v13m0-13l-2 2m2-2l2 2M12 10l-4-3v4m4 2l4-3v4" /><circle cx="8" cy="13" r="1.5" /><rect x="14.5" y="14" width="3" height="3" rx=".5" /><path strokeLinecap="round" d="M12 16v2a3 3 0 01-3 3" /></svg>;
const WifiIcon = () => <svg viewBox="0 0 24 24" fill="none" className="w-4 h-4" stroke="currentColor" strokeWidth="2"><path strokeLinecap="round" d="M4 9a12 12 0 0116 0M7 12a8 8 0 0110 0M10 15a4 4 0 014 0" /><circle cx="12" cy="18" r="1" fill="currentColor" stroke="none" /></svg>;

const formatClock = (value) => new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

function DrawerHeader({ eyebrow, title, description, onClose, actions }) {
    return (
        <div className="activity-drawer__header">
            <div className="min-w-0">
                <div className="activity-drawer__eyebrow">{eyebrow}</div>
                <div className="activity-drawer__title">{title}</div>
                {description && <div className="activity-drawer__description">{description}</div>}
            </div>
            <div className="activity-drawer__header-actions">
                {actions}
                <button className="activity-icon-button" onClick={onClose} title="Close drawer" aria-label="Close drawer"><XIcon /></button>
            </div>
        </div>
    );
}

function NotificationItem({ notice, compact = false }) {
    return (
        <div className={`activity-notification-item activity-notification-item--${notice.level} ${compact ? 'activity-notification-item--compact' : ''}`}>
            <div className="activity-notification-item__marker" />
            <div className="min-w-0 flex-1">
                <div className="activity-notification-item__meta">
                    <span>{notice.source}</span>
                    <span>{formatClock(notice.createdAt)}</span>
                </div>
                {notice.title && <div className="activity-notification-item__title">{notice.title}</div>}
                <div className="activity-notification-item__message">{notice.message}</div>
            </div>
        </div>
    );
}

export function GlobalStatusBar({ inFlow = false }) {
    const { globalSettings } = useSettings();

    const [logs, setLogs] = useState([]);
    const [activeTask, setActiveTask] = useState(null);
    const [isConnected, setIsConnected] = useState(false);
    const [isDeviceConnected, setIsDeviceConnected] = useState(false);
    const [syncSnapshot, setSyncSnapshot] = useState({
        usbTunnelReady: false,
        usbDeviceConnected: false,
        usbError: '',
        peers: [],
        pendingRequests: [],
        apiPort: 18472,
    });
    const [pairingBusy, setPairingBusy] = useState('');
    const [queueData, setQueueData] = useState({ queue: [], active: 0, current_task: null, is_paused: false });

    const [activeDrawer, setActiveDrawer] = useState(null);
    const [collapsed, setCollapsed] = useState(false);
    const [viewerFocusHidden, setViewerFocusHidden] = useState(false);
    const [notifications, setNotifications] = useState([]);
    const [activeNotice, setActiveNotice] = useState(null);
    const [pendingConfirmation, setPendingConfirmation] = useState(null);
    const noticeTimerRef = useRef(null);
    const noticeDeadlineRef = useRef(0);
    const noticeRemainingRef = useRef(0);
    const deviceConnectionRef = useRef(null);
    const backendConnectionRef = useRef(null);
    const usbErrorRef = useRef('');
    const pairingRequestIdsRef = useRef(new Set());
    const confirmationQueueRef = useRef([]);

    const unreadCount = useMemo(() => notifications.reduce((count, item) => count + (item.read ? 0 : 1), 0), [notifications]);
    const operationCount = queueData.queue.length + (queueData.current_task ? 1 : 0);

    const appendLog = useCallback((entry) => {
        setLogs(prev => [{ ...entry, id: `${Date.now()}-${Math.random()}` }, ...prev].slice(0, 100));
    }, []);

    const pushNotification = useCallback((incoming) => {
        const level = NOTICE_PRIORITY[incoming.level] ? incoming.level : 'info';
        const notice = {
            id: incoming.id || `${Date.now()}-${Math.random()}`,
            level,
            title: incoming.title || '',
            message: incoming.message || 'Activity updated',
            source: incoming.source || 'My Space',
            createdAt: incoming.createdAt || Date.now(),
            read: false,
            sticky: incoming.sticky ?? ['critical', 'action', 'error'].includes(level),
            duration: incoming.duration ?? 3000,
        };

        setNotifications(prev => [notice, ...prev].slice(0, MAX_NOTIFICATIONS));
        setActiveNotice(current => {
            if (!current) return notice;
            return NOTICE_PRIORITY[notice.level] >= NOTICE_PRIORITY[current.level] ? notice : current;
        });
    }, []);

    const markNotificationsRead = useCallback(() => {
        setNotifications(prev => prev.map(item => item.read ? item : { ...item, read: true }));
    }, []);

    const clearNoticeTimer = useCallback(() => {
        if (noticeTimerRef.current) {
            window.clearTimeout(noticeTimerRef.current);
            noticeTimerRef.current = null;
        }
    }, []);

    const armNoticeTimer = useCallback((duration) => {
        clearNoticeTimer();
        const remaining = Math.max(0, duration);
        noticeRemainingRef.current = remaining;
        noticeDeadlineRef.current = Date.now() + remaining;
        noticeTimerRef.current = window.setTimeout(() => {
            noticeTimerRef.current = null;
            noticeRemainingRef.current = 0;
            setActiveNotice(null);
        }, remaining);
    }, [clearNoticeTimer]);

    const fetchQueueState = useCallback(async () => {
        try {
            const res = await fetch(`${API_BASE}/api/tasks`);
            if (res.ok) setQueueData(await res.json());
        } catch {
            // Connection state is represented by the WebSocket indicator.
        }
    }, []);

    const fetchDeviceConnection = useCallback(async () => {
        let usbTunnelReady = false;
        let usbDeviceConnected = false;
        let usbError = '';
        let recentlySeenPeer = false;
        let desktopStatus = null;
        let nativeTransportAvailable = false;

        try {
            const transport = await (window.electronAPI?.sync?.getDesktopTransport?.() ?? Promise.resolve(null));
            if (transport) {
                nativeTransportAvailable = true;
                usbTunnelReady = Boolean(transport.usbTunnelReady);
                usbDeviceConnected = Boolean(transport.usbDeviceConnected);
                usbError = transport.usbError || '';
            }
        } catch {
            usbTunnelReady = false;
        }

        if (!nativeTransportAvailable) {
            try {
                const response = await fetch(`${API_BASE}/api/sync/usb-status`, { cache: 'no-store' });
                if (response.ok) {
                    const status = await response.json();
                    usbTunnelReady = Boolean(status?.ready);
                    usbDeviceConnected = Boolean(status?.deviceConnected);
                    usbError = status?.error || '';
                }
            } catch {
                usbTunnelReady = false;
            }
        }

        try {
            const response = await fetch(`${API_BASE}/api/sync/desktop-status`, { cache: 'no-store' });
            if (response.ok) {
                const status = await response.json();
                desktopStatus = status;
                const now = Date.now();
                recentlySeenPeer = (status?.peers || []).some((peer) => {
                    const lastSeen = Date.parse(peer?.lastSeenAt || '');
                    return Number.isFinite(lastSeen) && now - lastSeen <= DEVICE_LINK_FRESH_MS;
                });
            }
        } catch {
            recentlySeenPeer = false;
        }

        const deviceConnected = usbTunnelReady || recentlySeenPeer;
        const previousDeviceConnected = deviceConnectionRef.current;
        if (previousDeviceConnected !== null && previousDeviceConnected !== deviceConnected) {
            pushNotification({
                level: deviceConnected ? 'success' : 'warning',
                source: 'Sync',
                title: deviceConnected ? 'Device connection restored' : 'Device connection lost',
                message: deviceConnected
                    ? 'A trusted phone or tablet is reachable again.'
                    : 'No trusted phone or tablet is reachable over USB or Wi-Fi.',
            });
        }
        deviceConnectionRef.current = deviceConnected;

        if (usbError && usbError !== usbErrorRef.current && !usbTunnelReady) {
            pushNotification({
                level: 'warning',
                source: 'USB Sync',
                title: 'USB transport is unavailable',
                message: usbError,
                sticky: true,
            });
        }
        usbErrorRef.current = usbError;

        const pendingRequests = desktopStatus?.pendingRequests || [];
        const previousRequestIds = pairingRequestIdsRef.current;
        for (const request of pendingRequests) {
            if (!previousRequestIds.has(request.requestId)) {
                pushNotification({
                    id: `pairing-${request.requestId}`,
                    level: 'action',
                    source: 'Sync',
                    title: 'New device wants to connect',
                    message: `${request.name} · ${String(request.transport || 'wifi').toUpperCase()}`,
                    sticky: true,
                });
            }
        }
        pairingRequestIdsRef.current = new Set(pendingRequests.map(request => request.requestId));

        setSyncSnapshot({
            usbTunnelReady,
            usbDeviceConnected,
            usbError,
            peers: desktopStatus?.peers || [],
            pendingRequests,
            apiPort: desktopStatus?.apiPort || 18472,
        });
        setIsDeviceConnected(deviceConnected);
    }, [pushNotification]);

    useEffect(() => {
        const initialTimer = window.setTimeout(fetchDeviceConnection, 0);
        const timer = window.setInterval(() => {
            if (document.visibilityState === 'hidden') return;
            fetchDeviceConnection();
        }, 2500);
        const onVisibilityChange = () => {
            if (document.visibilityState === 'visible') fetchDeviceConnection();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
            window.clearTimeout(initialTimer);
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, [fetchDeviceConnection]);

    useEffect(() => {
        const onKey = (e) => {
            if ((e.ctrlKey || e.metaKey) && (e.key === '`' || e.key === 'ذ')) {
                e.preventDefault();
                setCollapsed(c => !c);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        const onViewerFocusMode = (event) => setViewerFocusHidden(Boolean(event.detail?.active));
        window.addEventListener('my-space-viewer-focus-mode', onViewerFocusMode);
        return () => window.removeEventListener('my-space-viewer-focus-mode', onViewerFocusMode);
    }, []);

    useEffect(() => {
        const onActivity = (event) => {
            const detail = event.detail || {};
            if (detail.type === 'notification') pushNotification(detail);
            if (detail.type === 'confirmation') {
                setPendingConfirmation(current => {
                    if (!current) return detail;
                    confirmationQueueRef.current.push(detail);
                    return current;
                });
            }
        };
        const onOpen = (event) => {
            const drawer = event.detail?.drawer || 'summary';
            if (event.detail?.toggle) {
                setActiveDrawer(current => current === drawer ? null : drawer);
            } else {
                setActiveDrawer(drawer);
            }
            if (drawer === 'notifications') markNotificationsRead();
        };
        const onQueueChanged = () => fetchQueueState();
        window.addEventListener(ACTIVITY_EVENT, onActivity);
        window.addEventListener(ACTIVITY_OPEN_EVENT, onOpen);
        window.addEventListener('my-space-task-queue-changed', onQueueChanged);
        return () => {
            window.removeEventListener(ACTIVITY_EVENT, onActivity);
            window.removeEventListener(ACTIVITY_OPEN_EVENT, onOpen);
            window.removeEventListener('my-space-task-queue-changed', onQueueChanged);
        };
    }, [fetchQueueState, markNotificationsRead, pushNotification]);

    useEffect(() => {
        clearNoticeTimer();
        if (!activeNotice || activeNotice.sticky) return clearNoticeTimer;
        noticeRemainingRef.current = activeNotice.duration;
        armNoticeTimer(activeNotice.duration);
        return clearNoticeTimer;
    }, [activeNotice, armNoticeTimer, clearNoticeTimer]);

    useEffect(() => {
        let ws;
        let reconnectTimeout;
        let unmounted = false;

        const connect = () => {
            const wsUrl = new URL(API_BASE);
            wsUrl.protocol = wsUrl.protocol === 'https:' ? 'wss:' : 'ws:';
            wsUrl.pathname = '/api/ws/tasks';
            ws = new WebSocket(wsUrl.toString());

            ws.onopen = () => {
                setIsConnected(true);
                if (backendConnectionRef.current === false) {
                    pushNotification({ level: 'success', source: 'Runtime', title: 'Desktop service reconnected', message: 'Frontend and backend are connected again.' });
                    // The initial media request may have failed while the backend
                    // was still starting. Rehydrate the library as soon as the
                    // service proves it is reachable again.
                    window.dispatchEvent(new Event('media-needs-refresh'));
                }
                backendConnectionRef.current = true;
                fetchQueueState();
            };
            ws.onclose = () => {
                setIsConnected(false);
                if (backendConnectionRef.current === true) {
                    pushNotification({ level: 'error', source: 'Runtime', title: 'Desktop service disconnected', message: 'The frontend lost its backend connection.', sticky: true });
                }
                backendConnectionRef.current = false;
                if (!unmounted) reconnectTimeout = window.setTimeout(connect, 3000);
            };
            ws.onerror = () => ws.close();
            ws.onmessage = (event) => {
                let data;
                try {
                    data = JSON.parse(event.data);
                } catch {
                    return;
                }

                if (data.status === 'running') {
                    setActiveTask(data);
                    if (data.progress === 0) appendLog(data);
                    return;
                }

                appendLog(data);

                if (data.status === 'task_complete') {
                    fetchQueueState();
                    if (data.task?.meta?.affects_media) {
                        window.dispatchEvent(new Event('media-needs-refresh'));
                    }
                    return;
                }

                if (data.status === 'idle') {
                    setActiveTask(null);
                    fetchQueueState();
                    return;
                }

                if (['success', 'warning', 'error', 'critical'].includes(data.status)) {
                    pushNotification({
                        level: data.status,
                        source: 'Task Engine',
                        title: data.status === 'success' ? 'Operation completed' : 'Operation update',
                        message: data.message,
                        sticky: ['error', 'critical'].includes(data.status),
                    });
                    fetchQueueState();
                }
            };
        };

        connect();
        return () => {
            unmounted = true;
            if (ws) {
                ws.onclose = null;
                ws.close();
            }
            window.clearTimeout(reconnectTimeout);
        };
    }, [appendLog, fetchQueueState, pushNotification]);

    const toggleDrawer = (drawer) => {
        const nextDrawer = activeDrawer === drawer ? null : drawer;
        setActiveDrawer(nextDrawer);
        if (nextDrawer === 'notifications') markNotificationsRead();
    };

    const pauseNoticeTimer = () => {
        if (!activeNotice || activeNotice.sticky) return;
        noticeRemainingRef.current = Math.max(0, noticeDeadlineRef.current - Date.now());
        clearNoticeTimer();
    };

    const resumeNoticeTimer = () => {
        if (!activeNotice || activeNotice.sticky) return;
        armNoticeTimer(noticeRemainingRef.current);
    };

    const settleConfirmation = (accepted) => {
        if (!pendingConfirmation) return;
        pendingConfirmation.resolve?.(accepted);
        setPendingConfirmation(confirmationQueueRef.current.shift() || null);
    };

    const openFromButton = (event, drawer) => {
        event.stopPropagation();
        toggleDrawer(drawer);
    };

    const handlePauseToggle = async () => {
        const action = queueData.is_paused ? 'resume' : 'pause';
        const res = await fetch(`${API_BASE}/api/tasks/${action}`, { method: 'POST' });
        if (res.ok) fetchQueueState();
    };

    const handleCancelAll = async () => {
        const confirmed = await confirmActivity('Cancel all pending tasks in the queue?', {
            title: 'Clear task queue?',
            confirmLabel: 'Yes, clear',
            tone: 'danger',
        });
        if (!confirmed) return;
        const res = await fetch(`${API_BASE}/api/tasks/cancel_all`, { method: 'POST' });
        if (res.ok) fetchQueueState();
    };

    const handleKillCurrent = async () => {
        if (!queueData.current_task) return;
        const confirmed = await confirmActivity(`Stop the running task: "${queueData.current_task.name}"?`, {
            title: 'Stop current operation?',
            confirmLabel: 'Yes, stop',
            tone: 'danger',
        });
        if (!confirmed) return;
        const res = await fetch(`${API_BASE}/api/tasks/kill_current`, { method: 'POST' });
        if (res.ok) window.setTimeout(fetchQueueState, 500);
    };

    const handleDeleteTask = async (taskId) => {
        const res = await fetch(`${API_BASE}/api/tasks/${taskId}`, { method: 'DELETE' });
        if (res.ok) fetchQueueState();
    };

    const decidePairingRequest = async (request, decision) => {
        if (!request || pairingBusy) return;
        setPairingBusy(decision);
        try {
            const response = await fetch(`${API_BASE}/api/sync/pairing-requests/${encodeURIComponent(request.requestId)}/decision`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ decision }),
            });
            if (!response.ok) {
                const payload = await response.json().catch(() => ({}));
                throw new Error(payload.detail || `Device decision failed (${response.status}).`);
            }
            const pairingNoticeId = `pairing-${request.requestId}`;
            setActiveNotice(current => current?.id === pairingNoticeId ? null : current);
            setNotifications(current => current.filter(notice => notice.id !== pairingNoticeId));
            pushNotification({
                level: decision === 'approve' ? 'success' : decision === 'blacklist' ? 'warning' : 'info',
                source: 'Sync',
                title: decision === 'approve' ? 'Device approved' : decision === 'blacklist' ? 'Device blocked' : 'Connection rejected',
                message: request.name,
            });
            await fetchDeviceConnection();
        } catch (error) {
            pushNotification({ level: 'error', source: 'Sync', title: 'Device decision failed', message: error.message, sticky: true });
        } finally {
            setPairingBusy('');
        }
    };

    const retryUsbTunnel = async () => {
        try {
            const result = window.electronAPI?.sync?.retryUsbTunnel
                ? await window.electronAPI.sync.retryUsbTunnel()
                : await fetch(`${API_BASE}/api/sync/usb-retry`, { method: 'POST' }).then(response => response.json());
            pushNotification({
                level: result?.ready ? 'success' : 'warning',
                source: 'USB Sync',
                title: result?.ready ? 'USB transport ready' : 'USB transport unavailable',
                message: result?.ready ? `ADB reverse is ready on port ${result?.port || syncSnapshot.apiPort}.` : (result?.error || 'No authorized USB Android device is available.'),
            });
            await fetchDeviceConnection();
        } catch (error) {
            pushNotification({ level: 'error', source: 'USB Sync', title: 'USB retry failed', message: error.message, sticky: true });
        }
    };

    const operationLabel = queueData.current_task?.name || activeTask?.message || (queueData.queue.length ? `${queueData.queue.length} queued` : 'Idle');
    const currentProgress = activeTask?.progress;
    const pendingPairRequest = syncSnapshot.pendingRequests[0] || null;
    const onlinePeers = syncSnapshot.peers.filter(peer => {
        const lastSeen = Date.parse(peer?.lastSeenAt || '');
        return Number.isFinite(lastSeen) && Date.now() - lastSeen <= DEVICE_LINK_FRESH_MS;
    });
    const primaryPeer = onlinePeers[0] || null;
    const activeTransport = primaryPeer?.presence?.transport || (syncSnapshot.usbTunnelReady ? 'usb' : 'none');
    const syncLabel = onlinePeers.length
        ? `${onlinePeers.length} device${onlinePeers.length === 1 ? '' : 's'} online`
        : syncSnapshot.usbTunnelReady
            ? 'USB ready'
            : 'No device';
    const syncDetail = primaryPeer?.name || (syncSnapshot.usbDeviceConnected ? 'USB device detected' : 'Waiting for phone / tablet');

    const renderSummary = () => (
        <div className="activity-summary-grid">
            <button className="activity-summary-card activity-summary-card--operations" onClick={() => setActiveDrawer('operations')}>
                <div className="activity-summary-card__topline"><ActivityIcon /><span>OPERATIONS</span></div>
                <div className="activity-summary-card__value">{operationCount ? `${operationCount} active / queued` : 'No active work'}</div>
                <div className="activity-summary-card__detail">{operationLabel}</div>
                {currentProgress != null && <div className="activity-progress"><div style={{ width: `${currentProgress}%` }} /></div>}
            </button>

            <button className="activity-summary-card activity-summary-card--notifications" onClick={() => setActiveDrawer('notifications')}>
                <div className="activity-summary-card__topline"><span className="activity-letter-icon">N</span><span>NOTIFICATIONS</span></div>
                <div className="activity-summary-card__value">{unreadCount ? `${unreadCount} unread` : 'All caught up'}</div>
                <div className="activity-summary-card__detail">{notifications[0]?.message || 'No notifications yet'}</div>
            </button>

            <button className="activity-summary-card activity-summary-card--info" onClick={() => setActiveDrawer('info')}>
                <div className="activity-summary-card__topline"><InfoIcon /><span>INFORMATION</span></div>
                <div className="activity-summary-card__value">{isConnected ? 'System online' : 'Reconnecting'}</div>
                <div className="activity-summary-card__detail">Theme · {globalSettings?.theme || 'dark_default'} · {logs.length} recent system events</div>
            </button>
        </div>
    );

    const renderNotifications = () => (
        <div className="activity-notifications-list">
            {notifications.map(notice => <NotificationItem key={notice.id} notice={notice} />)}
            {notifications.length === 0 && <div className="activity-empty-state"><span className="activity-letter-icon activity-letter-icon--large">N</span><strong>No notifications yet</strong><span>Important messages from My Space will collect here.</span></div>}
        </div>
    );

    const renderOperations = () => (
        <div className="activity-operations-layout">
            <div className="activity-card activity-card--primary">
                <div className="activity-card__header">
                    <div><div className="activity-card__eyebrow">CURRENT OPERATION</div><div className="activity-card__title">{queueData.current_task?.name || 'No active operation'}</div></div>
                    {queueData.current_task && <button className="activity-icon-button activity-icon-button--danger" onClick={handleKillCurrent} title="Stop current operation"><OctagonIcon /></button>}
                </div>
                {queueData.current_task ? (
                    <>
                        <div className="activity-operation-message">{activeTask?.message || 'Preparing operation…'}</div>
                        <div className="activity-progress activity-progress--large"><div style={{ width: `${currentProgress ?? 0}%` }} /></div>
                        <div className="activity-operation-foot"><span>{currentProgress ?? 0}%</span><span>{queueData.active} worker active</span></div>
                    </>
                ) : <div className="activity-empty-inline">The queue is ready for the next job.</div>}
            </div>

            <div className="activity-card activity-card--queue">
                <div className="activity-card__header">
                    <div><div className="activity-card__eyebrow">QUEUE</div><div className="activity-card__title">{queueData.queue.length} waiting</div></div>
                    <div className="flex gap-2">
                        <button className="activity-icon-button" onClick={handlePauseToggle} title={queueData.is_paused ? 'Resume queue' : 'Pause queue'}>{queueData.is_paused ? <PlayIcon /> : <PauseIcon />}</button>
                        <button className="activity-icon-button activity-icon-button--danger" onClick={handleCancelAll} title="Clear pending queue"><Trash2Icon /></button>
                    </div>
                </div>
                {queueData.is_paused && <div className="activity-queue-paused">Queue paused</div>}
                <div className="activity-queue-list">
                    {queueData.queue.map(task => (
                        <div key={task.id} className="activity-queue-row">
                            <span>{task.name}</span>
                            <button className="activity-queue-row__remove" onClick={() => handleDeleteTask(task.id)} title="Remove from queue"><XIcon /></button>
                        </div>
                    ))}
                    {!queueData.queue.length && <div className="activity-empty-inline">No pending operations.</div>}
                </div>
            </div>
        </div>
    );

    const renderInfo = () => (
        <div className="activity-info-layout">
            <div className="activity-info-stats">
                <div className="activity-stat"><span>Task channel</span><strong className={isConnected ? 'activity-positive' : 'activity-negative'}>{isConnected ? 'LIVE' : 'RECONNECTING'}</strong></div>
                <div className="activity-stat"><span>Theme</span><strong>{globalSettings?.theme || 'dark_default'}</strong></div>
                <div className="activity-stat"><span>Status bar</span><strong>{globalSettings?.statusBarHeight ?? 48}px</strong></div>
                <div className="activity-stat"><span>Task concurrency</span><strong>{queueData.max_concurrent ?? 1}</strong></div>
            </div>
            <div className="activity-card activity-card--system-feed">
                <div className="activity-card__header"><div><div className="activity-card__eyebrow">SYSTEM FEED</div><div className="activity-card__title">Recent engine events</div></div></div>
                <div className="activity-system-feed">
                    {logs.map(log => (
                        <div key={log.id} className={`activity-system-row activity-system-row--${log.status || 'info'}`}>
                            <span>{log.timestamp || formatClock(Date.now())}</span>
                            <strong>{log.message}</strong>
                            {log.progress != null && <em>{log.progress}%</em>}
                        </div>
                    ))}
                    {!logs.length && <div className="activity-empty-inline">No recent engine events.</div>}
                </div>
            </div>
        </div>
    );

    const renderSync = () => (
        <div className="activity-sync-grid">
            <div className="activity-card activity-card--primary">
                <div className="activity-card__header">
                    <div><div className="activity-card__eyebrow">CONNECTION</div><div className="activity-card__title">{syncLabel}</div></div>
                    <span className={`activity-sync-status ${isDeviceConnected ? 'is-online' : ''}`}>{isDeviceConnected ? 'LIVE' : 'OFFLINE'}</span>
                </div>
                <div className="activity-sync-transport-row">
                    <span className={`activity-sync-transport ${syncSnapshot.usbTunnelReady ? 'is-online' : ''}`}><UsbIcon /> USB {syncSnapshot.usbTunnelReady ? 'ready' : 'idle'}</span>
                    <span className={`activity-sync-transport ${onlinePeers.some(peer => peer?.presence?.transport === 'wifi') ? 'is-online' : ''}`}><WifiIcon /> Wi-Fi {onlinePeers.some(peer => peer?.presence?.transport === 'wifi') ? 'active' : 'idle'}</span>
                </div>
                {syncSnapshot.usbError ? <div className="activity-sync-error">{syncSnapshot.usbError}</div> : null}
                <button className="activity-text-button" type="button" onClick={retryUsbTunnel}>Retry USB tunnel</button>
            </div>
            <div className="activity-card activity-card--queue">
                <div className="activity-card__header"><div><div className="activity-card__eyebrow">TRUSTED DEVICES</div><div className="activity-card__title">{syncSnapshot.peers.length} paired</div></div><span>{onlinePeers.length} online</span></div>
                <div className="activity-sync-peer-list">
                    {syncSnapshot.peers.slice(0, 6).map(peer => {
                        const live = onlinePeers.some(item => item.deviceId === peer.deviceId);
                        return <div className="activity-sync-peer" key={peer.deviceId}><span className={`activity-sync-peer__dot ${live ? 'is-online' : ''}`} /><strong>{peer.name}</strong><small>{peer?.presence?.transport || 'saved'} · {live ? 'connected' : 'offline'}</small></div>;
                    })}
                    {!syncSnapshot.peers.length && <div className="activity-empty-inline">No trusted devices yet.</div>}
                </div>
            </div>
        </div>
    );

    const drawerMeta = {
        summary: { eyebrow: 'ACTIVITY CENTER', title: 'My Space at a glance', description: 'Operations, messages, and system information in one place.' },
        notifications: { eyebrow: 'NOTIFICATIONS', title: 'Recent messages', description: `Newest first · up to ${MAX_NOTIFICATIONS} kept in this session.` },
        operations: { eyebrow: 'OPERATIONS', title: 'Task engine', description: 'Current work and queued jobs stay separate from notifications.' },
        sync: { eyebrow: 'SYNC & DEVICES', title: 'Connections', description: 'USB, Wi-Fi, trusted devices, and pairing requests stay available from every section.' },
        info: { eyebrow: 'INFORMATION', title: 'System context', description: 'Runtime state and technical feed without mixing it into user alerts.' },
    };

    const roundedUI = globalSettings?.roundedUI || {};
    const activityBarOverride = roundedUI.overrides?.activityBar || 'inherit';
    const activityBarRounded = activityBarOverride === 'on' || (activityBarOverride === 'inherit' && roundedUI.enabled);
    const activityBarRadius = Math.max(0, Math.min(32, Number(roundedUI.radius ?? 16) || 0));

    return (
        <div className={`${inFlow ? 'relative flex-shrink-0' : 'fixed bottom-0'} w-full z-[100] flex flex-col pointer-events-none ${viewerFocusHidden ? 'hidden' : ''}`}>
            {collapsed && (
                <motion.button
                    initial={{ opacity: 0 }} animate={{ opacity: 1 }}
                    onClick={() => setCollapsed(false)}
                    className="activity-collapsed-line pointer-events-auto"
                    title="Restore Activity Center"
                />
            )}

            <div style={{ display: collapsed ? 'none' : 'block' }} className="w-full">
                <AnimatePresence mode="wait">
                    {activeDrawer && (
                        <motion.section
                            key={activeDrawer}
                            initial={{ height: 0, opacity: 0, y: 18 }}
                            animate={{ height: 390, opacity: 1, y: 0 }}
                            exit={{ height: 0, opacity: 0, y: 18 }}
                            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
                            className={`activity-drawer activity-drawer--${activeDrawer} ${activityBarRounded ? 'activity-drawer--rounded' : ''} pointer-events-auto`}
                            style={{
                                ...(activityBarRounded ? { '--activity-bar-radius': `${activityBarRadius}px` } : {}),
                                ...(inFlow ? {
                                    position: 'absolute',
                                    left: 0,
                                    right: 0,
                                    bottom: `${(globalSettings?.statusBarHeight ?? 48) + (activityBarRounded ? 8 : 0)}px`,
                                } : {}),
                            }}
                            data-drawer={activeDrawer}
                        >
                            <DrawerHeader
                                {...drawerMeta[activeDrawer]}
                                onClose={() => setActiveDrawer(null)}
                                actions={activeDrawer === 'notifications' ? (
                                    <>
                                        <button className="activity-text-button" onClick={() => setNotifications(prev => prev.map(item => ({ ...item, read: true })))}>Mark all read</button>
                                        <button className="activity-text-button activity-text-button--danger" onClick={() => { setNotifications([]); setActiveNotice(null); }}>Clear</button>
                                    </>
                                ) : null}
                            />
                            <div className="activity-drawer__body">
                                {activeDrawer === 'summary' && renderSummary()}
                                {activeDrawer === 'notifications' && renderNotifications()}
                                {activeDrawer === 'operations' && renderOperations()}
                                {activeDrawer === 'sync' && renderSync()}
                                {activeDrawer === 'info' && renderInfo()}
                            </div>
                        </motion.section>
                    )}
                </AnimatePresence>

                <div
                    className={`activity-bar pointer-events-auto ${activityBarRounded ? 'activity-bar--rounded' : ''}`}
                    style={{
                        height: `${globalSettings?.statusBarHeight ?? 48}px`,
                        '--activity-bar-radius': `${activityBarRadius}px`
                    }}
                    onClick={() => toggleDrawer('summary')}
                    role="group"
                    aria-label="Activity Center"
                >
                    <div
                        id="status-bar-portal-target"
                        className="activity-bar__context"
                        onClick={(event) => {
                            event.stopPropagation();
                            toggleDrawer('summary');
                        }}
                    />

                    <button
                        type="button"
                        className={`activity-sync-strip ${isDeviceConnected ? 'is-online' : ''} ${syncSnapshot.pendingRequests.length ? 'has-request' : ''}`}
                        onClick={(event) => openFromButton(event, 'sync')}
                        title={`${syncLabel} · ${syncDetail}`}
                        aria-label={`Sync and devices: ${syncLabel}. ${syncDetail}`}
                        aria-expanded={activeDrawer === 'sync'}
                    >
                        <span className="activity-sync-strip__icon">{activeTransport === 'usb' ? <UsbIcon /> : activeTransport === 'wifi' ? <WifiIcon /> : <LinkIcon />}</span>
                        <span className="activity-sync-strip__copy"><strong>{syncLabel}</strong><small>{syncDetail}</small></span>
                        {syncSnapshot.pendingRequests.length ? <b>{syncSnapshot.pendingRequests.length}</b> : null}
                    </button>

                    <AnimatePresence mode="wait">
                        {pendingConfirmation ? (
                            <motion.div
                                key={`confirm-${pendingConfirmation.id}`}
                                initial={{ opacity: 0, y: 10, scale: 0.98 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: 8, scale: 0.98 }}
                                className={`activity-confirmation activity-confirmation--${pendingConfirmation.tone || 'warning'}`}
                                onClick={(event) => event.stopPropagation()}
                                role="alertdialog"
                                aria-modal="false"
                                aria-label={pendingConfirmation.title}
                            >
                                <div className="activity-confirmation__copy">
                                    <span>{pendingConfirmation.title}</span>
                                    <strong>{pendingConfirmation.message}</strong>
                                </div>
                                <div className="activity-confirmation__actions">
                                    <button className="activity-confirmation__button activity-confirmation__button--cancel" onClick={() => settleConfirmation(false)}>{pendingConfirmation.cancelLabel}</button>
                                    <button className="activity-confirmation__button activity-confirmation__button--confirm" onClick={() => settleConfirmation(true)}>{pendingConfirmation.confirmLabel}</button>
                                </div>
                            </motion.div>
                        ) : pendingPairRequest ? (
                            <motion.div
                                key={`pair-${pendingPairRequest.requestId}`}
                                initial={{ opacity: 0, y: 10, scale: 0.98 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: 8, scale: 0.98 }}
                                className="activity-confirmation activity-confirmation--sync"
                                onClick={(event) => event.stopPropagation()}
                                role="alertdialog"
                                aria-modal="false"
                                aria-label="New device connection request"
                            >
                                <div className="activity-confirmation__copy">
                                    <span>NEW DEVICE</span>
                                    <strong>{pendingPairRequest.name} wants to connect · {String(pendingPairRequest.transport || 'wifi').toUpperCase()} · {pendingPairRequest.clientHost || 'local network'}{syncSnapshot.pendingRequests.length > 1 ? ` · +${syncSnapshot.pendingRequests.length - 1} waiting` : ''}</strong>
                                </div>
                                <div className="activity-confirmation__actions">
                                    <button className="activity-confirmation__button activity-confirmation__button--cancel" disabled={Boolean(pairingBusy)} onClick={() => decidePairingRequest(pendingPairRequest, 'reject')}>Reject</button>
                                    <button className="activity-confirmation__button activity-confirmation__button--block" disabled={Boolean(pairingBusy)} onClick={() => decidePairingRequest(pendingPairRequest, 'blacklist')}>Blacklist</button>
                                    <button className="activity-confirmation__button activity-confirmation__button--confirm" disabled={Boolean(pairingBusy)} onClick={() => decidePairingRequest(pendingPairRequest, 'approve')}>Accept & save</button>
                                </div>
                            </motion.div>
                        ) : activeNotice ? (
                            <motion.div
                                key={activeNotice.id}
                                initial={{ opacity: 0, y: 10, scale: 0.98 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                exit={{ opacity: 0, y: 8, scale: 0.98 }}
                                className={`activity-live-notice activity-live-notice--${activeNotice.level}`}
                                onClick={(event) => event.stopPropagation()}
                                onMouseEnter={pauseNoticeTimer}
                                onMouseLeave={resumeNoticeTimer}
                            >
                                <div className="activity-live-notice__pulse" />
                                <div className="activity-live-notice__copy">
                                    <span>{activeNotice.title || activeNotice.source}</span>
                                    <strong>{activeNotice.message}</strong>
                                </div>
                                {activeNotice.sticky && <button className="activity-live-notice__dismiss" onClick={() => setActiveNotice(null)} title="Dismiss"><XIcon /></button>}
                            </motion.div>
                        ) : null}
                    </AnimatePresence>

                    <div className="activity-bar__controls" onClick={(event) => event.stopPropagation()}>
                        <button
                            type="button"
                            className={`activity-summary-chevron ${activeDrawer === 'summary' ? 'is-open' : ''}`}
                            onClick={(event) => openFromButton(event, 'summary')}
                            title="Summary"
                            aria-label="Activity Center summary"
                            aria-expanded={activeDrawer === 'summary'}
                        >
                            <ChevronUpIcon />
                        </button>
                        <button
                            className={`activity-bar-control ${activeDrawer === 'info' ? 'is-active' : ''}`}
                            onClick={(event) => openFromButton(event, 'info')}
                            title="Information"
                            aria-label="Information"
                            aria-expanded={activeDrawer === 'info'}
                        >
                            <InfoIcon />
                        </button>

                        <button
                            className={`activity-notification-button ${activeDrawer === 'notifications' ? 'is-active' : ''} ${unreadCount ? 'has-unread' : ''}`}
                            onClick={(event) => openFromButton(event, 'notifications')}
                            title="Notifications"
                            aria-label={`${unreadCount} unread notifications`}
                            aria-expanded={activeDrawer === 'notifications'}
                        >
                            <span>N</span>
                            {unreadCount > 0 && <b>{unreadCount > 9 ? '9+' : unreadCount}</b>}
                        </button>
                        <div
                            className="activity-connection-indicator"
                            title={`Frontend ↔ backend: ${isConnected ? 'connected' : 'disconnected'} · PC ↔ tablet: ${isConnected && isDeviceConnected ? 'connected' : 'disconnected'}`}
                            role="status"
                            aria-label={`Frontend to backend ${isConnected ? 'connected' : 'disconnected'}; PC to tablet ${isConnected && isDeviceConnected ? 'connected' : 'disconnected'}`}
                        >
                            <span className={`activity-connection-indicator__outer ${isConnected ? 'is-connected' : ''}`}>
                                <span className={`activity-connection-indicator__inner ${isConnected && isDeviceConnected ? 'is-connected' : ''}`} />
                            </span>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
