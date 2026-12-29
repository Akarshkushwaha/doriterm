import { readFileSync } from "node:fs";

type Run = {
  id: number;
  run_attempt: number;
  event: string;
  head_sha: string;
  head_branch: string;
  conclusion: string | null;
};

export function currentFailure(run: Run, latest: Run | undefined, tip: string) {
  return (
    run.event === "push" &&
    run.head_branch === "dev" &&
    run.head_sha === tip &&
    run.conclusion === "failure" &&
    latest?.id === run.id &&
    latest.run_attempt === run.run_attempt &&
    latest.conclusion === "failure"
  );
}

type Commit = {
  sha: string;
  parents: { sha: string }[];
  commit: { message: string; tree: { sha: string } };
};

export function culprit(commit: Commit, parentCI?: Run) {
  return (
    commit.parents.length === 2 &&
    /^Merge pull request #\d+ from /.test(commit.commit.message) &&
    !/\/auto-revert\//.test(commit.commit.message.split("\n")[0] ?? "") &&
    parentCI?.head_sha === commit.parents[0]?.sha &&
    parentCI?.conclusion === "success"
  );
}

type Request = <T>(path: string, body?: object, method?: string) => Promise<T>;
type Pull = {
  number: number;
  state: string;
  draft: boolean;
  user: { login: string };
  head: { sha: string };
  labels: { name: string }[];
};

export async function reconcile(run: Run, repo: string, api: Request) {
  const opening = run.event === "push";
  const match = /^auto-revert\/([a-f0-9]{40})-(\d+)-(\d+)$/.exec(run.head_branch);
  if (!opening && (!match || run.event !== "workflow_dispatch" || run.conclusion !== "success")) return;
  const sha = match?.[1] ?? run.head_sha;
  const red = opening ? run : await api<Run>(`actions/runs/${match?.[2]}`);
  if (match && String(red.run_attempt) !== match[3]) return;
  const latest = async (head: string) =>
    (
      await api<{ workflow_runs: Run[] }>(
        `actions/workflows/ci.yml/runs?event=push&branch=dev&head_sha=${head}&per_page=1`,
      )
    ).workflow_runs[0];
  const current = async () => currentFailure(red, await latest(sha), (await api<Commit>("commits/dev")).sha);
  if (!(await current())) return;

  const merge = await api<Commit>(`commits/${sha}`);
  const parent = merge.parents[0]?.sha;
  if (!parent || !culprit(merge, await latest(parent))) {
    throw new Error("Cannot attribute this failure to a single merge after green dev CI. Inspect the run manually.");
  }
  const tree = (await api<Commit>(`commits/${parent}`)).commit.tree.sha;
  const branch = `auto-revert/${sha}-${red.id}-${red.run_attempt}`;
  const pulls = await api<Pull[]>(`pulls?state=all&base=dev&head=${repo.split("/")[0]}:${branch}`);
  const title = `Revert dev merge ${sha.slice(0, 12)}`;
  const trailer = "Co-authored-by: YeonGyu-Kim <code.yeon.gyu@gmail.com>";
  const dispatch = (ref: string) => api("actions/workflows/ci.yml/dispatches", { ref });
  if (opening) {
    if (pulls.length) return;
    // At the exact merge tip, reverting against parent one restores its tree.
    const commit = await api<{ sha: string }>("git/commits", {
      tree,
      parents: [sha],
      message: `${title}\n\n${trailer}`,
    });
    if (!(await current())) return;
    await api("git/refs", { ref: `refs/heads/${branch}`, sha: commit.sha });
    if (!(await current())) return;
    await api("pulls", {
      base: "dev",
      head: branch,
      title,
      body: `Restore the first parent after [dev CI failed](https://github.com/${repo}/actions/runs/${red.id}).`,
    });
    // Token-created events may not start CI. Explicit dispatch runs the full suite.
    await dispatch(branch);
    return;
  }

  const pull = pulls[0];
  if (
    !pull ||
    pull.state !== "open" ||
    pull.draft ||
    pull.user.login !== "github-actions[bot]" ||
    pull.head.sha !== run.head_sha ||
    pull.labels.some((label) => label.name === "hold")
  )
    return;
  const candidate = await api<Commit>(`commits/${run.head_sha}`);
  if (candidate.parents.length !== 1 || candidate.parents[0]?.sha !== sha || candidate.commit.tree.sha !== tree) return;
  const live = await api<Run>(`actions/runs/${run.id}`);
  if (live.run_attempt !== run.run_attempt || live.conclusion !== "success" || !(await current())) return;
  const result = await api<{ merged: boolean }>(
    `pulls/${pull.number}/merge`,
    {
      sha: run.head_sha,
      merge_method: "merge",
      commit_message: `${title}\n\n${trailer}`,
    },
    "PUT",
  );
  if (!result.merged) throw new Error("Revert did not merge");
  await dispatch("dev");
}

if (import.meta.main) {
  const repo = process.env["GITHUB_REPOSITORY"];
  const event = process.env["GITHUB_EVENT_PATH"];
  if (!repo || !event) throw new Error("Missing GitHub event");
  const { workflow_run } = JSON.parse(readFileSync(event, "utf8"));
  await reconcile(workflow_run, repo, async (path, body, method) => {
    const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      method: method ?? (body ? "POST" : "GET"),
      headers: { Authorization: `Bearer ${process.env["GITHUB_TOKEN"]}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error(`${path}: ${response.status} ${await response.text()}`);
    return response.status === 204 ? undefined : response.json();
  });
}
