// Web worker for parsing XMLTV, generating synthetic EPG schedules, and pruning expired EPG entries off the main thread

const EPG_WORKER_SOURCE = `
function parseXmltvDate(dateStr) {
  try {
    var clean = dateStr.trim();
    var year = parseInt(clean.substring(0, 4), 10);
    var month = parseInt(clean.substring(4, 6), 10) - 1;
    var day = parseInt(clean.substring(6, 8), 10);
    var hour = parseInt(clean.substring(8, 10), 10);
    var min = parseInt(clean.substring(10, 12), 10);
    var sec = parseInt(clean.substring(12, 14), 10);
    return Date.UTC(year, month, day, hour, min, sec);
  } catch (e) {
    return Date.now();
  }
}

function decodeEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

self.onmessage = function (e) {
  var data = e.data || {};
  var action = data.action || 'PARSE_XMLTV';
  var requestId = data.requestId || 0;

  if (action === 'GENERATE_SYNTHETIC') {
    var channels = data.channels || [];
    var now = data.now || Date.now();
    var baseHour = Math.floor(now / 3600000) * 3600000;
    var limit = Math.min(channels.length, data.maxChannels || 300);
    var generated = [];

    for (var idx = 0; idx < limit; idx++) {
      var ch = channels[idx];
      var chName = ch.name || ('Channel ' + (idx + 1));
      var chGroup = ch.group || 'General';
      var chRes = ch.resolution || '1080p';
      var chId = ch.id;
      for (var i = -1; i < 4; i++) {
        var start = baseHour + i * 3600000;
        var end = start + 3600000;
        generated.push({
          id: 'prog-gen-' + chId + '-' + i,
          channelId: chId,
          title: i === 0 ? (chName + ' — Live Broadcast') : (chName + ' — Block #' + (i + 2)),
          description: 'Scheduled broadcast on ' + chName + ' (' + chGroup + '). Streamed in ' + chRes + '.',
          start: start,
          end: end,
          category: chGroup,
          isLive: i === 0
        });
      }
    }
    self.postMessage({ type: 'COMPLETE', requestId: requestId, programs: generated });
    return;
  }

  if (action === 'PRUNE_EPG') {
    var programs = data.programs || [];
    var cutoffTime = data.cutoffTime || (Date.now() - 2 * 3600000);
    var horizonTime = data.horizonTime || (Date.now() + 24 * 3600000);
    var maxPrograms = data.maxPrograms || 8000;

    var retained = [];
    for (var j = 0; j < programs.length; j++) {
      var p = programs[j];
      if (p.end > cutoffTime && p.start < horizonTime) {
        retained.push(p);
        if (retained.length >= maxPrograms) break;
      }
    }
    self.postMessage({
      type: 'COMPLETE',
      requestId: requestId,
      programs: retained,
      purgedCount: Math.max(0, programs.length - retained.length)
    });
    return;
  }

  // Default: PARSE_XMLTV
  var xmlContent = data.xmlContent;
  var windowStartMs = data.windowStartMs;
  var windowEndMs = data.windowEndMs;
  var maxCap = data.maxPrograms || 10000;

  if (!xmlContent) {
    self.postMessage({ type: 'COMPLETE', requestId: requestId, programs: [] });
    return;
  }

  var parsedPrograms = [];
  try {
    var progRegex = /<programme\\s+start="([^"]+)"\\s+stop="([^"]+)"\\s+channel="([^"]+)"[^>]*>([\\s\\S]*?)<\\/programme>/gi;
    var match;
    while ((match = progRegex.exec(xmlContent)) !== null) {
      var startMs = parseXmltvDate(match[1]);
      var stopMs = parseXmltvDate(match[2]);
      var channelId = match[3];
      var inner = match[4];

      if (windowStartMs && windowEndMs) {
        if (stopMs < windowStartMs || startMs > windowEndMs) {
          continue;
        }
      }

      var titleMatch = inner.match(/<title[^>]*>([\\s\\S]*?)<\\/title>/i);
      var descMatch = inner.match(/<desc[^>]*>([\\s\\S]*?)<\\/desc>/i);
      var catMatch = inner.match(/<category[^>]*>([\\s\\S]*?)<\\/category>/i);

      parsedPrograms.push({
        id: 'epg-' + channelId + '-' + startMs,
        channelId: channelId,
        title: titleMatch ? decodeEntities(titleMatch[1].trim()) : 'Scheduled Broadcast',
        description: descMatch ? decodeEntities(descMatch[1].trim()) : '',
        category: catMatch ? decodeEntities(catMatch[1].trim()) : 'General',
        start: startMs,
        end: stopMs
      });

      if (parsedPrograms.length >= maxCap) break;
    }

    self.postMessage({ type: 'COMPLETE', requestId: requestId, programs: parsedPrograms });
  } catch (err) {
    self.postMessage({ type: 'ERROR', requestId: requestId, error: (err && err.message) ? err.message : 'XMLTV parse error' });
  }
};
`;

// Support direct worker script execution if loaded directly as a Worker file
if (typeof self !== 'undefined' && typeof window === 'undefined') {
  try {
    // eslint-disable-next-line no-new-func
    new Function(EPG_WORKER_SOURCE)();
  } catch {
    // Ignore
  }
}

export class EpgWorkerClient {
  private static worker: Worker | null = null;
  private static reqCounter = 1;
  private static pending = new Map<number, { resolve: (val: any) => void; reject: (err: any) => void }>();

  private static getWorker(): Worker | null {
    if (typeof window === 'undefined' || typeof Worker === 'undefined') return null;
    if (!this.worker) {
      try {
        const blob = new Blob([EPG_WORKER_SOURCE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        this.worker = new Worker(url);
        this.worker.onmessage = (e: MessageEvent) => {
          const { requestId, type, error } = e.data || {};
          const handler = this.pending.get(requestId);
          if (handler) {
            this.pending.delete(requestId);
            if (type === 'ERROR') {
              handler.reject(new Error(error));
            } else {
              handler.resolve(e.data);
            }
          }
        };
      } catch {
        this.worker = null;
      }
    }
    return this.worker;
  }

  static async generateSyntheticEpg(channels: any[], maxChannels = 250): Promise<any[]> {
    const worker = this.getWorker();
    const subset = channels.slice(0, maxChannels).map((c) => ({
      id: c.id,
      name: c.name,
      group: c.group,
      resolution: c.resolution,
    }));
    if (worker) {
      const requestId = this.reqCounter++;
      return new Promise((resolve) => {
        this.pending.set(requestId, {
          resolve: (data) => resolve(data.programs || []),
          reject: () => resolve([]),
        });
        worker.postMessage({
          action: 'GENERATE_SYNTHETIC',
          requestId,
          channels: subset,
          maxChannels,
          now: Date.now(),
        });
      });
    }

    // Main-thread fallback
    const now = Date.now();
    const baseHour = Math.floor(now / 3600000) * 3600000;
    const generated: any[] = [];
    subset.forEach((ch) => {
      for (let i = -1; i < 4; i++) {
        const start = baseHour + i * 3600000;
        const end = start + 3600000;
        generated.push({
          id: `prog-gen-${ch.id}-${i}`,
          channelId: ch.id,
          title: i === 0 ? `${ch.name} — Live Broadcast` : `${ch.name} — Block #${i + 2}`,
          description: `Scheduled broadcast on ${ch.name} (${ch.group}). Streamed in ${ch.resolution || '1080p'}.`,
          start,
          end,
          category: ch.group || 'General',
          isLive: i === 0,
        });
      }
    });
    return generated;
  }

  static async pruneEpgOffThread(
    programs: any[],
    cutoffTime: number,
    horizonTime: number,
    maxPrograms = 8000
  ): Promise<{ programs: any[]; purgedCount: number }> {
    const worker = this.getWorker();
    if (worker && programs.length > 500) {
      const requestId = this.reqCounter++;
      return new Promise((resolve) => {
        this.pending.set(requestId, {
          resolve: (data) =>
            resolve({
              programs: data.programs || [],
              purgedCount: data.purgedCount || 0,
            }),
          reject: () => {
            const retained = programs.filter((p) => p.end > cutoffTime && p.start < horizonTime).slice(0, maxPrograms);
            resolve({ programs: retained, purgedCount: Math.max(0, programs.length - retained.length) });
          },
        });
        worker.postMessage({
          action: 'PRUNE_EPG',
          requestId,
          programs,
          cutoffTime,
          horizonTime,
          maxPrograms,
        });
      });
    }

    const retained = programs.filter((p) => p.end > cutoffTime && p.start < horizonTime).slice(0, maxPrograms);
    return {
      programs: retained,
      purgedCount: Math.max(0, programs.length - retained.length),
    };
  }
}
