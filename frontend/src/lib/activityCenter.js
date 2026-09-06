export const ACTIVITY_EVENT = 'my-space-activity';
export const ACTIVITY_OPEN_EVENT = 'my-space-activity-open';

const emit = (name, detail) => {
    if (typeof window === 'undefined') return;
    window.dispatchEvent(new CustomEvent(name, { detail }));
};

export const notifyActivity = (message, options = {}) => {
    const payload = typeof message === 'object' && message !== null
        ? message
        : { ...options, message };

    emit(ACTIVITY_EVENT, {
        type: 'notification',
        level: payload.level || 'info',
        title: payload.title || '',
        message: payload.message || '',
        source: payload.source || 'My Space',
        sticky: payload.sticky,
        duration: payload.duration,
        actionLabel: payload.actionLabel,
        onAction: payload.onAction,
    });
};

export const openActivityDrawer = (drawer = 'summary') => {
    emit(ACTIVITY_OPEN_EVENT, { drawer });
};

export const toggleActivityDrawer = (drawer = 'summary') => {
    emit(ACTIVITY_OPEN_EVENT, { drawer, toggle: true });
};

export const confirmActivity = (message, options = {}) => new Promise((resolve) => {
    emit(ACTIVITY_EVENT, {
        type: 'confirmation',
        id: `${Date.now()}-${Math.random()}`,
        title: options.title || 'Confirm action',
        message,
        confirmLabel: options.confirmLabel || 'Yes',
        cancelLabel: options.cancelLabel || 'Cancel',
        tone: options.tone || 'warning',
        resolve,
    });
});
