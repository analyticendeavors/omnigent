// The kind tag's colours, shared by the question card and the Your move inbox (omnigent-ae,
// 2026-12-10): votes blue, desktop runs violet, decide and task amber.

/** Border and text classes per waiting kind; kinds not listed take the amber tone. */
export const AE_KIND_TONE: Readonly<Record<string, string>> = {
  vote: "border-blue-500 text-blue-600 dark:border-[#60a5fa] dark:text-[#93c5fd]",
  run: "border-violet-500 text-violet-600 dark:border-[#a78bfa] dark:text-[#c4b5fd]",
  look: "border-blue-500 text-blue-600 dark:text-blue-400",
  merge: "border-emerald-600 text-emerald-700 dark:border-emerald-400 dark:text-emerald-400",
  stopped: "border-red-500 text-red-600 dark:border-red-400 dark:text-red-400",
  conflict: "border-red-500 text-red-600 dark:border-red-400 dark:text-red-400",
};

/** The tone of decide, task and any kind not listed. */
export const AE_KIND_TONE_AMBER =
  "border-amber-600 text-amber-700 dark:border-[#e8a23a] dark:text-[#e8a23a]";
