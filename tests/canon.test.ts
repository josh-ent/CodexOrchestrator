import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CanonService } from "../src/canon.js";

function makeCanonRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "canon-root-"));
  fs.writeFileSync(path.join(root, "MISSION.md"), "# Mission\n");
  fs.writeFileSync(path.join(root, "PLAN.md"), "# Plan\n");
  fs.writeFileSync(path.join(root, "DECISIONS.md"), "# Decisions\n");
  fs.writeFileSync(path.join(root, "ARCHITECTURE.md"), "# Architecture\n");
  return root;
}

test("canon service generates index for four docs", () => {
  const root = makeCanonRoot();
  const service = new CanonService(root, path.join(root, "CANON_INDEX.json"));
  const index = service.sync();
  assert.equal(Object.keys(index.docs).length, 4);
  assert.ok(fs.existsSync(path.join(root, "CANON_INDEX.json")));
  assert.match(index.docs["MISSION.md"]!.version, /^[a-f0-9]{12}$/);
});
