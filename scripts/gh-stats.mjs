#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// Copyright (C) 2026 Floydimus. Credit term: see NOTICE.md

// Writes the Lab tab's GitHub evidence (heat map + ledger) into index.html,
// between <!-- gh-stats:start --> and <!-- gh-stats:end -->. No dependencies. Node 20+.
//
//   node scripts/gh-stats.mjs            # live data (needs GITHUB_TOKEN)
//   node scripts/gh-stats.mjs --sample   # sample numbers, for a preview
//
// Env: GITHUB_TOKEN, LOGIN (default Floydimus02)

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PAGE = join(ROOT, "index.html");
const ACH_CACHE = join(ROOT, "scripts", "achievements.json");
const LOGIN = process.env.LOGIN || "Floydimus02";
const SAMPLE = process.argv.includes("--sample");
const NARROW = 26; // phones show the last 26 weeks
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ROMAN = [[1000, "M"], [900, "CM"], [500, "D"], [400, "CD"], [100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]];
const roman = (n) => ROMAN.reduce((s, [v, l]) => { while (n >= v) { s += l; n -= v; } return s; }, "");
const fmt = (n) => Number(n).toLocaleString("en-GB");
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// ------------------------------------------------------------------ data
async function gql(query, variables) {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error("GITHUB_TOKEN is not set. Use --sample for a preview.");
  const r = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: { Authorization: `bearer ${token}`, "Content-Type": "application/json", "User-Agent": "prismo-gh-stats" },
    body: JSON.stringify({ query, variables }),
  });
  const j = await r.json();
  if (j.errors) throw new Error(JSON.stringify(j.errors));
  return j.data;
}

// GitHub has no API for achievements, so read the public achievements page.
// If that fails, reuse the last good count (scripts/achievements.json).
async function achievementCount() {
  try {
    const r = await fetch(`https://github.com/${LOGIN}?tab=achievements`, { headers: { "User-Agent": "Mozilla/5.0 (prismo-gh-stats)", Accept: "text/html" } });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const names = new Set([...(await r.text()).matchAll(/alt="Achievement: ([^"]+)"/g)].map((m) => m[1].trim()));
    if (!names.size) throw new Error("none found on the page");
    writeFileSync(ACH_CACHE, JSON.stringify([...names], null, 2) + "\n");
    return names.size;
  } catch (e) {
    console.warn(`Achievements: ${e.message}. Using the last saved list.`);
    try { return JSON.parse(readFileSync(ACH_CACHE, "utf8")).length; } catch { return 0; }
  }
}

async function live() {
  const { user } = await gql(`query($login:String!){user(login:$login){createdAt
    followers{totalCount} starredRepositories{totalCount}
    repositories(ownerAffiliations:OWNER,isFork:false,first:100){totalCount nodes{stargazerCount forkCount}}
    contributionsCollection{contributionCalendar{totalContributions weeks{contributionDays{date contributionCount}}}}}}`, { login: LOGIN });
  const cal = user.contributionsCollection.contributionCalendar;
  return {
    days: cal.weeks.flatMap((w) => w.contributionDays.map((d) => ({ date: d.date, count: d.contributionCount }))),
    total: cal.totalContributions,
    repos: user.repositories.totalCount,
    stars: user.repositories.nodes.reduce((s, r) => s + r.stargazerCount, 0),
    forks: user.repositories.nodes.reduce((s, r) => s + r.forkCount, 0),
    starred: user.starredRepositories.totalCount,
    followers: user.followers.totalCount,
    achievements: await achievementCount(),
    since: new Date(user.createdAt).getUTCFullYear(),
  };
}

function sample() {
  let s = 42; const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const days = [], end = new Date();
  for (let i = 370; i >= 0; i--) {
    const d = new Date(end); d.setUTCDate(d.getUTCDate() - i);
    days.push({ date: d.toISOString().slice(0, 10), count: rnd() < 0.45 ? 0 : Math.round(rnd() * 8) });
  }
  return { days, total: days.reduce((a, d) => a + d.count, 0), repos: 23, stars: 58, forks: 15, starred: 214, followers: 128, achievements: 4, since: 2018 };
}

// ------------------------------------------------------------------ markup
function render(d) {
  // Monday-first weeks: drop days before the first Monday, then cut into sevens.
  const first = d.days.findIndex((x) => new Date(x.date + "T00:00:00Z").getUTCDay() === 1);
  const days = d.days.slice(first);
  const weeks = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  const NW = weeks.length, max = Math.max(1, ...days.map((x) => x.count));
  const lvl = (c) => (c === 0 ? 0 : Math.min(4, Math.ceil((c * 4) / max)));
  let run = 0, streak = 0;
  for (const x of days) { run = x.count ? run + 1 : 0; streak = Math.max(streak, run); }

  const label = (iso) => { const t = new Date(iso + "T00:00:00Z"); return `${DAYS[t.getUTCDay()]} ${t.getUTCDate()} ${MONTHS[t.getUTCMonth()]} ${t.getUTCFullYear()}`; };
  const cells = weeks.map((wk, wi) => wk.map((x) =>
    `<i${wi < NW - NARROW ? ' class="o"' : ""} data-l="${lvl(x.count)}" data-d="${label(x.date)}" data-c="${x.count}"></i>`).join("")).join("");

  const months = (from, cls) => {
    let marks = [], last = -1;
    for (let wi = from; wi < NW; wi++) {
      const m = Number(weeks[wi][0].date.slice(5, 7)) - 1;
      if (m !== last && wi < NW - 2) marks.push([wi - from + 1, MONTHS[m]]);
      last = m;
    }
    marks = marks.filter((mk, i) => i + 1 === marks.length || marks[i + 1][0] - mk[0] >= 3); // no collisions
    const cols = cls === "wide" ? ` style="grid-template-columns:repeat(${NW},minmax(0,1fr))"` : "";
    return `<div class="heat-months ${cls}"${cols}>${marks.map(([c, t]) => `<span style="grid-column:${c}">${t}</span>`).join("")}</div>`;
  };

  const ledger = [
    ["Contributions", fmt(d.total), "commits, pull requests, issues, reviews"],
    ["Repositories", d.repos, "own, none forked"],
    ["Stars", d.stars, "given by strangers"],
    ["Forks", d.forks, "taken home by others"],
    ["Starred", d.starred, "repositories admired from afar"],
    ["Followers", d.followers, "fellow observers"],
    ...(d.achievements ? [["Achievements", d.achievements, "earned on GitHub"]] : []),
    ["Longest streak", streak, "days without a day off"],
    ["On GitHub since", roman(d.since), "and still curious"],
  ].map(([a, b, c]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd><dd class="n">${esc(c)}</dd>`).join("");

  return `          <div class="gh" id="foss-evidence">
            <p class="gh-lede">The last 12 months on GitHub.</p>
            <div class="heat-wrap" role="img" aria-label="Contribution calendar: ${fmt(d.total)} contributions in the last 12 months, longest streak ${streak} days.">
              <div class="heat-days"><span>Mon</span><span></span><span>Wed</span><span></span><span>Fri</span><span></span><span>Sun</span></div>
              ${months(0, "wide")}${months(Math.max(0, NW - NARROW), "narrow")}
              <div class="heat">${cells}</div>
            </div>
            <div class="heat-foot"><span class="heat-read" aria-live="polite">Total fun time. Hover or tap a square.</span><span class="heat-key">Less <i data-l="0"></i><i data-l="1"></i><i data-l="2"></i><i data-l="3"></i><i data-l="4"></i> More</span></div>
            <div class="ledger-more"><dl class="ledger">${ledger}</dl></div>
          </div>
`;
}

// ------------------------------------------------------------------ write
const START = "<!-- gh-stats:start -->", END = "<!-- gh-stats:end -->";
const page = readFileSync(PAGE, "utf8");
const a = page.indexOf(START), b = page.indexOf(END);
if (a < 0 || b < a) { console.error("Markers not found in index.html."); process.exit(1); }
const data = SAMPLE ? sample() : await live().catch((e) => { console.error(e.message); process.exit(1); });
writeFileSync(PAGE, page.slice(0, a + START.length) + "\n" + render(data) + "          " + page.slice(b));
console.log(`index.html updated for ${LOGIN}: ${data.total} contributions`);
