const cucuriSession = (() => {
  const key = "cucuri_session";

  function load() {
    for (const remembered of [false, true]) {
      try {
        const storage = remembered ? localStorage : sessionStorage;
        const session = JSON.parse(storage.getItem(key) || "null");
        if (typeof session?.username === "string" && typeof session.token === "string") {
          return { ...session, remembered };
        }
      } catch {}
    }
    return null;
  }

  function clear() {
    try { sessionStorage.removeItem(key); } catch {}
    try { localStorage.removeItem(key); } catch {}
  }

  function save(username, token, remembered) {
    clear();
    if (!token) return;
    try {
      (remembered ? localStorage : sessionStorage).setItem(key, JSON.stringify({ username, token }));
    } catch {}
  }

  return { load, save, clear };
})();
