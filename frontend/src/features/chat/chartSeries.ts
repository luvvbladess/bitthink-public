// Refuse ranges, mixed units, dates and ambiguous currency conversions.
export function chartSeries(rows: string[][], headers: string[]) {
  if (rows.length < 2 || rows.length > 40 || rows.some(row => !row[0]?.trim())) return [];
  return headers.flatMap((header, index) => {
    if (!index || !header.trim() || /^(?:id|код|номер|год|дата|артикул|телефон|№)(?:$|[\s,./])/iu.test(header.trim())) return [];
    const values: number[] = [];
    let unit: string | undefined;
    for (const row of rows) {
      const match = row[index]?.trim().match(/^(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)([.,]\d+)?\s*(%|₽|€|\$|руб\.?|км|м|кг|г|шт\.?|ч|мин|с|мс|шт|gb|гб)?$/iu);
      if (!match) return [];
      const suffix = (match[3] || '').toLowerCase();
      if (unit !== undefined && unit !== suffix) return [];
      unit = suffix;
      const number = Number(match[1].replace(/\s/g, '') + (match[2] || '').replace(',', '.'));
      if (!Number.isFinite(number) || number > Number.MAX_SAFE_INTEGER) return [];
      values.push(number);
    }
    return Math.max(...values) ? [{ index, header, values }] : [];
  });
}
