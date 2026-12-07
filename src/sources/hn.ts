import { getJson } from '../http.ts';
import { htmlToText, norm, toIso, words } from '../text.ts';
import type { RawJob } from '../types.ts';

interface AlgoliaHit {
  objectID: string;
  title: string;
}

interface HnItem {
  id: number;
  text: string | null;
  author: string | null;
  created_at: string;
  children?: HnItem[];
}

const ROLE = words(
  String.raw`engineer|developer|scientist|architect|analyst|programmer|devops|sre|consultant|specialist|lead|cto|founding|mühendis\p{L}*|geliştirici|support|researcher|writer|designer|manager|intern`,
);

/** Splits the customary "Company | Role | Location | ..." first line of a Who-is-hiring post. */
export function parseHnComment(html: string): { company: string; title: string; location: string; description: string } {
  const description = htmlToText(html);
  const header = description.split('\n')[0]?.trim() ?? '';
  const parts = header
    .split('|')
    .map((p) => p.trim())
    .filter(Boolean);
  const company = (parts[0] ?? '').replace(/\(?https?:\/\/\S+\)?/g, '').trim().slice(0, 80) || 'Unknown';
  let titleIdx = parts.findIndex((p, i) => i > 0 && ROLE.test(norm(p)));
  if (titleIdx < 0) titleIdx = parts.length > 1 ? 1 : 0;
  const title = (parts[titleIdx] ?? header).slice(0, 140);
  const location =
    parts.length > 1
      ? parts
          .filter((_, i) => i > 0 && i !== titleIdx)
          .join(' | ')
          .replace(/https?:\/\/\S+/g, '')
          .trim()
      : header;
  return { company, title, location, description };
}

// Monthly "Ask HN: Who is hiring?" thread, read through the public Algolia HN API.
export async function fetchHn(): Promise<RawJob[]> {
  const search = await getJson<{ hits: AlgoliaHit[] }>(
    'https://hn.algolia.com/api/v1/search_by_date?tags=story,author_whoishiring&hitsPerPage=5',
  );
  const thread = search.hits.find((h) => /who is hiring/i.test(h.title));
  if (!thread) return [];
  const item = await getJson<HnItem>(`https://hn.algolia.com/api/v1/items/${thread.objectID}`);
  return (item.children ?? [])
    .filter((c) => c.text && c.author)
    .map((c) => {
      const p = parseHnComment(c.text ?? '');
      return {
        source: 'hn',
        externalId: String(c.id),
        company: p.company,
        title: p.title,
        location: p.location,
        remote: null,
        url: `https://news.ycombinator.com/item?id=${c.id}`,
        description: p.description,
        salary: null,
        postedAt: toIso(c.created_at),
      };
    });
}
