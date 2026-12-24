import http from 'node:http';

const xmlEscape = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]);

function luaValue(v) {
  if (typeof v === 'number') return `<LuaValue><type>LUA_TNUMBER</type><value>${v}</value></LuaValue>`;
  if (typeof v === 'boolean') return `<LuaValue><type>LUA_TBOOLEAN</type><value>${v}</value></LuaValue>`;
  return `<LuaValue><type>LUA_TSTRING</type><value>${xmlEscape(v)}</value></LuaValue>`;
}

export function envelope(action, body) {
  return `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${action} xmlns="http://roblox.com/">${body}</${action}></soap:Body></soap:Envelope>`;
}

export function openJobBody({ id, expiration, script, name, args }) {
  return `<job><id>${xmlEscape(id)}</id><expirationInSeconds>${expiration}</expirationInSeconds><category>0</category><cores>1</cores></job><script><name>${xmlEscape(name)}</name><script>${xmlEscape(script)}</script><arguments>${args.map(luaValue).join('')}</arguments></script>`;
}

export function parseFault(xml) {
  const m = xml.match(/<faultstring>([\s\S]*?)<\/faultstring>/);
  return m ? m[1] : null;
}

export function createRcc(baseUrl, { timeoutMs = 120000, controlMs = 10000 } = {}) {
  const target = new URL(baseUrl);
  function call(action, body) {
    const data = Buffer.from(envelope(action, body));
    return new Promise((resolve, reject) => {
      const req = http.request({
        host: target.hostname,
        port: target.port || 80,
        path: target.pathname,
        method: 'POST',
        timeout: action === 'OpenJobEx' ? timeoutMs : controlMs,
        headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: `"http://roblox.com/${action}"`, 'Content-Length': data.length },
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const xml = Buffer.concat(chunks).toString('utf8');
          const fault = parseFault(xml);
          if (fault !== null || res.statusCode !== 200) reject(new Error(`RCC ${action}: ${fault ?? res.statusCode}`));
          else resolve(xml);
        });
      });
      req.on('timeout', () => req.destroy(new Error(`RCC ${action}: timed out`)));
      req.on('error', reject);
      req.end(data);
    });
  }
  return {
    call,
    version: async () => (await call('GetVersion', '')).match(/<ns1:GetVersionResult>([^<]*)</)?.[1] ?? null,
    openJob: (job) => call('OpenJobEx', openJobBody(job)),
    batchJob: (job) => call('BatchJobEx', openJobBody(job)),
    execute: (id, name, script) => call('ExecuteEx', `<jobID>${xmlEscape(id)}</jobID><script><name>${xmlEscape(name)}</name><script>${xmlEscape(script)}</script><arguments></arguments></script>`),
    closeJob: (id) => call('CloseJob', `<jobID>${xmlEscape(id)}</jobID>`),
    jobIds: async () => [...(await call('GetAllJobsEx', '')).matchAll(/<(?:\w+:)?id>([^<]*)</g)].map((m) => m[1]),
    closeAllJobs: () => call('CloseAllJobs', ''),
    renewLease: (id, seconds) => call('RenewLease', `<jobID>${xmlEscape(id)}</jobID><expirationInSeconds>${seconds}</expirationInSeconds>`),
  };
}
