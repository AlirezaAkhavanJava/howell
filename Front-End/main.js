/* ======================================================================
   CONSTANTS
   (Date/format helpers live in helpers.js, loaded before this file)
   ====================================================================== */
const THEME_KEY = "howell.theme";

/* ======================================================================
   PERSISTENT STATE
   ====================================================================== */
let tasks = [];
let settings = { dailyCapacityHours: 8 };
let editingId = null;

function saveTasks() {
  DB.putAll("tasks", tasks);
}
function saveSettings() {
  DB.setKV("settings", settings);
}
function migrateSettingsFromLocalStorage() {
  let migrated = 8;
  try {
    const old = JSON.parse(
      localStorage.getItem("taskspace.settings.v1") || "null",
    );
    if (old && typeof old.dailyCapacityHours === "number")
      migrated = old.dailyCapacityHours;
  } catch {}
  const fresh = { dailyCapacityHours: migrated };
  DB.setKV("settings", fresh);
  return fresh;
}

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
// Re-evaluated fresh every call from TODAY's date — this is what makes a
// daily task flip from "in progress" to "completed" the moment you hit
// target today, and reset on its own at midnight.
function isDoneToday(task) {
  if (task.repeat === "daily") {
    const target = Number(task.targetMinutes) || 0;
    const logged = logsFor(task);
    return target > 0 ? logged >= target : logged > 0;
  }
  return (task.doneDates || []).includes(todayKey());
}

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
  let consistency = null;
  if (target > 0 && scheduledDays.length) {
    const daysMetTarget = dailyTotals.filter((v) => v >= target).length;
    consistency = Math.round((daysMetTarget / scheduledDays.length) * 100);
  }
  return { avg, consistency, allTime: totalLogs(task) };
}

function taskStreak(task) {
  const target = Number(task.targetMinutes) || 0;
  let cursor = new Date();
  const metToday = target
    ? logsFor(task, todayKey()) >= target
    : isDoneToday(task);
  if (!metToday) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  for (let guard = 0; guard < 730; guard++) {
    const key = keyFor(cursor);
    if (key < task.startDate) break;
    if (!isScheduled(task, key)) {
      cursor.setDate(cursor.getDate() - 1);
      continue;
    }
    const met = target
      ? logsFor(task, key) >= target
      : (task.doneDates || []).includes(key);
    if (!met) break;
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}
function streakBadgeHTML(task) {
  const s = taskStreak(task);
  return s >= 2
    ? `<span class="streak-badge" title="${s}-day streak">🔥 ${s}</span>`
    : "";
}

/* ======================================================================
   LIVE CLOCK + CAPACITY PANEL
   The capacity panel now ticks on the SAME per-second interval as the
   clock (BUG FIX #2) — it's a genuine live countdown to midnight, not
   a number that only updates whenever render() happened to run.
   ====================================================================== */
function msUntilMidnight(now = new Date()) {
  const midnight = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() + 1,
    0,
    0,
    0,
    0,
  );
  return midnight - now;
}
function formatCountdown(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}
function loggedMinutesToday() {
  return tasks
    .filter((t) => isScheduled(t))
    .reduce((n, t) => n + logsFor(t), 0);
}
function updateCapacityPanel(now = new Date(), remainingMsArg) {
  const remainingMs = remainingMsArg ?? msUntilMidnight(now);
  const capacityMinutes = Math.max(0, Math.floor(remainingMs / 60000));
  const logged = loggedMinutesToday();
  const capacityRemaining = Math.max(0, capacityMinutes - logged);
  $("budget-big").textContent = formatCountdown(remainingMs);
  $("budget-used").textContent = fmtMinutes(logged);
  $("budget-remain-inline").textContent = fmtMinutes(capacityRemaining);
  $("budget-fill").style.width =
    `${capacityMinutes ? Math.min(100, (logged / capacityMinutes) * 100) : 100}%`;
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

  const elapsedPct = ((now.getHours() * 60 + now.getMinutes()) / 1440) * 100;
  $("day-elapsed").textContent = `${Math.round(elapsedPct)}%`;
  $("day-progress-fill").style.width = `${elapsedPct}%`;

  const remainingMs = msUntilMidnight(now);
  $("hours-left-today").textContent = fmtMinutes(
    Math.round(remainingMs / 60000),
  );
  $("hours-left-caption").textContent = "Until midnight, your local time";

  updateCapacityPanel(now, remainingMs);
}
updateClock();
setInterval(updateClock, 1000);

/* ======================================================================
   MAIN RENDER PIPELINE
   ====================================================================== */
function refreshIcons() {
  if (window.lucide) window.lucide.createIcons();
}

function render() {
  const scheduled = tasks.filter((t) => isScheduled(t));
  const completed = scheduled.filter(isDoneToday).length;

  // --- TIME ALLOCATION chart ------------------------------------------
  // BUG FIX #3: this used to size its arcs against "minutes left until
  // midnight" — a number that shrinks every second on its own, so the
  // exact same completed work would visually grow into a bigger slice
  // later in the day even though nothing had changed. It's now measured
  // against a fixed 24-hour day, so the chart only moves when your
  // actual logged time changes.
  const DAY_MINUTES = 1440;
  const completedMinutes = scheduled
    .filter(isDoneToday)
    .reduce((n, t) => n + logsFor(t), 0);
  const inProgressMinutes = scheduled
    .filter((t) => !isDoneToday(t))
    .reduce((n, t) => n + logsFor(t), 0);
  const unallocatedMinutes = Math.max(
    0,
    DAY_MINUTES - completedMinutes - inProgressMinutes,
  );

  $("planned-count").textContent = scheduled.length;
  $("planned-caption").textContent = scheduled.length
    ? `${scheduled.filter((t) => t.mandatory).length} mandatory`
    : "No tasks scheduled";
  $("completed-count").textContent = completed;
  $("completed-caption").textContent =
    `${scheduled.length ? Math.round((completed / scheduled.length) * 100) : 0}% completion rate`;
  $("focused-time").textContent = fmtMinutes(
    completedMinutes + inProgressMinutes,
  );

  $("donut-total").textContent = fmtMinutes(
    completedMinutes + inProgressMinutes,
  );
  $("legend-completed").textContent = fmtMinutes(completedMinutes);
  $("legend-progress").textContent = fmtMinutes(inProgressMinutes);
  $("legend-remaining").textContent = fmtMinutes(unallocatedMinutes);

  const doneDeg = Math.min(360, (completedMinutes / DAY_MINUTES) * 360);
  const activeDeg = Math.min(
    360 - doneDeg,
    (inProgressMinutes / DAY_MINUTES) * 360,
  );
  $("effort-donut").style.background =
    `conic-gradient(var(--done) 0deg ${doneDeg}deg,var(--active) ${doneDeg}deg ${doneDeg + activeDeg}deg,var(--remaining) ${doneDeg + activeDeg}deg 360deg)`;

  // Recalculate the live capacity panel instantly (don't wait up to 1s
  // for the next clock tick) right after a task mutation.
  updateCapacityPanel();

  $("rail-capacity").textContent = fmtMinutes(
    Math.round(settings.dailyCapacityHours * 60),
  );

  $("task-count").textContent =
    `${scheduled.length} TASK${scheduled.length === 1 ? "" : "S"}`;
  renderTasks(scheduled);
  renderUpcoming(scheduled);
  renderInsights();
  drawTaskCharts();
  refreshIcons();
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
      ${t.repeat === "daily" ? '<span class="task-status-mark" aria-hidden="true"><i data-lucide="repeat"></i></span>' : `<button class="task-check" data-action="toggle" title="${done ? "Mark incomplete" : "Mark complete"}" aria-label="Toggle completion">${done ? '<i data-lucide="check"></i>' : ""}</button>`}
      <div class="task-main">
        <div class="task-title-line">
          <span class="task-title">${esc(t.title)}</span>
          <span class="category-tag">${esc(t.category)}</span>
          ${t.mandatory ? '<span class="priority-tag">MANDATORY</span>' : ""}
          ${t.priority !== "normal" ? `<span class="priority-tag ${t.priority === "critical" ? "critical" : ""}">${esc(t.priority.toUpperCase())}</span>` : ""}
          ${streakBadgeHTML(t)}
        </div>
        <p class="task-meta">${timeLabel(t.startTime)} – ${timeLabel(t.endTime)} · ${fmtMinutes(actual)} logged / ${target ? fmtMinutes(target) : "No daily target"} target · ${esc(t.repeat)}</p>
        <div class="task-target"><span style="width:${pct}%"></span></div>
      </div>
      <div class="task-actions">
        <button class="small-action log-action" data-action="log"><i data-lucide="clock-3"></i> ${t.repeat === "daily" ? "Log hours" : "Log time"}</button>
        <button class="small-action" data-action="edit"><i data-lucide="pencil"></i> Edit</button>
        <button class="small-action danger" data-action="delete"><i data-lucide="trash-2"></i> Delete</button>
      </div>
    </article>`;
    })
    .join("");
}

function renderInsights() {
  if (!tasks.length) {
    $("insights-list").innerHTML =
      '<div class="empty-state">Your 7-day charts will appear here as soon as you add tasks.</div>';
    return;
  }
  $("insights-list").innerHTML = tasks
    .map((t) => {
      const s = taskStreak(t);
      return `<article class="insight-card">
      <div class="insight-head"><strong>${esc(t.title)}</strong><span>${s >= 2 ? `🔥 ${s}-day streak · ` : ""}Target ${fmtMinutes(Number(t.targetMinutes) || 0)} / day · 7 days</span></div>
      ${taskChartHTML(t)}
    </article>`;
    })
    .join("");
}

function miniCalendarHTML(task) {
  const now = new Date();
  const year = now.getFullYear(),
    month = now.getMonth();
  const firstDay = new Date(year, month, 1);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const startWeekday = firstDay.getDay();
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
  $("task-feedback").textContent = "";
  $("task-feedback").classList.remove("visible");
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
    $("task-feedback").textContent =
      "Target ending date cannot be before the start date.";
    $("task-feedback").classList.add("visible");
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
    $("task-feedback").textContent =
      "Ending time must be later than starting time.";
    $("task-feedback").classList.add("visible");
    return;
  }
  tasks = old
    ? tasks.map((t) => (t.id === editingId ? task : t))
    : [...tasks, task];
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
    minutes = Math.round(Number(f.elements.hours.value) * 60),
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
   TASK DETAIL DIALOG
   ====================================================================== */
let pendingDeleteId = null;
function deleteTask(task) {
  pendingDeleteId = task.id;
  $("confirm-title").textContent = "Delete task?";
  $("confirm-message").textContent =
    `Delete "${task.title}" and all of its logged work? This cannot be undone.`;
  $("confirm-dialog").showModal();
  return false;
}
$("confirm-cancel").addEventListener("click", () => {
  pendingDeleteId = null;
  $("confirm-dialog").close();
});
$("confirm-accept").addEventListener("click", () => {
  if (!pendingDeleteId) return;
  tasks = tasks.filter((t) => t.id !== pendingDeleteId);
  pendingDeleteId = null;
  saveTasks();
  $("confirm-dialog").close();
  $("detail-dialog").close();
  render();
});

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
      ${streakBadgeHTML(task)}
    </div>
    <div class="form-grid detail-grid">
      <div class="field"><span>Start date</span><strong>${esc(task.startDate || "—")}</strong></div>
      <div class="field"><span>Target ending date</span><strong>${esc(task.endDate || "No end date")}</strong></div>
      <div class="field"><span>Starting time</span><strong>${timeLabel(task.startTime)}</strong></div>
      <div class="field"><span>Ending time</span><strong>${timeLabel(task.endTime)}</strong></div>
      <div class="field"><span>Due date</span><strong>${esc(task.dueDate || "—")}</strong></div>
      <div class="field"><span>Due time</span><strong>${timeLabel(task.dueTime)}</strong></div>
      <div class="field"><span>Daily target</span><strong>${target ? fmtMinutes(target) : "No daily target"}</strong></div>
      <div class="field"><span>Daily work capacity</span><strong>Calculated from time remaining today</strong></div>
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
        : ""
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
  requestAnimationFrame(drawTaskCharts);
}

/* ======================================================================
   TASK LIST EVENT WIRING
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
    return;
  }
  openTaskDetail(task);
});

/* ======================================================================
   CATEGORY FILTER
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
    refreshIcons();
  }),
);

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
   BACKGROUND IMAGE
   ====================================================================== */
function applyBackground(dataUrl) {
  if (dataUrl) {
    document.body.style.setProperty("--bg-image", `url("${dataUrl}")`);
    document.body.classList.add("has-bg-image");
  } else {
    document.body.style.removeProperty("--bg-image");
    document.body.classList.remove("has-bg-image");
  }
}
$("bg-upload-btn").addEventListener("click", () => $("bg-file").click());
$("bg-file").addEventListener("change", (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = async () => {
    await DB.setKV("background", reader.result);
    applyBackground(reader.result);
  };
  reader.readAsDataURL(file);
});
$("bg-clear-btn").addEventListener("click", async () => {
  await DB.setKV("background", null);
  applyBackground(null);
});

/* ======================================================================
   BACKUP
   ====================================================================== */
$("export-btn").addEventListener("click", () => exportBackup());
$("import-btn").addEventListener("click", () => $("import-file").click());
$("import-file").addEventListener("change", (e) => {
  if (e.target.files[0]) importBackup(e.target.files[0]);
});

/* ======================================================================
   FOCUS SESSION
   ====================================================================== */
let focusState = {
  running: false,
  remainingSec: 0,
  totalSec: 0,
  elapsedSec: 0,
  intervalId: null,
  taskId: null,
};
function populateFocusTaskSelect() {
  const sel = $("focus-task");
  const scheduled = tasks.filter((t) => isScheduled(t));
  sel.innerHTML = scheduled.length
    ? scheduled
        .map((t) => `<option value="${esc(t.id)}">${esc(t.title)}</option>`)
        .join("")
    : `<option value="">No tasks scheduled today</option>`;
}
function formatMMSS(totalSec) {
  return `${pad2(Math.floor(totalSec / 60))}:${pad2(totalSec % 60)}`;
}
function resetFocusUI() {
  const minutes = Number($("focus-minutes").value) || 25;
  focusState = {
    running: false,
    remainingSec: minutes * 60,
    totalSec: minutes * 60,
    elapsedSec: 0,
    intervalId: null,
    taskId: null,
  };
  $("focus-countdown").textContent = formatMMSS(focusState.remainingSec);
  $("focus-status").textContent = "Ready";
  $("focus-start").disabled = false;
  $("focus-pause").disabled = true;
  $("focus-stop").disabled = true;
}
$("focus-btn").addEventListener("click", () => {
  populateFocusTaskSelect();
  resetFocusUI();
  $("focus-dialog").showModal();
});
$("close-focus").addEventListener("click", () => {
  pauseFocus();
  $("focus-dialog").close();
});
$("focus-minutes").addEventListener("change", () => {
  if (!focusState.running) resetFocusUI();
});
$("focus-start").addEventListener("click", () => {
  if (focusState.running) return;
  if (!focusState.totalSec) resetFocusUI();
  focusState.taskId = $("focus-task").value;
  focusState.running = true;
  $("focus-status").textContent = "Focusing…";
  $("focus-start").disabled = true;
  $("focus-pause").disabled = false;
  $("focus-stop").disabled = false;
  focusState.intervalId = setInterval(() => {
    if (focusState.remainingSec > 0) {
      focusState.remainingSec--;
      focusState.elapsedSec++;
      $("focus-countdown").textContent = formatMMSS(focusState.remainingSec);
    } else {
      $("focus-status").textContent = "Session complete";
      stopFocus(true);
    }
  }, 1000);
});
function pauseFocus() {
  if (!focusState.running) return;
  clearInterval(focusState.intervalId);
  focusState.running = false;
  $("focus-status").textContent = "Paused";
  $("focus-start").disabled = false;
  $("focus-pause").disabled = true;
}
$("focus-pause").addEventListener("click", pauseFocus);
function stopFocus(completed = false) {
  clearInterval(focusState.intervalId);
  focusState.running = false;
  const minutesToLog = Math.round(focusState.elapsedSec / 60);
  if (minutesToLog > 0 && focusState.taskId) {
    const task = tasks.find((t) => t.id === focusState.taskId);
    if (task) {
      task.logs = task.logs || [];
      task.logs.push({
        date: todayKey(),
        minutes: minutesToLog,
        createdAt: new Date().toISOString(),
        source: "focus",
      });
      saveTasks();
      render();
    }
  }
  if (!completed) $("focus-dialog").close();
  resetFocusUI();
}
$("focus-stop").addEventListener("click", () => stopFocus(false));

/* ======================================================================
   BOOT
   ====================================================================== */
async function boot() {
  await migrateFromLocalStorage();
  tasks = (await DB.getAll("tasks")) || [];
  const storedSettings = await DB.getKV("settings", null);
  settings =
    storedSettings && typeof storedSettings.dailyCapacityHours === "number"
      ? storedSettings
      : migrateSettingsFromLocalStorage();
  const bg = await DB.getKV("background", null);
  applyBackground(bg);
  render();
}
boot();
