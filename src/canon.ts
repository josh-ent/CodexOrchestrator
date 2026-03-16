import fs from "node:fs";
import path from "node:path";
import { CANON_FILES } from "./config.js";
import type { CanonIndex, CanonVersionRecord } from "./types.js";
import { hashText, nowIso } from "./util.js";

export class CanonService {
  constructor(private readonly repoRoot: string, private readonly canonIndexPath: string) {}

  sync(): CanonIndex {
    const generatedAt = nowIso();
    const docs: Record<string, CanonVersionRecord> = {};

    for (const name of CANON_FILES) {
      const fullPath = path.join(this.repoRoot, name);
      const content = fs.readFileSync(fullPath, "utf8");
      const hash = hashText(content);
      docs[name] = {
        name,
        hash,
        version: hash.slice(0, 12),
        updatedAt: generatedAt
      };
    }

    const index: CanonIndex = { generatedAt, docs };
    fs.writeFileSync(this.canonIndexPath, JSON.stringify(index, null, 2));
    return index;
  }

  readIndex(): CanonIndex {
    if (!fs.existsSync(this.canonIndexPath)) {
      return this.sync();
    }
    return JSON.parse(fs.readFileSync(this.canonIndexPath, "utf8")) as CanonIndex;
  }

  readDoc(name: string): string {
    return fs.readFileSync(path.join(this.repoRoot, name), "utf8");
  }

  buildPromptBundle(): { versions: Record<string, string>; excerpts: Record<string, string> } {
    const index = this.readIndex();
    const versions: Record<string, string> = {};
    const excerpts: Record<string, string> = {};
    for (const [name, record] of Object.entries(index.docs)) {
      versions[name] = record.version;
      excerpts[name] = this.readDoc(name);
    }
    return { versions, excerpts };
  }
}
