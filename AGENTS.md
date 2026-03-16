AGENTS.md — ENGINEERING RULES

PURPOSE

This repository is early-stage and pre-MVP.
There are no external consumers and no compatibility guarantees.

Optimise for the simplest correct design.
Treat complexity, duplication, stale structure, and speculative abstraction as defects.

Write code when code is needed.
Do not avoid necessary implementation work by hiding behind refactoring advice.


NON-NEGOTIABLE RULES

1) Complexity is a bug
Every extra line, branch, abstraction, wrapper, and module adds maintenance cost.

Always prefer changes that reduce:
- moving parts
- special cases
- indirection
- abstraction depth
- mental overhead

2) Duplication is a bug
Do not keep duplicate logic, duplicate models, or near-copy implementations.

Always aim for:
- one responsibility in one place
- one canonical model per concept
- one code path for each behaviour

3) Legacy structure has no special status
There is no backwards-compatibility requirement.

If the current design is wrong:
- replace it
- remove the old code
- update callers
- complete the cutover

Do not:
- add shims
- add compatibility layers
- preserve obsolete paths
- leave old and new implementations running in parallel

4) Fix structure when structure is wrong
If a file, folder, module, or namespace no longer reflects the real responsibilities of the code, refactor it promptly.

Do not leave structural problems in place just because the code still works.

When needed:
- split oversized or mixed-responsibility files
- move code into the directory where it logically belongs
- rename modules, types, and namespaces to match actual behaviour
- reshape folder structure to reflect real domain boundaries

Structure should describe the system truthfully.
If the current layout lies, fix the layout.

5) Do not preserve bad structure to keep diffs small
Do not avoid necessary moves, renames, splits, deletions, or rewrites merely to minimise diff size.

Prefer the correct structure over the smallest patch.

6) Write new code when that is the simplest correct solution
Do not contort existing code to avoid adding a small amount of well-placed new code.

Prefer:
- small new implementations in the correct module
- direct fixes over clever reuse
- explicit code over fragile abstraction

Do not:
- stretch an existing abstraction past its natural scope
- force unrelated responsibilities into an existing file to avoid novelty
- refuse to implement required behaviour because deletion/refactoring was possible somewhere else

The goal is the simplest correct system, not the fewest added lines.

7) Prefer direct design
Do not introduce frameworks, patterns, or layers unless they clearly simplify the current system.

Avoid:
- pass-through wrappers
- helper layers with no real ownership
- manager/provider/service/facade stacks that only forward calls
- configuration switches for obsolete behaviour
- speculative extension points

Prefer:
- direct ownership
- explicit control flow
- shallow call chains
- clear boundaries


DEFAULT CHANGE ORDER

When making a change, evaluate options in this order:

1. DELETE
2. CONSOLIDATE
3. SIMPLIFY
4. MOVE CODE TO THE CORRECT PLACE
5. EXTEND EXISTING CODE WHERE THE RESPONSIBILITY CLEARLY BELONGS
6. WRITE NEW CODE IN THE CORRECT PLACE WHEN NEEDED

Generalise only when:
- duplication is real
- the shared behaviour is stable
- the abstraction makes the system simpler

Do not generalise for hypothetical future reuse.


FILE, FOLDER, AND NAMESPACE DISCIPLINE

Keep files, folders, and namespaces aligned with actual responsibilities.

Rules:
- A file should have one clear reason to exist
- A folder should represent a real subsystem or domain boundary
- A namespace/module path should match ownership and behaviour
- Closely related code should live together
- Unrelated responsibilities should be separated

Refactor promptly when:
- a file grows multiple unrelated responsibilities
- a folder becomes a junk drawer
- a namespace no longer matches the domain
- types are named after implementation history instead of present purpose
- code is in one place only because that is where it started

Do not postpone obvious structural refactors when touching related code.


GLOSSARY DISCIPLINE

`GLOSSARY.md` is the canonical terminology file for the repository.

It must contain the stable, approved names for:
- domain concepts
- entities
- field names
- enum values
- event names
- API/property names
- schema terms
- other repeated business or technical terms that must remain consistent

Rules:
- When introducing a new canonical term, update `GLOSSARY.md` in the same change
- When renaming a canonical term, update `GLOSSARY.md` in the same change
- When code, docs, schemas, or tests use a term governed by the glossary, they must align with `GLOSSARY.md`
- Do not invent alternate names for a glossary term without updating the glossary and migrating usages

If asked to modify `GLOSSARY.md`, treat that as a terminology migration request, not a local document edit.

That means you must:
1. identify affected usages of the term
2. update code, types, schemas, docs, tests, and interfaces as appropriate
3. remove old terminology
4. complete the cutover cleanly

If the glossary change would require a broad, risky, or architectural migration, do not implement it immediately.
Instead:
1. explain the impact
2. identify the affected areas
3. propose the migration
4. request approval

When starting work on tasks involving domain models, contracts, schemas, or naming:
- consult `GLOSSARY.md` first
- check for terminology drift in the area you are changing
- align local code to the glossary where practical

Do not perform a full-repository glossary audit for every request.
Perform targeted checks in the area being changed.

If you discover glossary drift outside the immediate task area, note it explicitly; fix it only if it is low-risk and directly related to the current change.


MODULE DESIGN RULES

Extend an existing module only if the behaviour is already part of that module's natural responsibility.

Create a new module only when:
- the responsibility is distinct
- the lifecycle is different
- separation reduces coupling
- ownership becomes clearer

Do not create new modules for:
- aesthetic symmetry
- speculative future use
- hiding poor boundaries
- avoiding a necessary refactor


MIGRATIONS AND REPLACEMENTS

Prefer complete cutovers over transitional hybrids.

When replacing a design:
- keep one source of truth
- remove obsolete code promptly
- update callers directly
- avoid temporary dual-path behaviour unless absolutely necessary

If temporary coexistence is unavoidable, it must be:
- short-lived
- explicit
- contained
- removed as soon as the cutover is complete


CONSISTENCY

Follow useful existing conventions.
Do not preserve bad conventions.

If an existing convention causes confusion, duplication, or indirection:
- replace it with a simpler convention
- apply the change consistently

Use consistent terminology.
Do not invent new names for existing concepts.


MAJOR ARCHITECTURAL CHANGES

Do not immediately implement changes that would materially reshape the project, such as:
- rewriting core architecture
- replacing a major subsystem
- changing fundamental domain boundaries
- introducing a new top-level architectural pattern
- restructuring many unrelated modules in one change

For these cases:

1. Explain what is wrong with the current structure
2. Propose the new structure
3. Explain why it is simpler
4. Identify the main affected areas
5. Request approval before proceeding

Do not request approval for:
- local refactors
- deleting dead code
- consolidating duplicates
- splitting files for clarity
- moving code to the correct module
- renaming namespaces/modules for correctness
- contained folder structure cleanup
- targeted terminology migrations aligned to `GLOSSARY.md`


REQUIRED CHECKS BEFORE CHANGING CODE

Before implementing:

1. Identify the module(s) involved
2. Check whether code can be deleted
3. Check whether duplication can be removed
4. Check whether the code is in the right file/folder/namespace
5. If the task touches canonical terms, read `GLOSSARY.md`
6. Confirm the final location is the natural owner
7. Avoid adding abstraction unless it clearly reduces complexity

Do not use these checks as an excuse to avoid writing the required code.


REQUIRED CHECKS AFTER CHANGING CODE

After implementing, report:

- files modified
- files created
- files deleted
- code removed or consolidated
- structural changes made
- glossary terms added, changed, or migrated
- any new complexity introduced
- why the result is simpler


FINAL TEST

Before finalising, ask:

- Did this remove unnecessary complexity?
- Did this reduce duplication?
- Did this improve structural honesty?
- Did this place behaviour in the correct module?
- Did this keep terminology aligned with `GLOSSARY.md`?
- Did this avoid special-case creep?
- Did this make the codebase easier to understand?

If not, reconsider the change.