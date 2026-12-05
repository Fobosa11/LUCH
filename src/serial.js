// Web Serial ↔ GRBL. Без аппаратного станка класс работает в режиме «не подключено».
export class LaserSerial {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.port = null;
    this.reader = null;
    this.writer = null;
    this.encoder = new TextEncoder();
    this.decoder = new TextDecoder();
    this.buffer = '';
    this.connected = false;
    this.closing = false;
    this.pollTimer = null;
    this.queue = [];
    this.outstanding = 0;
    this.outstandingBytes = 0;
    this.inFlight = [];
    // GRBL имеет 128-байтовый RX-буфер; держим запас.
    this.window = 120;
    this.total = 0;
    this.sent = 0;
    this.pumping = false;
    this.paused = false;
    this.aborted = false;
    this.programResolve = null;
    this.programReject = null;
    this.status = { state: '—', x: null, y: null, z: null };
  }

  get supported() {
    return typeof navigator !== 'undefined' && 'serial' in navigator;
  }

  setCharacterWindow(bytes) {
    this.window = Math.max(32, Math.min(127, Math.round(Number(bytes) || 120)));
  }

  log(kind, text) {
    this.cb.onLog?.(kind, text);
  }

  emitState(state, detail = '') {
    this.cb.onState?.({ state, detail });
  }

  async connect() {
    if (!this.supported) throw new Error('Web Serial недоступен в этом окружении');
    if (this.connected) return;
    let port;
    try {
      port = await navigator.serial.requestPort();
    } catch (error) {
      if (String(error?.name).includes('NotFound') || /No port selected/i.test(String(error?.message))) {
        throw new Error('Порт не выбран');
      }
      throw new Error(`Не удалось выбрать порт: ${error.message}`);
    }
    try {
      await port.open({ baudRate: 115200, dataBits: 8, stopBits: 1, parity: 'none', flowControl: 'none' });
    } catch (error) {
      throw new Error(`Не удалось открыть порт: ${error.message}. Закройте другие программы (LightBurn, Arduino IDE).`);
    }
    this.port = port;
    this.connected = true;
    this.closing = false;
    this.writer = port.writable.getWriter();
    this.readLoop();
    this.startPolling();
    this.emitState('connected');
    this.log('ok', 'Порт открыт · 115200 8N1');
  }

  async readLoop() {
    while (this.port?.readable && !this.closing) {
      const reader = this.port.readable.getReader();
      this.reader = reader;
      try {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          if (value) this.onData(this.decoder.decode(value, { stream: true }));
        }
      } catch (error) {
        if (!this.closing) this.log('err', `Чтение: ${error.message}`);
      } finally {
        try {
          reader.releaseLock();
        } catch {
          /* ignore */
        }
        this.reader = null;
      }
    }
    if (!this.closing && this.connected) {
      this.connected = false;
      this.stopPolling();
      this.log('err', 'Соединение со станком потеряно');
      this.emitState('disconnected', 'Соединение потеряно');
    }
  }

  onData(text) {
    this.buffer += text;
    let index;
    while ((index = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, index).replace(/\r$/, '');
      this.buffer = this.buffer.slice(index + 1);
      if (line.length) this.handleLine(line);
    }
    if (this.buffer.length > 4096) this.buffer = '';
  }

  handleLine(line) {
    if (line.startsWith('ok')) {
      this.outstanding = Math.max(0, this.outstanding - 1);
      const completed = this.inFlight.shift();
      if (completed) this.outstandingBytes = Math.max(0, this.outstandingBytes - completed.bytes);
      this.pump();
      return;
    }
    if (line.startsWith('error')) {
      this.log('err', line);
      if (this.total > 0 || this.programResolve) this.failProgram(new Error(line));
      return;
    }
    if (line.startsWith('ALARM')) {
      this.log('err', line);
      if (this.total > 0 || this.programResolve) this.failProgram(new Error(line));
      this.emitState('alarm');
      return;
    }
    if (line.startsWith('<')) {
      this.parseStatus(line);
      return;
    }
    if (/^Grbl\s/i.test(line) || /^\$/.test(line) || /^\[/.test(line)) {
      this.log('recv', line);
      return;
    }
    this.log('recv', line);
  }

  parseStatus(line) {
    const match = line.match(/^<([^|>]+)(?:\|([^>]*))?>/);
    if (!match) return;
    const state = match[1].trim();
    const fields = match[2] || '';
    let x = null;
    let y = null;
    let z = null;
    for (const part of fields.split('|')) {
      if (part.startsWith('MPos:') || part.startsWith('WPos:')) {
        const numbers = part.split(':')[1].split(',').map(Number);
        if (numbers.length >= 2) {
          x = numbers[0];
          y = numbers[1];
          z = numbers[2] ?? null;
        }
      }
    }
    this.status = { state, x, y, z };
    this.cb.onStatus?.(this.status);
  }

  async poll() {
    if (!this.connected || !this.writer || this.closing) return;
    try {
      await this.writer.write(this.encoder.encode('?'));
    } catch (error) {
      this.log('err', `Статус: ${error.message}`);
    }
  }

  startPolling() {
    this.stopPolling();
    this.pollTimer = setInterval(() => this.poll(), 800);
  }

  stopPolling() {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  async writeRaw(text) {
    if (!this.connected || !this.writer) throw new Error('Станок не подключён');
    await this.writer.write(this.encoder.encode(text));
  }

  async sendCommand(line) {
    if (!this.connected) throw new Error('Станок не подключён');
    if (this.total > 0) throw new Error('Идёт отправка программы');
    this.log('send', line);
    await this.writeRaw(`${line}\n`);
  }

  async jog(axis, amount, feed = 1500) {
    if (this.total > 0) throw new Error('Дождитесь окончания программы');
    const parts = ['$J=G91'];
    if (axis === 'x') parts.push(`X${amount}`);
    if (axis === 'y') parts.push(`Y${amount}`);
    parts.push(`F${feed}`);
    await this.sendCommand(parts.join(' '));
  }

  async home() {
    await this.sendCommand('$H');
  }

  async unlock() {
    await this.sendCommand('$X');
  }

  async zero() {
    await this.sendCommand('G92 X0 Y0');
  }

  async sendProgram(text) {
    if (!this.connected) throw new Error('Станок не подключён');
    if (this.total > 0) throw new Error('Программа уже отправляется');
    const lines = String(text)
      .split(/\r?\n/)
      .map((line) => line.split(';')[0].trim())
      .filter((line) => line && !line.startsWith(';'));
    if (!lines.length) throw new Error('Пустая программа');
    const tooLong = lines.find((line) => this.encoder.encode(`${line}\n`).length > this.window);
    if (tooLong) throw new Error(`Строка G-code длиннее RX-буфера GRBL (${this.window} байт): ${tooLong.slice(0, 60)}…`);
    this.queue = lines;
    this.total = lines.length;
    this.sent = 0;
    this.outstanding = 0;
    this.outstandingBytes = 0;
    this.inFlight = [];
    this.aborted = false;
    this.paused = false;
    this.emitState('busy');
    this.log('ok', `Отправка программы: ${this.total} строк`);
    return new Promise((resolve, reject) => {
      this.programResolve = resolve;
      this.programReject = reject;
      this.pump();
    });
  }

  async pump() {
    if (this.pumping) return;
    if (!this.connected || !this.writer) return;
    this.pumping = true;
    try {
      while (
        this.connected &&
        !this.paused &&
        !this.aborted &&
        this.outstandingBytes < this.window &&
        this.queue.length &&
        this.writer
      ) {
        const line = this.queue.shift();
        const payload = `${line}\n`;
        const bytes = this.encoder.encode(payload).length;
        if (this.outstandingBytes + bytes > this.window) {
          this.queue.unshift(line);
          break;
        }
        await this.writer.write(this.encoder.encode(payload));
        this.outstanding++;
        this.outstandingBytes += bytes;
        this.inFlight.push({ bytes });
        this.sent++;
        this.cb.onProgress?.({ sent: this.sent, total: this.total, line });
        if (this.sent % 200 === 0) this.log('send', `${this.sent} / ${this.total}`);
      }
    } catch (error) {
      this.failProgram(error);
    } finally {
      this.pumping = false;
    }
    if (this.connected && !this.paused && !this.aborted && (this.queue.length || this.outstanding)) {
      // ждём очередного ok — pump вызовется из handleLine
    } else if (this.connected && !this.paused && !this.aborted && this.queue.length === 0 && this.outstanding === 0) {
      this.finishProgram();
    }
  }

  finishProgram() {
    if (!this.programResolve) return;
    this.log('ok', 'Программа отправлена');
    this.emitState('idle');
    this.cb.onProgress?.({ sent: this.total, total: this.total, done: true });
    const resolve = this.programResolve;
    this.programResolve = null;
    this.programReject = null;
    this.total = 0;
    this.queue = [];
    this.outstanding = 0;
    this.outstandingBytes = 0;
    this.inFlight = [];
    resolve();
  }

  failProgram(error) {
    if (this.aborted) return;
    this.aborted = true;
    this.queue = [];
    this.total = 0;
    this.outstanding = 0;
    this.outstandingBytes = 0;
    this.inFlight = [];
    this.emitState('error', error.message);
    if (this.programReject) {
      const reject = this.programReject;
      this.programResolve = null;
      this.programReject = null;
      reject(error);
    }
  }

  async pause() {
    if (!this.connected) return;
    this.paused = true;
    try {
      await this.writeRaw('!');
      this.log('send', '! (пауза)');
    } catch {
      /* ignore */
    }
    this.emitState('paused');
  }

  async resume() {
    if (!this.connected) return;
    this.paused = false;
    try {
      await this.writeRaw('~');
      this.log('send', '~ (продолжить)');
    } catch {
      /* ignore */
    }
    this.emitState('busy');
    this.pump();
  }

  async stop() {
    this.aborted = true;
    this.queue = [];
    this.total = 0;
    this.outstanding = 0;
    this.outstandingBytes = 0;
    this.inFlight = [];
    try {
      await this.writeRaw('!');
      await this.writeRaw('M5\n');
      await this.writeRaw('\x18');
      this.log('send', 'СТОП (сброс контроллера)');
    } catch {
      /* ignore */
    }
    this.emitState('stopped');
    if (this.programReject) {
      const reject = this.programReject;
      this.programResolve = null;
      this.programReject = null;
      reject(new Error('Отправка остановлена'));
    }
  }

  async disconnect() {
    this.closing = true;
    this.aborted = true;
    if (this.programReject) {
      const reject = this.programReject;
      this.programResolve = null;
      this.programReject = null;
      reject(new Error('Соединение закрыто'));
    }
    this.stopPolling();
    try {
      if (this.reader) await this.reader.cancel();
    } catch {
      /* ignore */
    }
    try {
      if (this.writer) this.writer.releaseLock();
    } catch {
      /* ignore */
    }
    this.writer = null;
    try {
      if (this.port) await this.port.close();
    } catch {
      /* ignore */
    }
    this.port = null;
    this.connected = false;
    this.queue = [];
    this.total = 0;
    this.outstanding = 0;
    this.outstandingBytes = 0;
    this.inFlight = [];
    this.emitState('disconnected');
    this.log('ok', 'Порт закрыт');
  }
}
