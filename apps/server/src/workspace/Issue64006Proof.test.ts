// oxlint-disable effecttsgo/node-builtin-import -- FileSystem cannot create a FIFO.
import * as NodeFS from "node:fs";
import * as NodeChildProcess from "node:child_process";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import { EventId, ProjectId, type ProjectTrackedFolder } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as TestClock from "effect/testing/TestClock";

import * as ServerConfig from "../config.ts";
import * as ProjectStore from "../orchestration-v2/ProjectStore.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as TaskFolderStore from "./TaskFolderStore.ts";
import * as WorkspaceFolders from "./WorkspaceFolders.ts";

const isWithin = (path: Path.Path, root: string, target: string) => {
  const relative = path.relative(root, target);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
};

const projectId = ProjectId.make("project:workspace-folders");

const layerFor = (project?: {
  readonly workspaceRoot: string;
  readonly trackedFolders: ReadonlyArray<ProjectTrackedFolder>;
}) => {
  const sqlite = SqlitePersistence.layerMemory;
  const projectStore = Layer.effectDiscard(
    Effect.gen(function* () {
      if (project === undefined) return;
      const projects = yield* ProjectStore.ProjectStoreV2;
      yield* projects.apply({
        aggregateKind: "project",
        aggregateId: projectId,
        sequence: 1,
        eventId: EventId.make("event-workspace-folders-project"),
        type: "project.created",
        occurredAt: "2026-06-21T00:00:00.000Z",
        commandId: null,
        causationEventId: null,
        correlationId: null,
        metadata: {},
        payload: {
          projectId,
          title: "Project",
          workspaceRoot: project.workspaceRoot,
          defaultModelSelection: null,
          scripts: [],
          trackedFolders: project.trackedFolders,
          createdAt: "2026-06-21T00:00:00.000Z",
          updatedAt: "2026-06-21T00:00:00.000Z",
        },
      });
    }),
  ).pipe(Layer.provideMerge(ProjectStore.layer), Layer.provide(sqlite));
  return WorkspaceFolders.layer.pipe(
    Layer.provide(projectStore),
    Layer.provideMerge(TaskFolderStore.layer.pipe(Layer.provide(sqlite))),
    Layer.provideMerge(
      GitVcsDriver.layer.pipe(
        Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-workspace-folders-" })),
        Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
      ),
    ),
  );
};


const outcome = (run: () => unknown) => {
  try {
    run();
    return "ok";
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code ?? String(cause);
  }
};

it.layer(NodeServices.layer)("issue 64006 proof", (it) => {
  it.effect("does not grant a tracked junction whose target was moved", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tmp = yield* fs.realPath(yield* fs.makeTempDirectoryScoped({ prefix: "t3-64006-" }));
      const workspaceRoot = path.join(tmp, "primary");
      const target = path.join(tmp, "target");
      const junction = { name: "secondary", path: path.join(tmp, "secondary") };
      const healthy = { name: "healthy", path: path.join(tmp, "healthy") };
      for (const folder of [workspaceRoot, target, healthy.path]) yield* fs.makeDirectory(folder);
      NodeFS.symlinkSync(target, junction.path, "junction");
      const testPath = () =>
        process.platform === "win32"
          ? NodeChildProcess.execFileSync("powershell", [
              "-NoProfile",
              "-Command",
              `(Get-Item -Force '${junction.path}').LinkType; Test-Path -PathType Container '${junction.path}'`,
            ])
              .toString()
              .trim()
              .split(/\s+/)
          : [];
      yield* Effect.gen(function* () {
        const folders = yield* WorkspaceFolders.WorkspaceFolders;
        const read = (label: string) =>
          Effect.gen(function* () {
            const listed = yield* folders.list({ projectId });
            const thread = yield* folders.forThread({ projectId, worktreePath: null });
            const result = {
              powershell: testPath(),
              access: outcome(() => NodeFS.accessSync(junction.path)),
              stat: outcome(() => NodeFS.statSync(junction.path)),
              states: listed.folders.map((folder) => `${folder.name}: ${folder.state}`),
              granted: thread.extraRoots.map((root) => path.basename(root)),
            };
            console.log(`PROOF ${process.platform} ${label} ${JSON.stringify(result)}`);
            return result;
          });
        const before = yield* read("target present");
        assert.deepEqual(before.states, ["secondary: plain", "healthy: plain"]);
        assert.deepEqual(before.granted, ["secondary", "target", "healthy"]);
        NodeFS.renameSync(target, path.join(tmp, "moved"));
        const after = yield* read("target moved");
        assert.deepEqual(after.states, ["secondary: missing", "healthy: plain"]);
        assert.deepEqual(after.granted, ["healthy"]);
      }).pipe(Effect.provide(layerFor({ workspaceRoot, trackedFolders: [junction, healthy] })));
    }),
  );
});
