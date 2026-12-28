import { useEffect, useState } from 'react';

const untilNextMinute = () => 60_000 - (Date.now() % 60_000);

export function useCurrentMinute(): Date {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      setNow(new Date());
      timer = setTimeout(tick, untilNextMinute());
    }
    timer = setTimeout(tick, untilNextMinute());
    return () => clearTimeout(timer);
  }, []);

  return now;
}
