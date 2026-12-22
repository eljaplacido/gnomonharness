/**
 * gnomon-core: AWS SigV4 signer tests against the official AWS golden vector.
 */
import { describe, it, expect } from "vitest";
import { signAwsSigV4 } from "./sigv4.js";

describe("signAwsSigV4", () => {
  it("matches the official AWS Signature Version 4 get-vanilla-query-order-key-case vector", () => {
    const res = signAwsSigV4({
      method: "GET",
      url: "https://example.amazonaws.com/?Param2=value2&Param1=value1",
      headers: {},
      body: "",
      service: "service",
      region: "us-east-1",
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      now: new Date("2015-08-30T12:36:00Z"),
    });

    expect(res.amzDate).toBe("20150830T123600Z");
    expect(res.credentialScope).toBe("20150830/us-east-1/service/aws4_request");
    expect(res.signature).toBe("b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500");
    expect(res.headers["Authorization"]).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/service/aws4_request, " +
        "SignedHeaders=host;x-amz-date, Signature=b97d918cfa904a5beff61c982a1b6f458b799221646efd99d3219ec94cdf2500"
    );
  });

  it("includes X-Amz-Security-Token when sessionToken is provided and signs POST body", () => {
    const res = signAwsSigV4({
      method: "POST",
      url: "https://bedrock-runtime.us-east-1.amazonaws.com/model/test/invoke",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ input: "hello" }),
      service: "bedrock",
      region: "us-east-1",
      accessKeyId: "AKIDTEST",
      secretAccessKey: "SECRETTEST",
      sessionToken: "TOK123",
      now: new Date("2026-12-22T00:00:00Z"),
    });

    expect(res.headers["X-Amz-Security-Token"]).toBe("TOK123");
    expect(res.headers["Authorization"]).toContain("SignedHeaders=content-type;host;x-amz-date;x-amz-security-token");
    expect(res.headers["Authorization"]).toContain("20261222/us-east-1/bedrock/aws4_request");
  });
});
