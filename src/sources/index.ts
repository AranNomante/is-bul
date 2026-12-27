import type { DatabaseSync } from 'node:sqlite';
import type { Company, Config, RawJob } from '../types.ts';
import { fetchAshby } from './ashby.ts';
import { fetchFreehire } from './freehire.ts';
import { fetchGreenhouse } from './greenhouse.ts';
import { fetchHimalayas } from './himalayas.ts';
import { fetchHn } from './hn.ts';
import { fetchKariyer } from './kariyer.ts';
import { fetchLever } from './lever.ts';
import { fetchLinkedin } from './linkedin.ts';
import { fetchRemoteOk } from './remoteok.ts';
import { fetchRemotive } from './remotive.ts';

export interface SourceTask {
  key: string;
  /** The host it asks: `fetch` leaves the source alone while a refusal (403) from it holds. */
  host: string;
  /** A source fetched more recently than this is skipped unless --force is given. */
  minHours: number;
  run: () => Promise<RawJob[]>;
}

const companyHost = (c: Company): string =>
  ({ greenhouse: 'boards-api.greenhouse.io', lever: c.region === 'eu' ? 'api.eu.lever.co' : 'api.lever.co', ashby: 'api.ashbyhq.com' })[c.ats];

const COMPANY_FETCHERS = { greenhouse: fetchGreenhouse, lever: fetchLever, ashby: fetchAshby };

export function sourceTasks(config: Config, db: DatabaseSync): SourceTask[] {
  return [
    ...config.companies.map((c) => ({ key: `${c.ats}:${c.token}`, host: companyHost(c), minHours: 1, run: () => COMPANY_FETCHERS[c.ats](c) })),
    { key: 'remotive', host: 'remotive.com', minHours: 6, run: fetchRemotive },
    { key: 'remoteok', host: 'remoteok.com', minHours: 1, run: fetchRemoteOk },
    { key: 'himalayas', host: 'himalayas.app', minHours: 12, run: () => fetchHimalayas(config) },
    { key: 'hn', host: 'hn.algolia.com', minHours: 6, run: fetchHn },
    { key: 'kariyer', host: 'www.kariyer.net', minHours: 12, run: () => fetchKariyer(config, db) },
    { key: 'freehire', host: 'freehire.me', minHours: 6, run: () => fetchFreehire(config) },
    { key: 'linkedin', host: 'www.linkedin.com', minHours: 12, run: () => fetchLinkedin(config, db) },
  ];
}
