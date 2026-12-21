import { useEffect, useState } from "react";

export function useSecondsUntil(deadline: number | undefined) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (deadline === undefined) return;
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      const current = Date.now();
      setNow(current);
      if (deadline !== undefined && current < deadline)
        timer = setTimeout(tick, Math.min(1000, deadline - current));
    }
    timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [deadline]);
  return deadline === undefined
    ? 0
    : Math.max(0, Math.ceil((deadline - now) / 1000));
}
