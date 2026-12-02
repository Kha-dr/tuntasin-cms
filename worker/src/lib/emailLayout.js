// One layout for the admin emails: a list of blocks becomes both a plain-text body and a
// simple HTML body (tables with inline styles, which every mail app shows).
// Blocks:
//   { p: "sentence" }                       a paragraph
//   { quote: "user's own words" }           the user's message
//   { h: "Heading" }                        a small heading
//   { pairs: [["Label", "value"], ...] }    a two-column table
//   { table: { head: [...], rows: [[...]], mark: rowIndex } }

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const CELL = "padding:6px 10px;border:1px solid #e3e6ea;text-align:left;vertical-align:top;font-size:14px";

export function renderEmail(blocks) {
  const text = [];
  const html = [];
  for (const b of blocks.filter(Boolean)) {
    if (b.p) {
      text.push(b.p, "");
      html.push(`<p style="margin:0 0 12px;font-size:14px;line-height:1.5">${esc(b.p)}</p>`);
    } else if (b.quote) {
      text.push(`"${b.quote}"`, "");
      html.push(`<blockquote style="margin:0 0 12px;padding:8px 12px;border-left:3px solid #2563eb;background:#f5f8ff;font-size:14px;white-space:pre-wrap">${esc(b.quote)}</blockquote>`);
    } else if (b.h) {
      text.push(b.h.toUpperCase());
      html.push(`<h3 style="margin:16px 0 6px;font-size:15px">${esc(b.h)}</h3>`);
    } else if (b.pairs) {
      const w = Math.max(...b.pairs.map(([k]) => k.length));
      b.pairs.forEach(([k, v]) => text.push(`${k.padEnd(w)} : ${v}`));
      text.push("");
      html.push(
        `<table style="border-collapse:collapse;margin:0 0 12px">${b.pairs
          .map(([k, v]) => `<tr><th style="${CELL};background:#f6f7f9;font-weight:600">${esc(k)}</th><td style="${CELL}">${esc(v)}</td></tr>`)
          .join("")}</table>`,
      );
    } else if (b.table) {
      const { head, rows, mark } = b.table;
      rows.forEach((r, i) => text.push(`${i === mark ? "> " : "- "}${r.join(" | ")}`));
      text.push("");
      html.push(
        `<table style="border-collapse:collapse;margin:0 0 12px"><tr>${head.map((h) => `<th style="${CELL};background:#f6f7f9">${esc(h)}</th>`).join("")}</tr>${rows
          .map((r, i) => `<tr${i === mark ? ' style="background:#eef4ff"' : ""}>${r.map((c) => `<td style="${CELL}">${esc(c)}</td>`).join("")}</tr>`)
          .join("")}</table>`,
      );
    }
  }
  return {
    text: text.join("\n").trim(),
    html: `<div style="font-family:Arial,Helvetica,sans-serif;color:#1f2933;max-width:640px">${html.join("")}</div>`,
  };
}

export const STATUS_ORDER = { SUCCESS: "Berhasil", PENDING: "Menunggu bayar", EXPIRED: "Kedaluwarsa", FAILED: "Gagal" };
export const statusOrder = (s) => STATUS_ORDER[String(s || "").toUpperCase()] || s || "-";
