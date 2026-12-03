#!/usr/bin/env node
/**
 * generate-accessibility-dashboard.js
 *
 * Usage:
 * node generate-accessibility-dashboard.js [/path/to/folder-with-json]
 *
 * Output:
 * ./accessibility-dashboard.html
 *
 * Features:
 * - Reads all .json files in the provided folder (expects axe-core format)
 * - Groups results by page/file and then severity
 * - Produces a single interactive HTML dashboard:
 * • grouped layout (page -> severity -> issues)
 * • search box (text search)
 * • filters (page + severity)
 * • charts (pie + bar) that update with filters
 * • expandable node details
 * • Dark / Light mode toggle (Dark by default)
 *
 * No external build step required. Chart.js is loaded via CDN.
 */

const fs = require("fs");
const path = require("path");

const targetFolder = process.argv[2] || path.join("test-results", "accessibility-scan-results");
const inputFolder = path.resolve(targetFolder);

if (!fs.existsSync(inputFolder)) {
  console.error("Input folder does not exist:", inputFolder);
  process.exit(1);
}

const jsonFiles = fs.readdirSync(inputFolder).filter((f) => f.toLowerCase().endsWith(".json"));

if (jsonFiles.length === 0) {
  console.error("No .json files found in folder:", inputFolder);
  process.exit(1);
}

function escapeHtml(str) {
  if (str === undefined || str === null) return "";
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function loadAll() {
  const all = [];
  for (const file of jsonFiles) {
    const filePath = path.join(inputFolder, file);
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      const json = JSON.parse(raw);
      const record = {
        fileName: file,
        page: json.testTitle || json.url || file,
        timestamp: json.timestamp || "",
        violations: json.violations || [],
        incomplete: json.incomplete || [],
        passes: json.passes || [],
        inapplicable: json.inapplicable || [],
        raw: json,
      };
      all.push(record);
    } catch (err) {
      console.error("Failed to parse JSON:", file, err.message);
    }
  }
  return all;
}

const allResults = loadAll();

// Flatten combined violations for filtering and charts
const combinedViolations = [];
allResults.forEach((r) => {
  r.violations.forEach((v) => {
    combinedViolations.push({
      page: r.page,
      file: r.fileName,
      id: v.id,
      impact: v.impact || "none",
      description: v.description || "",
      helpUrl: v.helpUrl || "",
      nodes: v.nodes || [],
    });
  });
});

// Create the grouped structure (page -> severity -> [items])
const grouped = {};
allResults.forEach((r) => {
  const page = r.page || r.fileName;
  if (!grouped[page]) grouped[page] = {};
  r.violations.forEach((v) => {
    const sev = v.impact || "none";
    if (!grouped[page][sev]) grouped[page][sev] = [];
    grouped[page][sev].push({
      rule: v.id,
      description: v.description || "",
      helpUrl: v.helpUrl || "",
      nodes: v.nodes || [],
      file: r.fileName,
    });
  });
});

// Severity order
const severityOrder = ["critical", "serious", "moderate", "minor", "none"];

// Helper to safely stringify objects for use directly in inline JS script context
// It replaces literal '<' characters with standard safe unicode sequences that
// turn back into true '<' characters automatically when parsed by the browser.
function safeJsonStringify(obj) {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

// Write HTML file with embedded data
const outPath = path.resolve("playwright-report/accessibility-dashboard.html");

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Accessibility Testing Dashboard</title>

<script src="https://cdn.jsdelivr.net/npm/chart.js"></script>

<style>
  :root {
    --bg: #ffffff; 
    --text: #111111; 
    --muted: #666666;
    --card: #fafafa; 
    --border: #dddddd;
    --card-inner: #ffffff;
    --code-bg: #222222;
    --code-text: #f8f8f2;
    --input-bg: #ffffff;
    --btn-bg: #ffffff;
  }
  
  html.dark {
    --bg: #121212;
    --text: #e0e0e0;
    --muted: #a0a0a0;
    --card: #1e1e1e;
    --border: #333333;
    --card-inner: #252525;
    --code-bg: #000000;
    --code-text: #a6e22e;
    --input-bg: #2d2d2d;
    --btn-bg: #2d2d2d;
  }

  body { font-family: Inter, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial; color:var(--text); background:var(--bg); padding:24px; max-width:1400px; margin:0 auto; transition: background 0.2s, color 0.2s; }
  h1 { margin:0 0 8px 0; font-size:24px; }
  p.lead { margin:0 0 18px 0; color:var(--muted); }
  .top-row { display:flex; gap:20px; flex-wrap:wrap; align-items:center; margin:16px 0 24px; }
  .chart-box { width:360px; background:var(--card); border:1px solid var(--border); padding:12px; border-radius:8px; }
  .controls { flex:1 1 360px; display:flex; gap:12px; align-items:center; flex-wrap: wrap; }
  .search { flex:1; }
  input[type="text"], select { padding:10px; font-size:15px; border:1px solid var(--border); border-radius:8px; width:100%; box-sizing:border-box; background: var(--input-bg); color: var(--text); }
  .btn { padding:8px 12px; border-radius:8px; cursor:pointer; border:1px solid var(--border); background: var(--btn-bg); color: var(--text); font-weight: 500; display: inline-flex; align-items: center; gap: 6px; }
  .btn:hover { opacity: 0.9; }
  .grouped { margin-top:18px; }
  .page-block { margin-bottom:28px; border:1px solid var(--border); border-radius:8px; overflow:hidden; background:var(--card); }
  .page-header { display:flex; justify-content:space-between; padding:12px 14px; border-bottom:1px solid var(--border); align-items:center; }
  .page-title { font-weight:600; font-size:18px; margin:0; }
  .page-meta { color:var(--muted); font-size:13px; }
  .severity-heading { padding:10px 14px; color:#fff; font-weight:600; display:flex; justify-content:space-between; align-items:center; }
  .severity-heading.critical { background:#9e0000; }
  .severity-heading.serious { background:#d9534f; }
  .severity-heading.moderate { background:#f0ad4e; color:#000; }
  .severity-heading.minor { background:#5bc0de; color:#000; }
  .severity-heading.none { background:#999; }
  .severity-group { padding:12px 14px; display:grid; gap:12px; }
  .violation-card { border:1px solid var(--border); border-radius:8px; padding:12px; background:var(--card-inner); }
  .v-header { display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:8px; }
  .v-id { font-weight:700; font-size:14px; }
  .impact { padding:6px 8px; color:#fff; border-radius:6px; font-weight:700; font-size:12px; text-transform:capitalize;}
  .impact.critical { background:#9e0000; }
  .impact.serious { background:#d9534f; }
  .impact.moderate { background:#f0ad4e; color:#000; }
  .impact.minor { background:#5bc0de; color:#000; }
  .impact.none { background:#999; }
  .desc { margin:6px 0; color:var(--text); opacity: 0.9; }
  details { margin-top:6px; color: var(--text); }
  pre.code { background:var(--code-bg); color:var(--code-text); padding:10px; border-radius:6px; overflow:auto; white-space:pre-wrap; word-break:break-word; border: 1px solid var(--border); }
  .filters { display:flex; gap:12px; align-items:center; }
  .no-issues { padding:16px; color:var(--muted); }
  a { color: #3498db; text-decoration: none; }
  a:hover { text-decoration: underline; }
  
  @media (max-width:920px) {
    .top-row { flex-direction:column; align-items:stretch; }
    .chart-box { width:100%; }
    .controls { width:100%; }
  }
</style>
<script>
  // Fast inline script to apply default dark theme before page paints
  const savedTheme = localStorage.getItem('theme');
  if (savedTheme === 'light') {
    document.documentElement.classList.remove('dark');
  } else {
    document.documentElement.classList.add('dark');
  }
</script>
</head>
<body>

<div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap: wrap; gap: 12px;">
  <h1>Accessibility Testing Dashboard</h1>
  <div>
    <button class="btn" onclick="toggleTheme()" id="themeBtn">☀️ Light Mode</button>
    <button class="btn" onclick="downloadCSV()">💾 Export CSV</button>
  </div>
</div>
<p class="lead">Files processed: <strong>${escapeHtml(String(allResults.length))}</strong> • Total violations: <strong>${escapeHtml(String(combinedViolations.length))}</strong></p>

<div class="top-row">
  <div class="chart-box">
    <canvas id="pieChart" width="300" height="300"></canvas>
  </div>

  <div class="chart-box">
    <canvas id="barChart" width="300" height="300"></canvas>
  </div>

  <div class="controls">
    <div style="flex:1; min-width: 200px;">
      <input id="searchBox" class="search" type="text" placeholder="Search rule id / description / target..." oninput="onFilterChange()" />
    </div>

    <div style="width:200px;">
      <select id="pageFilter" onchange="onFilterChange()">
        <option value="">All pages/files</option>
        ${Object.keys(grouped).map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join("\n")}
      </select>
    </div>

    <div style="width:160px;">
      <select id="severityFilter" onchange="onFilterChange()">
        <option value="">All severities</option>
        <option value="critical">Critical</option>
        <option value="serious">Serious</option>
        <option value="moderate">Moderate</option>
        <option value="minor">Minor</option>
        <option value="none">None</option>
      </select>
    </div>
  </div>
</div>

<div id="groupedContainer" class="grouped">
  </div>

<script>
/* Embedded dataset - safe and fully parsed by the browser engine */
const ALL_RESULTS = ${safeJsonStringify(allResults)};
const GROUPED = ${safeJsonStringify(grouped)};
const COMBINED = ${safeJsonStringify(combinedViolations)};
const SEVERITY_ORDER = ${JSON.stringify(severityOrder)};

function safeHtml(s) {
  if (s === undefined || s === null) return "";
  return String(s)
    .replace(/&/g,"&amp;")
    .replace(/</g,"&lt;")
    .replace(/>/g,"&gt;");
}

/* Build the grouped DOM structure */
function buildGroupedDOM(groupedData) {
  const container = document.getElementById("groupedContainer");
  container.innerHTML = "";
  const pages = Object.keys(groupedData);

  if (pages.length === 0) {
    container.innerHTML = '<div class="no-issues">No violations found.</div>';
    return;
  }

  pages.forEach((page) => {
    const pageBlock = document.createElement("section");
    pageBlock.className = "page-block";
    const header = document.createElement("div");
    header.className = "page-header";
    const title = document.createElement("div");
    title.innerHTML = '<div class="page-title">' + safeHtml(page) + '</div>';
    const meta = document.createElement("div");
    meta.className = "page-meta";
    const rec = ALL_RESULTS.find(r => r.page === page);
    meta.innerText = rec ? (rec.fileName + (rec.timestamp ? " • " + rec.timestamp : "")) : "";
    header.appendChild(title);
    header.appendChild(meta);
    pageBlock.appendChild(header);

    const sevKeys = Object.keys(groupedData[page] || {});
    sevKeys.sort((a,b) => SEVERITY_ORDER.indexOf(a) - SEVERITY_ORDER.indexOf(b));

    sevKeys.forEach((sev) => {
      const items = groupedData[page][sev];
      const sevHeading = document.createElement("div");
      sevHeading.className = "severity-heading " + sev;
      sevHeading.innerHTML = '<div>' + sev.toUpperCase() + ' (' + items.length + ')</div><div></div>';
      pageBlock.appendChild(sevHeading);

      const sevGroup = document.createElement("div");
      sevGroup.className = "severity-group";
      items.forEach((issue) => {
        const card = document.createElement("div");
        card.className = "violation-card";
        card.setAttribute("data-page", page);
        card.setAttribute("data-sev", sev);

        const headerDiv = document.createElement("div");
        headerDiv.className = "v-header";
        headerDiv.innerHTML = '<div class="v-id">' + safeHtml(issue.rule) + '</div>' +
                              '<div class="impact ' + safeHtml(sev) + '">' + safeHtml(sev) + '</div>';
        card.appendChild(headerDiv);

        const desc = document.createElement("div");
        desc.className = "desc";
        desc.innerHTML = safeHtml(issue.description || "");
        card.appendChild(desc);

        if (issue.helpUrl) {
          const help = document.createElement("div");
          help.innerHTML = '<a href="' + safeHtml(issue.helpUrl) + '" target="_blank">Learn more</a>';
          card.appendChild(help);
        }

        if (issue.nodes && issue.nodes.length) {
          const details = document.createElement("details");
          const summary = document.createElement("summary");
          summary.innerText = "Nodes (" + issue.nodes.length + ")";
          details.appendChild(summary);
          issue.nodes.forEach((n) => {
            const t = document.createElement("div");
            t.style.marginTop = "8px";
            t.innerHTML = '<div><strong>Target:</strong> ' + safeHtml((n.target || []).join(", ")) + '</div>' +
                          '<pre class="code">' + safeHtml(n.html || "") + '</pre>';
            if (n.failureSummary) {
              const f = document.createElement("div");
              f.innerHTML = '<div><strong>Failure:</strong><div>' + safeHtml(n.failureSummary) + '</div></div>';
              t.appendChild(f);
            }
            details.appendChild(t);
          });
          card.appendChild(details);
        }

        sevGroup.appendChild(card);
      });

      pageBlock.appendChild(sevGroup);
    });

    container.appendChild(pageBlock);
  });
}

/* INITIAL RENDER */
buildGroupedDOM(GROUPED);

/* Theme Management */
function updateThemeButton() {
  const btn = document.getElementById('themeBtn');
  if (document.documentElement.classList.contains('dark')) {
    btn.innerText = '☀️ Light Mode';
  } else {
    btn.innerText = '🌙 Dark Mode';
  }
}

function toggleTheme() {
  if (document.documentElement.classList.contains('dark')) {
    document.documentElement.classList.remove('dark');
    localStorage.setItem('theme', 'light');
  } else {
    document.documentElement.classList.add('dark');
    localStorage.setItem('theme', 'dark');
  }
  updateThemeButton();
  onFilterChange();
}

updateThemeButton();

/* Charts */
let pieChart, barChart;
function createCharts(counts) {
  const ctxPie = document.getElementById('pieChart').getContext('2d');
  const ctxBar = document.getElementById('barChart').getContext('2d');

  const labels = Object.keys(counts);
  const data = Object.values(counts);

  if (pieChart) pieChart.destroy();
  if (barChart) barChart.destroy();

  const isDark = document.documentElement.classList.contains('dark');
  const textColor = isDark ? '#e0e0e0' : '#111111';
  const gridColor = isDark ? '#333333' : '#dddddd';

  const commonOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        labels: { color: textColor }
      }
    }
  };

  pieChart = new Chart(ctxPie, {
    type: 'pie',
    data: {
      labels,
      datasets: [{
        data,
        backgroundColor: ['#9e0000','#d9534f','#f0ad4e','#5bc0de','#999']
      }]
    },
    options: commonOptions
  });

  barChart = new Chart(ctxBar, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: 'Violations',
        data,
        backgroundColor: ['#9e0000','#d9534f','#f0ad4e','#5bc0de','#999']
      }]
    },
    options: {
      ...commonOptions,
      indexAxis: 'y',
      scales: {
        x: {
          grid: { color: gridColor },
          ticks: { color: textColor }
        },
        y: {
          grid: { color: gridColor },
          ticks: { color: textColor }
        }
      }
    }
  });
}

function computeSeverityCounts(list) {
  const base = { critical:0, serious:0, moderate:0, minor:0, none:0 };
  list.forEach(it => {
    const k = it.impact || 'none';
    base[k] = (base[k]||0) + 1;
  });
  return base;
}

createCharts(computeSeverityCounts(COMBINED));

/* Filtering logic */
function getAllCards() {
  return Array.from(document.querySelectorAll('.violation-card'));
}

function onFilterChange() {
  const search = (document.getElementById('searchBox').value || '').toLowerCase().trim();
  const pageFilter = document.getElementById('pageFilter').value;
  const sevFilter = document.getElementById('severityFilter').value;

  const allCards = getAllCards();
  const visibleViolations = [];

  allCards.forEach(card => {
    const text = card.innerText.toLowerCase();
    const matchesSearch = search === '' || text.indexOf(search) !== -1;
    const matchesPage = !pageFilter || card.dataset.page === pageFilter;
    const matchesSev = !sevFilter || card.dataset.sev === sevFilter;
    const show = matchesSearch && matchesPage && matchesSev;

    card.style.display = show ? '' : 'none';

    if (show) {
      visibleViolations.push({
        impact: card.dataset.sev
      });
    }
  });

  document.querySelectorAll('.page-block').forEach(block => {
    const visibleCardsInBlock = block.querySelectorAll('.violation-card:not([style*="display: none"])');
    block.style.display = visibleCardsInBlock.length > 0 ? '' : 'none';

    block.querySelectorAll('.severity-group').forEach(group => {
      const visibleInGroup = group.querySelectorAll('.violation-card:not([style*="display: none"])').length;
      group.style.display = visibleInGroup > 0 ? '' : 'none';
      
      const heading = group.previousElementSibling;
      if (heading && heading.classList.contains('severity-heading')) {
        heading.style.display = visibleInGroup > 0 ? '' : 'none';
      }
    });
  });

  const counts = computeSeverityCounts(visibleViolations);
  createCharts(counts);
}

/* CSV Export */
function downloadCSV() {
  const rows = [];
  rows.push(['page','rule','severity','description','nodes','helpUrl']);
  const allCards = getAllCards();
  allCards.forEach(card => {
    if (card.style.display === 'none') return;
    const page = card.dataset.page;
    const sev = card.dataset.sev;
    const id = (card.querySelector('.v-id') || {}).innerText || '';
    const desc = (card.querySelector('.desc') || {}).innerText || '';
    const help = (card.querySelector('a') || {}).href || '';
    const nodes = Array.from(card.querySelectorAll('details')).map(d => {
      return Array.from(d.querySelectorAll('pre.code')).map(p => p.innerText.replace(/\\n/g, ' ')).join(' || ');
    }).join(' || ');
    rows.push([page, id, sev, desc, nodes, help]);
  });

  const csv = rows.map(r => r.map(c => {
    if (c === null || c === undefined) return '';
    const cell = String(c).replace(/"/g, '""');
    return '"' + cell + '"';
  }).join(',')).join('\\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'accessibility-violations.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

window.onFilterChange = onFilterChange;
window.downloadCSV = downloadCSV;
window.toggleTheme = toggleTheme;
</script>

</body>
</html>
`;

// Write file
try {
  fs.writeFileSync(outPath, html, "utf8");
  console.log("✅ Dashboard generated perfectly:", outPath);
} catch (err) {
  console.error("Failed to write dashboard:", err.message);
  process.exit(1);
}