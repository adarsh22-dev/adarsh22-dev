import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const outputDir = path.join(root, "profile", "cards");
const config = JSON.parse(
  await fs.readFile(path.join(root, "profile", "config.json"), "utf8"),
);
const palette = {
  green: "#39d353",
  blue: "#58a6ff",
  purple: "#bc8cff",
  orange: "#f0883e",
  yellow: "#e3b341",
  muted: "#8b949e",
};

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function hash(value) {
  let result = 2166136261;
  for (const char of value) {
    result ^= char.charCodeAt(0);
    result = Math.imul(result, 16777619);
  }
  return result >>> 0;
}

function random(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function rect(x, y, width, height, fill, options = {}) {
  const radius = options.radius ?? 2;
  const delay = options.delay ?? 0;
  const className = options.className ?? "tile";
  const opacity = options.opacity ?? 1;
  return `<rect class="${className}" x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" fill="${fill}" opacity="${opacity}" style="animation-delay:${delay.toFixed(2)}s"/>`;
}

function text(value, x, y, options = {}) {
  const size = options.size ?? 15;
  const fill = options.fill ?? "var(--text)";
  const weight = options.weight ?? 400;
  const className = options.className ?? "copy";
  const anchor = options.anchor ? ` text-anchor="${options.anchor}"` : "";
  const spacing = options.spacing ? ` letter-spacing="${options.spacing}"` : "";
  return `<text class="${className}" x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${fill}"${anchor}${spacing}>${escapeXml(value)}</text>`;
}

function wrapText(value, maxLength) {
  const lines = [];
  let line = "";
  for (const word of value.split(/\s+/)) {
    if (line && `${line} ${word}`.length > maxLength) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function card(title, subtitle, width, height, content) {
  const duration = 20 + (hash(title) % 11);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="title description">
  <title id="title">${escapeXml(title)}</title>
  <desc id="description">${escapeXml(subtitle)}</desc>
  <style>
    :root{color-scheme:dark light;--bg:#0d1117;--panel:#161b22;--text:#e6edf3;--muted:#8b949e;--line:#30363d;--grid:#0d1117;--soft:#21262d}
    @media(prefers-color-scheme:light){:root{--bg:#ffffff;--panel:#f6f8fa;--text:#1f2328;--muted:#59636e;--line:#d1d9e0;--grid:#ffffff;--soft:#eaeef2}}
    *{box-sizing:border-box}
    .panel{fill:var(--panel);stroke:var(--line);stroke-width:1}
    .copy{font-family:ui-monospace,SFMono-Regular,Consolas,monospace}
    .label{font-family:ui-monospace,SFMono-Regular,Consolas,monospace;fill:var(--muted);font-size:11px;letter-spacing:1.5px}
    .tile{opacity:1;transform-box:fill-box;transform-origin:center;animation:build ${duration}s ease-in-out infinite both}
    .flip{opacity:1;transform-box:fill-box;transform-origin:center;animation:flip ${duration}s ease-in-out infinite both}
    .no-anim{opacity:1}
    @keyframes build{0%,5%{opacity:.85;transform:translateY(-2px) scale(.96)}18%,84%{opacity:1;transform:translateY(0) scale(1)}96%,100%{opacity:.9;transform:translateY(1px) scale(.98)}}
    @keyframes flip{0%,5%{opacity:.8;transform:rotateX(10deg)}18%,84%{opacity:1;transform:rotateX(0)}96%,100%{opacity:.9;transform:rotateX(-5deg)}}
    @media(prefers-reduced-motion:reduce){.tile,.flip{animation:none;opacity:1;transform:none}}
  </style>
  <rect class="panel" x=".5" y=".5" width="${width - 1}" height="${height - 1}" rx="14"/>
  ${content}
</svg>`;
}

async function save(name, value) {
  await fs.writeFile(path.join(outputDir, name), value, "utf8");
}

function yearWindow() {
  const to = new Date();
  to.setUTCHours(23, 59, 59, 999);
  const from = new Date(to);
  from.setUTCDate(from.getUTCDate() - 364);
  from.setUTCHours(0, 0, 0, 0);
  return { from: from.toISOString(), to: to.toISOString() };
}

async function graphql(token, query, variables) {
  const response = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "profile-square-cards",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) {
    throw new Error(`GitHub GraphQL request failed (${response.status} ${response.statusText})`);
  }
  const payload = await response.json();
  if (payload.errors?.length) {
    throw new Error(`GitHub GraphQL error: ${payload.errors.map((error) => error.message).join("; ")}`);
  }
  return payload.data;
}

async function loadGitHubData(token) {
  const { from, to } = yearWindow();
  const contributionQuery = `query($login:String!,$from:DateTime!,$to:DateTime!){
    user(login:$login){
      contributionsCollection(from:$from,to:$to){
        totalCommitContributions totalPullRequestContributions totalIssueContributions
        contributionCalendar{totalContributions weeks{contributionDays{date contributionCount contributionLevel}}}
      }
    }
  }`;
  const contributionResult = await graphql(token, contributionQuery, {
    login: config.username,
    from,
    to,
  });
  if (!contributionResult.user) {
    throw new Error(`GitHub user "${config.username}" was not found`);
  }

  const repositoryQuery = `query($login:String!,$after:String){
    user(login:$login){
      repositories(first:100,after:$after,ownerAffiliations:OWNER,privacy:PUBLIC){
        pageInfo{hasNextPage endCursor}
        nodes{name stargazerCount languages(first:100,orderBy:{field:SIZE,direction:DESC}){edges{size node{name color}}}}
      }
    }
  }`;
  const repositories = [];
  let cursor = null;
  do {
    const result = await graphql(token, repositoryQuery, {
      login: config.username,
      after: cursor,
    });
    if (!result.user) {
      throw new Error(`GitHub user "${config.username}" was not found`);
    }
    const page = result.user.repositories;
    repositories.push(...page.nodes);
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (cursor);

  const collection = contributionResult.user.contributionsCollection;
  const languages = new Map();
  for (const repository of repositories) {
    for (const edge of repository.languages.edges) {
      const current = languages.get(edge.node.name) ?? {
        name: edge.node.name,
        color: edge.node.color || palette.blue,
        size: 0,
      };
      current.size += edge.size;
      languages.set(edge.node.name, current);
    }
  }

  const days = collection.contributionCalendar.weeks.flatMap((week) => week.contributionDays);
  return {
    sample: false,
    commits: collection.totalCommitContributions,
    pullRequests: collection.totalPullRequestContributions,
    issues: collection.totalIssueContributions,
    stars: repositories.reduce((sum, repository) => sum + repository.stargazerCount, 0),
    repositories: repositories.length,
    totalContributions: collection.contributionCalendar.totalContributions,
    days,
    languages: [...languages.values()].sort((a, b) => b.size - a.size),
  };
}

function sampleData() {
  const now = new Date();
  const days = [];
  for (let offset = 364; offset >= 0; offset -= 1) {
    const date = new Date(now);
    date.setUTCDate(date.getUTCDate() - offset);
    const contributionCount = (date.getUTCDay() === 0 || date.getUTCDay() === 6)
      ? (offset % 11 === 0 ? 2 : 0)
      : (offset % 4 === 0 ? 0 : (offset * 7) % 8);
    const contributionLevel = contributionCount === 0 ? "NONE"
      : contributionCount < 3 ? "FIRST_QUARTILE"
        : contributionCount < 6 ? "SECOND_QUARTILE"
          : contributionCount < 9 ? "THIRD_QUARTILE" : "FOURTH_QUARTILE";
    days.push({
      date: date.toISOString().slice(0, 10),
      contributionCount,
      contributionLevel,
    });
  }
  return {
    sample: true,
    commits: 1248,
    pullRequests: 86,
    issues: 42,
    stars: 317,
    repositories: 28,
    totalContributions: days.reduce((sum, day) => sum + day.contributionCount, 0),
    days,
    languages: [
      { name: "TypeScript", color: "#3178c6", size: 42000 },
      { name: "Python", color: "#3572a5", size: 28000 },
      { name: "JavaScript", color: "#f1e05a", size: 17000 },
      { name: "HTML", color: "#e34c26", size: 8000 },
      { name: "CSS", color: "#563d7c", size: 5000 },
    ],
  };
}

function sampleLabel(data, x = 840, y = 33) {
  return data.sample
    ? text("SAMPLE DATA", x, y, { size: 10, fill: palette.yellow, anchor: "end", className: "label" })
    : "";
}

const font = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01111", "10000", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  J: ["00111", "00010", "00010", "00010", "10010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
};

function pixelName(name, x, y, cell, seed) {
  const characters = [...name.toUpperCase()];
  const columns = characters.reduce((width, char) => width + (char === " " ? 4 : 6), 0) - 1;
  const maxWidth = 588;
  if (columns < 1 || columns > maxWidth / 4) {
    throw new Error(`Profile name "${name}" is too long for one line; use a shorter name or initials.`);
  }
  const size = Math.min(cell, maxWidth / columns);
  const gridColumns = Math.floor(maxWidth / size);
  const startColumn = Math.floor((gridColumns - columns) / 2);
  const rng = random(seed);
  const result = [];
  for (let row = 0; row < 7; row += 1) {
    for (let col = 0; col < gridColumns; col += 1) {
      const bright = rng() > 0.985;
      result.push(rect(
        x + col * size,
        y + row * size,
        size - 1,
        size - 1,
        bright ? "#0e4429" : "var(--soft)",
        { delay: (row * gridColumns + col) * 0.003 },
      ));
    }
  }
  let col = startColumn;
  for (const char of characters) {
    if (char === " ") {
      col += 4;
      continue;
    }
    const glyph = font[char];
    if (glyph) {
      glyph.forEach((glyphRow, row) => {
        [...glyphRow].forEach((on, glyphCol) => {
          if (on === "1") {
            result.push(rect(
              x + (col + glyphCol) * size,
              y + row * size,
              size - 1,
              size - 1,
              palette.green,
              { delay: 0.6 + row * 0.035 + (col + glyphCol) * 0.006 },
            ));
          }
        });
      });
    }
    col += 6;
  }
  return result.join("");
}

function renderHeader(data, image) {
  const content = [
    text("PROFILE / 001", 36, 34, { className: "label" }),
    sampleLabel(data),
    `<image href="${image}" x="42" y="58" width="160" height="160" preserveAspectRatio="xMidYMid slice" image-rendering="pixelated"/>`,
    `<path d="${Array.from({ length: 39 }, (_, i) => `M${46 + (i + 1) * 4} 58v160 M42 ${62 + (i + 1) * 4}h160`).join(" ")}" fill="none" stroke="var(--grid)" stroke-width=".7" opacity=".35"/>`,
    `<rect x="42" y="58" width="160" height="160" rx="4" fill="none" stroke="var(--line)"/>`,
    pixelName(config.name, 278, 82, 7, hash(config.name)),
    text(config.headline, 278, 170, { size: 15, weight: 600, fill: "var(--text)" }),
    text(`github.com/${config.username}`, 278, 202, { size: 13, fill: "var(--muted)" }),
    text("BUILDING IN PUBLIC  ·  ONE SQUARE AT A TIME", 278, 240, { size: 11, fill: palette.green, className: "label" }),
  ].join("");
  return card(config.name, "Profile header with a square-pixel avatar and name", 900, 310, content);
}

function renderHeaderMobile(data, image) {
  const content = [
    text("PROFILE / 001", 18, 28, { className: "label", size: 9 }),
    sampleLabel(data, 360, 28),
    `<image href="${image}" x="18" y="42" width="70" height="70" preserveAspectRatio="xMidYMid slice" image-rendering="pixelated"/>`,
    `<path d="${Array.from({ length: 16 }, (_, i) => `M${22 + (i + 1) * 4} 42v70 M18 ${46 + (i + 1) * 4}h70`).join(" ")}" fill="none" stroke="var(--grid)" stroke-width=".6" opacity=".35"/>`,
    `<rect x="18" y="42" width="70" height="70" rx="4" fill="none" stroke="var(--line)"/>`,
    text(config.name, 104, 66, { size: 19, weight: 700 }),
    text(config.headline, 104, 87, { size: 9, weight: 600, fill: "var(--muted)" }),
    text(`github.com/${config.username}`, 104, 106, { size: 10, fill: "var(--muted)" }),
    text("BUILDING IN PUBLIC · ONE SQUARE AT A TIME", 18, 143, { size: 9, fill: palette.green, className: "label" }),
  ].join("");
  return card(config.name, "Mobile profile header with avatar and profile details", 380, 165, content);
}

function renderAbout() {
  const log = config.about.slice(0, 4);
  const content = [
    text("ABOUT / git log --oneline", 36, 36, { className: "label" }),
    `<path d="M56 64v${log.length * 38}" stroke="${palette.green}" stroke-width="2" stroke-dasharray="4 5"/>`,
    ...log.flatMap((line, index) => {
      const y = 82 + index * 38;
      const commit = hash(`${config.username}-${line}`).toString(16).slice(0, 7);
      return [
        rect(51, y - 10, 10, 10, palette.green, { delay: index * 0.25, radius: 1 }),
        text(commit, 79, y, { size: 11, fill: palette.green }),
        text(line, 146, y, { size: 14 }),
      ];
    }),
    text("HEAD -> main", 78, 244, { size: 11, fill: "var(--muted)" }),
  ].join("");
  return card("About", "A git log of profile details", 900, 280, content);
}

function renderAboutMobile() {
  const log = config.about.slice(0, 4);
  const content = [
    text("ABOUT / git log --oneline", 18, 30, { className: "label", size: 9 }),
    `<path d="M27 48v${log.length * 49}" stroke="${palette.green}" stroke-width="1.5" stroke-dasharray="3 4"/>`,
    ...log.flatMap((line, index) => {
      const y = 66 + index * 49;
      const commit = hash(`${config.username}-${line}`).toString(16).slice(0, 7);
      return [
        rect(23, y - 9, 8, 8, palette.green, { delay: index * 0.25, radius: 1 }),
        text(commit, 40, y, { size: 8, fill: palette.green }),
        ...wrapText(line, 39).slice(0, 2).map((part, lineIndex) =>
          text(part, 104, y + lineIndex * 12, { size: 10 })),
      ];
    }),
    text("HEAD -> main", 40, 213, { size: 9, fill: "var(--muted)" }),
  ].join("");
  return card("About", "A mobile git log of profile details", 380, 230, content);
}

function renderStack() {
  const items = config.stack.slice(0, 12);
  const rows = Math.ceil(items.length / 4);
  const content = [text("STACK / tools I reach for", 36, 36, { className: "label" })];
  items.forEach((item, index) => {
    const col = index % 4;
    const row = Math.floor(index / 4);
    const x = 40 + col * 210;
    const y = 65 + row * 96;
    const delay = index * 0.22;
    content.push(
      `<g class="flip" style="animation-delay:${delay}s">`,
      `<rect x="${x}" y="${y}" width="176" height="70" rx="8" fill="var(--soft)" stroke="var(--line)"/>`,
      `<rect x="${x + 14}" y="${y + 15}" width="40" height="40" rx="6" fill="${escapeXml(item.color)}"/>`,
      text(item.mark, x + 34, y + 41, { size: 13, weight: 700, fill: "#ffffff", anchor: "middle" }),
      text(item.name, x + 68, y + 42, { size: 14, weight: 600 }),
      "</g>",
    );
  });
  return card("Tech stack", "Technology blocks flipping into place", 900, 68 + rows * 96, content.join(""));
}

function renderStackMobile() {
  const items = config.stack.slice(0, 12);
  const content = [text("STACK / tools I reach for", 18, 30, { className: "label", size: 9 })];
  items.forEach((item, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = 14 + col * 180;
    const y = 44 + row * 50;
    content.push(
      `<g class="flip" style="animation-delay:${index * 0.22}s">`,
      `<rect x="${x}" y="${y}" width="170" height="42" rx="7" fill="var(--soft)" stroke="var(--line)"/>`,
      `<rect x="${x + 9}" y="${y + 8}" width="26" height="26" rx="5" fill="${escapeXml(item.color)}"/>`,
      text(item.mark, x + 22, y + 25, { size: 9, weight: 700, fill: "#ffffff", anchor: "middle" }),
      text(item.name, x + 44, y + 26, { size: 11, weight: 600 }),
      "</g>",
    );
  });
  return card("Tech stack", "Mobile technology blocks flipping into place", 380, 356, content.join(""));
}

function renderStats(data) {
  const metrics = [
    { label: "COMMITS", value: data.commits, color: palette.green },
    { label: "PULL REQUESTS", value: data.pullRequests, color: palette.blue },
    { label: "ISSUES", value: data.issues, color: palette.purple },
    { label: "STARS", value: data.stars, color: palette.orange },
    { label: "REPOSITORIES", value: data.repositories, color: palette.yellow },
  ];
  const max = Math.max(1, ...metrics.map((metric) => metric.value));
  const content = [text("STATS / the work adds up", 36, 36, { className: "label" }), sampleLabel(data)];
  metrics.forEach((metric, index) => {
    const x = 58 + index * 166;
    const count = Math.max(metric.value > 0 ? 1 : 0, Math.round((metric.value / max) * 8));
    for (let block = 0; block < count; block += 1) {
      content.push(rect(x + 24, 164 - block * 13, 54, 9, metric.color, { delay: index * 0.18 + block * 0.06, radius: 2 }));
    }
    content.push(
      text(metric.value.toLocaleString("en-US"), x + 51, 185, { size: 18, weight: 700, anchor: "middle" }),
      text(metric.label, x + 51, 211, { size: 9, fill: "var(--muted)", anchor: "middle", className: "label" }),
    );
  });
  content.push(text("PUBLIC CONTRIBUTIONS  ·  LAST 365 DAYS", 450, 242, { size: 10, fill: "var(--muted)", anchor: "middle", className: "label" }));
  return card("GitHub stats", "Contribution and repository counts shown as square towers", 900, 270, content.join(""));
}

function renderStatsMobile(data) {
  const metrics = [
    { label: "COMMITS", value: data.commits, color: palette.green },
    { label: "PULL REQUESTS", value: data.pullRequests, color: palette.blue },
    { label: "ISSUES", value: data.issues, color: palette.purple },
    { label: "STARS", value: data.stars, color: palette.orange },
    { label: "REPOSITORIES", value: data.repositories, color: palette.yellow },
  ];
  const max = Math.max(1, ...metrics.map((metric) => metric.value));
  const content = [
    text("STATS / the work adds up", 18, 30, { className: "label", size: 9 }),
    sampleLabel(data, 360, 30),
  ];
  metrics.forEach((metric, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = 15 + col * 180;
    const y = 42 + row * 58;
    const count = Math.max(metric.value > 0 ? 1 : 0, Math.round((metric.value / max) * 4));
    content.push(`<rect x="${x}" y="${y}" width="170" height="50" rx="7" fill="var(--soft)" stroke="var(--line)"/>`);
    for (let block = 0; block < count; block += 1) {
      content.push(rect(x + 10, y + 37 - block * 7, 28, 5, metric.color, {
        delay: index * 0.18 + block * 0.06,
        radius: 1,
      }));
    }
    content.push(
      text(metric.value.toLocaleString("en-US"), x + 48, y + 23, { size: 12, weight: 700 }),
      text(metric.label, x + 48, y + 38, { size: 8, fill: "var(--muted)", className: "label" }),
    );
  });
  content.push(text("PUBLIC CONTRIBUTIONS · LAST 365 DAYS", 190, 226, { size: 8, fill: "var(--muted)", anchor: "middle", className: "label" }));
  return card("GitHub stats", "Mobile contribution and repository counts", 380, 245, content.join(""));
}

function languagePercentages(languages) {
  const overrides = config.languageShareOverrides ?? {};
  const overridesByName = new Map(
    Object.entries(overrides).map(([name, percentage]) => [name.toLowerCase(), percentage]),
  );
  const entries = [...languages];
  for (const [name, percentage] of Object.entries(overrides)) {
    if (!entries.some((language) => language.name.toLowerCase() === name.toLowerCase())) {
      entries.push({ name, color: name.toLowerCase() === "python" ? "#3572a5" : palette.muted, size: 0 });
    }
    if (!Number.isInteger(percentage) || percentage < 0 || percentage > 100) {
      throw new Error(`Invalid language share override for "${name}"`);
    }
  }
  const fixedTotal = Object.values(overrides).reduce((sum, percentage) => sum + percentage, 0);
  if (fixedTotal > 100) throw new Error("Language share overrides cannot exceed 100%");

  const flexible = entries.filter((language) => !overridesByName.has(language.name.toLowerCase()));
  const flexibleTotal = flexible.reduce((sum, language) => sum + language.size, 0);
  if (fixedTotal < 100 && flexibleTotal === 0) {
    throw new Error("Language shares need at least one non-overridden language");
  }
  const percentages = entries.map((language) => {
    const exact = overridesByName.get(language.name.toLowerCase())
      ?? ((language.size / flexibleTotal) * (100 - fixedTotal));
    return { ...language, count: Math.floor(exact), remainder: exact % 1 };
  });
  let remaining = 100 - percentages.reduce((sum, language) => sum + language.count, 0);
  [...percentages]
    .filter((language) => !overridesByName.has(language.name.toLowerCase()))
    .sort((a, b) => b.remainder - a.remainder)
    .slice(0, remaining)
    .forEach((language) => { language.count += 1; });
  return percentages.filter((language) => language.count > 0);
}

function renderLanguages(data) {
  const percentages = languagePercentages(data.languages);
  const cells = percentages.flatMap((language) => Array(language.count).fill(language));
  const content = [
    text("LANGUAGES / every square = 1%", 36, 36, { className: "label" }),
    sampleLabel(data),
  ];
  cells.forEach((language, index) => {
    const x = 46 + (index % 10) * 18;
    const y = 58 + Math.floor(index / 10) * 18;
    content.push(rect(x, y, 13, 13, language.color, { delay: index * 0.012, radius: 2 }));
  });
  percentages.slice(0, 8).forEach((language, index) => {
    const col = index >= 4 ? 1 : 0;
    const row = index % 4;
    const x = 270 + col * 300;
    const y = 75 + row * 37;
    content.push(
      rect(x, y - 10, 12, 12, language.color, { delay: index * 0.18, radius: 2, className: "no-anim" }),
      text(`${language.name}  ${language.count}%`, x + 23, y, { size: 13 }),
    );
  });
  content.push(text("SQUARES REPRESENT LANGUAGE SHARE BY SOURCE SIZE", 270, 232, { size: 10, fill: "var(--muted)", className: "label" }));
  return card("Languages", "One hundred squares showing language proportions", 900, 270, content.join(""));
}

function renderLanguagesMobile(data) {
  const percentages = languagePercentages(data.languages);
  const cells = percentages.flatMap((language) => Array(language.count).fill(language));
  const content = [
    text("LANGUAGES / every square = 1%", 18, 30, { className: "label", size: 9 }),
    sampleLabel(data, 360, 30),
  ];
  cells.forEach((language, index) => {
    const x = 17 + (index % 10) * 9;
    const y = 49 + Math.floor(index / 10) * 9;
    content.push(rect(x, y, 7, 7, language.color, { delay: index * 0.012, radius: 1 }));
  });
  percentages.slice(0, 8).forEach((language, index) => {
    const col = index >= 4 ? 1 : 0;
    const row = index % 4;
    const x = 128 + col * 124;
    const y = 62 + row * 18;
    content.push(
      rect(x, y - 7, 7, 7, language.color, { delay: index * 0.18, radius: 1, className: "no-anim" }),
      text(`${language.name} ${language.count}%`, x + 11, y, { size: 8 }),
    );
  });
  content.push(text("SQUARES REPRESENT CODE SHARE", 128, 145, { size: 7, fill: "var(--muted)", className: "label" }));
  return card("Languages", "Mobile one hundred square language proportions", 380, 170, content.join(""));
}

function longestStreak(days) {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let current = [];
  let longest = [];
  let previousDate = null;
  for (const day of sorted) {
    const date = new Date(`${day.date}T00:00:00Z`);
    if (day.contributionCount > 0) {
      if (previousDate) {
        const gap = (date - previousDate) / 86400000;
        if (gap !== 1) current = [];
      }
      current.push(day.date);
      if (current.length > longest.length) longest = [...current];
      previousDate = date;
    } else {
      current = [];
      previousDate = null;
    }
  }
  return longest;
}

function levelColor(day) {
  if (day.contributionCount === 0) return "var(--soft)";
  if (day.contributionLevel === "FIRST_QUARTILE") return "#0e4429";
  if (day.contributionLevel === "SECOND_QUARTILE") return "#006d32";
  if (day.contributionLevel === "THIRD_QUARTILE") return "#26a641";
  return palette.green;
}

function renderStreak(data) {
  const streak = new Set(longestStreak(data.days));
  const dayMap = new Map(data.days.map((day) => [day.date, day]));
  const ordered = [...data.days].sort((a, b) => a.date.localeCompare(b.date));
  const first = ordered[0] ? new Date(`${ordered[0].date}T00:00:00Z`) : new Date();
  const start = new Date(first);
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const content = [
    text("STREAK / the year in squares", 36, 34, { className: "label" }),
    sampleLabel(data),
    text(`${longestStreak(data.days).length} DAYS`, 846, 60, { size: 16, weight: 700, fill: palette.green, anchor: "end" }),
    text("LONGEST STREAK", 846, 78, { size: 9, fill: "var(--muted)", anchor: "end", className: "label" }),
  ];
  for (let week = 0; week < 53; week += 1) {
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const date = new Date(start);
      date.setUTCDate(start.getUTCDate() + week * 7 + weekday);
      const key = date.toISOString().slice(0, 10);
      const day = dayMap.get(key);
      const color = day ? (streak.has(key) ? palette.yellow : levelColor(day)) : "var(--soft)";
      content.push(rect(42 + week * 15, 98 + weekday * 15, 11, 11, color, {
        delay: week * 0.015 + weekday * 0.025,
        radius: 2,
        opacity: day ? 1 : 0.4,
      }));
    }
  }
  content.push(
    text("LESS", 45, 226, { size: 9, fill: "var(--muted)", className: "label" }),
    rect(84, 216, 11, 11, "var(--soft)", { delay: 0, radius: 2, className: "no-anim" }),
    rect(101, 216, 11, 11, "#0e4429", { delay: 0, radius: 2, className: "no-anim" }),
    rect(118, 216, 11, 11, "#006d32", { delay: 0, radius: 2, className: "no-anim" }),
    rect(135, 216, 11, 11, "#26a641", { delay: 0, radius: 2, className: "no-anim" }),
    rect(152, 216, 11, 11, palette.green, { delay: 0, radius: 2, className: "no-anim" }),
    text("MORE", 174, 226, { size: 9, fill: "var(--muted)", className: "label" }),
  );
  return card("Contribution streak", "A year of GitHub contributions, with the longest streak highlighted", 900, 250, content.join(""));
}

function renderStreakMobile(data) {
  const streak = new Set(longestStreak(data.days));
  const dayMap = new Map(data.days.map((day) => [day.date, day]));
  const ordered = [...data.days].sort((a, b) => a.date.localeCompare(b.date));
  const first = ordered[0] ? new Date(`${ordered[0].date}T00:00:00Z`) : new Date();
  const start = new Date(first);
  start.setUTCDate(start.getUTCDate() - start.getUTCDay());
  const content = [
    text("STREAK / the year in squares", 18, 30, { className: "label", size: 9 }),
    sampleLabel(data, 360, 30),
    text(`${longestStreak(data.days).length} DAYS`, 360, 48, { size: 11, weight: 700, fill: palette.green, anchor: "end" }),
    text("LONGEST STREAK", 360, 60, { size: 7, fill: "var(--muted)", anchor: "end", className: "label" }),
  ];
  for (let week = 0; week < 53; week += 1) {
    for (let weekday = 0; weekday < 7; weekday += 1) {
      const date = new Date(start);
      date.setUTCDate(start.getUTCDate() + week * 7 + weekday);
      const key = date.toISOString().slice(0, 10);
      const day = dayMap.get(key);
      const color = day ? (streak.has(key) ? palette.yellow : levelColor(day)) : "var(--soft)";
      content.push(rect(18 + week * 6.5, 68 + weekday * 6.5, 4.5, 4.5, color, {
        delay: week * 0.015 + weekday * 0.025,
        radius: 1,
        opacity: day ? 1 : 0.4,
      }));
    }
  }
  content.push(
    text("LESS", 18, 129, { size: 7, fill: "var(--muted)", className: "label" }),
    rect(46, 121, 7, 7, "var(--soft)", { delay: 0, radius: 1, className: "no-anim" }),
    rect(57, 121, 7, 7, "#0e4429", { delay: 0, radius: 1, className: "no-anim" }),
    rect(68, 121, 7, 7, "#006d32", { delay: 0, radius: 1, className: "no-anim" }),
    rect(79, 121, 7, 7, "#26a641", { delay: 0, radius: 1, className: "no-anim" }),
    rect(90, 121, 7, 7, palette.green, { delay: 0, radius: 1, className: "no-anim" }),
    text("MORE", 103, 129, { size: 7, fill: "var(--muted)", className: "label" }),
  );
  return card("Contribution streak", "Mobile contribution calendar with the longest streak highlighted", 380, 145, content.join(""));
}

function renderProject(project, index) {
  const content = [
    rect(28, 34, 48, 48, project.color, { delay: index * 0.18, radius: 7 }),
    text(project.mark, 52, 64, { size: 14, weight: 700, fill: "#ffffff", anchor: "middle" }),
    text(project.name, 94, 52, { size: 15, weight: 700 }),
    text(project.description, 94, 75, { size: 11, fill: "var(--muted)" }),
    text("OPEN PROJECT  ↗", 94, 98, { size: 9, fill: palette.green, className: "label" }),
  ];
  return card(project.name, project.description, 430, 125, content.join(""));
}

function renderProjectMobile(project, index) {
  const description = wrapText(project.description, 25).slice(0, 2);
  const content = [
    rect(9, 25, 28, 28, project.color, { delay: index * 0.18, radius: 5 }),
    text(project.mark, 23, 43, { size: 9, weight: 700, fill: "#ffffff", anchor: "middle" }),
    text(project.name, 46, 35, { size: 10, weight: 700 }),
    ...description.map((line, lineIndex) =>
      text(line, 46, 52 + lineIndex * 11, { size: 7, fill: "var(--muted)" })),
    text("OPEN PROJECT ↗", 46, 85, { size: 7, fill: palette.green, className: "label" }),
  ];
  return card(project.name, project.description, 180, 100, content.join(""));
}

function renderLink(link, index) {
  if (!/^(https?:\/\/|mailto:)/i.test(link.url)) {
    throw new Error(`Unsupported URL for profile link "${link.label}"`);
  }
  const colors = [palette.green, palette.blue, palette.purple, palette.orange];
  const content = [
    `<rect x="18" y="16" width="164" height="58" rx="8" fill="var(--soft)" stroke="var(--line)"/>`,
    rect(30, 30, 30, 30, colors[index % colors.length], { delay: index * 0.16, radius: 5 }),
    text(link.mark, 45, 50, { size: 11, weight: 700, fill: "#ffffff", anchor: "middle" }),
    text(link.label, 72, 50, { size: 12, weight: 600 }),
  ];
  return card(`${link.label} link`, `Open ${link.label}`, 200, 90, content.join(""));
}

function renderLinkMobile(link, index) {
  if (!/^(https?:\/\/|mailto:)/i.test(link.url)) {
    throw new Error(`Unsupported URL for profile link "${link.label}"`);
  }
  const colors = [palette.green, palette.blue, palette.purple, palette.orange];
  const content = [
    `<rect x="2" y="5" width="68" height="34" rx="6" fill="var(--soft)" stroke="var(--line)"/>`,
    rect(8, 14, 16, 16, colors[index % colors.length], { delay: index * 0.16, radius: 3 }),
    text(link.mark, 16, 25, { size: 7, weight: 700, fill: "#ffffff", anchor: "middle" }),
    text(link.label, 28, 26, { size: 8, weight: 600 }),
  ];
  return card(`${link.label} link`, `Open ${link.label}`, 72, 44, content.join(""));
}

async function updateReadme() {
  const startMarker = "<!-- PROFILE-LINKS:START -->";
  const endMarker = "<!-- PROFILE-LINKS:END -->";
  const readmePath = path.join(root, "README.md");
  const source = await fs.readFile(readmePath, "utf8");
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker);
  if (start < 0 || end < start) {
    throw new Error("README.md is missing the profile-links marker block");
  }

  const width = Math.floor(90 / Math.min(config.links.length, 6));
  const links = config.links.slice(0, 6).map((link, index) =>
    `<a href="${escapeXml(link.url)}"><picture><source media="(max-width: 600px)" srcset="profile/cards/link-${index + 1}-mobile.svg"><img src="profile/cards/link-${index + 1}.svg" width="${width}%" alt="${escapeXml(link.label)}"></picture></a>`,
  ).join("\n");
  const before = source.slice(0, start + startMarker.length);
  const after = source.slice(end);
  const updated = `${before}\n${links}\n${after}`;
  if (updated !== source) {
    await fs.writeFile(readmePath, updated, "utf8");
  }
}

function renderFooter() {
  const content = [
    text("$ git push origin main", 38, 48, { size: 13, fill: "var(--text)" }),
    ...Array.from({ length: 36 }, (_, index) => rect(
      40 + index * 20,
      70,
      14,
      14,
      index < 36 ? palette.green : "var(--soft)",
      { delay: index * 0.06, radius: 2 },
    )),
    text("Everything up-to-date", 38, 119, { size: 13, fill: palette.green }),
    text("PROFILE BUILT FROM SQUARES", 862, 119, { size: 9, fill: "var(--muted)", anchor: "end", className: "label" }),
  ];
  return card("Everything up-to-date", "A square progress bar for the final git push", 900, 150, content.join(""));
}

function renderFooterMobile() {
  const content = [
    text("$ git push origin main", 18, 30, { size: 10, fill: "var(--text)" }),
    ...Array.from({ length: 36 }, (_, index) => rect(
      18 + index * 9,
      44,
      6,
      10,
      palette.green,
      { delay: index * 0.06, radius: 1 },
    )),
    text("Everything up-to-date", 18, 76, { size: 10, fill: palette.green }),
    text("PROFILE BUILT FROM SQUARES", 360, 76, { size: 7, fill: "var(--muted)", anchor: "end", className: "label" }),
  ];
  return card("Everything up-to-date", "Mobile square progress bar for the final git push", 380, 96, content.join(""));
}

async function main() {
  const avatarPath = path.resolve(root, config.avatar);
  await fs.access(avatarPath);
  await fs.mkdir(outputDir, { recursive: true });
  await fs.rm(path.join(outputDir, "links.svg"), { force: true });
  await fs.rm(path.join(outputDir, "header.svg"), { force: true });
  await fs.rm(path.join(outputDir, "stack.svg"), { force: true });
  const avatar = `data:image/jpeg;base64,${(await fs.readFile(avatarPath)).toString("base64")}`;

  const sample = process.argv.includes("--sample");
  if (!sample && !process.env.GITHUB_TOKEN) {
    throw new Error("GITHUB_TOKEN is required. Use --sample for an offline preview.");
  }
  const data = sample ? sampleData() : await loadGitHubData(process.env.GITHUB_TOKEN);

  await Promise.all([
    save("header-single-line.svg", renderHeader(data, avatar)),
    save("header-mobile.svg", renderHeaderMobile(data, avatar)),
    save("about.svg", renderAbout()),
    save("about-mobile.svg", renderAboutMobile()),
    save("stack-expanded.svg", renderStack()),
    save("stack-mobile.svg", renderStackMobile()),
    save("stats.svg", renderStats(data)),
    save("stats-mobile.svg", renderStatsMobile(data)),
    save("languages.svg", renderLanguages(data)),
    save("languages-mobile.svg", renderLanguagesMobile(data)),
    save("streak.svg", renderStreak(data)),
    save("streak-mobile.svg", renderStreakMobile(data)),
    ...config.projects.slice(0, 4).map((project, index) =>
      Promise.all([
        save(`project-${index + 1}.svg`, renderProject(project, index)),
        save(`project-${index + 1}-mobile.svg`, renderProjectMobile(project, index)),
      ])),
    ...config.links.slice(0, 6).map((link, index) =>
      Promise.all([
        save(`link-${index + 1}.svg`, renderLink(link, index)),
        save(`link-${index + 1}-mobile.svg`, renderLinkMobile(link, index)),
      ])),
    save("footer.svg", renderFooter()),
    save("footer-mobile.svg", renderFooterMobile()),
  ]);
  await updateReadme();
  const cardCount = 7 + Math.min(config.projects.length, 4) + Math.min(config.links.length, 6);
  console.log(`Generated ${cardCount} profile cards${data.sample ? " with sample data" : ""}.`);
}

await main();
