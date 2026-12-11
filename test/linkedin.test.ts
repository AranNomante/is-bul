import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLinkedinCards, parseLinkedinDetail, searchUrl } from '../src/sources/linkedin.ts';

// Made-up cards in the markup shape of LinkedIn's guest search.
const card = (id: string, title: string, company: string, location: string, date: string): string => `
<li><div class="base-card base-search-card" data-entity-urn="urn:li:jobPosting:${id}">
  <a class="base-card__full-link" href="https://tr.linkedin.com/jobs/view/x-${id}?trk=public"><span class="sr-only">${title}</span></a>
  <div class="base-search-card__info">
    <h3 class="base-search-card__title">
      ${title}
    </h3>
    <h4 class="base-search-card__subtitle"><a class="hidden-nested-link" href="https://tr.linkedin.com/company/x">${company}</a></h4>
    <div class="base-search-card__metadata">
      <span class="job-search-card__location">${location}</span>
      <time class="job-search-card__listdate" datetime="${date}">2 days ago</time>
    </div>
  </div>
</div></li>`;

test('parseLinkedinCards reads the cards and drops repeats', () => {
  const html = card('4100000001', 'Backend Developer', 'Acme &amp; Co', 'Istanbul, Türkiye', '2026-12-09') + card('4100000001', 'Backend Developer', 'Acme', 'x', '') + card('4100000002', 'Data Engineer', 'Globex', 'Ankara, Türkiye', '2026-12-10');
  assert.deepEqual(parseLinkedinCards(html), [
    { id: '4100000001', title: 'Backend Developer', company: 'Acme & Co', location: 'Istanbul, Türkiye', date: '2026-12-09' },
    { id: '4100000002', title: 'Data Engineer', company: 'Globex', location: 'Ankara, Türkiye', date: '2026-12-10' },
  ]);
});

test('parseLinkedinDetail reads the description up to its own closing div', () => {
  const html =
    '<section><div class="description__text"><div class="show-more-less-html__markup show-more-less-html__markup--clamp-after-5">' +
    '<p>We build <strong>APIs</strong>.</p><div><ul><li>Node.js</li></ul></div><span style="display:none">hidden</span>' +
    '</div><button>Show more</button></div><ul class="description__job-criteria-list"><li>Mid-Senior level</li></ul></section>';
  assert.equal(parseLinkedinDetail(html), 'We build APIs.\n\n- Node.js');
  assert.equal(parseLinkedinDetail('<html>no posting</html>'), '');
});

test('searchUrl asks for the last week and adds the remote filter', () => {
  const url = new URL(searchUrl({ keywords: 'backend engineer', location: 'European Union', remote: true }, 1));
  assert.equal(url.pathname, '/jobs-guest/jobs/api/seeMoreJobPostings/search');
  assert.equal(url.searchParams.get('keywords'), 'backend engineer');
  assert.equal(url.searchParams.get('f_TPR'), 'r604800');
  assert.equal(url.searchParams.get('f_WT'), '2');
  assert.equal(url.searchParams.get('start'), '10');
});
