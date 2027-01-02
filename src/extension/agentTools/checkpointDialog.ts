// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The dialogs that save, restore and delete checkpoints, for a person who
 * starts them and for an agent that asks. Every write is behind a button of a
 * modal dialog. A request from the channel gets no further than a notification
 * that takes no focus, and answers before anybody has looked at it.
 */

import type {
  CheckpointRequest,
  OutcomeAnswer,
  OutcomeRequest,
  Refusal,
  Refused,
  ShownAnswer
} from "@/agent/channel/protocol";
import { GIT_TIMEOUT_MS, resolveGitBinary } from "@/agent/git";
import { allowsCheckpoints, checkpointExpiry } from "@/agent/policy";
import { isTrusted } from "@/agent/trust";
import {
  deleteCheckpoint,
  expireCheckpoints,
  previewRestore,
  previewSave,
  restoreCheckpoint,
  saveCheckpoint,
  unfinishedRestores
} from "@/backend/actions/checkpoint";
import { RestoreIncomplete } from "@/backend/checkpoint/apply";
import { CheckpointRefused, isLabel } from "@/backend/checkpoint/format";
import { type CheckpointContext, createCheckpointGit } from "@/backend/checkpoint/git";
import { newCheckpointId, worktreeOf } from "@/backend/checkpoint/store";
import { recordOf } from "@/backend/checkpoint/unfinished";
import { type CheckpointList, loadCheckpoints } from "@/backend/queries/checkpoints";
import type { GitCommandRecorder } from "@/backend/utils/gitRunner";
import * as l10n from "@/l10n";

import type { CheckpointDesk } from "./channelServer";
import {
  type AskedBy,
  type ClickRefusal,
  countsText,
  errorText,
  labelText,
  plain,
  refusalText,
  restoreDetail,
  saveDetail,
  timeText
} from "./checkpointText";
import { MAX_SHOWN, PAUSE_MS, SHOWN_MS } from "./proposals";
import { foldersOf, type WorktreeFolders } from "./worktreeFolders";

/** A request that nobody has looked at is taken back after this long. */
export const WAIT_MS = 10 * 60_000;
/** For the person, who sees that something is going on and can wait. */
const PERSON_TIMEOUT_MS = 5 * 60_000;
/** Settled requests whose outcome can still be asked for. */
const MAX_OUTCOMES = 20;

export type PickItem<T> = { label: string; description?: string; detail?: string; value: T };

export type CheckpointUi = {
  /** A message that takes no focus. True when the person wants to see more. */
  notify: (message: string, button: string) => Promise<boolean>;
  /** A dialog that blocks the window. True only for its button. */
  confirm: (message: string, detail: string, button: string) => Promise<boolean>;
  pick: <T>(items: PickItem<T>[], placeholder: string) => Promise<T | undefined>;
  /** An empty text for none, and nothing when the person gave up. */
  askLabel: (isValid: (label: string) => boolean) => Promise<string | undefined>;
  busy: <T>(message: string, work: () => Promise<T>) => Promise<T>;
  tell: (message: string) => void;
  warn: (message: string) => void;
};

export type CheckpointDeps = {
  enabled: () => boolean;
  workspaceTrusted: () => boolean;
  /** Folders of the repositories this window knows, the one in the graph first. */
  repositories: () => string[];
  gitPath: () => string;
  /** Files below any of the folders whose changes are only in an editor. */
  unsavedFiles: (folders: string[]) => string[];
  ui: CheckpointUi;
  record?: GitCommandRecorder;
  log: (line: string) => void;
  waitMs?: number;
};

type Place = { repo: string; folders: WorktreeFolders };

/** What happens after the button, and what may still speak against it. */
type Job = {
  place: Place;
  /** The ID of the checkpoint that is made. */
  id: string;
  asked: AskedBy;
  origin: "person" | "agent";
  /** Asked once more after the click. */
  refusal: () => ClickRefusal | null;
  /** From here on it can't be taken back. */
  begin: () => void;
  timeoutMs: number;
};

/** With the checkpoints that lead back from a restore that did not end. */
type PersonList = CheckpointList & { waysBack: string[] };

type Outcome = Pick<OutcomeAnswer, "state" | "reason">;
const CLOSED: Outcome = { state: "closed", reason: null };

type Turn = {
  readonly id: string;
  readonly commonDir: string;
  phase: "checking" | "waiting" | "working";
};

/** The click came, and something speaks against it now. */
class ClickRefused extends Error {
  readonly reason: ClickRefusal;
  readonly files: readonly string[];

  constructor(reason: ClickRefusal, files: readonly string[] = []) {
    super(`checkpoint refused: ${reason}`);
    this.name = "ClickRefused";
    this.reason = reason;
    this.files = files;
  }
}

export function createCheckpoints(deps: CheckpointDeps) {
  const { ui } = deps;
  let turn: Turn | null = null;
  let shownAt: number[] = [];
  let pausedUntil = 0;
  const outcomes = new Map<string, Outcome & { commonDir: string }>();

  const refuse = (refused: Refusal): Refused => ({ refused });
  const canBeOn = () => deps.enabled() && deps.workspaceTrusted();

  const contextOf = (folders: WorktreeFolders, timeoutMs: number): CheckpointContext => ({
    folders,
    binary: resolveGitBinary(deps.gitPath()),
    record: deps.record,
    timeoutMs
  });

  // ---- What both have in common ---------------------------------------------

  /** Whether the folder is still the worktree that the dialog was about. */
  async function isSamePlace({ repo, folders }: Place): Promise<boolean> {
    if (!deps.repositories().includes(repo)) return false;
    const now = await foldersOf(repo);
    return (
      now?.root === folders.root &&
      now.gitDir === folders.gitDir &&
      now.commonDir === folders.commonDir
    );
  }

  // An editor can have the file open under the name of a link to the folder.
  const unsavedIn = ({ repo, folders }: Place) => deps.unsavedFiles([folders.root, repo]);

  /** After the button: everything that could have changed while the dialog was open. */
  async function checkAgain(job: Job, writesFiles: boolean): Promise<void> {
    const same = await isSamePlace(job.place);
    const reason = same ? job.refusal() : "worktree";
    if (reason !== null) throw new ClickRefused(reason);
    const unsaved = writesFiles ? unsavedIn(job.place) : [];
    if (unsaved.length > 0) throw new ClickRefused("unsaved", unsaved);
    job.begin();
  }

  /**
   * Runs a job, which gives what to say when it is done, or null when the
   * person closed the dialog. Shows how it ended, and never throws. What is
   * done stays done: nothing after the work can turn it into a failure.
   */
  async function settle(work: () => Promise<string | null>): Promise<Outcome> {
    let done: string | null;
    try {
      done = await work();
    } catch (error: unknown) {
      if (error instanceof ClickRefused) {
        ui.warn(refusalText(error.reason, error.files));
        return { state: "refused", reason: error.reason };
      }
      deps.log(`[agentTools] checkpoint: ${String(error)}`);
      ui.warn(errorText(error));
      if (error instanceof CheckpointRefused) return { state: "refused", reason: error.reason };
      const incomplete = error instanceof RestoreIncomplete;
      return { state: "failed", reason: incomplete ? "incomplete" : null };
    }
    if (done === null) return CLOSED;
    try {
      ui.tell(done);
    } catch (error: unknown) {
      deps.log(`[agentTools] a message could not be shown: ${String(error)}`);
    }
    return { state: "completed", reason: null };
  }

  /**
   * Deletes what is older than the policy lets it be, after a save or a restore
   * that is done. `told` is the time that the dialog spoke of: no shorter one
   * counts. Changes no outcome.
   */
  async function expire(
    { folders }: Place,
    told: number | null,
    spared: readonly string[]
  ): Promise<void> {
    try {
      const now = checkpointExpiry(folders);
      if (told === null || now === null) return;
      const days = Math.max(told, now);
      const context = contextOf(folders, PERSON_TIMEOUT_MS);
      const { deleted, failed, isHeld } = await expireCheckpoints(context, { days, spared });
      for (const id of deleted) deps.log(`[agentTools] checkpoint ${id}: older than ${days} days`);
      if (failed.length > 0) {
        deps.log(`[agentTools] expired checkpoints could not be deleted: ${failed.join(", ")}`);
      }
      if (isHeld) {
        deps.log(
          `[agentTools] no checkpoint expires while Git is at work or a restore has not ended. Restoring or deleting each checkpoint in this file ends that, or deleting the file when it is damaged: ${recordOf(folders.gitDir)}`
        );
      }
    } catch (error: unknown) {
      deps.log(`[agentTools] expired checkpoints could not be looked for: ${String(error)}`);
    }
  }

  const nameOf = ({ folders }: Place) => plain(folders.root.split("/").at(-1) ?? folders.root);

  const save = (job: Job, label: string | null): Promise<Outcome> =>
    settle(async () => {
      const { place, id, origin, asked } = job;
      const context = contextOf(place.folders, job.timeoutMs);
      const preview = await ui.busy(l10n.t("agentTools.checkpoint.reading"), () =>
        previewSave(context)
      );
      const expiry = checkpointExpiry(place.folders);
      const confirmed = await ui.confirm(
        l10n.t("agentTools.checkpoint.saveTitle", nameOf(place)),
        saveDetail(preview, { unsaved: unsavedIn(place).length, expiry }, asked),
        l10n.t("agentTools.checkpoint.saveButton")
      );
      if (!confirmed) return null;
      await checkAgain(job, false);
      await ui.busy(l10n.t("agentTools.checkpoint.saving"), async () => {
        await saveCheckpoint(context, { id, origin, label });
        await expire(place, expiry, [id]);
      });
      return l10n.t("agentTools.checkpoint.saved");
    });

  const restore = (job: Job, id: string): Promise<Outcome> =>
    settle(async () => {
      const { place, asked } = job;
      const context = contextOf(place.folders, job.timeoutMs);
      const preview = await ui.busy(l10n.t("agentTools.checkpoint.reading"), () =>
        previewRestore(context, id)
      );
      const expiry = checkpointExpiry(place.folders);
      const confirmed = await ui.confirm(
        l10n.t("agentTools.checkpoint.restoreTitle", nameOf(place), timeText(preview.info)),
        restoreDetail(preview, expiry, asked),
        l10n.t("agentTools.checkpoint.restoreButton")
      );
      if (!confirmed) return null;
      await checkAgain(job, true);
      await ui.busy(l10n.t("agentTools.checkpoint.restoring"), async () => {
        const request = { id, shown: preview.shown, safetyId: job.id };
        await restoreCheckpoint(context, request);
        await expire(place, expiry, [id, job.id]);
      });
      return l10n.t("agentTools.checkpoint.restored");
    });

  // ---- For the person -------------------------------------------------------

  async function pickPlace(): Promise<Place | null> {
    if (!deps.workspaceTrusted()) {
      ui.warn(l10n.t("agentTools.checkpoint.untrusted"));
      return null;
    }
    const known = deps.repositories();
    if (known.length === 0) {
      ui.warn(l10n.t("agentTools.checkpoint.noRepository"));
      return null;
    }
    const items = known.map((folder) => ({
      label: plain(folder.split("/").at(-1) ?? folder),
      description: folder,
      value: folder
    }));
    const repo =
      items.length === 1
        ? known[0]
        : await ui.pick(items, l10n.t("agentTools.checkpoint.pickRepository"));
    if (repo === undefined) return null;
    const folders = await foldersOf(repo);
    if (folders !== null) return { repo, folders };
    ui.warn(refusalText("worktree"));
    return null;
  }

  const personJob = (place: Place): Job => ({
    place,
    id: newCheckpointId(),
    asked: null,
    origin: "person",
    refusal: () => (deps.workspaceTrusted() ? null : "trust"),
    begin: () => undefined,
    timeoutMs: PERSON_TIMEOUT_MS
  });

  /** The list, or nothing when it could not be read, which the person is told. */
  async function readList({ folders }: Place): Promise<PersonList | null> {
    try {
      const context = contextOf(folders, PERSON_TIMEOUT_MS);
      const list = await loadCheckpoints(createCheckpointGit(context));
      return { ...list, waysBack: (await unfinishedRestores(context)) ?? [] };
    } catch (error: unknown) {
      deps.log(`[agentTools] checkpoints could not be read: ${String(error)}`);
      ui.warn(errorText(error));
      return null;
    }
  }

  function itemsOf(list: PersonList, { folders }: Place, everyWorktree: boolean) {
    const here = worktreeOf(folders);
    return list.checkpoints.flatMap(({ info, tree }) => {
      const isHere = info.worktree === here.worktree && info.folder === here.folder;
      if (!isHere && !everyWorktree) return [];
      const branch = plain(info.branch?.replace("refs/heads/", "") ?? info.head?.slice(0, 8) ?? "");
      const notes = [
        ...(isHere ? [] : [l10n.t("agentTools.checkpoint.elsewhere")]),
        ...(list.waysBack.includes(info.id) ? [l10n.t("agentTools.checkpoint.wayBack")] : [])
      ];
      return [
        {
          label: timeText(info),
          description: labelText(info),
          detail: [countsText(info), branch, info.id, ...notes].join(" · "),
          value: { id: info.id, tree, title: `${timeText(info)}, ${labelText(info)}` }
        }
      ];
    });
  }

  async function saveForPerson(): Promise<void> {
    const place = await pickPlace();
    if (place === null) return;
    const text = await ui.askLabel((label) => label.trim() === "" || isLabel(label.trim()));
    if (text === undefined) return;
    await save(personJob(place), text.trim() || null);
  }

  async function restoreForPerson(): Promise<void> {
    const place = await pickPlace();
    const list = place === null ? null : await readList(place);
    if (place === null || list === null) return;
    const items = itemsOf(list, place, false);
    if (items.length === 0) return ui.tell(l10n.t("agentTools.checkpoint.none"));
    const picked = await ui.pick(items, l10n.t("agentTools.checkpoint.pickRestore"));
    if (picked !== undefined) await restore(personJob(place), picked.id);
  }

  async function deleteForPerson(): Promise<void> {
    const place = await pickPlace();
    const list = place === null ? null : await readList(place);
    if (place === null || list === null) return;
    const damaged = list.damaged.map(({ id, target }) => ({
      label: id,
      description: l10n.t("agentTools.checkpoint.damagedItem"),
      value: { id, tree: target, title: id }
    }));
    const items = [...itemsOf(list, place, true), ...damaged];
    if (items.length === 0) return ui.tell(l10n.t("agentTools.checkpoint.none"));
    const picked = await ui.pick(items, l10n.t("agentTools.checkpoint.pickDelete"));
    if (picked === undefined) return;
    await settle(async () => {
      const confirmed = await ui.confirm(
        l10n.t("agentTools.checkpoint.deleteTitle"),
        `${picked.title}\n${l10n.t("agentTools.checkpoint.deleteDetail")}`,
        l10n.t("agentTools.checkpoint.deleteButton")
      );
      if (!confirmed) return null;
      await checkAgain(personJob(place), false);
      const context = contextOf(place.folders, PERSON_TIMEOUT_MS);
      await deleteCheckpoint(context, picked.id, picked.tree);
      return l10n.t("agentTools.checkpoint.deleted");
    });
  }

  // ---- For an agent ---------------------------------------------------------

  /** Whether an agent may ask for something in this repository. */
  const permitted = (commonDir: string) => canBeOn() && isTrusted(commonDir);

  function mayShow(): boolean {
    const now = Date.now();
    shownAt = shownAt.filter((time) => now - time < SHOWN_MS);
    return now >= pausedUntil && shownAt.length < MAX_SHOWN;
  }

  function note({ id, commonDir }: Turn, outcome: Outcome): void {
    outcomes.set(id, { ...outcome, commonDir });
    const [oldest] = outcomes.keys();
    if (outcomes.size > MAX_OUTCOMES) outcomes.delete(oldest);
    deps.log(`[agentTools] checkpoint ${id}: ${outcome.state} ${outcome.reason ?? ""}`.trim());
  }

  /** Ends a turn that still is one. What was taken back has its outcome already. */
  function end(mine: Turn, outcome: Outcome): void {
    if (turn !== mine) return;
    note(mine, outcome);
    turn = null;
    if (outcome.state === "closed" || outcome.state === "withdrawn") {
      pausedUntil = Date.now() + PAUSE_MS;
    }
  }

  function agentJob(mine: Turn, place: Place, label: string | null): Job {
    return {
      place,
      id: mine.id,
      asked: { label },
      origin: "agent",
      refusal() {
        if (turn !== mine) return "gone";
        if (!permitted(mine.commonDir)) return "trust";
        return allowsCheckpoints(place.folders) ? null : "policy";
      },
      begin() {
        mine.phase = "working";
        note(mine, { state: "started", reason: null });
      },
      timeoutMs: PERSON_TIMEOUT_MS
    };
  }

  /** The notification, then the dialog. Nobody waits for it. */
  async function review(mine: Turn, place: Place, request: CheckpointRequest): Promise<void> {
    const timer = setTimeout(() => {
      if (mine.phase === "waiting") end(mine, { state: "closed", reason: "expired" });
    }, deps.waitMs ?? WAIT_MS);
    const isSave = request.request === "save-checkpoint";
    try {
      const wanted = await ui.notify(
        isSave
          ? l10n.t("agentTools.checkpoint.saveAsk", nameOf(place))
          : l10n.t("agentTools.checkpoint.restoreAsk", nameOf(place)),
        l10n.t("agentTools.checkpoint.review")
      );
      if (!wanted) return end(mine, CLOSED);
      if (turn !== mine) return ui.warn(refusalText("gone"));
      const outcome = isSave
        ? await save(agentJob(mine, place, request.label), request.label)
        : await restore(agentJob(mine, place, null), request.id);
      end(mine, outcome);
    } catch (error: unknown) {
      deps.log(`[agentTools] a checkpoint could not be shown: ${String(error)}`);
      end(mine, { state: "failed", reason: null });
    } finally {
      clearTimeout(timer);
    }
  }

  async function take(
    mine: Turn,
    request: CheckpointRequest,
    hungUp: () => boolean
  ): Promise<ShownAnswer | Refused> {
    const known = deps.repositories();
    const found = await Promise.all(known.map(foldersOf));
    const at = found.findIndex(
      (one) => one?.root === request.worktree && one.commonDir === request.commonDir
    );
    const folders = found[at];
    if (!folders) return refuse("worktree");
    if (!allowsCheckpoints(folders)) return refuse("policy");
    const place: Place = { repo: known[at], folders };
    const context = contextOf(folders, GIT_TIMEOUT_MS);
    const isSave = request.request === "save-checkpoint";
    const present = isSave
      ? await previewSave(context)
      : (await previewRestore(context, request.id)).present;
    if (!isSave && unsavedIn(place).length > 0) return refuse("unsaved");
    // The setting may have been turned off meanwhile.
    if (turn !== mine || !permitted(mine.commonDir)) return refuse("trust");
    // Nobody would learn that it is on the screen.
    if (hungUp()) return refuse("display");
    mine.phase = "waiting";
    shownAt.push(Date.now());
    note(mine, { state: "shown", reason: null });
    void review(mine, place, request);
    const { staged, unstaged, untracked } = present;
    return { id: mine.id, uncommittedChanges: staged + unstaged + untracked > 0 };
  }

  async function propose(
    request: CheckpointRequest,
    hungUp: () => boolean
  ): Promise<ShownAnswer | Refused> {
    if (turn !== null) return refuse("busy");
    if (!permitted(request.commonDir)) return refuse("trust");
    if (!mayShow()) return refuse("pause");
    const { commonDir } = request;
    const mine: Turn = { id: newCheckpointId(), commonDir, phase: "checking" };
    // Taken before the first wait, so that a second one can't slip in.
    turn = mine;
    try {
      return await take(mine, request, hungUp);
    } catch (error: unknown) {
      if (error instanceof CheckpointRefused) return refuse(error.reason);
      deps.log(`[agentTools] a checkpoint could not be checked: ${String(error)}`);
      return refuse("failed");
    } finally {
      if (turn === mine && mine.phase === "checking") turn = null;
    }
  }

  return {
    propose,

    outcome({ commonDir, id }: OutcomeRequest): OutcomeAnswer | Refused {
      const found = outcomes.get(id);
      if (found?.commonDir !== commonDir) return refuse("unknown");
      return { state: found.state, reason: found.reason, edited: false, commit: null };
    },

    /** Takes a waiting request back when the setting or the workspace's trust says so. */
    sync(): void {
      if (canBeOn() || turn === null || turn.phase === "working") return;
      if (turn.phase === "waiting") end(turn, { state: "withdrawn", reason: null });
      turn = null;
    },

    save: saveForPerson,
    restore: restoreForPerson,
    remove: deleteForPerson
  } satisfies CheckpointDesk & Record<string, unknown>;
}

export type Checkpoints = ReturnType<typeof createCheckpoints>;
