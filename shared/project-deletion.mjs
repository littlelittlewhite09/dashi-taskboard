import { ApiError } from "./api-fields.mjs";
import { DEFAULT_PROJECT_ID, JIRA_PROJECT_ID } from "./domain.mjs";
import { legacyLocalThreadIdFromRow, threadBindingFromRow } from "./task-records.mjs";

export function projectDeletionPreview(project, tasks, comments = [], aiThreads = []) {
  if (!project) throw new ApiError(404, "PROJECT_NOT_FOUND", "Project does not exist");
  if ([DEFAULT_PROJECT_ID, JIRA_PROJECT_ID].includes(project.id)) {
    throw new ApiError(403, "PROJECT_DELETE_FORBIDDEN", "System projects cannot be deleted");
  }
  const issues = new Map(tasks.map((task) => [task.id, task.identifier]));
  const threads = new Map();
  function add(threadId, kind, hostId, identifier) {
    if (!threadId) return;
    threadId = threadId.replace(/^(?:local|cloud):/i, "");
    const codexProjectKind = kind === "remote" ? "remote" : "local";
    const codexHostId = codexProjectKind === "remote" ? hostId : "local";
    const key = `${codexHostId}:${threadId}`;
    const thread = threads.get(key) ?? { threadId, codexProjectKind, codexHostId, issueIdentifiers: [] };
    if (identifier && !thread.issueIdentifiers.includes(identifier)) thread.issueIdentifiers.push(identifier);
    threads.set(key, thread);
  }
  for (const row of [...tasks, ...comments]) {
    const binding = threadBindingFromRow(row);
    add(binding?.threadId ?? legacyLocalThreadIdFromRow(row), binding?.codexProjectKind,
      binding?.codexHostId, row.identifier ?? issues.get(row.task_id));
  }
  for (const thread of aiThreads) {
    const identifier = issues.get(thread.origin.issueId)
      ?? [...issues.values()].find((value) => value === thread.origin.issueIdentifier);
    if (!identifier) continue;
    add(thread.codexThreadId, thread.origin.codexProjectKind, thread.origin.codexHostId,
      identifier);
  }
  return {
    projectId: project.id,
    projectName: project.name,
    issueCount: tasks.length,
    archivedIssueCount: tasks.filter((task) => task.archived_at != null).length,
    issues: tasks.map((task) => ({ id: task.id, identifier: task.identifier })),
    threads: [...threads.values()],
    version: JSON.stringify([project.id, project.name, tasks.map((task) => [task.id, task.version]),
      comments.map((comment) => [comment.id, comment.version]),
      aiThreads.map((thread) => [thread.id, thread.updatedAt, thread.codexThreadId])]),
  };
}

export function withLocalAiDeletionPreview(preview, aiThreads) {
  const local = aiThreads.filter((thread) => thread.origin.projectId === preview.projectId);
  const threads = new Map(preview.threads.map((thread) => [`${thread.codexHostId}:${thread.threadId}`,
    { ...thread, issueIdentifiers: [...thread.issueIdentifiers] }]));
  for (const thread of local) {
    const issue = preview.issues.find((issue) => issue.id === thread.origin.issueId || issue.identifier === thread.origin.issueIdentifier);
    if (!issue || !thread.codexThreadId) continue;
    const codexProjectKind = thread.origin.codexProjectKind === "remote" ? "remote" : "local";
    const codexHostId = codexProjectKind === "remote" ? thread.origin.codexHostId : "local";
    const key = `${codexHostId}:${thread.codexThreadId}`;
    const target = threads.get(key) ?? { threadId: thread.codexThreadId, codexProjectKind, codexHostId, issueIdentifiers: [] };
    if (!target.issueIdentifiers.includes(issue.identifier)) target.issueIdentifiers.push(issue.identifier);
    threads.set(key, target);
  }
  return { ...preview, threads: [...threads.values()], dataVersion: preview.version,
    version: JSON.stringify([preview.version, local.map((thread) => [thread.id, thread.updatedAt, thread.codexThreadId])]) };
}
