// Whether what a screen waits for takes long enough to say that it is waited for. Most
// answers come sooner, and a word that goes away at once is only a flicker.
import { useEffect, useState } from "react";

const SAY_SO_MS = 500;

export function useSlow(): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), SAY_SO_MS);
    return () => clearTimeout(timer);
  }, []);
  return slow;
}
