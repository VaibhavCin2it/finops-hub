const esc = (v: string | number | null | undefined) => {
  const s = v == null ? "" : String(v);
  // Neutralise spreadsheet formulas in text cells.
  const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? "'" + s : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
};

export function toCsv(header: string[], rows: (string | number | null | undefined)[][]) {
  return [header, ...rows].map((r) => r.map(esc).join(",")).join("\n") + "\n";
}

export function csvResponse(name: string, header: string[], rows: (string | number | null | undefined)[][]) {
  return new Response(toCsv(header, rows), {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.csv"`,
    },
  });
}
