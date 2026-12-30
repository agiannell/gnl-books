import { SITE_DOMAIN } from '../../infra/lib/config.ts';

const LOCAL_API = 'http://localhost:4000';

export function apiTarget(env: { GNL_BOOKS_API?: string }): string {
  const target = env.GNL_BOOKS_API || LOCAL_API;
  if (!URL.canParse(target) || !['http:', 'https:'].includes(new URL(target).protocol)) {
    throw new Error(`GNL_BOOKS_API must be an http or https URL, but it is "${target}".`);
  }
  return target;
}

export function apiNotice(target: string): string {
  const notice = `API: ${target}`;
  if (new URL(target).hostname !== SITE_DOMAIN) return notice;
  return `${notice}\nThis is the live site: everything you see and change is real data.`;
}
