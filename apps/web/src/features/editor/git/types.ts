import type { endpoints, Preferences, ResponseOf } from "@quire/contracts";
import type { GitPanelProps as SharedGitPanelProps } from "../shared";

export type GitPanelProps = SharedGitPanelProps & {
  readonly preferences?: Pick<Preferences, "compileBeforeCommit">;
  readonly onStatus?: (status: GitStatus) => void;
};

export type GitStatus = ResponseOf<typeof endpoints.gitStatus>;
export type GitBranch = ResponseOf<typeof endpoints.gitBranches>[number];
export type GitLog = ResponseOf<typeof endpoints.gitLog>["items"];
export type GitConflict = Extract<ResponseOf<typeof endpoints.gitMerge>, { readonly kind: "conflict" }>["conflict"];
export type GitResolution =
  | { readonly path: string; readonly choice: "ours" | "theirs" | "delete" }
  | { readonly path: string; readonly choice: "text"; readonly text: string };
export type GitRemoteBinding = NonNullable<ResponseOf<typeof endpoints.remoteBindingGet>["binding"]>;
export type GitConnection = NonNullable<GitRemoteBinding["connection"]>;
export type GitRemoteAction = "pull" | "fetch" | "push";
/** What the Remote section can offer for the project's single saved binding. */
export type GitRemote =
  | { readonly kind: "unavailable"; readonly reason: string }
  | { readonly kind: "unlinked" }
  | { readonly kind: "foreign"; readonly binding: GitRemoteBinding }
  | { readonly kind: "disconnected"; readonly binding: GitRemoteBinding; readonly connection: GitConnection }
  | {
    readonly kind: "ready";
    readonly binding: GitRemoteBinding;
    readonly connection: GitConnection;
    readonly grantVersion: number;
    readonly cursors: Readonly<Partial<Record<GitRemoteAction, string | null>>>;
  };

export function remoteActions(provider: GitRemoteBinding["provider"]): readonly ["pull" | "fetch", "push"] {
  return [provider === "git" ? "fetch" : "pull", "push"];
}
export type DiffLayout = "unified" | "split" | "rendered";
export type CompareTarget = "working" | "staged";

export function shortOid(value: string): string {
  return value.replace(/^sha(?:1|256):/, "").slice(0, 9);
}

export function cloneUrl(projectId: string): string {
  return new URL(`/git/${encodeURIComponent(projectId)}.git`, location.origin).toString();
}
