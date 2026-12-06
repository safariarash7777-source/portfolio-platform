const font = "Tahoma, sans-serif";
const escape = value => String(value).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[ch]);

export function telegramCover(post) {
  const clean = (post.title || post.description || "پست تلگرام").replace(/https?:\/\/\S+/g, "").replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, " ").trim();
  const lines = [];
  let line = "";
  for (const word of (clean || "پست تلگرام").split(/\s+/)) {
    const part = word.length > 29 ? word.slice(0, 27) + "…" : word;
    if (line && (line + " " + part).length > 30) {
      lines.push(line);
      if (lines.length === 3) { lines[2] += "…"; line = ""; break; }
      line = "";
    }
    line = line ? line + " " + part : part;
  }
  if (line) lines.push(line);
  const number = post.content_url.match(/\/(\d+)\/?$/)?.[1] || "";
  const date = post.published_at && Number.isFinite(Date.parse(post.published_at)) ? new Intl.DateTimeFormat("fa-IR", { dateStyle: "long", timeZone: "Asia/Tehran" }).format(new Date(post.published_at)) : "";
  const label = (x,y,size,color,txt) => `<text x="${x}" y="${y}" direction="rtl" text-anchor="start" font-family="${font}" font-size="${size}" fill="${color}">${escape(txt)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540"><rect width="960" height="540" fill="#0D1F4A"/><g fill="none" stroke="#B8860B" opacity=".58"><circle cx="25" cy="370" r="220"/><circle cx="25" cy="370" r="195"/><circle cx="25" cy="370" r="168"/></g><path d="M66 100H884" stroke="#B8860B"/>${label(880,75,27,"#F5D07A","آرش صفری")}${lines.map((s,i)=>label(880,216+i*66,46,"#F2F0E8",s)).join("")}${label(880,485,24,"#F5D07A",date)}${label(245,485,20,"#F2F0E8","تلگرام · "+number.replace(/\d/g,d=>"۰۱۲۳۴۵۶۷۸۹"[+d]))}</svg>`;
}
