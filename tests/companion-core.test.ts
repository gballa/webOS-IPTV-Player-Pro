import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const companionCore = require('../bundled-service/companionCore.js');

describe('companionCore.js Mobile QR Pairing, Masked Sync & Job Pipeline', () => {
  let server: http.Server | null = null;

  after(async () => {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
  });

  it('pairs via 4-digit PIN, syncs masked playlists, queues edit/add jobs, echoes live status, and purges on ack', async () => {
    server = http.createServer((req, res) => {
      const port = (server!.address() as any)?.port || 0;
      const handled = companionCore.handleHttpRequest(req, res, {
        port,
        mountHtmlAtRoot: false,
        requireLoopbackForTvEndpoints: false,
      });
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });

    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as any).port as number;
    const base = `http://127.0.0.1:${port}`;

    // 1. TV claims session & retrieves 4-digit PIN + tvToken
    const sessionRes = await fetch(`${base}/api/companion/session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    assert.equal(sessionRes.status, 200);
    const sessionData = await sessionRes.json();
    assert.match(sessionData.pin, /^\d{4}$/);
    assert.ok(sessionData.tvToken);

    // 2. TV syncs playlists — verify secrets are masked on phone read
    const syncRes = await fetch(`${base}/api/companion/sync-playlists`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Companion-Tv-Token': sessionData.tvToken,
      },
      body: JSON.stringify({
        playlists: [
          {
            id: 'json-1',
            name: 'Test Portal',
            type: 'json_api',
            enabled: true,
            channelCount: 290,
            m3uUrl: {
              editableUrl: 'http://example.com/get.php?username=alice&password=super_secret_password',
            },
          },
        ],
      }),
    });
    assert.equal(syncRes.status, 200);

    // 3. Unauthenticated phone request is rejected (401)
    const unauthList = await fetch(`${base}/api/companion/playlists`);
    assert.equal(unauthList.status, 401);

    // 4. Phone authenticates with 4-digit PIN (simulating QR ?pin=XXXX scan)
    const authRes = await fetch(`${base}/api/companion/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pin: sessionData.pin }),
    });
    assert.equal(authRes.status, 200);
    const { sessionToken } = await authRes.json();
    assert.ok(sessionToken);

    // 5. Authenticated phone reads masked playlists (secret password redacted!)
    const listRes = await fetch(`${base}/api/companion/playlists`, {
      headers: { 'X-Companion-Token': sessionToken },
    });
    assert.equal(listRes.status, 200);
    const listData = await listRes.json();
    assert.equal(listData.playlists.length, 1);
    assert.equal(listData.playlists[0].name, 'Test Portal');
    assert.ok(!JSON.stringify(listData).includes('super_secret_password'));
    assert.ok(listData.playlists[0].m3uUrl.urlPreview.includes('password=***'));

    // 6. Phone pushes an in-place playlist edit
    const pushRes = await fetch(`${base}/api/companion/push`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Companion-Token': sessionToken,
      },
      body: JSON.stringify({
        action: 'edit',
        targetPlaylistId: 'json-1',
        type: 'json_api',
        name: 'Test Portal Edited',
      }),
    });
    assert.equal(pushRes.status, 202);
    const { jobId } = await pushRes.json();
    assert.ok(jobId);

    // 7. TV polls pending job, reports processing -> completed, and acks
    const poll1 = await (
      await fetch(`${base}/api/companion/poll`, {
        headers: { 'X-Companion-Tv-Token': sessionData.tvToken },
      })
    ).json();
    assert.equal(poll1.pendingJob.jobId, jobId);
    assert.equal(poll1.pendingJob.payload.name, 'Test Portal Edited');

    await fetch(`${base}/api/companion/job-status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Companion-Tv-Token': sessionData.tvToken,
      },
      body: JSON.stringify({
        jobId,
        status: 'completed',
        mode: 'edit',
        stage: 'completed',
        progress: 100,
        channelCount: 290,
        message: '"Test Portal Edited" is live on TV (290 channels)!',
      }),
    });

    // Claimed job is no longer re-emitted on subsequent TV polls
    const poll2 = await (
      await fetch(`${base}/api/companion/poll`, {
        headers: { 'X-Companion-Tv-Token': sessionData.tvToken },
      })
    ).json();
    assert.equal(poll2.pendingJob, null);

    // Phone reads live completed job status
    const phoneJob = await (
      await fetch(`${base}/api/companion/job-status?jobId=${encodeURIComponent(jobId)}`, {
        headers: { 'X-Companion-Token': sessionToken },
      })
    ).json();
    assert.equal(phoneJob.job.status, 'completed');
    assert.equal(phoneJob.job.channelCount, 290);

    // TV acks job to purge RAM payload
    const ackRes = await fetch(`${base}/api/companion/ack`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Companion-Tv-Token': sessionData.tvToken,
      },
      body: JSON.stringify({ jobId }),
    });
    assert.equal(ackRes.status, 200);
  });
});
