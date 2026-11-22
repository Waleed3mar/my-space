import { useEffect, useRef } from 'react';

const dialogFocusStack = [];

const FOCUSABLE_SELECTOR = [
    'button:not([disabled])',
    '[href]',
    'input:not([disabled])',
    'select:not([disabled])',
    'textarea:not([disabled])',
    '[tabindex]:not([tabindex="-1"])',
].join(', ');

export function useDialogFocus({
    isOpen,
    containerRef,
    initialFocusRef = null,
    onClose,
    enabled = true,
}) {
    const returnFocusRef = useRef(null);
    const onCloseRef = useRef(onClose);
    const dialogTokenRef = useRef(null);
    if (dialogTokenRef.current === null) dialogTokenRef.current = {};

    useEffect(() => {
        onCloseRef.current = onClose;
    }, [onClose]);

    useEffect(() => {
        if (!isOpen) return undefined;
        const token = dialogTokenRef.current;
        dialogFocusStack.push(token);
        returnFocusRef.current = document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null;

        return () => {
            const stackIndex = dialogFocusStack.lastIndexOf(token);
            if (stackIndex !== -1) dialogFocusStack.splice(stackIndex, 1);
            const target = returnFocusRef.current;
            if (target?.isConnected) target.focus();
        };
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen || !enabled) return undefined;

        const frame = window.requestAnimationFrame(() => {
            (initialFocusRef?.current || containerRef.current)?.focus?.();
        });

        const handleKeyDown = (event) => {
            if (dialogFocusStack[dialogFocusStack.length - 1] !== dialogTokenRef.current) return;
            const container = containerRef.current;
            if (!container) return;
            if (event.key === 'Escape') {
                event.preventDefault();
                event.stopPropagation();
                onCloseRef.current?.();
                return;
            }
            if (event.key !== 'Tab') return;

            const focusable = [...container.querySelectorAll(FOCUSABLE_SELECTOR)]
                .filter(node => node instanceof HTMLElement && node.offsetParent !== null);
            if (!focusable.length) {
                event.preventDefault();
                container.focus();
                return;
            }

            const first = focusable[0];
            const last = focusable[focusable.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };

        window.addEventListener('keydown', handleKeyDown, true);
        return () => {
            window.cancelAnimationFrame(frame);
            window.removeEventListener('keydown', handleKeyDown, true);
        };
    }, [isOpen, enabled, containerRef, initialFocusRef]);
}
