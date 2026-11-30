import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { XtreamService } from '../src/services/XtreamService';
import { StreamingPlaylistParser } from '../src/services/StreamingPlaylistParser';

test('XtreamService VOD/Series group fidelity and lazy getVodInfo / getSeriesInfo hydration', async (t) => {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    const action = u.searchParams.get('action');
    res.setHeader('Content-Type', 'application/json');

    if (action === 'get_vod_categories') {
      res.end(
        JSON.stringify([
          { category_id: '20', category_name: 'EN | 4K Cinema' },
          { category_id: '10', category_name: 'AL | Filma Shqip' },
        ])
      );
      return;
    }
    if (action === 'get_vod_streams') {
      res.end(
        JSON.stringify([
          { stream_id: 501, name: 'Breaking News Drama', category_id: '10', container_extension: 'mkv' },
          { stream_id: 502, name: 'Interstellar', category_id: '20', container_extension: 'mp4', rating: '8.7', year: '2014' },
        ])
      );
      return;
    }
    if (action === 'get_series_categories') {
      res.end(
        JSON.stringify([
          { category_id: '30', category_name: 'HBO Originals' },
          { category_id: '40', category_name: 'Sci-Fi Boxsets' },
        ])
      );
      return;
    }
    if (action === 'get_series') {
      res.end(
        JSON.stringify([
          { series_id: 901, name: 'The Last Horizon', category_id: '40', genre: 'Sci-Fi / Thriller', releaseDate: '2025-03-10' },
        ])
      );
      return;
    }
    if (action === 'get_vod_info') {
      res.end(
        JSON.stringify({
          info: {
            plot: 'Authentic provider plot.',
            director: 'Christopher Nolan',
            cast: 'Matthew McConaughey, Anne Hathaway',
            duration_secs: 10140,
            duration: '02:49:00',
            rating: '8.7',
          },
          movie_data: { stream_id: 502, container_extension: 'mkv' },
        })
      );
      return;
    }
    if (action === 'get_series_info') {
      res.end(
        JSON.stringify({
          info: {
            plot: 'Deep space expedition.',
            director: 'Elena Rostova',
            cast: 'Actor One, Actor Two',
            rating: '9.1',
          },
          episodes: {
            '2': [
              { id: '2002', episode_num: 2, title: 'Eventide', container_extension: 'mp4', info: { duration_secs: 2820 } },
              { id: '2001', episode_num: 1, title: 'Awakening', container_extension: 'mkv', info: { duration_secs: 2700 } },
            ],
            '1': [
              { id: '1001', episode_num: 1, title: 'Pilot', container_extension: 'mp4', info: { duration_secs: 3000 } },
            ],
          },
        })
      );
      return;
    }
    res.end('[]');
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  t.after(() => server.close());

  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  const svc = new XtreamService({ host: `http://127.0.0.1:${port}`, user: 'alice', pass: 'secret' });

  const vodRes = await svc.getVodStreamsWithCategories();
  assert.deepEqual(vodRes.categoryOrder, ['EN | 4K Cinema', 'AL | Filma Shqip']);
  // Ensure "Breaking News Drama" keeps exact Xtream category "AL | Filma Shqip" (not guessed as "News")
  assert.equal(vodRes.movies[0].group, 'AL | Filma Shqip');
  assert.equal(vodRes.movies[0].groupOrder, 1);
  assert.equal(vodRes.movies[0].rating, undefined);
  assert.equal(vodRes.movies[1].group, 'EN | 4K Cinema');
  assert.equal(vodRes.movies[1].groupOrder, 0);

  const seriesRes = await svc.getSeriesStreamsWithCategories();
  assert.deepEqual(seriesRes.categoryOrder, ['HBO Originals', 'Sci-Fi Boxsets']);
  assert.equal(seriesRes.series[0].group, 'Sci-Fi Boxsets');
  assert.equal(seriesRes.series[0].genre, 'Sci-Fi / Thriller');
  assert.equal(seriesRes.series[0].year, '2025');

  const vodInfo = await svc.getVodInfo(502);
  assert.ok(vodInfo);
  assert.equal(vodInfo.director, 'Christopher Nolan');
  assert.equal(vodInfo.duration, 10140);
  assert.ok(vodInfo.streamUrl?.endsWith('/movie/alice/secret/502.mkv'));

  const seriesInfo = await svc.getSeriesInfo(901);
  assert.ok(seriesInfo);
  assert.equal(seriesInfo.seasons?.length, 2);
  assert.equal(seriesInfo.seasons?.[0].seasonNumber, 1);
  assert.equal(seriesInfo.seasons?.[1].seasonNumber, 2);
  assert.equal(seriesInfo.seasons?.[1].episodes[0].episodeNumber, 1);
  assert.equal(seriesInfo.seasons?.[1].episodes[0].title, 'Awakening');
  assert.ok(seriesInfo.seasons?.[1].episodes[0].streamUrl.endsWith('/series/alice/secret/2001.mkv'));
});

test('StreamingPlaylistParser assigns real M3U VOD groups without synthetic ratings or years', async () => {
  const m3u = [
    '#EXTM3U',
    '#EXTINF:-1 group-title="4K Box Office",Arrival',
    'http://cdn.example.com/movie/u/p/101.mkv',
    '#EXTINF:-1 group-title="Nordic Noir",The Bridge S01E01',
    'http://cdn.example.com/series/u/p/201.mp4',
  ].join('\n');

  const parsed = await StreamingPlaylistParser.parseTextChunked(m3u);
  assert.equal(parsed.movies.length, 1);
  assert.equal(parsed.movies[0].group, '4K Box Office');
  assert.equal(parsed.movies[0].rating, undefined);
  assert.equal(parsed.movies[0].year, undefined);

  assert.equal(parsed.series.length, 1);
  assert.equal(parsed.series[0].group, 'Nordic Noir');
  assert.equal(parsed.series[0].rating, undefined);
});
