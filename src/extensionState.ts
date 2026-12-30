// SPDX-License-Identifier: AGPL-3.0-or-later AND MIT

import * as fs from "node:fs";

import type { ExtensionContext, Memento } from "vscode";

import { getPathFromUri } from "./backend/utils/path";
import type { Avatar, AvatarCache, GitRepoSet } from "./types";

const AVATAR_STORAGE_FOLDER = "/avatars";
const AVATAR_CACHE = "avatarCache";
const LAST_ACTIVE_REPO = "lastActiveRepo";
const REPO_STATES = "repoStates";
const REPO_LAST_OPENED = "repoLastOpened";
const SUBVERSION_NOTICE_REPOS = "subversionNoticeRepos";

export class ExtensionState {
  private readonly globalState: Memento;
  private readonly workspaceState: Memento;
  private readonly globalStoragePath: string;
  private avatarStorageAvailable: boolean = false;

  constructor(context: ExtensionContext) {
    this.globalState = context.globalState;
    this.workspaceState = context.workspaceState;

    this.globalStoragePath = getPathFromUri(context.globalStorageUri);
    fs.stat(this.globalStoragePath + AVATAR_STORAGE_FOLDER, (err) => {
      if (!err) {
        this.avatarStorageAvailable = true;
      } else {
        fs.mkdir(this.globalStoragePath, () => {
          fs.mkdir(this.globalStoragePath + AVATAR_STORAGE_FOLDER, (mkdirErr) => {
            if (!mkdirErr) this.avatarStorageAvailable = true;
          });
        });
      }
    });
  }

  /* Discovered Repos */
  public getRepos() {
    return this.workspaceState.get<GitRepoSet>(REPO_STATES, {});
  }
  public saveRepos(gitRepoSet: GitRepoSet) {
    this.workspaceState.update(REPO_STATES, gitRepoSet);
  }

  /* When each repository was last shown in the graph */
  public getRepoLastOpened() {
    return this.workspaceState.get<Record<string, number>>(REPO_LAST_OPENED, {});
  }
  public saveRepoLastOpened(lastOpened: Record<string, number>) {
    this.workspaceState.update(REPO_LAST_OPENED, lastOpened);
  }

  /* Repositories already offered "Show other refs" for tracking Subversion */
  public wasSubversionNoticeShown(repo: string) {
    return this.workspaceState.get<string[]>(SUBVERSION_NOTICE_REPOS, []).includes(repo);
  }
  public markSubversionNoticeShown(repo: string) {
    const shown = this.workspaceState.get<string[]>(SUBVERSION_NOTICE_REPOS, []);
    this.workspaceState.update(SUBVERSION_NOTICE_REPOS, [...new Set([...shown, repo])]);
  }

  /* Last Active Repo */
  public getLastActiveRepo() {
    return this.workspaceState.get<string | null>(LAST_ACTIVE_REPO, null);
  }
  public setLastActiveRepo(repo: string | null) {
    this.workspaceState.update(LAST_ACTIVE_REPO, repo);
  }

  /* Avatars */
  public isAvatarStorageAvailable() {
    return this.avatarStorageAvailable;
  }
  public getAvatarStoragePath() {
    return this.globalStoragePath + AVATAR_STORAGE_FOLDER;
  }
  public getAvatarCache() {
    return this.globalState.get<AvatarCache>(AVATAR_CACHE, {});
  }
  public saveAvatar(email: string, avatar: Avatar) {
    const avatars = this.getAvatarCache();
    avatars[email] = avatar;
    this.globalState.update(AVATAR_CACHE, avatars);
  }
  public removeAvatarFromCache(email: string) {
    const avatars = this.getAvatarCache();
    delete avatars[email];
    this.globalState.update(AVATAR_CACHE, avatars);
  }
  public clearAvatarCache() {
    this.globalState.update(AVATAR_CACHE, {});
    fs.readdir(this.globalStoragePath + AVATAR_STORAGE_FOLDER, (err, files) => {
      if (err) return;
      for (const file of files) {
        fs.unlink(`${this.globalStoragePath + AVATAR_STORAGE_FOLDER}/${file}`, () => {});
      }
    });
  }
}
