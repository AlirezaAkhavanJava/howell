/* habits.js — build good habits, quit bad ones.
   Self-contained: its own IndexedDB store ("habits"), its own render
   loop, nothing shared with tasks.js except the generic helpers.
   "Live mode" ticks every second so a quitting-streak timer actually
   counts up in front of you instead of only updating on refresh. */

let habits = [];
let habitsLiveTimer = null;
let editingHabitId = null;

function habitDoneToday(h) {
  return (h.doneDates || []).includes(todayKey());
}
function habitLastSlip(h) {
  const slips = (h.slips || []).slice().sort();
  return slips.length ? slips[slips.length - 1] : null;
}
function habitCleanSinceDate(h) {
  const lastSlip = habitLastSlip(h);
  if (lastSlip) return new Date(`${lastSlip}T00:00:00`);
  return new Date(`${h.createdAt ? h.createdAt.slice(0, 10) : todayKey()}T00:00:00`);
}
function habitGoodStreak(h) {
  const done = new Set(h.doneDates || []);
  let cursor = new Date();
  if (!done.has(keyFor(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (done.has(keyFor(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}
function habitWeekRate(h) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return keyFor(d);
  });
  const done = days.filter((k) => (h.doneDates || []).includes(k)).length;
  return Math.round((done / 7) * 100);
}
function habitCleanRate(h) {
  const days = Array.from({ length: 30 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (29 - i));
    return keyFor(d);
  });
  const slipSet = new Set(h.slips || []);
  const clean = days.filter((k) => !slipSet.has(k)).length;
  return Math.round((clean / 30) * 100);
}
function formatDuration(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  return `${days}d ${pad2(hours)}:${pad2(mins)}:${pad2(secs)}`;
}

function habitCardHTML(h) {
  if (h.type === "good") {
    const streak = habitGoodStreak(h),
      rate = habitWeekRate(h),
      done = habitDoneToday(h);
    return `<article class="habit-card ${done ? "habit-done" : ""}" data-id="${esc(h.id)}">
      <div class="habit-head">
        <div><span class="habit-type-tag good">BUILDING</span><h3>${esc(h.title)}</h3></div>
        <button type="button" class="small-action ${done ? "" : "log-action"}" data-action="habit-toggle">${done ? "✓ Done today" : "Mark done today"}</button>
      </div>
      <div class="habit-body">
        <div class="habit-donut" style="background:conic-gradient(var(--highlight-color) 0deg ${rate * 3.6}deg, var(--border-color) ${rate * 3.6}deg 360deg)"><span>${rate}%</span></div>
        <div class="habit-stats">
          <div><strong>${streak}</strong><span>day streak</span></div>
          <div><strong>${rate}%</strong><span>last 7 days</span></div>
        </div>
      </div>
      <div class="habit-actions"><button type="button" class="small-action" data-action="habit-edit">Edit</button><button type="button" class="small-action danger" data-action="habit-delete">Delete</button></div>
    </article>`;
  }
  const since = habitCleanSinceDate(h),
    rate = habitCleanRate(h);
  return `<article class="habit-card" data-id="${esc(h.id)}">
    <div class="habit-head">
      <div><span class="habit-type-tag bad">QUITTING</span><h3>${esc(h.title)}</h3></div>
      <button type="button" class="small-action danger" data-action="habit-slip">I slipped</button>
    </div>
    <div class="habit-body">
      <div class="habit-donut" style="background:conic-gradient(var(--accent-color) 0deg ${rate * 3.6}deg, var(--border-color) ${rate * 3.6}deg 360deg)"><span>${rate}%</span></div>
      <div class="habit-stats">
        <div><strong class="habit-live-timer" data-since="${since.getTime()}">${formatDuration(Date.now() - since.getTime())}</strong><span>clean streak</span></div>
        <div><strong>${rate}%</strong><span>clean, last 30 days</span></div>
      </div>
    </div>
    <div class="habit-actions"><button type="button" class="small-action" data-action="habit-edit">Edit</button><button type="button" class="small-action danger" data-action="habit-delete">Delete</button></div>
  </article>`;
}

function renderHabits() {
  const host = $("habits-list");
  if (!habits.length) {
    host.innerHTML =
      '<div class="empty-state">No habits yet. Add one below to start building — or quitting — something.</div>';
    return;
  }
  host.innerHTML = habits.map(habitCardHTML).join("");
  refreshIcons();
}

function tickLiveHabitTimers() {
  document.querySelectorAll(".habit-live-timer").forEach((el) => {
    el.textContent = formatDuration(Date.now() - Number(el.dataset.since));
  });
}
function setHabitsLive(on) {
  if (habitsLiveTimer) clearInterval(habitsLiveTimer);
  habitsLiveTimer = on ? setInterval(tickLiveHabitTimers, 1000) : null;
}

function saveHabits() {
  DB.putAll("habits", habits);
}

function openHabitDialog(habit) {
  editingHabitId = habit?.id || null;
  const f = $("habit-form");
  f.reset();
  if (habit) {
    f.elements.title.value = habit.title;
    f.elements.type.value = habit.type;
  }
  $("habit-dialog-title").textContent = habit ? "Edit habit" : "New habit";
  $("habit-dialog").showModal();
}

$("add-habit").addEventListener("click", () => openHabitDialog());
$("close-habit-dialog").addEventListener("click", () => $("habit-dialog").close());
$("cancel-habit").addEventListener("click", () => $("habit-dialog").close());
$("habit-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const fd = new FormData(e.currentTarget);
  const title = fd.get("title").trim();
  if (!title) return;
  const old = habits.find((h) => h.id === editingHabitId);
  const habit = {
    ...(old || {}),
    id: editingHabitId || uid(),
    title,
    type: fd.get("type"),
    createdAt: old?.createdAt || new Date().toISOString(),
    doneDates: old?.doneDates || [],
    slips: old?.slips || [],
  };
  habits = old ? habits.map((h) => (h.id === editingHabitId ? habit : h)) : [...habits, habit];
  saveHabits();
  $("habit-dialog").close();
  renderHabits();
});

$("habits-list").addEventListener("click", (e) => {
  const card = e.target.closest("[data-id]");
  if (!card) return;
  const habit = habits.find((h) => h.id === card.dataset.id);
  if (!habit) return;
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  if (btn.dataset.action === "habit-toggle") {
    habit.doneDates = habit.doneDates || [];
    const key = todayKey();
    habit.doneDates = habit.doneDates.includes(key)
      ? habit.doneDates.filter((d) => d !== key)
      : [...habit.doneDates, key];
  }
  if (btn.dataset.action === "habit-slip") {
    habit.slips = habit.slips || [];
    habit.slips.push(todayKey());
  }
  if (btn.dataset.action === "habit-edit") return openHabitDialog(habit);
  if (btn.dataset.action === "habit-delete") habits = habits.filter((h) => h.id !== habit.id);
  saveHabits();
  renderHabits();
});

$("habits-live-toggle").addEventListener("change", (e) => setHabitsLive(e.target.checked));

async function bootHabits() {
  habits = (await DB.getAll("habits")) || [];
  renderHabits();
  setHabitsLive($("habits-live-toggle").checked);
}
bootHabits();