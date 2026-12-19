let memory = "";
/** A random ID for this browser, so a prospect is counted once and a chat guest can be limited. */
export function visitor(): string {
  try {
    const known = localStorage.getItem("wof_visitor");
    if (known) return known;
    memory ||= crypto.randomUUID();
    localStorage.setItem("wof_visitor", memory);
  } catch { memory ||= crypto.randomUUID(); /* Storage blocked: remembered until reload. */ }
  return memory;
}
