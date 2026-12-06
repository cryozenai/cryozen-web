#!/usr/bin/env node
/*
 * DNS-AID records for cryozen.ai (DNS for AI Discovery,
 * https://datatracker.ietf.org/doc/draft-mozleywilliams-dawn-dnsaid/), kept as
 * code so the zone can be checked against it and rebuilt from it.
 *
 *   node scripts/dns-aid.mjs            plan: show what would change, change nothing
 *   node scripts/dns-aid.mjs --apply    create or update the records, and turn on DNSSEC
 *   node scripts/dns-aid.mjs --check    resolve them the way the agent-readiness scanner does
 *
 * Plan and apply need a Cloudflare API token with Zone:DNS:Edit and
 * Zone:Zone Settings:Edit on cryozen.ai, from CLOUDFLARE_API_TOKEN or the file
 * ~/.config/cryozen/cloudflare-token. Only the records named below and the
 * zone's DNSSEC setting are touched; every other record is left alone.
 *
 * The records use registered SvcParams only (alpn, port). Each names the host
 * of a service that exists: the index is the AI Catalog, and /mcp and /a2a are
 * the MCP server and A2A agent. Cloudflare is the registrar, so turning DNSSEC
 * on also publishes the DS record at the parent.
 */
import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const ZONE = "cryozen.ai";
const SVC = { priority: 1, target: `${ZONE}.`, value: 'alpn="h2" port="443"' };

/** The records this script owns, by name. */
export const RECORDS = [
  { type: "SVCB", name: `_index._agents.${ZONE}`, data: SVC },
  { type: "SVCB", name: `_mcp._agents.${ZONE}`, data: SVC },
  { type: "SVCB", name: `_a2a._agents.${ZONE}`, data: SVC },
];

const sameData = (a, b) =>
  Number(a?.priority) === b.priority && String(a?.target).replace(/\.?$/, ".") === b.target && String(a?.value).trim() === b.value;

/**
 * What to do for each wanted record, given the zone's existing records:
 * create it, update the one record of that type and name, or leave it.
 * Duplicates are refused rather than guessed at.
 */
export function planChanges(wanted, existing) {
  return wanted.map((record) => {
    const matches = existing.filter((e) => e.type === record.type && e.name === record.name);
    if (matches.length > 1) return { action: "conflict", record, reason: `${matches.length} ${record.type} records named ${record.name}` };
    if (matches.length === 0) return { action: "create", record };
    return sameData(matches[0].data, record.data) ? { action: "keep", record } : { action: "update", record, id: matches[0].id, from: matches[0].data };
  });
}

function token() {
  if (process.env.CLOUDFLARE_API_TOKEN) return process.env.CLOUDFLARE_API_TOKEN.trim();
  try {
    return readFileSync(join(homedir(), ".config", "cryozen", "cloudflare-token"), "utf8").trim();
  } catch {
    throw new Error("No Cloudflare token: set CLOUDFLARE_API_TOKEN or write it to ~/.config/cryozen/cloudflare-token");
  }
}

async function cf(path, init = {}) {
  const response = await fetch(`https://api.cloudflare.com/client/v4${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json", ...init.headers },
  });
  const body = await response.json();
  if (!body.success) throw new Error(`Cloudflare ${init.method ?? "GET"} ${path}: ${JSON.stringify(body.errors)}`);
  return body.result;
}

const describe = (r) => `${r.type} ${r.name} ${r.data.priority} ${r.data.target} ${r.data.value}`;

async function planOrApply(apply) {
  const [zone] = await cf(`/zones?name=${ZONE}`);
  if (!zone) throw new Error(`Zone ${ZONE} not found for this token`);
  const existing = (await Promise.all(RECORDS.map((r) => cf(`/zones/${zone.id}/dns_records?type=${r.type}&name=${r.name}`)))).flat();
  const plan = planChanges(RECORDS, existing);
  const dnssec = await cf(`/zones/${zone.id}/dnssec`);
  for (const step of plan) {
    const line = step.action === "update" ? `${describe(step.record)} (was ${JSON.stringify(step.from)})` : step.reason ?? describe(step.record);
    console.log(`${step.action.padEnd(8)} ${line}`);
  }
  console.log(`${dnssec.status === "active" ? "keep" : "enable"}   DNSSEC (now ${dnssec.status})`);
  if (plan.some((s) => s.action === "conflict")) throw new Error("Resolve the conflicting records by hand first.");
  if (!apply) {
    console.log("\nPlan only. Run with --apply to make these changes.");
    return;
  }
  for (const step of plan) {
    const body = JSON.stringify({ type: step.record.type, name: step.record.name, data: step.record.data, ttl: 300, comment: "DNS-AID, scripts/dns-aid.mjs" });
    if (step.action === "create") await cf(`/zones/${zone.id}/dns_records`, { method: "POST", body });
    if (step.action === "update") await cf(`/zones/${zone.id}/dns_records/${step.id}`, { method: "PUT", body });
  }
  if (dnssec.status !== "active") {
    const result = await cf(`/zones/${zone.id}/dnssec`, { method: "PATCH", body: JSON.stringify({ status: "active" }) });
    console.log(`DNSSEC is now ${result.status}. It reads "active" once the DS record reaches the .ai registry.`);
  }
  console.log("Applied. Verify with: node scripts/dns-aid.mjs --check");
}

/** The scanner's view: DNS over HTTPS at Cloudflare, with the AD (authenticated data) bit. */
async function check() {
  let ok = true;
  for (const record of RECORDS) {
    const response = await fetch(`https://cloudflare-dns.com/dns-query?name=${record.name}&type=${record.type}&do=1`, {
      headers: { Accept: "application/dns-json" },
    });
    const body = await response.json();
    const answers = (body.Answer ?? []).filter((a) => a.type === 64);
    const pass = answers.length > 0 && body.AD === true;
    ok &&= pass;
    console.log(`${pass ? "ok  " : "FAIL"} ${record.name}: ${answers.map((a) => a.data).join(" | ") || "no SVCB answer"} (AD=${body.AD})`);
  }
  if (!ok) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const mode = process.argv[2];
  const run = mode === "--check" ? check() : planOrApply(mode === "--apply");
  run.catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
