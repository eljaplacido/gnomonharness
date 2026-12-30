/** Allowlisted serialization of scoped Docker attempt evidence. Do not copy
 * command, host path, daemon context or other arbitrary tool-result fields.
 * This is recorded evidence about the attempted backend, not an independent
 * proof that the kernel enforced the requested configuration.
 */
import type { ScopedDockerOutcome, ToolOutcome } from "./tools.js";

const statuses: ReadonlySet<ScopedDockerOutcome["status"]> = new Set([
  "refused", "unavailable", "executed", "start_unconfirmed", "cleanup_unconfirmed",
]);

export function scopedDockerAuditFields(
  outcome: Pick<ToolOutcome, "scoped_docker"> | undefined
): { scoped_docker?: ScopedDockerOutcome } {
  const d = outcome?.scoped_docker;
  if (!d || d.backend !== "scoped_docker" || !statuses.has(d.status)) return {};
  // A contradictory/missing confirmation cannot turn a verified plan into
  // a claim of execution or an incomplete cleanup into a clean teardown.
  const status = d.cleanup_confirmed === false ? "cleanup_unconfirmed" :
    d.status === "executed" && d.start_confirmed !== true ? "start_unconfirmed" : d.status;
  return {
    scoped_docker: {
      backend: "scoped_docker",
      status,
      ...(typeof d.image_id === "string" && /^sha256:[a-f0-9]{64}$/.test(d.image_id) ? { image_id: d.image_id } : {}),
      ...(d.source_read_only === true ? { source_read_only: true as const } : {}),
      ...(d.network === "none" ? { network: "none" as const } : {}),
      ...(typeof d.start_confirmed === "boolean" ? { start_confirmed: d.start_confirmed } : {}),
      ...(typeof d.cleanup_confirmed === "boolean" ? { cleanup_confirmed: d.cleanup_confirmed } : {}),
    },
  };
}
