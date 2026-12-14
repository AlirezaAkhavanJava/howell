const $ = (id) => document.getElementById(id);
const STORAGE_KEY = "taskspace.tasks.v2";
const THEME_KEY = "taskspace.theme";
const todayKey = () => new Date().toLocaleDateString("en-CA");
const dateAtNoon = (key) => new Date(`${key}T12:00:00`);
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
let tasks = loadTasks();
let editingId = null;

function loadTasks() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}
function saveTasks() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(tasks));
}
function isScheduled(task, date = todayKey()) {
  if (date < task.startDate || (task.endDate && date > task.endDate))
    return false;
  const day = dateAtNoon(date).getDay();
  if (task.repeat === "daily") return true;
  if (task.repeat === "weekdays") return day >= 1 && day <= 5;
  if (task.repeat === "weekly")
    return day === dateAtNoon(task.startDate).getDay();
  return date === task.startDate;
}
function logsFor(task, date = todayKey()) {
  return (task.logs || [])
    .filter((x) => x.date === date)
    .reduce((n, x) => n + x.minutes, 0);
}
function totalLogs(task) {
  return (task.logs || []).reduce((n, x) => n + x.minutes, 0);
}
function isDoneToday(task) {
  return (task.doneDates || []).includes(todayKey());
}
function timeLabel(t) {
  return t
    ? new Date(`2000-01-01T${t}`).toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
      })
    : "—";
}

function updateClock() {
  const now = new Date();
  $("clock").textContent = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(now);
  $("clock-zone").textContent =
    Intl.DateTimeFormat().resolvedOptions().timeZone || "Device time zone";
  $("current-date").textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(now);
  $("rail-date").textContent = new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(now);
  const elapsed = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100;
  $("day-elapsed").textContent = `${Math.round(elapsed)}%`;
  $("day-progress-fill").style.width = `${elapsed}%`;
}
updateClock();
setInterval(updateClock, 1000);

function render() {
  const scheduled = tasks.filter((t) => isScheduled(t));
  const completed = scheduled.filter(isDoneToday).length;
  const logged = scheduled.reduce((n, t) => n + logsFor(t), 0);
  const dailyCapacity = scheduled.length
    ? Math.max(...scheduled.map((t) => Number(t.dailyHours) || 8)) * 60
    : 8 * 60;
  const remaining = Math.max(0, dailyCapacity - logged);
  const inProgress = scheduled
    .filter((t) => !isDoneToday(t) && logsFor(t) > 0)
    .reduce((n, t) => n + logsFor(t), 0);
  const completedMinutes = scheduled
    .filter(isDoneToday)
    .reduce((n, t) => n + logsFor(t), 0);
  $("planned-count").textContent = scheduled.length;
  $("planned-caption").textContent = scheduled.length
    ? `${scheduled.filter((t) => t.mandatory).length} mandatory`
    : "No tasks scheduled";
  $("completed-count").textContent = completed;
  $("completed-caption").textContent =
    `${scheduled.length ? Math.round((completed / scheduled.length) * 100) : 0}% completion rate`;
  $("focused-time").textContent = fmtMinutes(logged);
  $("budget-left").textContent = fmtMinutes(remaining);
  $("budget-caption").textContent =
    `Of ${fmtMinutes(dailyCapacity)} daily work capacity`;
  $("donut-total").textContent = fmtMinutes(logged);
  $("legend-completed").textContent = fmtMinutes(completedMinutes);
  $("legend-progress").textContent = fmtMinutes(
    Math.max(0, inProgress - completedMinutes),
  );
  $("legend-remaining").textContent = fmtMinutes(remaining);
  const doneDeg = Math.min(360, (completedMinutes / dailyCapacity) * 360);
  const activeDeg = Math.min(
    360 - doneDeg,
    (Math.max(0, inProgress - completedMinutes) / dailyCapacity) * 360,
  );
  $("effort-donut").style.background =
    `conic-gradient(var(--done) 0deg ${doneDeg}deg,var(--active) ${doneDeg}deg ${doneDeg + activeDeg}deg,var(--remaining) ${doneDeg + activeDeg}deg 360deg)`;
  $("budget-big").textContent = fmtMinutes(dailyCapacity);
  $("budget-used").textContent = fmtMinutes(logged);
  $("budget-remain-inline").textContent = fmtMinutes(remaining);
  $("budget-fill").style.width =
    `${Math.min(100, (logged / dailyCapacity) * 100)}%`;
  $("rail-capacity").textContent = `${dailyCapacity / 60}h`;
  $("task-count").textContent =
    `${scheduled.length} TASK${scheduled.length === 1 ? "" : "S"}`;
  renderTasks(scheduled);
  renderUpcoming(scheduled);
  renderInsights();
}
function renderTasks(list) {
  const host = $("task-list");
  if (!list.length) {
    host.innerHTML =
      '<div class="empty-state">No tasks scheduled for today. Add a task to start building your schedule.</div>';
    return;
  }
  host.innerHTML = list
    .map((t) => {
      const actual = logsFor(t),
        target = Number(t.targetMinutes) || 0,
        done = isDoneToday(t),
        pct = target ? Math.min(100, (actual / target) * 100) : 0;
      return `<article class="task-row ${done ? "completed" : ""}" data-id="${esc(t.id)}">
      <button class="task-check" data-action="toggle" title="${done ? "Mark incomplete" : "Mark complete"}" aria-label="Toggle completion">${done ? "✓" : ""}</button>
      <div class="task-main"><div class="task-title-line"><span class="task-title">${esc(t.title)}</span><span class="category-tag">${esc(t.category)}</span>${t.mandatory ? '<span class="priority-tag">MANDATORY</span>' : ""}${t.priority !== "normal" ? `<span class="priority-tag ${t.priority === "critical" ? "critical" : ""}">${esc(t.priority.toUpperCase())}</span>` : ""}</div>
      <p class="task-meta">${timeLabel(t.startTime)} – ${timeLabel(t.endTime)} · ${fmtMinutes(actual)} logged / ${target ? fmtMinutes(target) : "No daily target"} target · ${esc(t.repeat)}</p>
      <div class="task-target"><span style="width:${pct}%"></span></div></div>
      <div class="task-actions"><button class="small-action" data-action="log">+ Log time</button><button class="small-action" data-action="edit">Edit</button></div>
    </article>`;
    })
    .join("");
}
function renderUpcoming(list) {
  const upcoming = list
    .filter((t) => t.startTime && !isDoneToday(t))
    .sort((a, b) => a.startTime.localeCompare(b.startTime))
    .slice(0, 4);
  $("upcoming-list").innerHTML = upcoming.length
    ? upcoming
        .map(
          (t) =>
            `<div class="upcoming-item"><span class="upcoming-time">${timeLabel(t.startTime)}</span><strong>${esc(t.title)}</strong></div>`,
        )
        .join("")
    : '<p class="secondary-text">Nothing scheduled.</p>';
  const deadlines = list
    .filter((t) => t.dueDate === todayKey() && t.dueTime)
    .sort((a, b) => a.dueTime.localeCompare(b.dueTime));
  $("next-deadline").textContent = deadlines.length
    ? timeLabel(deadlines[0].dueTime)
    : "—";
  $("next-deadline-name").textContent = deadlines.length
    ? deadlines[0].title
    : "No upcoming deadline today";
}
function renderInsights() {
  const tracked = tasks.filter((t) => t.important || t.mandatory);
  if (!tracked.length) {
    $("insights-list").innerHTML =
      '<div class="empty-state">Mark a task as important or mandatory to enable its 7-day performance charts.</div>';
    return;
  }
  $("insights-list").innerHTML = tracked
    .map((t) => {
      const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() - (6 - i));
        return d.toLocaleDateString("en-CA");
      });
      const values = days.map((d) =>
        (t.logs || [])
          .filter((x) => x.date === d)
          .reduce((n, x) => n + x.minutes, 0),
      );
      const max = Math.max(Number(t.targetMinutes) || 0, ...values, 1);
      const bars = values
        .map(
          (v, i) =>
            `<div class="bar-column" title="${v} minutes"><i style="height:${Math.max(2, (v / max) * 76)}px"></i><small>${dateAtNoon(days[i]).toLocaleDateString(undefined, { weekday: "narrow" })}</small></div>`,
        )
        .join("");
      const points = values
        .map((v, i) => `${(i * 100) / 6},${78 - (v / max) * 65}`)
        .join(" ");
      const targetY = 78 - ((Number(t.targetMinutes) || 0) / max) * 65;
      return `<article class="insight-card"><div class="insight-head"><strong>${esc(t.title)}</strong><span>Target ${fmtMinutes(Number(t.targetMinutes) || 0)} / day · 7 days</span></div><div class="chart-grid"><div><p class="chart-title">DAILY ACTUAL — COLUMN CHART</p><div class="bar-chart">${bars}</div><p class="chart-caption">Minutes logged each day</p></div><div><p class="chart-title">EFFORT TREND — LINE CHART</p><svg class="line-chart" viewBox="0 0 100 90" preserveAspectRatio="none" role="img" aria-label="Seven day work trend"><line x1="0" y1="${targetY}" x2="100" y2="${targetY}" stroke="var(--secondary-text)" stroke-dasharray="2 2" stroke-width=".7"/><polyline points="${points}" fill="none" stroke="var(--accent-color)" stroke-width="2" vector-effect="non-scaling-stroke"/>${values.map((v, i) => `<circle cx="${(i * 100) / 6}" cy="${78 - (v / max) * 65}" r="1.8" fill="var(--accent-color)"/>`).join("")}</svg><p class="chart-caption">Dashed line = daily target · actual effort can exceed target</p></div></div></article>`;
    })
    .join("");
}
function openTaskDialog(task) {
  editingId = task?.id || null;
  const form = $("task-form");
  form.reset();
  $("form-title").textContent = task ? "Edit task" : "Create a task";
  form.elements.startDate.value = task?.startDate || todayKey();
  form.elements.targetMinutes.value = task?.targetMinutes ?? 120;
  form.elements.dailyHours.value = task?.dailyHours ?? 8;
  if (task)
    for (const key of [
      "title",
      "category",
      "priority",
      "repeat",
      "endDate",
      "startTime",
      "endTime",
      "dueDate",
      "dueTime",
      "target",
      "notes",
      "mandatory",
      "important",
    ]) {
      if (task[key] !== undefined) {
        if (form.elements[key].type === "checkbox")
          form.elements[key].checked = !!task[key];
        else form.elements[key].value = task[key];
      }
    }
  $("task-dialog").showModal();
}
$("add-task").addEventListener("click", () => openTaskDialog());
$("close-dialog").addEventListener("click", () => $("task-dialog").close());
$("cancel-task").addEventListener("click", () => $("task-dialog").close());
$("task-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.currentTarget,
    fd = new FormData(f);
  const start = fd.get("startDate"),
    end = fd.get("endDate");
  if (end && end < start) {
    alert("Target ending date cannot be before the start date.");
    return;
  }
  const old = tasks.find((t) => t.id === editingId);
  const task = {
    ...(old || {}),
    id: editingId || uid(),
    title: fd.get("title").trim(),
    category: fd.get("category"),
    priority: fd.get("priority"),
    repeat: fd.get("repeat"),
    targetMinutes: Number(fd.get("targetMinutes")),
    dailyHours: Number(fd.get("dailyHours")),
    startDate: start,
    endDate: end,
    startTime: fd.get("startTime"),
    endTime: fd.get("endTime"),
    dueDate: fd.get("dueDate"),
    dueTime: fd.get("dueTime"),
    target: fd.get("target").trim(),
    notes: fd.get("notes").trim(),
    mandatory: fd.has("mandatory"),
    important: fd.has("important"),
    logs: old?.logs || [],
    doneDates: old?.doneDates || [],
  };
  if (task.startTime && task.endTime && task.endTime <= task.startTime) {
    alert("Ending time must be later than starting time.");
    return;
  }
  if (old) tasks = tasks.map((t) => (t.id === editingId ? task : t));
  else tasks.push(task);
  saveTasks();
  $("task-dialog").close();
  render();
});
function openLog(task) {
  const f = $("log-form");
  f.reset();
  f.elements.taskId.value = task.id;
  f.elements.date.value = todayKey();
  $("log-dialog").showModal();
}
$("close-log").addEventListener("click", () => $("log-dialog").close());
$("cancel-log").addEventListener("click", () => $("log-dialog").close());
$("log-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = e.currentTarget,
    id = f.elements.taskId.value,
    minutes = Number(f.elements.minutes.value),
    date = f.elements.date.value;
  const task = tasks.find((t) => t.id === id);
  if (!task) return;
  task.logs = task.logs || [];
  task.logs.push({ date, minutes, createdAt: new Date().toISOString() });
  saveTasks();
  $("log-dialog").close();
  render();
});
$("task-list").addEventListener("click", (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const row = btn.closest("[data-id]"),
    task = tasks.find((t) => t.id === row.dataset.id);
  if (!task) return;
  if (btn.dataset.action === "toggle") {
    task.doneDates = task.doneDates || [];
    const today = todayKey();
    task.doneDates = task.doneDates.includes(today)
      ? task.doneDates.filter((d) => d !== today)
      : [...task.doneDates, today];
    saveTasks();
    render();
  }
  if (btn.dataset.action === "log") openLog(task);
  if (btn.dataset.action === "edit") openTaskDialog(task);
});
document.querySelectorAll("[data-filter]").forEach((a) =>
  a.addEventListener("click", () => {
    const category = a.dataset.filter;
    document
      .querySelectorAll(".nav-item")
      .forEach((n) => n.classList.remove("active"));
    a.classList.add("active");
    const filtered = tasks.filter(
      (t) => isScheduled(t) && t.category === category,
    );
    renderTasks(filtered);
    $("task-count").textContent =
      `${filtered.length} ${category.toUpperCase()} TASKS`;
  }),
);
$("theme-toggle").addEventListener("click", () => {
  document.body.classList.toggle("dark-mode");
  const dark = document.body.classList.contains("dark-mode");
  localStorage.setItem(THEME_KEY, dark ? "dark" : "light");
  $("theme-toggle").textContent = dark ? "Light mode" : "Dark mode";
});
if (localStorage.getItem(THEME_KEY) === "dark")
  document.body.classList.add("dark-mode");
$("theme-toggle").textContent = document.body.classList.contains("dark-mode")
  ? "Light mode"
  : "Dark mode";
render();
