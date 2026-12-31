import { describe, it, expect } from "vitest";
import { redactToolOutputByDataClasses } from "./data_classes.js";

describe("data_classes T0 PII redaction", () => {
  it("stays completely inert when redact_before_model is false or absent", () => {
    const sample = '{"email":"alice@example.com","ssn":"123456-789A"}';
    expect(redactToolOutputByDataClasses(sample, undefined).text).toBe(sample);
    expect(redactToolOutputByDataClasses(sample, { redact_before_model: false }).redactions).toBe(0);
  });

  it("redacts JSON fields, kv lines, CSV columns, and custom regex patterns", () => {
    const input = [
      '{"email": "alice@example.com", "status": "ok"}',
      "phone=+358401234567",
      "id,name,iban,note",
      "1,Bob,FI2112345600000785,regular",
      "ref=TOK-998877",
    ].join("\n");

    const res = redactToolOutputByDataClasses(input, {
      redact_before_model: true,
      pii_columns: ["email", "phone", "iban"],
      pii_patterns: ["TOK-[0-9]{6}"],
    });
    expect(res.text).not.toContain("alice@example.com");
    expect(res.text).not.toContain("+358401234567");
    expect(res.text).not.toContain("FI2112345600000785");
    expect(res.text).not.toContain("TOK-998877");
    expect(res.text).toContain('"status": "ok"');
    expect(res.text).toContain("[REDACTED:pii:email]");
    expect(res.text).toContain("[REDACTED:pii:phone]");
    expect(res.text).toContain("[REDACTED:pii:iban]");
    expect(res.text).toContain("[REDACTED:pii:pattern_1]");
    expect(res.redactions).toBeGreaterThanOrEqual(4);
  });
});
