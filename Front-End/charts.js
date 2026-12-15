/* Taskspace chart rendering. Loaded before main.js; functions are called after app state initializes. */
function taskChartHTML(t) {
  return `<div class="chart-canvas-wrap"><canvas class="task-chart" data-task-chart="${esc(t.id)}" height="180" role="img" aria-label="Seven day effort chart for ${esc(t.title)}"></canvas><p class="chart-caption">Bars show daily hours logged · line shows effort trend · dashed line is the daily target.</p></div>`;
}
function drawTaskCharts() {
  document.querySelectorAll("[data-task-chart]").forEach((canvas) => {
    const task = tasks.find((item) => item.id === canvas.dataset.taskChart);
    if (!task) return;
    const width = Math.max(260, canvas.clientWidth || 520), height = 180, dpr = window.devicePixelRatio || 1;
    canvas.width = width * dpr; canvas.height = height * dpr;
    const ctx = canvas.getContext("2d"); ctx.scale(dpr, dpr); ctx.clearRect(0, 0, width, height);
    const days = Array.from({length:7}, (_,i) => { const d = new Date(); d.setDate(d.getDate()-(6-i)); return keyFor(d); });
    const values = days.map((day) => logsFor(task, day)), target = Number(task.targetMinutes)||0, max = Math.max(target,...values,30);
    const left=24,right=width-12,top=14,bottom=145,step=(right-left)/6,y=(v)=>bottom-(v/max)*(bottom-top);
    const css=getComputedStyle(document.body), accent=css.getPropertyValue("--accent-color").trim(), highlight=css.getPropertyValue("--highlight-color").trim(), muted=css.getPropertyValue("--secondary-text").trim();
    ctx.font="10px Inter, sans-serif"; ctx.fillStyle=muted; ctx.strokeStyle=css.getPropertyValue("--border-color").trim();
    ctx.beginPath();ctx.moveTo(left,bottom);ctx.lineTo(right,bottom);ctx.stroke();
    if(target){ctx.setLineDash([4,4]);ctx.strokeStyle=muted;ctx.beginPath();ctx.moveTo(left,y(target));ctx.lineTo(right,y(target));ctx.stroke();ctx.setLineDash([]);}
    values.forEach((v,i)=>{const x=left+i*step,h=Math.max(2,bottom-y(v));ctx.fillStyle=highlight;ctx.beginPath();ctx.roundRect(x-7,bottom-h,14,h,3);ctx.fill();ctx.fillStyle=muted;ctx.textAlign="center";ctx.fillText(dateAtNoon(days[i]).toLocaleDateString(undefined,{weekday:"short"}).slice(0,2),x,165);});
    ctx.strokeStyle=accent;ctx.lineWidth=2.5;ctx.lineJoin="round";ctx.beginPath();values.forEach((v,i)=>{const x=left+i*step;if(!i)ctx.moveTo(x,y(v));else ctx.lineTo(x,y(v));});ctx.stroke();
    values.forEach((v,i)=>{ctx.fillStyle=accent;ctx.beginPath();ctx.arc(left+i*step,y(v),3,0,Math.PI*2);ctx.fill();});
    ctx.textAlign="left";
  });
}
