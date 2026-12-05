export function parseCsv(text, delimiter = ',') {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const source = String(text || '');
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' && quoted && source[i + 1] === '"') {
      field += '"';
      i++;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if (ch === delimiter && !quoted) {
      row.push(field);
      field = '';
    } else if ((ch === '\n' || ch === '\r') && !quoted) {
      if (ch === '\r' && source[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some((value) => value !== '')) rows.push(row);
  if (!rows.length) return [];
  const headers = rows.shift().map((header) => header.trim());
  return rows.map((values) => Object.fromEntries(headers.map((header, index) => [header, values[index] ?? ''])));
}

export function expandTemplate(template, data, index = 0) {
  return String(template || '').replace(/\{\{([^{}]+)\}\}/g, (match, expression) => {
    const key = expression.trim();
    if (/^#(?:\d+)?$/.test(key)) {
      const widthMatch = key.match(/#(\d+)/);
      return String(index + 1).padStart(widthMatch ? Number(widthMatch[1]) : 1, '0');
    }
    if (Object.prototype.hasOwnProperty.call(data || {}, key)) return String(data[key]);
    return match;
  });
}
