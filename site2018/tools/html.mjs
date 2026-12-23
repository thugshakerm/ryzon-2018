const SKIP_OR_DIV = /<script\b[\s\S]*?<\/script>|<style\b[\s\S]*?<\/style>|<!--[\s\S]*?-->|<div\b|<\/div>/gi;

export function elementEnd(html, start) {
  const re = new RegExp(SKIP_OR_DIV.source, 'gi');
  re.lastIndex = start;
  let depth = 0;
  let m;
  while ((m = re.exec(html))) {
    const tag = m[0].toLowerCase();
    if (tag.startsWith('<div')) depth++;
    else if (tag === '</div>') {
      depth--;
      if (depth === 0) return m.index + m[0].length;
    }
  }
  throw new Error(`unclosed element at ${start}`);
}

export function contentRange(html, root) {
  const open = root ? { index: html.indexOf(root) } : /<div class="?content ?"?[ >]/.exec(html);
  if (open?.index < 0) throw new Error(`no ${root} element`);
  if (!open) throw new Error('no content element');
  const end = elementEnd(html, open.index);
  const inner = html.indexOf('>', open.index) + 1;
  return { outerStart: open.index, innerStart: inner, innerEnd: end - '</div>'.length, outerEnd: end };
}

export function replaceOnce(text, pattern, replacement, label) {
  const re = pattern instanceof RegExp ? new RegExp(pattern.source, pattern.flags.replace('g', '')) : pattern;
  const found = typeof re === 'string' ? text.includes(re) : re.test(text);
  if (!found) throw new Error(`pattern not found: ${label}`);
  return text.replace(re, replacement);
}

export function firstDifference(a, b) {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return i === a.length && i === b.length ? -1 : i;
}
