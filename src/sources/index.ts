import type { DatabaseSync } from 'node:sqlite';
import type { Config, RawJob } from '../types.ts';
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
  /** A source fetched more recently than this is skipped unless --force is given. */
  minHours: number;
  run: () => Promise<RawJob[]>;
}

const COMPANY_FETCHERS = { greenhouse: fetchGreenhouse, lever: fetchLever, ashby: fetchAshby };

export function sourceTasks(config: Config, db: DatabaseSync): SourceTask[] {
  return [
    ...config.companies.map((c) => ({ key: `${c.ats}:${c.token}`, minHours: 1, run: () => COMPANY_FETCHERS[c.ats](c) })),
    { key: 'remotive', minHours: 6, run: fetchRemotive },
    { key: 'remoteok', minHours: 1, run: fetchRemoteOk },
    { key: 'himalayas', minHours: 12, run: () => fetchHimalayas(config) },
    { key: 'hn', minHours: 6, run: fetchHn },
    { key: 'kariyer', minHours: 12, run: () => fetchKariyer(config, db) },
    { key: 'freehire', minHours: 6, run: () => fetchFreehire(config) },
    { key: 'linkedin', minHours: 12, run: () => fetchLinkedin(config, db) },
  ];
}
