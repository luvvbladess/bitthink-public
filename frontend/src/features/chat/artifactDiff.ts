export type DiffLine = {
  type: 'context' | 'added' | 'removed';
  text: string;
  oldLine?: number;
  newLine?: number;
};

export type DiffHunkItem = DiffLine | { type: 'skip'; count: number };

export type DiffResult = {
  lines: DiffLine[];
  added: number;
  removed: number;
  identical: boolean;
};

const MAX_DP_CELLS = 1_200_000;

function splitLines(text: string): string[] {
  const normalized = (text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!normalized) return [];
  return normalized.split('\n');
}

export function computeLineDiff(oldText: string, newText: string): DiffResult {
  const a = splitLines(oldText);
  const b = splitLines(newText);

  let prefix = 0;
  const maxPrefix = Math.min(a.length, b.length);
  while (prefix < maxPrefix && a[prefix] === b[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  const maxSuffix = Math.min(a.length - prefix, b.length - prefix);
  while (suffix < maxSuffix && a[a.length - 1 - suffix] === b[b.length - 1 - suffix]) {
    suffix += 1;
  }

  const lines: DiffLine[] = [];
  for (let i = 0; i < prefix; i += 1) {
    lines.push({ type: 'context', text: a[i], oldLine: i + 1, newLine: i + 1 });
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  const m = aMid.length;
  const n = bMid.length;

  let added = 0;
  let removed = 0;

  if (m === 0 && n === 0) {
    // identical middle
  } else if (m === 0) {
    for (let j = 0; j < n; j += 1) {
      lines.push({ type: 'added', text: bMid[j], newLine: prefix + j + 1 });
      added += 1;
    }
  } else if (n === 0) {
    for (let i = 0; i < m; i += 1) {
      lines.push({ type: 'removed', text: aMid[i], oldLine: prefix + i + 1 });
      removed += 1;
    }
  } else if (m * n <= MAX_DP_CELLS) {
    // Bottom-up LCS table using Uint32Array for memory & speed efficiency
    const cols = n + 1;
    const dp = new Uint32Array((m + 1) * cols);
    for (let i = m - 1; i >= 0; i -= 1) {
      const rowOffset = i * cols;
      const nextRowOffset = (i + 1) * cols;
      const lineA = aMid[i];
      for (let j = n - 1; j >= 0; j -= 1) {
        if (lineA === bMid[j]) {
          dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
        } else {
          const down = dp[nextRowOffset + j];
          const right = dp[rowOffset + j + 1];
          dp[rowOffset + j] = down >= right ? down : right;
        }
      }
    }

    let i = 0;
    let j = 0;
    while (i < m && j < n) {
      if (aMid[i] === bMid[j]) {
        lines.push({ type: 'context', text: aMid[i], oldLine: prefix + i + 1, newLine: prefix + j + 1 });
        i += 1;
        j += 1;
      } else if (dp[(i + 1) * cols + j] >= dp[i * cols + j + 1]) {
        lines.push({ type: 'removed', text: aMid[i], oldLine: prefix + i + 1 });
        removed += 1;
        i += 1;
      } else {
        lines.push({ type: 'added', text: bMid[j], newLine: prefix + j + 1 });
        added += 1;
        j += 1;
      }
    }
    while (i < m) {
      lines.push({ type: 'removed', text: aMid[i], oldLine: prefix + i + 1 });
      removed += 1;
      i += 1;
    }
    while (j < n) {
      lines.push({ type: 'added', text: bMid[j], newLine: prefix + j + 1 });
      added += 1;
      j += 1;
    }
  } else {
    // Huge file fallback: show removed then added without blocking the main thread
    for (let i = 0; i < m; i += 1) {
      lines.push({ type: 'removed', text: aMid[i], oldLine: prefix + i + 1 });
      removed += 1;
    }
    for (let j = 0; j < n; j += 1) {
      lines.push({ type: 'added', text: bMid[j], newLine: prefix + j + 1 });
      added += 1;
    }
  }

  for (let k = 0; k < suffix; k += 1) {
    const oldIdx = a.length - suffix + k;
    const newIdx = b.length - suffix + k;
    lines.push({ type: 'context', text: a[oldIdx], oldLine: oldIdx + 1, newLine: newIdx + 1 });
  }

  return { lines, added, removed, identical: added === 0 && removed === 0 };
}

export function collapseDiffContext(lines: DiffLine[], radius = 3): DiffHunkItem[] {
  if (!lines.length) return [];
  const keep = new Uint8Array(lines.length);
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i].type !== 'context') {
      const start = Math.max(0, i - radius);
      const end = Math.min(lines.length - 1, i + radius);
      for (let j = start; j <= end; j += 1) {
        keep[j] = 1;
      }
    }
  }

  const result: DiffHunkItem[] = [];
  let skipCount = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (keep[i]) {
      if (skipCount > 0) {
        result.push({ type: 'skip', count: skipCount });
        skipCount = 0;
      }
      result.push(lines[i]);
    } else {
      skipCount += 1;
    }
  }
  if (skipCount > 0) {
    result.push({ type: 'skip', count: skipCount });
  }
  return result;
}
