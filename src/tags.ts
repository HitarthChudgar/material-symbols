import type { IconDefinition } from './messages';

type TagGroup = [string[], string[]];

export function formatIconDescription(tags: string[]): string {
  if (tags.length === 0) {
    return '';
  }
  const joined = tags.join(', ');
  return joined.charAt(0).toLocaleUpperCase() + joined.slice(1);
}

export function parseSiteTags(text: string): Map<string, string[]> {
  const payload = extractBatchPayload(text);
  const groups = payload[0];
  if (!Array.isArray(groups)) {
    throw new Error("Couldn't read Google's icon descriptions. Try again.");
  }

  const tagsByIcon = new Map<string, string[]>();
  for (const group of groups as TagGroup[]) {
    const tags = Array.isArray(group?.[0]) ? group[0].filter((tag) => typeof tag === 'string') : [];
    const names = Array.isArray(group?.[1]) ? group[1] : [];
    if (tags.length === 0) {
      continue;
    }
    for (const name of names) {
      if (typeof name !== 'string' || !name) {
        continue;
      }
      const existing = tagsByIcon.get(name) ?? [];
      existing.push(...tags);
      tagsByIcon.set(name, existing);
    }
  }
  return tagsByIcon;
}

export function buildTagIndex(
  icons: IconDefinition[],
  tagsByIcon: Map<string, string[]>,
): Map<string, string> {
  const resolved = new Map<string, string>();
  for (const icon of icons) {
    resolved.set(icon.name, formatIconDescription(tagsByIcon.get(icon.name) ?? []));
  }
  return resolved;
}

function extractBatchPayload(text: string): unknown[] {
  const jsonLine = text
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.startsWith('[['));
  if (!jsonLine) {
    throw new Error("Couldn't read Google's icon descriptions. Try again.");
  }

  let payload: unknown;
  try {
    const outer = JSON.parse(jsonLine) as unknown;
    if (!Array.isArray(outer) || !Array.isArray(outer[0]) || typeof outer[0][2] !== 'string') {
      throw new Error('invalid');
    }
    payload = JSON.parse(outer[0][2]) as unknown;
  } catch {
    throw new Error("Couldn't read Google's icon descriptions. Try again.");
  }
  if (!Array.isArray(payload)) {
    throw new Error("Couldn't read Google's icon descriptions. Try again.");
  }
  return payload;
}
