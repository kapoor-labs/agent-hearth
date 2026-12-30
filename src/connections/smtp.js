import crypto from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import tls from 'node:tls';
import { isEmail } from '../core/settings.js';

class SmtpError extends Error {}

function explain(code, reply) {
  if (code === 535 || code === 534) return 'The mail server refused the sign-in. For Gmail, use an app password, not your normal password.';
  return `The mail server answered: ${reply.slice(0, 200)}`;
}

class Session {
  constructor(socket) { this.attach(socket); }

  attach(socket) {
    this.socket = socket;
    this.buffer = '';
    this.waiting = null;
    socket.setEncoding('utf8');
    socket.setTimeout(20000, () => socket.destroy(new SmtpError('The mail server took too long to answer.')));
    socket.on('data', (chunk) => { this.buffer += chunk; this.flush(); });
    socket.on('error', (error) => this.fail(error));
    socket.on('close', () => this.fail(new SmtpError('The mail server closed the connection.')));
  }

  fail(error) {
    this.failed ??= error;
    this.waiting?.reject(this.failed);
    this.waiting = null;
  }

  flush() {
    const match = /^(?:\d{3}-.*\r?\n)*(\d{3})(?: .*)?\r?\n/.exec(this.buffer);
    if (!match || !this.waiting) return;
    this.buffer = this.buffer.slice(match[0].length);
    const { resolve } = this.waiting;
    this.waiting = null;
    resolve({ code: Number(match[1]), text: match[0].trim() });
  }

  async read(...expected) {
    if (this.failed) throw this.failed;
    const reply = await new Promise((resolve, reject) => { this.waiting = { resolve, reject }; this.flush(); });
    if (!expected.includes(reply.code)) throw new SmtpError(explain(reply.code, reply.text));
    return reply;
  }

  async send(line, ...expected) {
    this.socket.write(`${line}\r\n`);
    return this.read(...expected);
  }

  async upgrade(host, tlsOptions) {
    const plain = this.socket;
    plain.removeAllListeners('data').removeAllListeners('error').removeAllListeners('close').removeAllListeners('timeout');
    plain.setTimeout(0);
    // Anything already buffered was sent before encryption started and can't be trusted.
    if (this.buffer) throw new SmtpError('The mail server sent unexpected data before encryption started.');
    const secure = tls.connect({ socket: plain, servername: net.isIP(host) ? undefined : host, ...tlsOptions });
    await new Promise((resolve, reject) => { secure.once('secureConnect', resolve); secure.once('error', reject); });
    this.attach(secure);
  }
}

async function open({ host, port, user, password }, tlsOptions = {}) {
  const direct = Number(port) === 465;
  const socket = direct
    ? tls.connect({ host, port, servername: net.isIP(host) ? undefined : host, ...tlsOptions })
    : net.connect({ host, port });
  const session = new Session(socket);
  const name = os.hostname().replace(/[^\w.-]/g, '') || 'localhost';
  await session.read(220);
  let hello = await session.send(`EHLO ${name}`, 250);
  if (!direct) {
    if (!/STARTTLS/i.test(hello.text)) throw new SmtpError('This mail server does not offer encryption, so the password was not sent.');
    await session.send('STARTTLS', 220);
    await session.upgrade(host, tlsOptions);
    hello = await session.send(`EHLO ${name}`, 250);
  }
  await session.send(`AUTH PLAIN ${Buffer.from(`\0${user}\0${password}`).toString('base64')}`, 235);
  return session;
}

async function close(session) {
  await session.send('QUIT', 221).catch(() => {});
  session.socket.destroy();
}

/** Signs in and leaves again. Nothing is sent. */
export async function checkSmtp(config, tlsOptions) {
  await close(await open(config, tlsOptions));
}

const header = (value) => {
  const clean = String(value).replace(/[\r\n]+/g, ' ').slice(0, 200);
  return /^[\x20-\x7e]*$/.test(clean) ? clean : `=?UTF-8?B?${Buffer.from(clean).toString('base64')}?=`;
};
const encoded = (value) => Buffer.from(value).toString('base64').replace(/.{76}/g, '$&\r\n');

export function buildMessage({ from, to, subject, text, html }) {
  const boundary = `hearth-${crypto.randomBytes(12).toString('hex')}`;
  const part = (type, body) => `--${boundary}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${encoded(body)}\r\n`;
  return [
    `From: Hearth <${from}>`, `To: <${to}>`, `Subject: ${header(subject)}`, `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${crypto.randomUUID()}@${from.split('@')[1]}>`, 'MIME-Version: 1.0', `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `${part('text/plain', text)}${part('text/html', html)}--${boundary}--`,
  ].join('\r\n');
}

export async function sendMail(config, message, tlsOptions) {
  const from = config.from || config.user;
  if (!isEmail(from) || !isEmail(message.to)) throw new SmtpError('The sender or recipient address is not valid.');
  const session = await open(config, tlsOptions);
  try {
    await session.send(`MAIL FROM:<${from}>`, 250);
    await session.send(`RCPT TO:<${message.to}>`, 250, 251);
    await session.send('DATA', 354);
    await session.send(`${buildMessage({ from, ...message })}\r\n.`, 250);
  } finally {
    await close(session);
  }
}
