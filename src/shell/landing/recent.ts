// The worlds this browser joined, newest first (localStorage), for the landing page's list of your games.

const RECENT_KEY = 'dadajam.recent';
/** Worlds kept in the list. */
const RECENT_MAX = 8;
type Joined = { id: string; at: number };

export function joined(): Joined[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((j) => typeof j?.id === 'string' && typeof j.at === 'number') : [];
  } catch {
    return [];
  }
}

export function saveJoined(list: Joined[]) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX)));
  } catch {}
}

/** This browser joined the world: to the top of the landing page's list. */
export function rememberWorld(id: string) {
  saveJoined([{ id, at: Date.now() }, ...joined().filter((j) => j.id !== id)]);
}
