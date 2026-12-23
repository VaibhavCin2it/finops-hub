"use client";
import { useState } from "react";

/** A shell command block with a copy button. */
export function Cmd({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <div style={{ position: "relative" }}>
      <pre className="cmd">{text}</pre>
      <button type="button" className="btn" style={{ position: "absolute", top: 6, right: 6, padding: "2px 8px", fontSize: 12 }}
        onClick={() => { navigator.clipboard?.writeText(text).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }).catch(() => {}); }}>
        {done ? "Copied ✓" : "Copy"}
      </button>
    </div>
  );
}

/** Builds the finops.config.json entry and the CloudShell command for one account. Nothing is saved here. */
export function RegisterForm({ hub, repo, rawBase }: { hub: string; repo: string; rawBase: string }) {
  const [id, setId] = useState("");
  const [name, setName] = useState("");
  const [owner, setOwner] = useState("");
  const [budget, setBudget] = useState("");
  const [mode, setMode] = useState<"member" | "billing">("member");
  const valid = /^\d{12}$/.test(id.trim());
  const entry: Record<string, unknown> = { name: name || id, owner };
  if (budget && Number(budget) > 0) entry.monthlyBudget = Number(budget);
  const snippet = `"${id.trim() || "123456789012"}": ${JSON.stringify(entry, null, 2).replace(/\n/g, "\n  ")}`;
  const file = mode === "billing" ? "finops-billing-source.yaml" : "finops-member-role.yaml";
  const stack = mode === "billing" ? "finops-billing-source" : "finops-hub-member-role";
  const cmd = [
    `# Run in AWS CloudShell, signed in to account ${id.trim() || "<account id>"} as an administrator${mode === "billing" ? ", region us-east-1" : ""}`,
    `curl -sO ${rawBase}/infra/${file}`,
    `aws cloudformation deploy --region us-east-1 --stack-name ${stack} --template-file ${file} \\`,
    `  --capabilities CAPABILITY_NAMED_IAM --parameter-overrides HubAccountId=${hub}`,
  ].join("\n");

  return (
    <div>
      <div className="regform">
        <label>Account ID<input value={id} onChange={(e) => setId(e.target.value.replace(/[^\d]/g, "").slice(0, 12))} placeholder="12 digits" inputMode="numeric" /></label>
        <label>Display name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Customer prod" /></label>
        <label>Owner (team or person)<input value={owner} onChange={(e) => setOwner(e.target.value)} placeholder="optional" /></label>
        <label>Monthly budget (USD)<input value={budget} onChange={(e) => setBudget(e.target.value.replace(/[^\d.]/g, ""))} placeholder="optional" inputMode="decimal" /></label>
        <label>What to connect
          <select value={mode} onChange={(e) => setMode(e.target.value as "member" | "billing")}>
            <option value="member">Scans only (cost comes from the organization export)</option>
            <option value="billing">Cost + scans (account has its own bill export)</option>
          </select>
        </label>
      </div>
      {!valid && id && <p className="small bad-text">An AWS account ID has 12 digits.</p>}
      <p className="small" style={{ marginTop: 14 }}><b>1. Connect it</b> (an administrator of that account runs this once):</p>
      <Cmd text={cmd} />
      <p className="small" style={{ marginTop: 14 }}><b>2. Name it</b> (optional for accounts in your organization; they are listed automatically). Add this under <code>&quot;accounts&quot;</code> in finops.config.json:</p>
      <Cmd text={snippet} />
      <p className="small"><a href={`${repo}/edit/main/finops.config.json`} target="_blank" rel="noreferrer">Open finops.config.json on GitHub →</a> Saving it redeploys the app. The hub finds the new role and bill export by itself within 30 minutes (or press ↻ Refresh).</p>
    </div>
  );
}
