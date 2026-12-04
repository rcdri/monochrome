import { afterEach, describe, expect, it, vi } from 'vitest';
import { playWithTimeout, watchForBufferingStall } from '../playback-health.js';

afterEach(() => vi.useRealTimers());

describe('playback health', () => {
    it('times out a stalled native start and cancels that attempt', async () => {
        vi.useFakeTimers();
        const onTimeout = vi.fn();
        const result = playWithTimeout({ play: () => new Promise(() => {}) }, { timeoutMs: 100, onTimeout });
        const assertion = expect(result).rejects.toMatchObject({ code: 'PLAYBACK_TIMEOUT' });
        await vi.advanceTimersByTimeAsync(100);
        await assertion;
        expect(onTimeout).toHaveBeenCalledOnce();
    });

    it('does not pause a newer attempt when the previous play is aborted', async () => {
        vi.useFakeTimers();
        const onTimeout = vi.fn();
        const controller = new AbortController();
        const result = playWithTimeout(
            { play: () => new Promise(() => {}) },
            {
                timeoutMs: 100,
                signal: controller.signal,
                onTimeout,
            }
        );
        const assertion = expect(result).rejects.toMatchObject({ name: 'AbortError' });
        controller.abort();
        await assertion;
        await vi.advanceTimersByTimeAsync(100);
        expect(onTimeout).not.toHaveBeenCalled();
    });

    it('keeps native autoplay errors distinct from timeouts', async () => {
        const error = new DOMException('Gesture required', 'NotAllowedError');
        await expect(playWithTimeout({ play: () => Promise.reject(error) })).rejects.toBe(error);
    });

    it('clears the rebuffer deadline on recovery and reports a sustained active stall', async () => {
        vi.useFakeTimers();
        const media = Object.assign(new EventTarget(), {
            readyState: 2,
            currentTime: 3,
            paused: false,
            ended: false,
        });
        const onTimeout = vi.fn();
        let isCurrent = true;
        const stop = watchForBufferingStall(media, { isCurrent: () => isCurrent, timeoutMs: 100, onTimeout });
        media.dispatchEvent(new Event('waiting'));
        media.dispatchEvent(new Event('canplay'));
        await vi.advanceTimersByTimeAsync(100);
        expect(onTimeout).not.toHaveBeenCalled();

        media.dispatchEvent(new Event('waiting'));
        isCurrent = false;
        await vi.advanceTimersByTimeAsync(100);
        expect(onTimeout).not.toHaveBeenCalled();

        isCurrent = true;
        media.dispatchEvent(new Event('waiting'));
        media.dispatchEvent(new Event('stalled'));
        await vi.advanceTimersByTimeAsync(100);
        expect(onTimeout).toHaveBeenCalledOnce();
        stop();
    });
});
