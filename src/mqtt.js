// A small MQTT 3.1.1 client: connect with a password, subscribe, receive and publish with
// QoS 0 – all that reading a printer needs, without another dependency on the Pi.
import { EventEmitter } from 'node:events';

const MAX_PACKET = 4 * 1024 * 1024;

const str = (s) => {
  const b = Buffer.from(String(s), 'utf8');
  return Buffer.concat([Buffer.from([b.length >> 8, b.length & 255]), b]);
};

export function packet(head, ...parts) {
  const body = Buffer.concat(parts);
  const len = [];
  let n = body.length;
  do {
    const b = n % 128;
    n = Math.floor(n / 128);
    len.push(n ? b | 128 : b);
  } while (n);
  return Buffer.concat([Buffer.from([head, ...len]), body]);
}

// Splits a byte stream into packets: { type, flags, body }. Throws on nonsense.
export function parser(onPacket) {
  let chunks = [];
  let size = 0;
  let need = 2;
  return (chunk) => {
    chunks.push(chunk);
    size += chunk.length;
    if (size < need) return; // a large report arrives in many pieces – joined once
    let buf = chunks.length > 1 ? Buffer.concat(chunks) : chunks[0];
    need = 2;
    while (buf.length >= 2) {
      let len = 0;
      let i = 1;
      let more = true;
      for (; more && i < buf.length; i++) {
        if (i > 4) throw new Error('MQTT: invalid packet');
        len += (buf[i] & 127) * 128 ** (i - 1);
        more = buf[i] > 127;
      }
      if (more) {
        need = buf.length + 1;
        break;
      }
      if (len > MAX_PACKET) throw new Error('MQTT: packet too large');
      if (buf.length < i + len) {
        need = i + len;
        break;
      }
      onPacket({ type: buf[0] >> 4, flags: buf[0] & 15, body: buf.subarray(i, i + len) });
      buf = buf.subarray(i + len);
    }
    chunks = buf.length ? [buf] : [];
    size = buf.length;
  };
}

// Events: "connect", "message" (topic, Buffer), "close" (Error or null; exactly once).
// socket: a net/tls socket that is connecting; readyEvent: when it can be written to.
export class MqttClient extends EventEmitter {
  constructor(socket, { username, password, clientId, keepAlive = 30, timeout = 10000, readyEvent = 'connect' }) {
    super();
    this.socket = socket;
    this.closed = false;
    this.nextId = 1;
    this.lastSeen = Date.now();
    this.timer = setTimeout(() => this.close(new Error('timeout')), timeout);
    socket.once(readyEvent, () => socket.write(packet(0x10, str('MQTT'), Buffer.from([4, 0xc2, keepAlive >> 8, keepAlive & 255]), str(clientId), str(username), str(password))));
    const feed = parser((p) => this.handle(p, keepAlive));
    socket.on('data', (chunk) => {
      if (this.closed) return;
      this.lastSeen = Date.now();
      try {
        feed(chunk);
      } catch (err) {
        this.close(err);
      }
    });
    socket.on('error', (err) => this.close(err));
    socket.on('close', () => this.close(null));
  }

  handle({ type, flags, body }, keepAlive) {
    if (this.closed) return;
    if (type === 2) {
      clearTimeout(this.timer);
      if (body[1] !== 0) return this.close(Object.assign(new Error(`MQTT: refused (${body[1]})`), { refused: body[1] }));
      this.timer = setInterval(() => {
        if (Date.now() - this.lastSeen > keepAlive * 2500) return this.close(new Error('timeout'));
        this.socket.write(packet(0xc0));
      }, keepAlive * 1000);
      this.timer.unref?.();
      this.emit('connect');
    } else if (type === 3) {
      const n = body.readUInt16BE(0);
      const qos = (flags >> 1) & 3;
      this.emit('message', body.toString('utf8', 2, 2 + n), body.subarray(2 + n + (qos ? 2 : 0)));
    }
  }

  subscribe(topic) {
    const id = this.nextId++ & 0xffff;
    this.socket.write(packet(0x82, Buffer.from([id >> 8, id & 255]), str(topic), Buffer.from([0])));
  }

  publish(topic, payload) {
    this.socket.write(packet(0x30, str(topic), Buffer.from(payload)));
  }

  close(err = null) {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    clearInterval(this.timer);
    this.socket.destroy();
    this.emit('close', err);
  }
}
