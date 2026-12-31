import { describe, expect, it } from "vitest";
import { scopedDockerAuditFields } from "./scoped_docker_audit.js";
import type { ScopedDockerOutcome } from "./tools.js";

describe("scoped Docker audit evidence", () => {
  it("omits evidence that was never collected", () => {
    expect(scopedDockerAuditFields(undefined)).toEqual({});
    expect(scopedDockerAuditFields({})).toEqual({});
    expect(scopedDockerAuditFields({
      scoped_docker: { backend: "scoped_docker", status: "unavailable", start_confirmed: false }
    })).toEqual({ scoped_docker: { backend: "scoped_docker", status: "unavailable", start_confirmed: false } });
  });

  it("copies only recognized metadata, never arbitrary command/host/image-tag text", () => {
    const evidence = {
      backend: "scoped_docker",
      status: "executed",
      image_id: "sha256:" + "a".repeat(64),
      source_read_only: true,
      network: "none",
      start_confirmed: true,
      cleanup_confirmed: true,
      command: "secret-command",
      daemon: "/private/host/socket",
      authorization: "secret-token",
    } as const;
    expect(scopedDockerAuditFields({ scoped_docker: evidence })).toEqual({
      scoped_docker: {
        backend: "scoped_docker", status: "executed", image_id: evidence.image_id,
        source_read_only: true, network: "none", start_confirmed: true, cleanup_confirmed: true,
      }
    });
    const unsafe = { ...evidence, status: "refused", image_id: "/private/image-tag", network: "secret" } as unknown as ScopedDockerOutcome;
    const projected = scopedDockerAuditFields({ scoped_docker: unsafe }).scoped_docker!;
    expect(projected).not.toHaveProperty("image_id");
    expect(projected).not.toHaveProperty("network");
    expect(projected).not.toHaveProperty("command");
    expect(scopedDockerAuditFields({ scoped_docker: { ...unsafe, status: "secret" } as unknown as ScopedDockerOutcome })).toEqual({});
  });

  it("does not turn a verified plan or unknown cleanup into a confirmed start", () => {
    const config = {
      backend: "scoped_docker", status: "start_unconfirmed", image_id: "sha256:" + "b".repeat(64),
      source_read_only: true, network: "none", cleanup_confirmed: true
    } as const;
    expect(scopedDockerAuditFields({ scoped_docker: config }).scoped_docker).toEqual(config);
    expect(scopedDockerAuditFields({ scoped_docker: config }).scoped_docker).not.toHaveProperty("start_confirmed");
    expect(scopedDockerAuditFields({ scoped_docker: { ...config, status: "executed" } }).scoped_docker?.status).toBe("start_unconfirmed");
    expect(scopedDockerAuditFields({ scoped_docker: { ...config, status: "executed", start_confirmed: true, cleanup_confirmed: false } }).scoped_docker?.status).toBe("cleanup_unconfirmed");
    const cleanupUnknown = { ...config, status: "cleanup_unconfirmed", start_confirmed: true, cleanup_confirmed: false } as const;
    expect(scopedDockerAuditFields({ scoped_docker: cleanupUnknown }).scoped_docker).toEqual(cleanupUnknown);
  });
});
