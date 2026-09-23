// One backend origin for Electron, local browser mode, and LAN clients.
// VITE_API_BASE can override the whole URL for packaged/custom deployments.
const configuredBase = String(import.meta.env.VITE_API_BASE || '').trim().replace(/\/+$/, '');
const configuredPort = String(import.meta.env.VITE_API_PORT || '18472').trim();
export const API_BASE = configuredBase || `http://${window.location.hostname}:${configuredPort}`;

let apiCredentialsInstalled = false;
export const installApiCredentials = () => {
    if (apiCredentialsInstalled || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
    apiCredentialsInstalled = true;
    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, init = {}) => {
        let target = '';
        if (typeof input === 'string') target = input;
        else if (input instanceof URL) target = input.toString();
        else if (input && typeof input.url === 'string') target = input.url;

        if (target.startsWith(API_BASE)) {
            return nativeFetch(input, {
                ...init,
                credentials: init.credentials || 'include',
            });
        }
        return nativeFetch(input, init);
    };
};
