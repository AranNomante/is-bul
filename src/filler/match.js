// The same posting's page and its form's own page count as one: Ashby, Lever, Breezy, Personio, Workable, Teamtailor, Recruitee.
const FORM_PAGE = /\/(?:application|apply|applications\/new|c\/new)$/;

/** What identifies a posting in an address: host, path and Greenhouse's job id, which company sites carry in the query. */
export function pageKey(url) {
  const u = new URL(url);
  const host = u.hostname.replace(/^www\./, '').replace(/^boards\./, 'job-boards.');
  const job = u.searchParams.get('gh_jid');
  return host + u.pathname.replace(/\/+$/, '').replace(FORM_PAGE, '') + (job ? `?gh_jid=${job}` : '');
}

/** The prepared posting a page belongs to, or undefined. A link to a bare host is no posting: it would match every page there. */
export function postingFor(url, postings) {
  const page = pageKey(url);
  return postings.find((p) => p.urls.map(pageKey).some((key) => key.includes('/') && (page === key || page.startsWith(`${key}/`))));
}
