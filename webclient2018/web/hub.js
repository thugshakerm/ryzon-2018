const HUB = JSON.stringify([{ name: 'usernotificationhub' }]);
const RETRY_MS = [1000, 3000, 8000, 20000];

export function createHub({ base, onConnection, onEvent }) {
  let sequence = 0;
  let tries = 0;
  let live = false;

  function state(connected) {
    if (live === connected) return;
    live = connected;
    onConnection(connected, sequence);
  }

  function heard(message) {
    for (const { M: method, A: args } of message.M ?? []) {
      if (method === 'subscriptionStatus') {
        sequence = JSON.parse(args[1] ?? '{}').SequenceNumber ?? sequence;
        tries = 0;
        state(args[0] === 'Subscribed');
      } else if (method === 'notification') {
        const [namespace, detail, number] = args;
        if (number > sequence) sequence = number;
        onEvent(namespace, detail, String(JSON.parse(detail).Type ?? ''));
      }
    }
  }

  const again = () => {
    state(false);
    setTimeout(connect, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
    tries += 1;
  };

  async function connect() {
    try {
      const query = new URLSearchParams({ clientProtocol: '1.5', connectionData: HUB });
      const reply = await fetch(`${base}/notifications/negotiate?${query}`, { credentials: 'include' });
      if (!reply.ok) throw new Error(`negotiate ${reply.status}`);
      query.set('transport', 'webSockets');
      query.set('connectionToken', (await reply.json()).ConnectionToken);
      const socket = new WebSocket(`${base.replace(/^http/, 'ws')}/notifications/connect?${query}`);
      socket.onmessage = (e) => heard(JSON.parse(e.data));
      socket.onclose = again;
    } catch {
      again();
    }
  }

  connect();
  return { repeat: () => live && onConnection(true, sequence) };
}
