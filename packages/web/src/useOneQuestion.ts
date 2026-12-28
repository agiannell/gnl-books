import { useState } from 'react';

// A question closing for another leaves its `room`: scrolling cannot hold the pressed button near the top of a
// page, and a second press could then land on "yes". Each open question is inside `data-open-question`.
export function useOneQuestion() {
  const [asking, setAsking] = useState<string | null>(null);
  const [room, setRoom] = useState<Record<string, number>>({});

  function ask(key: string, pressed: Element) {
    const open = pressed.closest('ul')?.querySelector('[data-open-question]');
    const next = { ...room };
    delete next[key];
    if (asking && open) next[asking] = open.getBoundingClientRect().height;
    setRoom(next);
    setAsking(key);
  }

  function close() {
    setRoom({});
    setAsking(null);
  }

  return { asking, room, ask, close };
}
