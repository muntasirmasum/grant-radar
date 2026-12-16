// Shared page chrome: theme toggling, formatting, downloads, and toast feedback.

const THEME_KEY = "grant-radar.theme";

// Must register its click listener synchronously — trends.js relies on registration
// order for theme-aware chart redraws.
export function initTheme() {
  const btn = document.getElementById("theme-toggle");
  const root = document.documentElement;
  const apply = (dark) => {
    root.classList.toggle("dark", dark);
    if (btn) btn.textContent = dark ? "☀" : "☾";
  };
  apply(root.classList.contains("dark"));
  btn?.addEventListener("click", () => {
    const dark = !root.classList.contains("dark");
    apply(dark);
    localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
  });
}

export function esc(text) {
  return String(text ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

const MONTHS = ["January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"];

export function fmtDate(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1].slice(0, 3)} ${d}, ${y}`;
}

export function fmtDateLong(iso) {
  if (!iso) return "";
  const [y, m, d] = iso.split("-").map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

export function fmtMoney(val) {
  const n = Number(val);
  if (!n || Number.isNaN(n)) return "";
  if (n >= 1_000_000) {
    const m = n / 1_000_000;
    return `$${Number.isInteger(m) ? m : m.toFixed(1)}M`;
  }
  if (n >= 10_000) {
    const k = Math.round(n / 1000);
    return `$${k}K`;
  }
  return `$${n.toLocaleString("en-US")}`;
}

export function downloadText(filename, text, mime = "text/plain;charset=utf-8") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

let toastTimer;
export function showToast(message) {
  let el = document.getElementById("gr-toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "gr-toast";
    el.className = "toast";
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add("toast--show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("toast--show"), 2200);
}
