import { randomUUID } from 'node:crypto';
import { EVENT_NAME, event, inputIssue, RpcError } from './contract.js';

export class BuildEvents {
  #epoch = randomUUID();
  #sequence = 0;
  #log = [];
  #listeners = new Set();

  #cursor(position) { return this.#epoch + ':' + position; }

  publish(data) {
    const occurrence = {
      eventId: randomUUID(), name: EVENT_NAME, timestamp: new Date().toISOString(), data
    };
    const entry = { position: ++this.#sequence, occurrence };
    this.#log.push(entry);
    if (this.#log.length > 100) this.#log.shift();
    for (const deliver of this.#listeners) deliver(entry);
  }

  #replay(params) {
    const { name, arguments: args = {}, cursor = null, maxAgeMs } = params;
    if (name !== EVENT_NAME) throw new RpcError(-32023, 'Unknown event', { kind: 'event' });
    const issue = inputIssue(event.inputSchema, args);
    if (issue) throw new RpcError(-32602, issue);
    if ((cursor !== null && typeof cursor !== 'string') ||
        (maxAgeMs !== undefined && (!Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0))) {
      throw new RpcError(-32602, 'Invalid cursor or maxAgeMs');
    }

    const matches = ({ occurrence }) => !args.project || args.project === occurrence.data.project;
    const oldest = this.#sequence - this.#log.length;
    let position = this.#sequence;
    let truncated = false;
    if (cursor !== null) {
      const n = Number(cursor.split(':')[1]);
      if (!Number.isSafeInteger(n) || n < oldest || n > this.#sequence || cursor !== this.#cursor(n)) {
        position = oldest;
        truncated = true;
      } else {
        position = n;
      }
      if (maxAgeMs !== undefined) {
        const floor = Date.now() - maxAgeMs;
        for (const entry of this.#log) {
          if (entry.position > position && Date.parse(entry.occurrence.timestamp) < floor) {
            // Advance the shared cursor, but report only gaps in this subscription.
            position = entry.position;
            if (matches(entry)) truncated = true;
          }
        }
      }
    }
    const entries = this.#log.filter(e => e.position > position && matches(e));
    return { entries, truncated, position, matches };
  }

  poll(params) {
    const { maxEvents = 50 } = params;
    if (!Number.isSafeInteger(maxEvents) || maxEvents < 1) throw new RpcError(-32602, 'Invalid maxEvents');
    const { entries, truncated } = this.#replay(params);
    const hasMore = entries.length > maxEvents;
    const batch = entries.slice(0, maxEvents);
    return {
      events: batch.map(e => e.occurrence), truncated, hasMore, nextPollMs: 1000,
      cursor: this.#cursor(hasMore ? batch.at(-1).position : this.#sequence)
    };
  }

  stream(params, id, res) {
    const { entries, truncated, position, matches } = this.#replay(params);
    const requested = params.heartbeatMs ?? 30000;
    if (!Number.isSafeInteger(requested) || requested <= 0) throw new RpcError(-32602, 'Invalid heartbeatMs');
    const heartbeatMs = Math.min(30000, Math.max(1000, requested));
    const _meta = { 'io.modelcontextprotocol/subscriptionId': id };
    res.writeHead(200, {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no'
    });
    const send = (kind, payload) => {
      const frame = { jsonrpc: '2.0', method: 'notifications/events/' + kind, params: { ...payload, _meta } };
      if (res.destroyed) return;
      // A full replay can exceed one write buffer. Bound slow consumers separately.
      if (res.writableLength > 256 * 1024) return res.destroy();
      res.write('data: ' + JSON.stringify(frame) + '\n\n');
    };
    const deliver = entry => {
      if (matches(entry)) send('event', { ...entry.occurrence, cursor: this.#cursor(entry.position) });
    };
    send('active', { heartbeatMs, truncated, cursor: this.#cursor(position) });
    entries.forEach(deliver);
    this.#listeners.add(deliver);
    const timer = setInterval(() => send('heartbeat', { cursor: this.#cursor(this.#sequence) }), heartbeatMs);
    res.once('close', () => {
      clearInterval(timer);
      this.#listeners.delete(deliver);
    });
  }
}
