import { DEMO_PEOPLE, type DemoPersonName } from '../people';
import { signBackIn } from './DemoAuthProvider.tsx';

const SIGNED_IN_AS = 'gnl-books-demo.signed-in-as';

const isDemoPerson = (name: string): name is DemoPersonName => Object.hasOwn(DEMO_PEOPLE, name);

/** Whoever `?as=` last named in this tab (the parent at first), dropping it from the address. */
export function signedInAs(): DemoPersonName {
  const url = new URL(window.location.href);
  const asked = url.searchParams.get('as');
  const name = asked ?? sessionStorage.getItem(SIGNED_IN_AS) ?? 'parent';
  if (!isDemoPerson(name)) {
    throw new Error(`The demo has no "${name}". Use ?as=${Object.keys(DEMO_PEOPLE).join(' or ?as=')}.`);
  }

  if (asked !== null) {
    sessionStorage.setItem(SIGNED_IN_AS, name);
    signBackIn();
    url.searchParams.delete('as');
    window.history.replaceState(null, '', url);
  }
  return name;
}
