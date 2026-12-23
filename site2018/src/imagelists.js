const ROUTE = /^\/(avatar|item|place|group)-thumbnails$/;
const SIZES = { tiny: 48, small: 100, medium: 150, large: 420 };
const KEYS = { avatar: 'userId', item: 'assetId', place: 'placeId', group: 'groupId' };
const LIMIT = 100;

export function createImageLists({ json, resolve }) {
  return function handle(req, res, lower, params) {
    const kind = ROUTE.exec(lower)?.[1];
    if (!kind || req.method !== 'GET') return false;
    let list;
    try {
      list = JSON.parse(params.get('params') ?? '[]');
    } catch {
      list = null;
    }
    const callback = params.get('jsoncallback') ?? '';
    if (!Array.isArray(list) || list.length > LIMIT || !/^[\w$.]{0,80}$/.test(callback)) {
      json(res, 400, { message: 'Bad request' });
      return true;
    }
    const answer = list.map((entry) => {
      const id = Number(entry?.[KEYS[kind]]);
      const size = Object.hasOwn(SIZES, entry?.imageSize) ? SIZES[entry.imageSize] : SIZES.medium;
      const found = Number.isSafeInteger(id) && id > 0 ? resolve[kind](id, size) : null;
      return found && { id, name: found.name, url: found.url, thumbnailUrl: found.picture, thumbnailFinal: true, bcOverlayUrl: null };
    });
    if (!callback) json(res, 200, answer);
    else {
      const body = `/**/${callback}(${JSON.stringify(answer).replace(/[\u2028\u2029]/g, '')});`;
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
      res.end(body);
    }
    return true;
  };
}
