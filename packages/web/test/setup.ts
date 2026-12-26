import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// Testing Library only unmounts between tests on its own when Vitest globals are
// on; they are not, so do it here.
afterEach(cleanup);

// happy-dom has no FontFaceSet, which the PIN box asks to load its font.
Object.defineProperty(document, 'fonts', { configurable: true, value: { load: async () => [] } });
