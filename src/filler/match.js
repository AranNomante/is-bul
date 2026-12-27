// The same posting's page and its form's own page count as one: Ashby, Lever, Breezy, Personio, Workable, Teamtailor, Recruitee.
const FORM_PAGE = /\/(?:application|apply|applications\/new|c\/new)$/;

/** What identifies a posting in an address: host, path and Greenhouse's job id, which company sites carry in the query. */
export function pageKey(url) {
  const u = new URL(url);
  // Dover's apply link redirects to its job board's page.
  if (u.hostname === 'app.dover.com' && u.pathname.startsWith('/apply/')) [u.hostname, u.pathname] = ['jobs.dover.com', u.pathname.slice('/apply'.length)];
  const host = u.hostname.replace(/^www\./, '').replace(/^boards\./, 'job-boards.');
  // One Greenhouse job has three addresses: its board's, the embedded form's and the company site's.
  const board = host.endsWith('greenhouse.io');
  const job = u.searchParams.get('gh_jid') ?? (board ? (u.pathname.match(/\/jobs\/(\d+)/)?.[1] ?? u.searchParams.get('token')) : null);
  if (job) return `greenhouse/${job}`;
  return host + u.pathname.replace(/\/+$/, '').replace(FORM_PAGE, '');
}

// What a link says about where it was found or the page's language, not which job it is.
const TRACKING = /^(?:utm_\w+|gh_src|src|source|ref|lang|locale)$/;

/**
 * The prepared posting a page belongs to, or undefined. A link to a bare host is no posting: it would match every page there. Some
 * career pages name the job in the query only ("/job?id=2"): another value there is another job, and a page without it fits only
 * when one posting does. Of several links that fit, the longest wins: "/careers/backend" is not the posting saved as "/careers".
 */
export function postingFor(url, postings) {
  const page = pageKey(url);
  const query = new URL(url).searchParams;
  const links = postings.flatMap((posting) =>
    posting.urls.flatMap((u) => {
      const key = pageKey(u);
      if (!key.includes('/') || (page !== key && !page.startsWith(`${key}/`))) return [];
      // Greenhouse's job id is in the key already.
      const own = key.startsWith('greenhouse/') ? [] : [...new URL(u).searchParams].filter(([name]) => !TRACKING.test(name));
      if (own.some(([name, value]) => query.has(name) && query.get(name) !== value)) return [];
      return [{ posting, whole: own.every(([name]) => query.has(name)), length: key.length + own.length }];
    }),
  );
  const whole = links.filter((l) => l.whole).sort((a, b) => b.length - a.length)[0];
  if (whole) return whole.posting;
  return new Set(links.map((l) => l.posting)).size === 1 ? links[0].posting : undefined;
}
