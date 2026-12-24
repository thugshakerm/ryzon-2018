import { randomUUID } from 'node:crypto';
import net from 'node:net';
import os from 'node:os';
import tls from 'node:tls';

const TIMEOUT = 20000;
const REPLY_MAX = 64 * 1024;
const ADDRESS = /^[^\s@<>"\x00-\x1f\x7f]+@[^\s@<>"\x00-\x1f\x7f]+$/;
const LOCAL = new Set(['127.0.0.1', '::1', 'localhost']);

function conversation(socket) {
  let text = '';
  let failure = null;
  let waiting = null;
  const settle = () => {
    if (!waiting) return;
    const done = /^(\d{3})(?: [^\r\n]*)?\r?\n/m.exec(text);
    if (done) {
      const reply = text.slice(0, done.index + done[0].length);
      text = text.slice(reply.length);
      const { resolve } = waiting;
      waiting = null;
      resolve({ code: Number(done[1]), text: reply });
    } else if (failure) {
      const { reject } = waiting;
      waiting = null;
      reject(failure);
    }
  };
  const stop = (err) => {
    failure ??= err;
    settle();
  };
  const onData = (chunk) => {
    text += chunk.toString('utf8');
    if (text.length > REPLY_MAX) socket.destroy(new Error('the mail server sent too much'));
    settle();
  };
  const onClose = () => stop(new Error('the mail server closed the connection'));
  socket.on('data', onData);
  socket.on('error', stop);
  socket.on('close', onClose);
  return {
    async say(line, ...expected) {
      if (line !== null) socket.write(`${line}\r\n`);
      const reply = await new Promise((resolve, reject) => {
        waiting = { resolve, reject };
        settle();
      });
      if (!expected.includes(reply.code)) throw new Error(`the mail server answered ${reply.text.trim().slice(0, 200)}`);
      return reply.text;
    },
    leave() {
      if (text) throw new Error('the mail server sent data before encryption started');
      socket.off('data', onData);
      socket.off('close', onClose);
    },
  };
}

export function composeMail({ from, to, subject, text, date, id }) {
  const body = Buffer.from(text.replace(/\r?\n/g, '\r\n'), 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  return [
    `From: "Ryzon" <${from}>`,
    `To: <${to}>`,
    `Subject: ${subject.replace(/[^\x20-\x7e]/g, '')}`,
    `Date: ${date.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${id}@${from.split('@')[1]}>`,
    'MIME-Version: 1.0',
    'Auto-Submitted: auto-generated',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

export function createMailer({ host, port, user, password, from }) {
  if (!host) return null;
  if (!ADDRESS.test(from ?? '')) throw new Error('MAIL_FROM must be the email address the site sends from');
  const servername = net.isIP(host) ? undefined : host;

  return async function send({ to, subject, text }) {
    if (!ADDRESS.test(to)) throw new Error('that is not an email address');
    const direct = port === 465;
    let socket = direct ? tls.connect({ host, port, servername }) : net.connect({ host, port });
    const timer = setTimeout(() => socket.destroy(new Error('the mail server took too long')), TIMEOUT);
    try {
      let talk = conversation(socket);
      const hello = `EHLO ${os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'localhost'}`;
      await talk.say(null, 220);
      let abilities = await talk.say(hello, 250);
      let secure = direct;
      if (!secure && /^250[ -]STARTTLS\s*$/im.test(abilities)) {
        await talk.say('STARTTLS', 220);
        talk.leave();
        const plain = socket;
        socket = tls.connect({ socket: plain, servername });
        talk = conversation(socket);
        abilities = await talk.say(hello, 250);
        secure = true;
      }
      if (!secure && !LOCAL.has(host)) throw new Error('the mail server does not offer encryption');
      if (user) {
        if (/^250[ -]AUTH[ =].*\bPLAIN\b/im.test(abilities)) {
          await talk.say(`AUTH PLAIN ${Buffer.from(`\0${user}\0${password}`).toString('base64')}`, 235);
        } else {
          await talk.say('AUTH LOGIN', 334);
          await talk.say(Buffer.from(user).toString('base64'), 334);
          await talk.say(Buffer.from(password).toString('base64'), 235);
        }
      }
      await talk.say(`MAIL FROM:<${from}>`, 250);
      await talk.say(`RCPT TO:<${to}>`, 250, 251);
      await talk.say('DATA', 354);
      await talk.say(`${composeMail({ from, to, subject, text, date: new Date(), id: randomUUID() })}\r\n.`, 250);
      socket.end('QUIT\r\n');
    } catch (err) {
      socket.destroy();
      throw err;
    } finally {
      clearTimeout(timer);
    }
  };
}
