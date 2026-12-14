/* ======================================================================
   CONSTANTS & STORAGE KEYS
   ====================================================================== */
const $ = (id) => document.getElementById(id);
const TASKS_KEY = "taskspace.tasks.v2";
const SETTINGS_KEY = "taskspace.settings.v1";
const THEME_KEY = "taskspace.theme";

/* ======================================================================
   DATE / FORMAT HELPERS
   ====================================================================== */
const todayKey = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD
const dateAtNoon = (key) => new Date(`${key}T12:00:00`);
const pad2 = (n) => String(n).padStart(2, "0");
// Build a YYYY-MM-DD key from a Date object using LOCAL date parts
// (never toISOString(), which shifts by timezone and can land on the
// wrong calendar day).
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

/* ======================================================================
   PERSISTENT STATE: tasks + the single shared "daily capacity" setting
   ====================================================================== */
function loadTasks() {
  try {
    return JSON.parse(localStorage.getItem(TASKS_KEY) || "[]");
  } catch {
    return [];
  }
}
function saveTasks() {
  localStorage.setItem(TASKS_KEY, JSON.stringify(tasks));
}

// Daily work capacity used to live as a field on EVERY task, and the
// dashboard used the max of whatever happened to be set — so the
// numbers shifted depending on which task you last edited. It's now a
// single number that applies to the whole day, independent of tasks.
function loadSettings() {
  try {
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY));
    if (stored && typeof stored.dailyCapacityHours === "number") return stored;
  } catch {
    /* fall through to migration */
  }
  // One-time migration for anyone upgrading from the old per-task field:
  // reuse the highest capacity value they had set on any task.
  let migrated = 8;
  try {
    const oldTasks = JSON.parse(localStorage.getItem(TASKS_KEY) || "[]");
    const found = oldTasks
      .map((t) => Number(t.dailyHours))
      .filter((n) => n > 0);
    if (found.length) migrated = Math.max(...found);
  } catch {
    /* ignore, use default */
  }
  const fresh = { dailyCapacityHours: migrated };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(fresh));
  return fresh;
}
function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

let tasks = loadTasks();
let settings = loadSettings();
let editingId = null;

/* ======================================================================
   TASK SCHEDULING & LOGGING HELPERS
   ====================================================================== */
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

// "Science-based" per-task metrics over the last 7 days: how much you
// actually logged on average, and how consistently you hit target on
// the days this task was even scheduled (so days it wasn't scheduled
// don't unfairly count against you).
function taskMetrics(task) {
  const target = Number(task.targetMinutes) || 0;
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return d;
  });
  const scheduledDays = last7Days.filter((d) => isScheduled(task, keyFor(d)));
  const dailyTotals = scheduledDays.map((d) => logsFor(task, keyFor(d)));
  const avg = dailyTotals.length
    ? Math.round(dailyTotals.reduce((a, b) => a + b, 0) / dailyTotals.length)
    : 0;

  let consistency = null; // null = "no target set, can't measure this"
  if (target > 0 && scheduledDays.length) {
    const daysMetTarget = dailyTotals.filter((v) => v >= target).length;
    consistency = Math.round((daysMetTarget / scheduledDays.length) * 100);
  }
  return { avg, consistency, allTime: totalLogs(task) };
}

/* ======================================================================
   LIVE CLOCK (runs every second — independent of render())
   ====================================================================== */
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

  // Day progress bar: % of the 24h clock day elapsed.
  const elapsedPct = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100;
  $("day-elapsed").textContent = `${Math.round(elapsedPct)}%`;
  $("day-progress-fill").style.width = `${elapsedPct}%`;

  // FIX: "Hours left today" = real wall-clock minutes until midnight.
  // The old code reused the work-capacity-remaining number here, which
  // answers a completely different question ("how much of my goal is
  // left") rather than "how much of the day is left."
  const endOfDay = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999,
  );
  const minutesLeftToday = Math.max(0, Math.round((endOfDay - now) / 60000));
  $("hours-left-today").textContent = fmtMinutes(minutesLeftToday);
  $("hours-left-caption").textContent = "Until midnight, your local time";
}
updateClock();
setInterval(updateClock, 1000);

/* ======================================================================
   MAIN RENDER PIPELINE
   ====================================================================== */
function render() {
  const scheduled = tasks.filter((t) => isScheduled(t));
  const completed = scheduled.filter(isDoneToday).length;
  const logged = scheduled.reduce((n, t) => n + logsFor(t), 0);
  const capacityMinutes = settings.dailyCapacityHours * 60;
  const capacityRemaining = Math.max(0, capacityMinutes - logged);

  // Minutes already logged on tasks that are DONE today.
  const completedMinutes = scheduled
    .filter(isDoneToday)
    .reduce((n, t) => n + logsFor(t), 0);
  // Minutes logged on tasks that are scheduled but NOT yet marked done.
  // FIX: these two sets are disjoint by construction (one filters
  // isDoneToday(t), the other filters !isDoneToday(t)), so there is no
  // overlap to subtract. The old code did
  // `Math.max(0, inProgress - completedMinutes)`, which just corrupted
  // this number and the donut's "in progress" arc for no reason.
  const inProgressMinutes = scheduled
    .filter((t) => !isDoneToday(t))
    .reduce((n, t) => n + logsFor(t), 0);

  $("planned-count").textContent = scheduled.length;
  $("planned-caption").textContent = scheduled.length
    ? `${scheduled.filter((t) => t.mandatory).length} mandatory`
    : "No tasks scheduled";
  $("completed-count").textContent = completed;
  $("completed-caption").textContent =
    `${scheduled.length ? Math.round((completed / scheduled.length) * 100) : 0}% completion rate`;
  $("focused-time").textContent = fmtMinutes(logged);

  $("donut-total").textContent = fmtMinutes(logged);
  $("legend-completed").textContent = fmtMinutes(completedMinutes);
  $("legend-progress").textContent = fmtMinutes(inProgressMinutes); // no more bogus subtraction
  $("legend-remaining").textContent = fmtMinutes(capacityRemaining);

  const doneDeg = capacityMinutes
    ? Math.min(360, (completedMinutes / capacityMinutes) * 360)
    : 0;
  const activeDeg = capacityMinutes
    ? Math.min(360 - doneDeg, (inProgressMinutes / capacityMinutes) * 360)
    : 0;
  $("effort-donut").style.background =
    `conic-gradient(var(--done) 0deg ${doneDeg}deg,var(--active) ${doneDeg}deg ${doneDeg + activeDeg}deg,var(--remaining) ${doneDeg + activeDeg}deg 360deg)`;

  $("budget-big").textContent = fmtMinutes(capacityMinutes);
  $("budget-used").textContent = fmtMinutes(logged);
  $("budget-remain-inline").textContent = fmtMinutes(capacityRemaining);
  $("budget-fill").style.width =
    `${capacityMinutes ? Math.min(100, (logged / capacityMinutes) * 100) : 0}%`;
  $("capacity-input").value = settings.dailyCapacityHours;
  $("rail-capacity").textContent = `${settings.dailyCapacityHours}h`;

  $("task-count").textContent =
    `${scheduled.length} TASK${scheduled.length === 1 ? "" : "S"}`;
  renderTasks(scheduled);
  renderUpcoming(scheduled);
  renderInsights();
}

/* ======================================================================
   TASK LIST RENDERING
   ====================================================================== */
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
      <div class="task-main">
        <div class="task-title-line">
          <span class="task-title">${esc(t.title)}</span>
          <span class="category-tag">${esc(t.category)}</span>
          ${t.mandatory ? '<span class="priority-tag">MANDATORY</span>' : ""}
          ${t.priority !== "normal" ? `<span class="priority-tag ${t.priority === "critical" ? "critical" : ""}">${esc(t.priority.toUpperCase())}</span>` : ""}
        </div>
        <p class="task-meta">${timeLabel(t.startTime)} – ${timeLabel(t.endTime)} · ${fmtMinutes(actual)} logged / ${target ? fmtMinutes(target) : "No daily target"} target · ${esc(t.repeat)}</p>
        <div class="task-target"><span style="width:${pct}%"></span></div>
      </div>
      <div class="task-actions">
        <button class="small-action" data-action="log">+ Log time</button>
        <button class="small-action" data-action="edit">Edit</button>
        <button class="small-action danger" data-action="delete">Delete</button>
      </div>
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

/* ======================================================================
   CHART BUILDER — shared by the Insights section AND the task detail
   dialog, so the two never drift out of sync with each other.
   ====================================================================== */
function taskChartHTML(t) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (6 - i));
    return keyFor(d);
  });
  const values = days.map((d) => logsFor(t, d));
  const target = Number(t.targetMinutes) || 0;
  const max = Math.max(target, ...values, 1);
  const bars = values
    .map(
      (v, i) =>
        `<div class="bar-column" title="${v} minutes"><i style="height:${Math.max(2, (v / max) * 76)}px"></i><small>${dateAtNoon(days[i]).toLocaleDateString(undefined, { weekday: "narrow" })}</small></div>`,
    )
    .join("");
  const points = values
    .map((v, i) => `${(i * 100) / 6},${78 - (v / max) * 65}`)
    .join(" ");
  const targetY = 78 - (target / max) * 65;
  return `<div class="chart-grid">
    <div><p class="chart-title">DAILY ACTUAL — COLUMN CHART</p><div class="bar-chart">${bars}</div><p class="chart-caption">Minutes logged each day</p></div>
    <div><p class="chart-title">EFFORT TREND — LINE CHART</p>
      <svg class="line-chart" viewBox="0 0 100 90" preserveAspectRatio="none" role="img" aria-label="Seven day work trend">
        <line x1="0" y1="${targetY}" x2="100" y2="${targetY}" stroke="var(--secondary-text)" stroke-dasharray="2 2" stroke-width=".7"/>
        <polyline points="${points}" fill="none" stroke="var(--accent-color)" stroke-width="2" vector-effect="non-scaling-stroke"/>
        ${values.map((v, i) => `<circle cx="${(i * 100) / 6}" cy="${78 - (v / max) * 65}" r="1.8" fill="var(--accent-color)"/>`).join("")}
      </svg>
      <p class="chart-caption">Dashed line = daily target · actual effort can exceed target</p>
    </div>
  </div>`;
}

function renderInsights() {
  const tracked = tasks.filter((t) => t.important || t.mandatory);
  if (!tracked.length) {
    $("insights-list").innerHTML =
      '<div class="empty-state">Mark a task as important or mandatory to enable its 7-day performance charts.</div>';
    return;
  }
  $("insights-list").innerHTML = tracked
    .map(
      (t) =>
        `<article class="insight-card">
      <div class="insight-head"><strong>${esc(t.title)}</strong><span>Target ${fmtMinutes(Number(t.targetMinutes) || 0)} / day · 7 days</span></div>
      ${taskChartHTML(t)}
    </article>`,
    )
    .join("");
}

/* ======================================================================
   MINI CALENDAR — current month, highlights scheduled & completed days
   for one task. Used only inside the task detail dialog.
   ====================================================================== */
function miniCalendarHTML(task) {
  const now = new Date();
  const year = now.getFullYear(),
    month = now.getMonth();
  const firstDay = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const startWeekday = firstDay.getDay(); // 0 = Sunday
  const todayStr = todayKey();

  let cells = "";
  for (let i = 0; i < startWeekday; i++)
    cells += `<span class="cal-cell empty"></span>`;
  for (let day = 1; day <= daysInMonth; day++) {
    const d = new Date(year, month, day);
    const key = keyFor(d);
    const scheduledDay = isScheduled(task, key);
    const doneDay = (task.doneDates || []).includes(key);
    const isToday = key === todayStr;
    cells += `<span class="cal-cell ${scheduledDay ? "scheduled" : ""} ${doneDay ? "done" : ""} ${isToday ? "today" : ""}">${day}</span>`;
  }
  const monthLabel = firstDay.toLocaleDateString(undefined, {
    month: "long",
    year: "numeric",
  });
  return `<div class="mini-calendar">
    <p class="chart-title">${esc(monthLabel).toUpperCase()} — SCHEDULED DAYS</p>
    <div class="cal-weekdays">${["S", "M", "T", "W", "T", "F", "S"].map((d) => `<span>${d}</span>`).join("")}</div>
    <div class="cal-grid">${cells}</div>
    <p class="chart-caption"><i class="legend-dot" style="display:inline-block;margin-right:4px"></i>Completed&nbsp;&nbsp;<i class="legend-dot active-dot" style="display:inline-block;margin-right:4px"></i>Scheduled, not yet done</p>
  </div>`;
}

/* ======================================================================
   CREATE / EDIT TASK DIALOG
   ====================================================================== */
function openTaskDialog(task) {
  editingId = task?.id || null;
  const form = $("task-form");
  form.reset();
  $("form-title").textContent = task ? "Edit task" : "Create a task";
  form.elements.startDate.value = task?.startDate || todayKey();
  form.elements.targetMinutes.value = task?.targetMinutes ?? 120;
  if (task) {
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

/* ======================================================================
   LOG WORK SESSION DIALOG
   ====================================================================== */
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

/* ======================================================================
   TASK DETAIL DIALOG — everything about one task in one place:
   schedule, progress, a mini calendar, and (for mandatory/important
   tasks) the same 7-day charts shown in Insights.
   ====================================================================== */
function deleteTask(task) {
  if (
    !confirm(
      `Delete "${task.title}"? This permanently removes all of its logged time.`,
    )
  )
    return false;
  tasks = tasks.filter((t) => t.id !== task.id);
  saveTasks();
  render();
  return true;
}

function openTaskDetail(task) {
  const actual = logsFor(task);
  const target = Number(task.targetMinutes) || 0;
  const pct = target ? Math.min(100, (actual / target) * 100) : 0;
  const m = taskMetrics(task);
  const tracked = task.mandatory || task.important;

  $("detail-body").innerHTML = `
    <div class="dialog-header">
      <div><p class="eyebrow">TASK DETAILS</p><h2>${esc(task.title)}</h2></div>
      <button type="button" class="icon-button" id="close-detail" aria-label="Close">×</button>
    </div>

    <div class="task-title-line" style="margin-bottom:18px">
      <span class="category-tag">${esc(task.category)}</span>
      ${task.priority !== "normal" ? `<span class="priority-tag ${task.priority === "critical" ? "critical" : ""}">${esc(task.priority.toUpperCase())}</span>` : ""}
      ${task.mandatory ? '<span class="priority-tag">MANDATORY</span>' : ""}
      ${task.important ? '<span class="priority-tag">IMPORTANT</span>' : ""}
      <span class="category-tag">${esc(task.repeat)}</span>
    </div>

    <div class="form-grid detail-grid">
      <div class="field"><span>Start date</span><strong>${esc(task.startDate || "—")}</strong></div>
      <div class="field"><span>Target ending date</span><strong>${esc(task.endDate || "No end date")}</strong></div>
      <div class="field"><span>Starting time</span><strong>${timeLabel(task.startTime)}</strong></div>
      <div class="field"><span>Ending time</span><strong>${timeLabel(task.endTime)}</strong></div>
      <div class="field"><span>Due date</span><strong>${esc(task.dueDate || "—")}</strong></div>
      <div class="field"><span>Due time</span><strong>${timeLabel(task.dueTime)}</strong></div>
      <div class="field"><span>Daily target</span><strong>${target ? fmtMinutes(target) : "No daily target"}</strong></div>
      <div class="field"><span>Daily work capacity</span><strong>${settings.dailyCapacityHours}h (shared across all tasks)</strong></div>
    </div>

    <div class="task-target" style="margin:18px 0 6px"><span style="width:${pct}%"></span></div>
    <p class="panel-note">Today: ${fmtMinutes(actual)} logged of ${target ? fmtMinutes(target) : "no"} target.</p>

    <div class="overview-grid detail-metrics">
      <article class="stat-card"><span class="stat-label">7-DAY AVERAGE</span><strong>${fmtMinutes(m.avg)}</strong><span class="secondary-text">per scheduled day</span></article>
      <article class="stat-card"><span class="stat-label">CONSISTENCY</span><strong>${m.consistency === null ? "—" : m.consistency + "%"}</strong><span class="secondary-text">${m.consistency === null ? "Set a daily target to track this" : "of scheduled days met target"}</span></article>
      <article class="stat-card"><span class="stat-label">ALL-TIME LOGGED</span><strong>${fmtMinutes(m.allTime)}</strong><span class="secondary-text">since this task was created</span></article>
    </div>

    ${task.target ? `<p class="panel-note"><strong>Definition of done:</strong> ${esc(task.target)}</p>` : ""}
    ${task.notes ? `<p class="panel-note"><strong>Notes:</strong> ${esc(task.notes)}</p>` : ""}

    ${miniCalendarHTML(task)}

    ${
      tracked
        ? `<div class="insight-card" style="margin-top:18px">
           <div class="insight-head"><strong>Performance tracking</strong><span>Target ${fmtMinutes(target)}/day · 7 days</span></div>
           ${taskChartHTML(task)}
         </div>`
        : `<p class="panel-note">Mark this task Important or Mandatory (Edit) to track its 7-day column and line charts.</p>`
    }

    <div class="dialog-actions">
      <button type="button" class="secondary-button" id="detail-log">+ Log time</button>
      <button type="button" class="secondary-button" id="detail-edit">Edit</button>
      <button type="button" class="small-action danger" id="detail-delete">Delete task</button>
    </div>
  `;

  $("close-detail").addEventListener("click", () => $("detail-dialog").close());
  $("detail-log").addEventListener("click", () => {
    $("detail-dialog").close();
    openLog(task);
  });
  $("detail-edit").addEventListener("click", () => {
    $("detail-dialog").close();
    openTaskDialog(task);
  });
  $("detail-delete").addEventListener("click", () => {
    if (deleteTask(task)) $("detail-dialog").close();
  });

  $("detail-dialog").showModal();
}

/* ======================================================================
   TASK LIST EVENT WIRING
   One delegated listener handles the row-action buttons (toggle / log /
   edit / delete). Clicking the row itself anywhere else opens the
   detail dialog.
   ====================================================================== */
$("task-list").addEventListener("click", (e) => {
  const row = e.target.closest("[data-id]");
  if (!row) return;
  const task = tasks.find((t) => t.id === row.dataset.id);
  if (!task) return;

  const btn = e.target.closest("[data-action]");
  if (btn) {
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
    if (btn.dataset.action === "delete") deleteTask(task);
    return; // an action button was clicked — don't also open the detail view
  }
  openTaskDetail(task);
});

/* ======================================================================
   CATEGORY FILTER (sidebar)
   ====================================================================== */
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

/* ======================================================================
   DAILY CAPACITY SETTING
   ====================================================================== */
$("capacity-input").addEventListener("change", (e) => {
  const val = Math.min(24, Math.max(1, Number(e.target.value) || 8));
  settings.dailyCapacityHours = val;
  saveSettings();
  render();
});

/* ======================================================================
   THEME TOGGLE
   ====================================================================== */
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

/* ======================================================================
   INIT
   ====================================================================== */
render();
