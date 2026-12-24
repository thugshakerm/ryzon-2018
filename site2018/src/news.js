import fs from 'node:fs';
import path from 'node:path';

export const DOCUMENTS = { terms: 'Terms of Use', privacy: 'Privacy Policy', about: 'About Us', jobs: 'Jobs', parents: 'Parents', help: 'Help' };

function writeAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

export function createNews({ file, now }) {
  const doc = (name) => path.join(path.dirname(file), `${name}.txt`);
  function read() {
    try {
      const list = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(list) ? list.filter((n) => typeof n?.title === 'string') : [];
    } catch {
      return [];
    }
  }
  const link = (n) => (/^(https?:\/\/|\/(?!\/))/.test(n.url ?? '') ? n.url : n.id ? `/info/blog#post-${n.id}` : '/info/blog');
  return {
    posts: () => read().map((n) => ({ ...n, url: link(n), own: !n.url })),
    add(title, body) {
      const list = read();
      const id = Math.max(0, ...list.map((n) => Number(n.id) || 0)) + 1;
      writeAtomic(file, JSON.stringify([{ id, title, body, date: now() }, ...list], null, 2));
      return id;
    },
    remove(index, title) {
      const list = read();
      if (list[index]?.title !== title) return false;
      list.splice(index, 1);
      writeAtomic(file, JSON.stringify(list, null, 2));
      return true;
    },
    text(name) {
      try {
        return fs.readFileSync(doc(name), 'utf8').trim();
      } catch {
        return '';
      }
    },
    setText: (name, text) => writeAtomic(doc(name), `${text}\n`),
  };
}
