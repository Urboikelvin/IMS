import { describe, expect, it } from "vitest";
import {
  addMonthsIso,
  BILLING_CYCLES,
  CYCLE_MONTHS,
  cyclePrice,
  isBillingCycle,
  monthlyEquivalent,
  parseCycleAmount,
  suggestedPaymentFor,
  daysUntil,
  describeEvent,
  formatDay,
  formatNaira,
  parseAmount,
  parseFee,
  plural,
  renewalAfterPayment,
  suggestedPayment,
} from "./platform";

describe("addMonthsIso (must match Postgres date + interval)", () => {
  it("adds whole months", () => {
    expect(addMonthsIso("2026-01-15", 1)).toBe("2026-02-15");
    expect(addMonthsIso("2026-11-20", 3)).toBe("2027-02-20");
  });

  it("clamps to the end of a shorter month", () => {
    expect(addMonthsIso("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonthsIso("2028-01-31", 1)).toBe("2028-02-29"); // leap year
    expect(addMonthsIso("2026-03-31", 1)).toBe("2026-04-30");
  });

  it("crosses year boundaries and long spans", () => {
    expect(addMonthsIso("2026-12-01", 1)).toBe("2027-01-01");
    expect(addMonthsIso("2026-06-15", 36)).toBe("2029-06-15");
  });

  it("ignores a time portion", () => {
    expect(addMonthsIso("2026-05-10T23:59:00Z", 1)).toBe("2026-06-10");
  });
});

describe("renewalAfterPayment (mirrors record_client_payment)", () => {
  it("renews from the current end date while the client is still paid up", () => {
    expect(renewalAfterPayment("2026-12-31", "2026-11-20", 1)).toBe("2027-01-31");
  });

  it("renews from the payment date once lapsed", () => {
    expect(renewalAfterPayment("2026-10-01", "2026-11-20", 1)).toBe("2026-12-20");
  });

  it("renews from the payment date when there was no date", () => {
    expect(renewalAfterPayment(null, "2026-11-20", 2)).toBe("2027-01-20");
  });
});

describe("dates", () => {
  const now = new Date(2026, 10, 20, 15, 30); // 20 Nov 2026, local time

  it("counts whole calendar days", () => {
    expect(daysUntil("2026-11-20", now)).toBe(0);
    expect(daysUntil("2026-11-27", now)).toBe(7);
    expect(daysUntil("2026-11-19", now)).toBe(-1);
  });

  it("formats a day, and a dash when empty", () => {
    expect(formatDay("2026-11-05")).toBe("5 Nov 2026");
    expect(formatDay("2026-12-25T10:00:00Z")).toBe("25 Dec 2026");
    expect(formatDay(null)).toBe("—");
  });
});

describe("money", () => {
  it("parses amounts with separators and rejects bad input", () => {
    expect(parseAmount("150,000")).toBe(150000);
    expect(parseAmount("150 000.505")).toBe(150000.51);
    expect(parseAmount("")).toBeNull();
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("-5")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
  });

  it("treats a blank fee as zero but rejects negatives", () => {
    expect(parseFee("")).toBe(0);
    expect(parseFee("25,000")).toBe(25000);
    expect(parseFee("-1")).toBeNull();
    expect(parseFee("x")).toBeNull();
  });

  it("suggests a payment without floating-point noise", () => {
    expect(suggestedPayment(0.1, 3)).toBe(0.3);
    expect(suggestedPayment(25000, 12)).toBe(300000);
  });

  it("formats naira", () => {
    expect(formatNaira(1500)).toContain("1,500");
    expect(formatNaira(1500)).not.toContain(".");
    expect(formatNaira(1500.5)).toContain("1,500.50");
  });

  it("pluralises", () => {
    expect(plural(1, "item")).toBe("1 item");
    expect(plural(3, "item")).toBe("3 items");
  });
});

describe("describeEvent", () => {
  const money = (v: number) => `₦${v}`;
  const base = { organization_name: "Acme Labs" };

  it("describes a recorded payment using the event details", () => {
    const out = describeEvent(
      {
        ...base,
        kind: "payment.recorded",
        details: { amount: 5000, months: 2, new_end: "2027-01-31" },
      },
      money,
    );
    expect(out.title).toBe("₦5000 received from Acme Labs");
    expect(out.detail).toBe("2 months, renews 31 Jan 2027");
    expect(out.tone).toBe("ok");
  });

  it("notes when a payment did not move the renewal date", () => {
    const out = describeEvent(
      { ...base, kind: "payment.recorded", details: { amount: 100, months: 1, extended: false } },
      money,
    );
    expect(out.detail).toBe("1 month, date not changed");
  });

  it("describes a renewal-date change, including a missing date", () => {
    const out = describeEvent(
      { ...base, kind: "subscription.changed", details: { from: null, to: "2026-12-01" } },
      money,
    );
    expect(out.detail).toBe("no date to 1 Dec 2026");
  });

  it("describes KAYA team changes", () => {
    const added = describeEvent(
      {
        organization_name: null,
        kind: "team.added",
        details: { email: "ada@kaya.com", role: "staff" },
      },
      money,
    );
    expect(added.title).toBe("ada@kaya.com joined the KAYA team");
    expect(added.detail).toBe("As staff");
    const removed = describeEvent(
      {
        organization_name: null,
        kind: "team.removed",
        details: { email: "ada@kaya.com", role: "staff" },
      },
      money,
    );
    expect(removed.title).toBe("ada@kaya.com left the KAYA team");
    expect(removed.tone).toBe("warn");
    expect(
      describeEvent({ organization_name: null, kind: "team.added", details: null }, money).title,
    ).toBe("Someone joined the KAYA team");
  });

  it("copes with missing or malformed details and unknown kinds", () => {
    expect(
      describeEvent({ organization_name: null, kind: "client.created", details: null }, money)
        .title,
    ).toBe("A client joined");
    expect(describeEvent({ ...base, kind: "something.new", details: "oops" }, money).title).toBe(
      "Acme Labs: something.new",
    );
  });
});

describe("billing cycles", () => {
  const monthly = { monthly_fee: 50000, billing_cycle: "monthly", cycle_amount: null } as const;
  const quarterly = { monthly_fee: 50000, billing_cycle: "quarterly", cycle_amount: null } as const;
  const annualDiscount = {
    monthly_fee: 50000,
    billing_cycle: "annual",
    cycle_amount: 500000,
  } as const;

  it("knows how many months are in each cycle", () => {
    expect(BILLING_CYCLES).toEqual(["monthly", "quarterly", "annual"]);
    expect(CYCLE_MONTHS).toEqual({ monthly: 1, quarterly: 3, annual: 12 });
    expect(isBillingCycle("quarterly")).toBe(true);
    expect(isBillingCycle("weekly")).toBe(false);
    expect(isBillingCycle(null)).toBe(false);
  });

  it("prices one cycle from the monthly rate when there is no agreed price", () => {
    expect(cyclePrice(monthly)).toBe(50000);
    expect(cyclePrice(quarterly)).toBe(150000);
    expect(cyclePrice({ ...monthly, billing_cycle: "annual" })).toBe(600000);
  });

  it("uses the agreed price for one cycle when there is one (a discounted annual fee)", () => {
    expect(cyclePrice(annualDiscount)).toBe(500000);
  });

  it("compares clients on a monthly basis", () => {
    expect(monthlyEquivalent(monthly)).toBe(50000);
    expect(monthlyEquivalent(quarterly)).toBe(50000);
    expect(monthlyEquivalent(annualDiscount)).toBeCloseTo(41666.67, 2);
  });

  it("suggests rate x months when there is no agreed price", () => {
    expect(suggestedPaymentFor(quarterly, 3)).toBe(150000);
    expect(suggestedPaymentFor(quarterly, 12)).toBe(600000);
    expect(suggestedPaymentFor(monthly, 1)).toBe(50000);
  });

  it("suggests the agreed price for a full cycle, and scales it for other lengths", () => {
    expect(suggestedPaymentFor(annualDiscount, 12)).toBe(500000);
    expect(suggestedPaymentFor(annualDiscount, 6)).toBe(250000);
    expect(suggestedPaymentFor(annualDiscount, 24)).toBe(1000000);
  });

  it("suggests nothing when no price is set", () => {
    expect(suggestedPaymentFor(undefined, 3)).toBe(0);
    expect(suggestedPaymentFor({ ...monthly, monthly_fee: 0 }, 3)).toBe(0);
  });

  it("reads the optional agreed price box", () => {
    expect(parseCycleAmount("")).toEqual({ ok: true, value: null });
    expect(parseCycleAmount("   ")).toEqual({ ok: true, value: null });
    expect(parseCycleAmount("500,000")).toEqual({ ok: true, value: 500000 });
    expect(parseCycleAmount("1 250 000.256")).toEqual({ ok: true, value: 1250000.26 });
    expect(parseCycleAmount("0")).toEqual({ ok: false });
    expect(parseCycleAmount("-5")).toEqual({ ok: false });
    expect(parseCycleAmount("abc")).toEqual({ ok: false });
  });
});
