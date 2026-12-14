import { describe, expect, it } from "vitest";
import {
  cagayanSignal,
  computeThreatIndex,
  hardwareScore,
  isBulletinFresh,
  noahStatusForRegion,
  noahStatusFromAdvisory,
  noahStatusFromText,
  pagasaScore,
  threatBand,
  type PagasaSignals,
} from "./threat";

describe("weighted threat index", () => {
  it("rain at 50% contributes 15 of 30 points", () => {
    const b = computeThreatIndex({ rainMaxPct: 50, noah: "NORMAL", pagasaSignal: 0, depthM: 0 });
    expect(b.rain).toBe(15);
    expect(b.total).toBe(15);
  });

  it("PAGASA flood advisory CRITICAL contributes 15, WARNING 7.5, NORMAL 0", () => {
    expect(computeThreatIndex({ rainMaxPct: 0, noah: "CRITICAL", pagasaSignal: 0, depthM: 0 }).noah).toBe(15);
    expect(computeThreatIndex({ rainMaxPct: 0, noah: "WARNING", pagasaSignal: 0, depthM: 0 }).noah).toBe(7.5);
    expect(computeThreatIndex({ rainMaxPct: 0, noah: "NORMAL", pagasaSignal: 0, depthM: 0 }).noah).toBe(0);
  });

  it("PAGASA typhoon signals score 5 / 10 / 15, no signal scores 0", () => {
    expect(pagasaScore(1)).toBe(5);
    expect(pagasaScore(2)).toBe(10);
    expect(pagasaScore(3)).toBe(15);
    expect(pagasaScore(4)).toBe(15);
    expect(pagasaScore(0)).toBe(0);
  });

  it("hardware depth of 1.0 m contributes 20 of 40 points", () => {
    const b = computeThreatIndex({ rainMaxPct: 0, noah: "NORMAL", pagasaSignal: 0, depthM: 1.0 });
    expect(b.hardware).toBe(20);
    expect(b.total).toBe(100);
    expect(b.overrideReason).not.toBeNull();
  });

  it("hardware score caps at 40 even past 2.0 m", () => {
    expect(hardwareScore(2.0)).toBe(40);
    expect(hardwareScore(2.5)).toBe(40);
  });

  it("hardware override enforces HIGH floor at >= 30 cm and CRITICAL at >= 50 cm", () => {
    const high = computeThreatIndex({ rainMaxPct: 0, noah: "NORMAL", pagasaSignal: 0, depthM: 0.35 });
    expect(high.total).toBeGreaterThanOrEqual(71);
    expect(high.overrideReason).not.toBeNull();

    const crit = computeThreatIndex({ rainMaxPct: 0, noah: "NORMAL", pagasaSignal: 0, depthM: 0.5 });
    expect(crit.total).toBe(100);
    expect(crit.overrideReason).not.toBeNull();
  });

  it("all sources maxed reach exactly 100", () => {
    const b = computeThreatIndex({ rainMaxPct: 100, noah: "CRITICAL", pagasaSignal: 4, depthM: 2.0 });
    expect(b.total).toBe(100);
    expect(threatBand(100).label).toBe("CRITICAL");
    expect(threatBand(100).flash).toBe(true);
  });

  it("weighted score without sensor override: rain 100 + PAGASA advisory critical + Signal 3 = 60", () => {
    const b = computeThreatIndex({ rainMaxPct: 100, noah: "CRITICAL", pagasaSignal: 3, depthM: 0 });
    expect(b.total).toBe(60);
    expect(b.overrideReason).toBeNull();
  });

  it("bands split at 30 and 70", () => {
    expect(threatBand(30).label).toBe("LOW");
    expect(threatBand(31).label).toBe("ELEVATED");
    expect(threatBand(70).label).toBe("ELEVATED");
    expect(threatBand(71).label).toBe("HIGH");
  });
});

describe("PAGASA flood advisory keyword tiers", () => {
  it("active flooding or critical water levels are CRITICAL", () => {
    expect(noahStatusFromText("Severe flooding being experienced in Cagayan. Residents advised to evacuate.")).toBe("CRITICAL");
    expect(noahStatusFromText("Water may reach critical level near the spillway")).toBe("CRITICAL");
  });

  it("rising levels or preparation wording is WARNING", () => {
    expect(noahStatusFromText("Water levels are rising. Communities should prepare and monitor updates.")).toBe("WARNING");
  });

  it("benign text is NORMAL", () => {
    expect(noahStatusFromText("Final General Flood Advisory for Region II. Water levels are receding.")).toBe("NORMAL");
  });
});

describe("PAGASA flood advisory subtype floor + text upgrade", () => {
  it("Extreme subtype is CRITICAL even with bland body text", () => {
    expect(noahStatusFromAdvisory("General Flood Advisory (Extreme)", "Rain over Cagayan.")).toBe("CRITICAL");
  });

  it("Moderate subtype is WARNING unless the body says otherwise", () => {
    expect(noahStatusFromAdvisory("General Flood Advisory (Moderate)", "Light rainshowers over Cagayan.")).toBe("WARNING");
  });

  it("body text can raise severity above the subtype", () => {
    expect(noahStatusFromAdvisory("General Flood Advisory (Moderate)", "Cagayan River is overflowing.")).toBe("CRITICAL");
  });

  it("body text never lowers severity below the subtype", () => {
    expect(noahStatusFromAdvisory("General Flood Advisory (Severe)", "Clear skies over Cagayan.")).toBe("CRITICAL");
  });

  it("Final subtype is NORMAL unless flooding is active", () => {
    expect(noahStatusFromAdvisory("General Flood Advisory (Final)", "Waters are receding.")).toBe("NORMAL");
  });
});

describe("PAGASA flood advisory region filtering and worst-case", () => {
  it("ignores advisories not mentioning Cagayan or Region II", () => {
    const r = noahStatusForRegion([{ subtype: "General Flood Advisory (Extreme)", headline: "Isabela flooding", message: "Flooding in Isabela." }]);
    expect(r.status).toBe("NORMAL");
    expect(r.matched).toHaveLength(0);
  });

  it("matches 'Cagayan' and 'Region II' but not 'Region III'", () => {
    expect(noahStatusForRegion([{ subtype: "GFA", headline: null, message: "Flooding in Cagayan." }]).matched).toHaveLength(1);
    expect(noahStatusForRegion([{ subtype: "GFA", headline: null, message: "Advisory for Region II." }]).matched).toHaveLength(1);
    expect(noahStatusForRegion([{ subtype: "GFA", headline: null, message: "Advisory for Region III." }]).matched).toHaveLength(0);
  });

  it("returns the worst severity across matching advisories", () => {
    const r = noahStatusForRegion([
      { subtype: "General Flood Advisory (Moderate)", headline: null, message: "Rising water in Cagayan." },
      { subtype: null, headline: null, message: "Evacuation ongoing in Region II low-lying areas." },
    ]);
    expect(r.status).toBe("CRITICAL");
  });
});

describe("cagayanSignal — PAGASA typhoon bulletin area matching", () => {
  const noSignals: PagasaSignals = { "1": null, "2": null, "3": null, "4": null, "5": null };

  it("whole-province coverage (part=false) counts", () => {
    const signals: PagasaSignals = {
      ...noSignals,
      "1": { areas: { "0": [{ name: "Batanes", part: false }, { name: "Cagayan", part: false }] } },
    };
    expect(cagayanSignal(signals)).toBe(1);
  });

  it("a partial portion without Tuguegarao named does NOT count", () => {
    const signals: PagasaSignals = {
      ...noSignals,
      "1": {
        areas: {
          "0": [{ name: "Cagayan", part: true, includes: { type: "section", term: "portion", part: "northeastern", objects: ["Gonzaga", "Santa Ana"] } }],
        },
      },
    };
    expect(cagayanSignal(signals)).toBe(0);
  });

  it("a portion that names Tuguegarao counts", () => {
    const signals: PagasaSignals = {
      ...noSignals,
      "2": {
        areas: {
          "0": [{ name: "Cagayan", part: true, includes: { type: "section", term: "portion", part: "southern", objects: ["Tuguegarao City", "Solana", "Enrile"] } }],
        },
      },
    };
    expect(cagayanSignal(signals)).toBe(2);
  });

  it("Tuguegarao City listed as its own area counts", () => {
    const signals: PagasaSignals = {
      ...noSignals,
      "3": { areas: { "0": [{ name: "Tuguegarao City", part: false }] } },
    };
    expect(cagayanSignal(signals)).toBe(3);
  });

  it("the highest signal level wins", () => {
    const signals: PagasaSignals = {
      ...noSignals,
      "1": { areas: { "0": [{ name: "Cagayan", part: false }] } },
      "2": { areas: { "0": [{ name: "Cagayan", part: false }] } },
    };
    expect(cagayanSignal(signals)).toBe(2);
  });

  it("no signals anywhere returns 0", () => {
    expect(cagayanSignal(noSignals)).toBe(0);
  });

  it("bulletin freshness fails closed: malformed date is not fresh, 24 h old is", () => {
    expect(isBulletinFresh("not-a-date")).toBe(false);
    expect(isBulletinFresh(new Date(Date.now() - 24 * 3600_000).toISOString())).toBe(true);
    expect(isBulletinFresh(new Date(Date.now() - 72 * 3600_000).toISOString())).toBe(false);
  });
});