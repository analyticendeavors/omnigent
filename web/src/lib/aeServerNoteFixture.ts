// Test data for the server note card, in the shape `ae_omni_policies.master_alerts` writes.

export const NOTE_LEAD = "a".repeat(32);
export const NOTE_ORPHAN = "b".repeat(32);

export const stoppedRow = (over: Record<string, unknown> = {}) => ({
  id: NOTE_LEAD,
  title: "Build",
  chip: "lost its runner",
  lead: "stopped",
  helpers: 0,
  stopped: 2,
  helper: { title: "Tests", chip: "hit a rate limit", at: "Nov 29 23:55" },
  at: "08:41",
  orphan: null,
  ...over,
});

export const helperOnlyRow = (over: Record<string, unknown> = {}) =>
  stoppedRow({ chip: "a helper stopped", lead: "idle", stopped: 1, at: null, ...over });

export const deployRow = (over: Record<string, unknown> = {}) => ({
  id: NOTE_LEAD,
  title: "Build",
  chip: "working",
  lead: "working",
  helpers: 2,
  stopped: 0,
  helper: null,
  at: null,
  orphan: null,
  ...over,
});

export const noteCard = (over: Record<string, unknown> = {}) => ({
  v: 1,
  kind: "note",
  topic: "stopped",
  at: "09:00",
  night: false,
  restart_at: null,
  rows: [stoppedRow()],
  more: 0,
  ...over,
});

export const deployCard = (over: Record<string, unknown> = {}) =>
  noteCard({ topic: "deploy", restart_at: "09:10", rows: [deployRow()], ...over });
