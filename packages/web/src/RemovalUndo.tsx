import { useEffect, useState } from 'react';
import { SHELF_NAMES } from './shelfMoves.ts';
import UndoLine from './UndoLine.tsx';
import { type Removal, useUndoRemoval } from './useUndoRemoval.ts';

export default function RemovalUndo({ profileId, removal }: { profileId: string; removal: Removal }) {
  const undo = useUndoRemoval(profileId, removal);
  // Filled after the first draw, or a screen reader can miss it.
  const [drawn, setDrawn] = useState(false);
  // oxlint-disable-next-line react/set-state-in-effect
  useEffect(() => setDrawn(true), []);

  const message = undo.undone ? `Put back on ${SHELF_NAMES[undo.undone]}` : `Removed “${removal.title}”`;
  return <UndoLine message={drawn ? message : null} undo={undo} wraps />;
}
