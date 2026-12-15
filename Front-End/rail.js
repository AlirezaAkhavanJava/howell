/* rail.js — "Up next" and "Next deadline" in the right rail.
   Pulled into its own file (as asked) because this is live, clock-
   aware logic that needs to keep ticking independent of the main
   render() pass.

   FIX: the old inline version only matched a deadline if
   task.dueDate === today, so anything due tomorrow (or any day that
   wasn't exactly today) silently never showed up in "Next deadline" —
   that's the bug you were seeing. It now looks at every task's
   due date + time, finds the single soonest one that hasn't passed
   yet, and shows a countdown to it regardless of which day it falls
   on. */

function nextDeadlineInfo(now = new Date()) {
  const upcoming = tasks
    .filter((t) => t.dueDate)
    .map((t) => ({ task: t, dt: new Date(`${t.dueDate}T${t.dueTime || "23:59"}:00`) }))
    .filter((x) => x.dt.getTime() >= now.getTime())
    .sort((a, b) => a.dt - b.dt);
  return upcoming[0] || null;
}

function formatDeadlineCountdown(dt, now = new Date()) {
  const diffMin = Math.max(0, Math.round((dt - now) / 60000));
  const days = Math.floor(diffMin / 1440);
  const hours = Math.floor((diffMin % 1440) / 60);
  const mins = diffMin % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${mins}m`;
}

function renderUpcoming(list) {
  const now = new Date();
  const currentTime = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;

  const upcoming = list
    .filter((t) => !isDoneToday(t))
    .sort((a, b) => {
      const at = a.startTime || "99:99",
        bt = b.startTime || "99:99";
      const af = at >= currentTime ? 0 : 1,
        bf = bt >= currentTime ? 0 : 1;
      return af - bf || at.localeCompare(bt) || a.title.localeCompare(b.title);
    })
    .slice(0, 6);

  $("upcoming-list").innerHTML = upcoming.length
    ? upcoming
        .map(
          (t) =>
            `<div class="upcoming-item"><span class="upcoming-time">${t.startTime ? timeLabel(t.startTime) : "Queue"}</span><strong>${esc(t.title)}</strong></div>`,
        )
        .join("")
    : '<p class="secondary-text">All scheduled tasks are complete.</p>';

  const next = nextDeadlineInfo(now);
  if (next) {
    $("next-deadline").textContent = formatDeadlineCountdown(next.dt, now);
    $("next-deadline-name").textContent =
      `${next.task.title} · ${next.dt.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${timeLabel(next.task.dueTime)}`;
  } else {
    $("next-deadline").textContent = "—";
    $("next-deadline-name").textContent = "No upcoming deadline set";
  }
}

// Keep the countdown fresh between full render() passes.
setInterval(() => {
  if (typeof tasks !== "undefined") {
    renderUpcoming(tasks.filter((t) => isScheduled(t)));
  }
}, 30000);