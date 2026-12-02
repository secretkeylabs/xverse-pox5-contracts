import { describe, expect, it } from "vitest";
import {
  DEFAULT_SIGNER_MANAGERS,
  LANES,
  MAINNET_DEPLOYER_ADDRESS,
  assertAuthoringClarityVersion,
  assertMainnetDeployerAddress,
  captureBroadcastHttpResponse,
  parseFeeUstx,
  resolveOperators,
  runSequentialResume,
  transactionStatusDisposition,
} from "../scripts/deploy";

const operator = "SP8HK160YD5GHXP69VGA0TC7AQJ1X4CDW3XVERSE";

describe("deployment script inputs", () => {
  it("pins deployment to the canonical Xverse PoX-5 address", () => {
    expect(() =>
      assertMainnetDeployerAddress(MAINNET_DEPLOYER_ADDRESS),
    ).not.toThrow();
    expect(() =>
      assertMainnetDeployerAddress(
        "SPXVRSEH2BKSXAEJ00F1BY562P45D5ERPSKR4Q33",
      ),
    ).toThrow(/expected canonical Xverse PoX-5 deployer/);
  });

  it("assigns --op-all to every lane", () => {
    const operators = resolveOperators({ "op-all": operator });

    expect(LANES.map((lane) => operators[lane])).toEqual(
      LANES.map(() => operator),
    );
  });

  it("accepts a complete set of per-lane operators", () => {
    const values = Object.fromEntries(
      LANES.map((lane) => [
        `op-${lane}`,
        DEFAULT_SIGNER_MANAGERS[lane % DEFAULT_SIGNER_MANAGERS.length],
      ]),
    );
    const operators = resolveOperators(values);

    expect(LANES.map((lane) => operators[lane])).toEqual(
      LANES.map(
        (lane) => DEFAULT_SIGNER_MANAGERS[lane % DEFAULT_SIGNER_MANAGERS.length],
      ),
    );
  });

  it("rejects mixed operator modes", () => {
    expect(() =>
      resolveOperators({ "op-all": operator, "op-0": operator }),
    ).toThrow(/either --op-all/);
  });

  it("rejects incomplete per-lane operators", () => {
    expect(() => resolveOperators({ "op-0": operator })).toThrow(
      /Missing: --op-1, --op-2, --op-3, --op-4, --op-5/,
    );
  });

  it("parses a positive per-transaction fee", () => {
    expect(parseFeeUstx("12345")).toBe(12345n);
    expect(parseFeeUstx(undefined)).toBeUndefined();
    expect(() => parseFeeUstx("0")).toThrow(/greater than zero/);
    expect(() => parseFeeUstx("1.5")).toThrow(/positive integer/);
  });

  it("captures a plain-text broadcast rejection without consuming it", async () => {
    const response = new Response("Failed to decode transaction", {
      status: 400,
      statusText: "Bad Request",
      headers: {
        "content-type": "text/plain; charset=UTF-8",
        "cf-ray": "request-id",
      },
    });

    const details = await captureBroadcastHttpResponse(
      "https://api.hiro.so/v2/transactions",
      { method: "POST" },
      response,
    );

    expect(details).toMatchObject({
      url: "https://api.hiro.so/v2/transactions",
      method: "POST",
      ok: false,
      status: 400,
      statusText: "Bad Request",
      headers: {
        "content-type": "text/plain; charset=UTF-8",
        "cf-ray": "request-id",
      },
      body: "Failed to decode transaction",
      bodyTruncated: false,
    });
    expect(await response.text()).toBe("Failed to decode transaction");
  });

  it("truncates an unexpectedly large broadcast response", async () => {
    const response = new Response("x".repeat(16_385), { status: 502 });
    const details = await captureBroadcastHttpResponse(
      "https://api.hiro.so/v2/transactions",
      { method: "POST" },
      response,
    );

    expect(details.body).toHaveLength(16_384);
    expect(details.bodyTruncated).toBe(true);
  });

  it("classifies transaction statuses conservatively", () => {
    expect(transactionStatusDisposition("success")).toBe("confirmed");
    expect(transactionStatusDisposition("success", false)).toBe("failed");
    expect(transactionStatusDisposition("pending")).toBe("pending");
    expect(transactionStatusDisposition("abort_by_response")).toBe("failed");
    expect(transactionStatusDisposition("dropped_replace_by_fee")).toBe("failed");
    expect(transactionStatusDisposition("unexpected-status")).toBe("failed");
  });

  it("waits for each resumed transaction before inspecting the next", async () => {
    const events: string[] = [];
    const states = new Map<number, "confirmed" | "pending" | "unknown">([
      [1, "confirmed"],
      [2, "unknown"],
      [3, "pending"],
    ]);

    await runSequentialResume([1, 2, 3], {
      inspect: async (item) => {
        events.push(`inspect-${item}`);
        return states.get(item)!;
      },
      broadcast: async (item) => {
        events.push(`broadcast-${item}`);
      },
      waitForConfirmation: async (item) => {
        events.push(`wait-start-${item}`);
        await Promise.resolve();
        events.push(`wait-end-${item}`);
      },
    });

    expect(events).toEqual([
      "inspect-1",
      "inspect-2",
      "broadcast-2",
      "wait-start-2",
      "wait-end-2",
      "inspect-3",
      "wait-start-3",
      "wait-end-3",
    ]);
  });
});

describe("published Clarity version", () => {
  it("rejects a version below the source authoring version", () => {
    expect(() => assertAuthoringClarityVersion("contract", 5)).toThrow(
      /below the authoring version 6/,
    );
  });

  it.each([6, 7])("accepts Clarity %i or newer", (version) => {
    expect(() =>
      assertAuthoringClarityVersion("contract", version),
    ).not.toThrow();
  });
});
