/* helpers.js — small formatting & DOM helpers shared by every other
   script in Howell. Load this FIRST: charts.js, db.js, rail.js and
   habits.js all depend on $, esc, uid, etc. being ready before they
   wire up their own click handlers. */
const $ = (id) => document.getElementById(id);

const todayKey = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD
const dateAtNoon = (key) => new Date(`${key}T12:00:00`);
const pad2 = (n) => String(n).padStart(2, "0");
const keyFor = (date) =>
  `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;

const fmtMinutes = (minutes) => {
  const h = Math.floor(minutes / 60),
    m = minutes % 60;
  return h ? `${h}h ${String(m).padStart(2, "0")}m` : `${m}m`;
};
const esc = (value = "") =>
  String(value).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const uid = () =>
  crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
const timeLabel = (t) =>
  t
    ? new Date(`2000-01-01T${t}`).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      })
    : "—";