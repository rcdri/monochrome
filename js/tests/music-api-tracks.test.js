import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../api.js', () => {
    return {
        LosslessAPI: class {
            searchTracks = vi.fn().mockResolvedValue({ items: [] });
            searchVideos = vi.fn().mockResolvedValue({ items: [] });
            searchArtists = vi.fn().mockResolvedValue({ items: [] });
            searchAlbums = vi.fn().mockResolvedValue({ items: [] });
            searchPlaylists = vi.fn().mockResolvedValue({ items: [] });
            getStreamUrl = vi.fn().mockResolvedValue({ url: 'https://tidal.com/stream' });
            getAlbum = vi.fn().mockResolvedValue({ album: {}, tracks: [] });
            getArtist = vi.fn().mockResolvedValue({ name: 'Artist' });
            clearCache = vi.fn().mockResolvedValue();
        },
    };
});

// Provide localStorage polyfill for node test environment
if (typeof globalThis.localStorage === 'undefined') {
    const store = new Map();
    globalThis.localStorage = {
        getItem: (k) => store.get(k) || null,
        setItem: (k, v) => store.set(k, String(v)),
        removeItem: (k) => store.delete(k),
        clear: () => store.clear(),
    };
}

import { MusicAPI } from '../music-api.js';

describe('MusicAPI primary search and streaming integration', () => {
    let api;

    beforeEach(() => {
        // Create fresh instance with mock settings
        api = new MusicAPI({
            apiBaseUrl: 'https://api.tidal.com',
            apiToken: 'mock-token',
        });
    });

    it('uses tracksStreamerAPI as primary search', async () => {
        const mockTracksResult = {
            tracks: {
                items: [
                    {
                        id: 'tracks:track:101',
                        trackId: '101',
                        tracksTrackId: '101',
                        title: 'Song From Tracks Streamer',
                        artist: { name: 'Artist A' },
                        album: { releaseId: '201' },
                    },
                ],
                totalNumberOfItems: 1,
            },
            albums: { items: [], totalNumberOfItems: 0 },
            artists: { items: [], totalNumberOfItems: 0 },
            playlists: { items: [], totalNumberOfItems: 0 },
            videos: { items: [], totalNumberOfItems: 0 },
        };

        const searchSpy = vi.spyOn(api.tracksStreamerAPI, 'search').mockResolvedValueOnce(mockTracksResult);
        const appleSearchSpy = vi.spyOn(api.appleMusicSearchAPI, 'search');

        const results = await api.search('Song From Tracks Streamer');

        expect(searchSpy).toHaveBeenCalledWith('Song From Tracks Streamer', {});
        expect(appleSearchSpy).not.toHaveBeenCalled();
        expect(results.tracks.items[0].title).toBe('Song From Tracks Streamer');
    });

    it('falls back to Apple Music when tracksStreamerAPI search fails', async () => {
        vi.spyOn(api.tracksStreamerAPI, 'search').mockRejectedValueOnce(new Error('Network error'));
        const appleSearchSpy = vi.spyOn(api.appleMusicSearchAPI, 'search').mockResolvedValueOnce({
            results: {
                songs: {
                    data: [
                        {
                            id: '999',
                            type: 'songs',
                            attributes: { name: 'Apple Song', artistName: 'Apple Artist' },
                        },
                    ],
                },
            },
        });

        const results = await api.search('Apple Song');

        expect(appleSearchSpy).toHaveBeenCalled();
        expect(results.tracks.items.length).toBe(1);
        expect(results.tracks.items[0].title).toBe('Apple Song');
    });

    it('opens a cold Tracks autocomplete result with the title and artist already returned by search', async () => {
        const track = {
            id: '154014574633291776',
            tracksTrackId: '154014574633291776',
            title: 'Beautiful Things',
            artist: { name: 'Benson Boone' },
        };
        const items = [
            { kind: 'term', searchTerm: 'Beautiful' },
            { kind: 'song', track },
        ];
        vi.spyOn(api.tracksStreamerAPI, 'suggestions').mockResolvedValueOnce(items);
        await expect(api.searchSuggestions('Beautiful')).resolves.toEqual(items);
        const metadata = vi.fn();
        api.tidalAPI.getTrackMetadata = metadata;
        await expect(api.getTrackMetadata(track.id)).resolves.toEqual(track);
        expect(metadata).not.toHaveBeenCalled();
    });

    it('tries Apple when Tracks suggestions contain no songs and remembers the returned metadata', async () => {
        const term = { kind: 'term', searchTerm: 'Beautiful' };
        const track = { provider: 'apple', id: 'apple:track:42', appleMusicId: '42', title: 'Beautiful' };
        const items = [term, { kind: 'song', track }];
        vi.spyOn(api.tracksStreamerAPI, 'suggestions').mockResolvedValueOnce([term]);
        vi.spyOn(api.appleMusicSearchAPI, 'suggestions').mockResolvedValueOnce(items);
        const fetchTrack = vi.spyOn(api.appleMusicSearchAPI, 'track');
        await expect(api.searchSuggestions('Beautiful')).resolves.toEqual(items);
        await expect(api.getTrackMetadata('42', 'apple')).resolves.toEqual(track);
        expect(fetchTrack).not.toHaveBeenCalled();
    });

    it('preserves a Tracks query suggestion when the secondary provider is unavailable', async () => {
        const items = [{ kind: 'term', searchTerm: 'Beautiful' }];
        vi.spyOn(api.tracksStreamerAPI, 'suggestions').mockResolvedValueOnce(items);
        vi.spyOn(api.appleMusicSearchAPI, 'suggestions').mockRejectedValueOnce(new Error('offline'));
        await expect(api.searchSuggestions('Beautiful')).resolves.toEqual(items);
    });

    it('does not send an aborted search to the secondary provider', async () => {
        const error = new DOMException('Request cancelled', 'AbortError');
        vi.spyOn(api.tracksStreamerAPI, 'suggestions').mockRejectedValueOnce(error);
        const fallback = vi.spyOn(api.appleMusicSearchAPI, 'suggestions');
        await expect(api.searchSuggestions('Beautiful')).rejects.toBe(error);
        expect(fallback).not.toHaveBeenCalled();
    });

    it('preserves existing bare Tracks links when there is no session cache', async () => {
        await expect(api.getTrackMetadata('154014574633291776')).resolves.toMatchObject({
            tracksTrackId: '154014574633291776',
            url: 'https://tracks.monochrome.st/track/154014574633291776',
            provider: 'tracks',
        });
    });

    it('uses tracksStreamerAPI as primary streaming for any track', async () => {
        const resolveSpy = vi.spyOn(api.tracksStreamerAPI, 'resolveTrackStream').mockResolvedValueOnce({
            url: 'https://tracks.monochrome.st/track/101',
            sourceUrl: 'https://tracks.monochrome.st/track/101',
            provider: 'monochrome',
            quality: 'LOSSLESS',
            qualityDisplay: 'FLAC',
            playbackType: 'direct',
            mediaMimeType: 'audio/flac',
            lossless: true,
        });

        const tidalStreamSpy = vi.spyOn(api.tidalAPI, 'getStreamUrl');

        const streamInfo = await api.getStreamUrl('101', 'LOSSLESS', {
            track: { title: 'Some Song', artist: { name: 'Some Artist' } },
        });

        expect(resolveSpy).toHaveBeenCalled();
        expect(tidalStreamSpy).not.toHaveBeenCalled();
        expect(streamInfo.url).toBe('https://tracks.monochrome.st/track/101');
        expect(streamInfo.provider).toBe('monochrome');
    });

    it('does not invent a Tracks endpoint URL for an unresolved foreign track', async () => {
        const resolve = vi.spyOn(api.tracksStreamerAPI, 'resolveTrackStream').mockResolvedValueOnce(null);
        const getStream = vi.spyOn(api.tracksStreamerAPI, 'getStreamUrl');
        try {
            await expect(
                api.getStreamUrl('apple:123', 'LOSSLESS', { track: { provider: 'apple' } })
            ).rejects.toMatchObject({
                code: 'NO_PLAYABLE_MATCH',
            });
            expect(getStream).not.toHaveBeenCalled();
        } finally {
            resolve.mockRestore();
            getStream.mockRestore();
        }
    });

    it('uses the existing Tracks artist lookup rather than sending Tracks IDs to TIDAL', async () => {
        const seed = { id: 'tracks:track:101', provider: 'tracks', artists: [{ tracksArtistId: '201' }] };
        const other = { id: 'tracks:track:102', provider: 'tracks' };
        const artist = vi.spyOn(api, 'getArtist').mockResolvedValueOnce({ tracks: [seed, other, other] });
        const tidal = vi.fn();
        api.tidalAPI.getRecommendedTracksForPlaylist = tidal;
        const results = await api.getRecommendedTracksForPlaylist([seed]);
        expect(artist).toHaveBeenCalledWith('201', 'tracks');
        expect(tidal).not.toHaveBeenCalled();
        expect(results).toEqual([other]);
    });

    it('can open an uncached Tracks ID without a missing URL constant', async () => {
        await expect(api.getTrackMetadata('tracks:track:101')).resolves.toMatchObject({
            tracksTrackId: '101',
            url: 'https://tracks.monochrome.st/track/101',
        });
    });

    it('fetches albums via tracksStreamerAPI when id has tracks prefix or provider', async () => {
        const mockAlbum = {
            album: {
                id: 'tracks:album:155142458219433984',
                releaseId: '155142458219433984',
                title: 'RAM',
            },
            tracks: [],
        };

        const getAlbumSpy = vi.spyOn(api.tracksStreamerAPI, 'getAlbum').mockResolvedValueOnce(mockAlbum);
        const result = await api.getAlbum('155142458219433984', 'tracks');

        expect(getAlbumSpy).toHaveBeenCalledWith('155142458219433984');
        expect(result.album.title).toBe('RAM');
    });

    it('fetches artists via tracksStreamerAPI when id has tracks provider', async () => {
        const mockArtist = {
            id: 'tracks:artist:153542153123926016',
            artistId: '153542153123926016',
            name: 'Daft Punk',
            tracks: [{ id: '1', title: 'One More Time' }],
        };

        const getArtistSpy = vi.spyOn(api.tracksStreamerAPI, 'getArtist').mockResolvedValueOnce(mockArtist);
        const result = await api.getArtist('153542153123926016', 'tracks');

        expect(getArtistSpy).toHaveBeenCalledWith('153542153123926016');
        expect(result.name).toBe('Daft Punk');
    });
});
