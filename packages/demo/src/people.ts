// Shared by the browser and the server, so nothing here may import from Node.

/** Who the demo can be signed in as. The tokens mean something to the demo API only. */
export const DEMO_PEOPLE = {
  parent: { token: 'demo-token-parent', sub: 'demo-parent', email: 'robin@demo.example' },
  newcomer: { token: 'demo-token-newcomer', sub: 'demo-newcomer', email: 'casey@demo.example' },
} as const;

export type DemoPersonName = keyof typeof DEMO_PEOPLE;

export const DEMO_PIN = '1234';
