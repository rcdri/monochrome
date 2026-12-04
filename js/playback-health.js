const PLAYBACK_TIMEOUT_MS = 15000;

function makeTimeoutError() {
    return Object.assign(new Error('Audio did not start in time. Press Play to retry.'), { code: 'PLAYBACK_TIMEOUT' });
}

export async function playWithTimeout(element, { timeoutMs = PLAYBACK_TIMEOUT_MS, signal, onTimeout } = {}) {
    signal?.throwIfAborted();
    let timeout;
    let onAbort;
    try {
        await new Promise((resolve, reject) => {
            onAbort = () => reject(signal.reason);
            signal?.addEventListener('abort', onAbort, { once: true });
            timeout = setTimeout(() => {
                reject(makeTimeoutError());
                onTimeout?.();
            }, timeoutMs);
            Promise.resolve(element.play()).then(resolve, reject);
        });
    } finally {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', onAbort);
    }
}

export function watchForBufferingStall(element, { isCurrent, onTimeout, timeoutMs = PLAYBACK_TIMEOUT_MS }) {
    let timeout;
    const clear = () => {
        clearTimeout(timeout);
        timeout = undefined;
    };
    const isStarved = () => isCurrent() && !element.paused && !element.ended && element.readyState < 3;
    const wait = () => {
        if (timeout !== undefined || !isStarved()) return;
        const stalledAt = element.currentTime;
        timeout = setTimeout(() => {
            clear();
            if (isStarved() && element.currentTime === stalledAt) onTimeout();
        }, timeoutMs);
    };
    const startEvents = ['waiting', 'stalled'];
    const resetEvents = ['playing', 'canplay', 'pause', 'ended', 'emptied', 'error'];
    startEvents.forEach((event) => element.addEventListener(event, wait));
    resetEvents.forEach((event) => element.addEventListener(event, clear));
    return () => {
        clear();
        startEvents.forEach((event) => element.removeEventListener(event, wait));
        resetEvents.forEach((event) => element.removeEventListener(event, clear));
    };
}
