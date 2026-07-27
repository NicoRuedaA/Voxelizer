# Apply Progress: LOD Generation

## Execution Context

- Artifact store: OpenSpec
- Mode: Strict TDD
- Delivery strategy: `auto-chain`
- Chain strategy: `stacked-to-main`
- Current slice: Work Unit 3, UI preview and export selector
- Progress: 16/17 tasks complete (4.3 manual)

## Cumulative Completed Tasks

### Prior Work Acknowledged

- [x] 1.1 Implement and test deterministic `downsampleGrid()`.
- [x] 1.2 Add LOD configuration and generate `lodFaces.high/medium/low`.
- [x] 1.3 Verify strict LOD face-budget ordering.
- [x] 1.4 Verify closed-manifold topology for every LOD.

The prior tasks were already checked in `tasks.md` when this batch started. Their implementation and TDD execution were not repeated in Work Unit 2.

### Work Unit 2

- [x] 2.1 Select the requested LOD in `exportOBJ()` and disable AO for non-high LODs.
- [x] 2.2 Select the requested LOD in `buildIndexedMesh()` and `exportGLB()`, rejecting an empty selected LOD.
- [x] 2.3 Select the requested LOD in `exportFBX()`, rejecting an empty selected LOD.
- [x] 2.4 Remap `lodFaces.high`, `lodFaces.medium`, and `lodFaces.low` without mutating the source result.

### Work Unit 3

- [x] 3.1 Expose one accessible high/medium/low segmented selector in the Mesh group.
- [x] 3.2 Track `previewLod` and reflect the selected button in state and accessibility attributes.
- [x] 3.3 Rebuild preview geometry from the selected LOD with legacy fallback limited to high.
- [x] 3.4 Pass interactive or batch-snapshot LOD selection into OBJ, GLB, and FBX exports.
- [x] 3.5 Verify high defaults and omitted-LOD legacy exporter fallback.
- [x] 3.6 Rebuild from the cached result without scheduling voxelization and disable unavailable lower LODs.

## TDD Cycle Evidence

| Task | Test File | Layer | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|------|-----------|-------|------------|-----|-------|-------------|----------|
| 2.1 | `tests/voxelizer.test.js` | Unit | 226/226 passing | Low LOD test failed with 6 faces instead of 1; 1/2 passed | 2/2 passing after LOD selection and AO gating | High LOD companion verifies six faces and AO remains enabled | Shared pure `selectLodFaces()` introduced; no further refactor needed |
| 2.2 | `tests/voxelizer.test.js` | Unit | 226/226 passing | 0/3 passing: indexed mesh and GLB used high faces and accepted empty low LOD | 3/3 passing after selection, AO gating, and empty validation | Medium indexed mesh, low GLB, and empty low LOD paths covered | Reused `selectLodFaces()` to keep selection consistent; no further refactor needed |
| 2.3 | `tests/voxelizer.test.js` | Unit | 226/226 passing | 0/2 passing: FBX emitted 36 instead of 6 polygon indices and accepted empty low LOD | 2/2 passing after FBX selection and validation | Non-empty low serialization and empty low rejection covered | Reused indexed-mesh path; no further refactor needed |
| 2.4 | `tests/voxelizer.test.js` | Unit | 226/226 passing | 0/2 passing: LOD face colors remained unchanged | 2/2 passing after remapping all three LOD lists | Swap and merge mappings verify different outputs and source immutability | Generalized `remapFaces(list, listName)`; tests remained green |
| 3.1 | `tests/voxelizer.test.js` | DOM contract | 243/243 passing | 0/1 passing: selector lacked complete accessibility semantics | 1/1 passing with group label, button types, and pressed states | Verified exactly one ordered high/medium/low selector in the Mesh group | Reused the existing selector; no duplicate controls introduced |
| 3.2 | `tests/voxelizer.test.js` | App unit | 243/243 passing | 0/2 passing: preview state and pressed-state reflection were absent | 2/2 passing after state initialization and listener wiring | Switched through both medium and low and verified export-state synchronization | Reused `setPressed()` for visual and accessibility state |
| 3.3 | `tests/voxelizer.test.js` | App unit | 246/246 passing | 0/2 passing: both lower levels rendered 36 high indices and missing medium did not reject | 2/2 passing with 12 medium, 6 low, 36 legacy-high indices, and explicit lower-level rejection | Covered all three levels plus legacy and unavailable paths | Added shared preview-face availability and resolution helpers |
| 3.4 | `tests/voxelizer.test.js` | App unit | 248/248 passing | 0/2 passing: all three exporters received `lod === undefined` | 2/2 passing with interactive low and batch-snapshot medium | Verified OBJ, GLB, and FBX in both interactive and batch routes | Centralized the LOD option in `collectResultFiles()` while preserving omitted legacy-high fallback |
| 3.5 | `tests/voxelizer.test.js` | App/unit | 252/252 passing | 0/1 passing: `resetMesh` left preview and export LOD at low | 1/1 passing after restoring both LOD state fields to high; 2/2 existing default/fallback checks also passed | Covered generated high defaults, exporter legacy fallback, and UI mesh reset | Extended the existing reset path without duplicating default/export tests |
| 3.6 | `tests/voxelizer.test.js` | App unit | 250/250 passing | 0/2 passing: switching retained high geometry, scheduled a frame, and left missing levels enabled | 2/2 passing with cached-result rebuild, zero new frame requests, and disabled unavailable levels | Covered a complete LOD result and a legacy high-only result | Replaced `recompute()` with `buildModel(effectiveResult())` for this selector |

## Gate Remediation

The Work Unit 2 gate remediation addressed four contract gaps without changing Work Unit 3 code or scope.

| Finding | Tasks | Safety Net | RED | GREEN | TRIANGULATE | REFACTOR |
|---------|-------|------------|-----|-------|-------------|----------|
| Explicit LOD selection was falling back to legacy faces | 2.1-2.3 | 235/235 passing | 1/4 passing: invalid names, missing/non-array lists, and empty OBJ selection did not reject | 4/4 passing with `LOD_INVALID`, `LOD_FACES_INVALID`, empty-list rejection, and omitted-LOD fallback | Covered invalid name, valid missing key, valid non-array key, explicit empty list, and omitted legacy behavior across OBJ/indexed mesh/GLB/FBX | Centralized strict-vs-omitted behavior in `selectLodFaces()`; directed tests remained green |
| Remapped high and legacy lists lost reference identity | 2.4 | 235/235 passing | 0/1 passing: arrays had equal content but different references | 1/1 passing with `greedyFacesList === lodFaces.high` | Verified swapped content, remapped medium/low, cloned output, and unchanged source arrays | Remap high once and reuse it for `greedyFacesList`; medium/low remain single-pass |
| Empty selected LOD errors had no structured code | 2.1-2.3 | 240/240 passing | 0/4 passing: OBJ, indexed mesh, GLB, and FBX returned `error.code === undefined` | 4/4 passing with `error.code === 'LOD_FACES_EMPTY'` while preserving `RangeError` messages | Isolated all four routes as independent tests so every failure and success executes | Reused `exportError()` consistently; no further refactor needed |
| Indexed vertex colors still inherited AO on non-high LODs | 2.2 | 241/241 passing | 1/2 passing: medium/low colors were darkened while the high control passed | 2/2 passing with neutral color factors on medium/low and inherited AO preserved on high | Built both medium and low meshes with non-neutral AO arrays plus an explicit high control | Guarded the color multiplier by `selection.lod === 'high'`; no further refactor needed |

## Test Summary

- Tests written: 17 total for Work Unit 2 (9 initial, 6 selection/error remediation, 2 AO-color remediation)
- Unit tests added: 17
- Approval tests: 1 omitted-LOD legacy fallback case.
- Pure helpers added: 1 (`selectLodFaces`)
- Gate baseline: 235 passed, 0 failed, 0 skipped.
- Empty-code remediation baseline: 240 passed, 0 failed, 0 skipped.
- AO-color remediation baseline: 241 passed, 0 failed, 0 skipped.
- Directed command: `node --test --test-reporter=spec --test-name-pattern='all mesh exporters|exportOBJ .*LOD|buildIndexedMesh.*LOD|exportGLB .*LOD|exportFBX .*LOD|applyRemap .*LOD|applyRemap preserves remapped high' tests/voxelizer.test.js`
- Directed result: 17 passed, 0 failed, 0 skipped.
- Full command: `node --test --test-reporter=spec tests/voxelizer.test.js`
- Work Unit 3 tests added: 10.
- Work Unit 3 directed RED/GREEN cycles: 3.1 (0/1 to 1/1), 3.2 (0/2 to 2/2), 3.3 (0/2 to 2/2), 3.4 (0/2 to 2/2), 3.5 reset path (0/1 to 1/1), and 3.6 (0/2 to 2/2).
- Work Unit 3 directed approval checks: 3.5 passed 2/2 using the existing high-default and omitted-LOD regression tests.
- Full result after Work Unit 3: 253 passed, 0 failed, 0 skipped.
- Work Unit 3 syntax command: `node --check voxelizer/app.js`
- Work Unit 3 syntax result: passed.
- Syntax command: `node --check voxelizer/voxio.js && node --check voxelizer/palette-io.js && node --check tests/voxelizer.test.js`
- Syntax result: all three files passed.
- Server smoke check: `http://127.0.0.1:8081/voxelizer/` returned HTTP 200 without a restart.

Phase 4 tasks remain unchecked because full-suite and syntax runs here validate the autonomous Work Unit 3 slice; external viewer smoke testing was not performed.

## Files Changed

| File | Action | Description |
|------|--------|-------------|
| `voxelizer/voxio.js` | Modified | Resolve and validate LOD faces, preserve legacy fallback, and apply AO to indexed vertex colors only for high LOD. |
| `voxelizer/palette-io.js` | Modified | Clone and remap all three `lodFaces` lists while sharing the remapped high array with `greedyFacesList`. |
| `voxelizer/app.js` | Modified | Resolve preview faces, synchronize level availability, rebuild cached geometry without re-voxelizing, and route LOD options to mesh exporters. |
| `voxelizer/index.html` | Modified | Complete the existing selector's group and button accessibility semantics. |
| `tests/voxelizer.test.js` | Modified | Preserve Work Unit 2 coverage and add ten UI, preview, export-routing, reset-default, and no-revoxelization tests for Work Unit 3. |
| `openspec/changes/lod-generation/tasks.md` | Modified | Mark tasks 2.1-2.4 and 3.1-3.6 complete while leaving Phase 4 unchecked. |
| `openspec/changes/lod-generation/apply-progress.md` | Updated | Persist cumulative Work Unit 2 and Work Unit 3 Strict TDD evidence. |

## Deviations

None. Existing tests were reused for generated defaults and exporter fallback, while a new RED/GREEN regression covered resetting the Mesh UI to the high default.

## Risks and Follow-Up

- Lower-LOD faces remain in reduced-grid coordinate space while exporters center them with the original `result.dims`, as defined by the current result contract. Face selection and serialization counts are verified here; visual scale/alignment in external viewers remains part of task 4.3.
- Browser interaction and loading exported medium/low assets in external viewers remain for task 4.3.
- No remaining Work Unit 3 blocker was found after the full suite and syntax validation.

## Workload Boundary

- Start: Work Unit 2 / tasks 2.1-2.4 already complete and gate-approved.
- Finish: Work Unit 3 / tasks 3.1-3.6 complete and validated with 253 passing tests.
- Out of scope: tasks 4.1-4.3.
- Rollback boundary: `voxelizer/app.js`, `voxelizer/index.html`, the Work Unit 3 tests, and the corresponding OpenSpec progress updates.
- Review budget: this slice remains limited to Work Unit 3 production files, tests, and artifacts; exact diff statistics are unavailable because the directory has no VCS metadata.
- No commit or pull request was created.
- The pre-existing selector was extended in place rather than duplicated.

## Remaining Tasks

- [ ] 4.1-4.3: final full verification, syntax validation, and external viewer smoke tests.
