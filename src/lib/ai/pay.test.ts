import { describe, expect, it } from "vitest";
import { currencyCode, findPay, foreignPayOnly, money, payLine } from "./pay";

describe("money", () => {
  it("reads common formats", () => {
    expect(money("$224,000")).toBe(224000);
    expect(money("224K")).toBe(224000);
    expect(money("$ 185000")).toBe(185000);
  });
});

describe("findPay", () => {
  it("reads Greenhouse pay_ranges even when the page text is long", () => {
    const html = `<html><title>Director</title>${"<p>filler</p>".repeat(3000)}<script>window.x={"pay_ranges":[{"title":"Base Compensation Range","description":"x","min":"$224,000","max":"$308,000","currency_type":"USD"}]}</script></html>`;
    expect(findPay(html)).toMatchObject({ min: 224000, max: 308000, currency: "USD", source: "pay range" });
  });

  it("reads Greenhouse pay_ranges in euros with European separators (#962)", () => {
    const html = `<html><script>window.x={"pay_ranges":[{"title":"Salary","description":"x","min":"€36.000","max":"€45.000","currency_type":"EUR"}]}</script></html>`;
    expect(findPay(html)).toMatchObject({ min: 36000, max: 45000, currency: "EUR", source: "pay range" });
  });

  it("reads Greenhouse pay_ranges with a dollar prefix, cents after a comma, a sign after, or lakh grouping (#2200)", () => {
    const gh = (min: string, max: string, cur: string) =>
      `<html><script>window.x={"pay_ranges":[{"title":"Salary","description":"x","min":"${min}","max":"${max}","currency_type":"${cur}"}]}</script></html>`;
    expect(findPay(gh("CA$120,000", "CA$150,000", "CAD"))).toEqual({ min: 120000, max: 150000, currency: "CAD", source: "pay range" });
    expect(findPay(gh("€60.000,00", "€70.000,00", "EUR"))).toEqual({ min: 60000, max: 70000, currency: "EUR", source: "pay range" });
    expect(findPay(gh("60 000 €", "70 000 €", "EUR"))).toEqual({ min: 60000, max: 70000, currency: "EUR", source: "pay range" });
    expect(findPay(gh("₹25,00,000", "₹40,00,000", "INR"))).toEqual({ min: 2500000, max: 4000000, currency: "INR", source: "pay range" });
    expect(findPay(gh("$120,000.00", "$150,000.00", "USD"))).toEqual({ min: 120000, max: 150000, currency: "USD", source: "pay range" });
    expect(findPay(gh("", "$150,000", "USD"))).toBeNull();
  });

  it("reads Greenhouse pay_ranges in pounds with British separators (#962)", () => {
    const html = `<html><script>window.x={"pay_ranges":[{"title":"Salary","description":"x","min":"£60,000","max":"£70,000","currency_type":"GBP"}]}</script></html>`;
    expect(findPay(html)).toMatchObject({ min: 60000, max: 70000, currency: "GBP", source: "pay range" });
  });

  it("prefers schema.org baseSalary and annualizes hourly", () => {
    const ld = { "@type": "JobPosting", baseSalary: { "@type": "MonetaryAmount", currency: "USD", value: { minValue: 60, maxValue: 80, unitText: "HOUR" } } };
    const html = `<script type="application/ld+json">${JSON.stringify(ld)}</script>`;
    expect(findPay(html)).toMatchObject({ min: 124800, max: 166400, source: "structured data" });
  });

  it.each([
    ["usd", "USD"],
    [" US$ ", "USD"],
    ["$", "USD"],
    ["eur", "EUR"],
    ["£", "GBP"],
    ["<b>GBP</b>", "USD"],
    [42, "USD"],
    // Country-prefixed dollars (#2046).
    ["CA$", "CAD"],
    ["c$", "CAD"],
    ["A$", "AUD"],
    ["AU$", "AUD"],
    ["NZ$", "NZD"],
    ["S$", "SGD"],
    ["HK$", "HKD"],
    ["MX$", "MXN"],
    ["NT$", "TWD"],
  ])("reads a structured-data currency %j as %s (#1130)", (currency, want) => {
    const ld = { "@type": "JobPosting", baseSalary: { currency, value: { minValue: 150000, maxValue: 180000, unitText: "YEAR" } } };
    expect(findPay(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`)?.currency).toBe(want);
  });

  it("reads salaryCurrency on the posting when baseSalary has none (#1130)", () => {
    const ld = { "@type": "JobPosting", salaryCurrency: "cad", baseSalary: { value: { minValue: 150000, maxValue: 180000, unitText: "YEAR" } } };
    expect(findPay(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`)?.currency).toBe("CAD");
  });

  it.each([
    ["a plain number value", { value: 150000, unitText: "YEAR" }, 150000, 150000],
    ["min and max on the MonetaryAmount", { minValue: 140000, maxValue: 170000 }, 140000, 170000],
    ["formatted strings", { value: { minValue: "120,000", maxValue: "$150,000", unitText: "YEAR" } }, 120000, 150000],
    ["an hourly plain number", { value: 60, unitText: "HOUR" }, 124800, 124800],
  ])("reads baseSalary with %s (#647)", (_, salary, min, max) => {
    const ld = { "@type": "JobPosting", baseSalary: { "@type": "MonetaryAmount", currency: "USD", ...salary } };
    // Text pay that differs, so a pass proves the structured data was read.
    const html = `<script type="application/ld+json">${JSON.stringify(ld)}</script><p>$10,000 - $20,000</p>`;
    expect(findPay(html)).toMatchObject({ min, max, source: "structured data" });
  });

  it("takes the JobPosting's salaryCurrency when baseSalary names none (#905)", () => {
    const ld = { "@type": "JobPosting", salaryCurrency: "CAD", baseSalary: { value: { minValue: 100000, maxValue: 130000, unitText: "YEAR" } } };
    const html = `<script type="application/ld+json">${JSON.stringify(ld)}</script>`;
    expect(findPay(html)).toMatchObject({ min: 100000, max: 130000, currency: "CAD", source: "structured data" });
  });

  it("reads a baseSalary list, skipping entries it can't use (#850)", () => {
    const ld = {
      "@type": "JobPosting",
      baseSalary: [
        { "@type": "MonetaryAmount", currency: "USD", value: { minValue: "n/a", unitText: "YEAR" } },
        { "@type": "MonetaryAmount", currency: "USD", value: { minValue: 140000, maxValue: 180000, unitText: "YEAR" } },
        { "@type": "MonetaryAmount", currency: "USD", value: { minValue: 120000, maxValue: 150000, unitText: "YEAR" } },
      ],
    };
    const html = `<script type="application/ld+json">${JSON.stringify(ld)}</script><p>$10,000 - $20,000</p>`;
    expect(findPay(html)).toMatchObject({ min: 140000, max: 180000, source: "structured data" });
  });

  it("finds a range in plain text, with or without the second $", () => {
    expect(findPay("", "Base Compensation Range $224,000 - $308,000 USD")).toMatchObject({ min: 224000, max: 308000 });
    expect(findPay("", "Salary: $180K to 220K per year")).toMatchObject({ min: 180000, max: 220000 });
    expect(findPay("", "Pay: $55.50 - $70/hr")).toMatchObject({ min: 115440, max: 145600 });
  });

  it("reads hourly pay written with one decimal place (#1283)", () => {
    expect(findPay("", "$22.5 - $27.5/hr")).toMatchObject({ min: 46800, max: 57200 });
    expect(findPay("", "Pay: $45.5 - $55.5 per hour")).toMatchObject({ min: 94640, max: 115440 });
  });

  it.each([
    ["$40 - $55 an hour", 83200, 114400],
    ["$40 - $55 per hour", 83200, 114400],
    ["$40 - $55 /h", 83200, 114400],
    ["$40 - $55 hourly", 83200, 114400],
    ["$8,000 - $10,000 a month", 96000, 120000],
    ["$8,000 - $10,000/month", 96000, 120000],
    ["$1,500 - $2,000 per week", 78000, 104000],
    ["$1,500 - $2,000/wk", 78000, 104000],
    ["$1,500 - $2,000 weekly", 78000, 104000],
  ])("reads the unit in %s (#484)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it.each([
    ["$2,500 - $3,000 bi-weekly", 65000, 78000],
    ["$2,500 - $3,000 biweekly", 65000, 78000],
    ["$2,500 - $3,000 paid every two weeks", 65000, 78000],
  ])("reads %s as 26 pay periods, not weekly (#708)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it.each([
    ["$4,000 - $5,000 semi-monthly", 96000, 120000],
    ["$4,000 - $5,000 semimonthly", 96000, 120000],
    ["$4,000 - $5,000 paid twice a month", 96000, 120000],
  ])("reads %s as 24 pay periods, not monthly (#714)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it("keeps a stated year over a pay schedule, and doesn't read /hybrid as hourly", () => {
    expect(findPay("", "$120,000 - $140,000 per year, paid monthly")).toMatchObject({ min: 120000, max: 140000 });
    expect(findPay("", "$120,000 - $140,000 a year, paid bi-weekly")).toMatchObject({ min: 120000, max: 140000 });
    expect(findPay("", "$120,000 - $140,000 annually")).toMatchObject({ min: 120000, max: 140000 });
    expect(findPay("", "$120,000 - $140,000 / hybrid in NYC")).toMatchObject({ min: 120000, max: 140000 });
  });

  it.each([
    ["$60,000 - $70,000 (paid bi-weekly)", 60000, 70000],
    ["$100,000 - $120,000, paid monthly", 100000, 120000],
    ["$150,000 - $180,000 + equity, health benefits paid monthly", 150000, 180000],
    ["$90,000 - $110,000, paid every two weeks", 90000, 110000],
  ])("keeps %s yearly: a pay schedule is not the unit (#716)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it("still reads a per-paycheck range by its schedule (#716)", () => {
    expect(findPay("", "$2,000 - $2,500 paid bi-weekly")).toMatchObject({ min: 52000, max: 65000 });
    expect(findPay("", "$40 - $50/hr, paid weekly")).toMatchObject({ min: 83200, max: 104000 });
  });

  it.each([
    ["Salary: $150,000 - $180,000. Hybrid, 3 days a week in the office.", 150000, 180000],
    ["$120,000 - $150,000 for 40 hours per week", 120000, 150000],
    ["$130,000 - $160,000, in office two days a week", 130000, 160000],
    ["$40 - $50 per hour, 40 hours a week", 83200, 104000],
  ])("reads %s by its pay unit: a work week is not the unit (#732)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it.each([
    ["Salary: $95,000 - $115,000 plus a monthly wellness stipend", 95000, 115000],
    ["Base pay $120,000 - $140,000 + monthly phone stipend", 120000, 140000],
    ["Compensation: $150,000 - $180,000, hybrid 3x a week in NYC", 150000, 180000],
    ["$130,000 - $150,000 and monthly team offsites", 130000, 150000],
    ["$110,000 - $125,000 with an hourly on-call stipend", 110000, 125000],
  ])("keeps %s yearly: a unit further along the line is about something else (#881)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it.each([
    ["$8,000 - $10,000 plus benefits, per month", 96000, 120000],
    ["$40 - $55 depending on experience, hourly", 83200, 114400],
    ["$2,500 - $3,000 USD per week", 130000, 156000],
  ])("still reads %s by a unit later in the line when the range isn't a year's pay (#881)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it("still reads a weekly range as weekly (#732)", () => {
    expect(findPay("", "$2,000 - $2,500 per week")).toMatchObject({ min: 104000, max: 130000 });
  });

  it.each([
    ["$150,000 - $200,000 ($72-$96/hr)", 150000, 200000],
    ["$150,000 - $200,000 (about $72 - $96 an hour)", 150000, 200000],
    ["$120,000 - $140,000, or $5,000 - $6,000 a month for contractors", 120000, 140000],
  ])("reads %s by its own unit, not a later range's (#746)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it.each([
    ["$60 - $70 per hr", 124800, 145600],
    ["$60 - $70 an hr", 124800, 145600],
    ["$8,000 - $10,000 per mo", 96000, 120000],
    ["$2,000 - $2,500 per wk", 104000, 130000],
    ["$150,000 - $200,000 per yr, paid monthly", 150000, 200000],
  ])("reads the short unit in %s (#752)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it.each([
    ["USD 150,000 - 200,000", 150000, 200000, "USD"],
    ["Salary range: CAD 120,000 to 140,000 per year", 120000, 140000, "CAD"],
    ["Pay is between USD 150k and 180k", 150000, 180000, "USD"],
    ["USD 60 - 70 per hour", 124800, 145600, "USD"],
  ])("reads %s, led by a code with no $ (#753)", (text, min, max, currency) => {
    expect(findPay("", text)).toMatchObject({ min, max, currency });
  });

  it("still skips a bare number range with no $ or code (#753)", () => {
    expect(findPay("", "Team of 120,000 - 150,000 users")).toBeNull();
  });

  it.each([
    ["Hiring range 180,000 USD - 220,000 USD", 180000, 220000, "USD"],
    ["Salary range: 180,000-220,000 USD", 180000, 220000, "USD"],
    ["Base pay: 180K - 220K USD", 180000, 220000, "USD"],
    ["180,000 - 220,000 CAD per year", 180000, 220000, "CAD"],
    ["Pay is between 150,000 and 180,000 AUD", 150000, 180000, "AUD"],
    ["60 - 70 USD per hour", 124800, 145600, "USD"],
  ])("reads %s, with the code only after the numbers (#809)", (text, min, max, currency) => {
    expect(findPay("", text)).toMatchObject({ min, max, currency });
  });

  it.each([
    ["Salary: GBP 60,000 - 70,000", 60000, 70000, "GBP"],
    ["60,000 - 70,000 GBP per annum", 60000, 70000, "GBP"],
    ["EUR 60,000 - 70,000", 60000, 70000, "EUR"],
    ["60,000 - 70,000 EUR", 60000, 70000, "EUR"],
    ["CHF 120,000 - 140,000", 120000, 140000, "CHF"],
    ["120,000 - 140,000 CHF", 120000, 140000, "CHF"],
    ["Pay is between GBP 55k and 65k", 55000, 65000, "GBP"],
    ["60,000 GBP - 70,000 GBP", 60000, 70000, "GBP"],
  ])("reads %s, a pound, euro or franc code with commas (#1239)", (text, min, max, currency) => {
    expect(findPay("", text)).toMatchObject({ min, max, currency });
  });

  it("keeps the $ range first when a code-trailed range follows it (#809)", () => {
    expect(findPay("", "$150,000 - $200,000. Canada: 140,000 - 190,000 CAD")).toMatchObject({ min: 150000, max: 200000 });
  });

  it.each([
    ["$150,000 - $200,000. Canada: 140,000 - 190,000 CAD"],
    ["$150,000 - $200,000 (US); 140,000 - 190,000 AUD (Sydney)"],
    ["$150,000 - $200,000, or 120,000 - 160,000 GBP in London"],
  ])("keeps %s in USD when another currency's range follows (#811)", (text) => {
    expect(findPay("", text)).toMatchObject({ min: 150000, max: 200000, currency: "USD" });
  });

  it.each([
    ["Salary: $150,000 - $180,000 (£110,000 - £130,000 in London)"],
    ["US: $150,000 - $180,000 | UK: £110,000 - £130,000"],
    ["$150,000 - $180,000 / €120.000 - €140.000"],
    ["$150,000 - $180,000 (or INR equivalent for India)"],
    ["between $150,000 and $180,000 (Berlin pays in EUR)"],
  ])("keeps %s in USD when a non-dollar currency follows a $ range (#1204)", (text) => {
    expect(findPay("", text)).toMatchObject({ min: 150000, max: 180000, currency: "USD" });
  });

  it("still reads a dollar code or a pound range on its own (#1204)", () => {
    expect(findPay("", "$150,000 - $180,000 CAD")).toMatchObject({ currency: "CAD" });
    expect(findPay("", "$60,000 - $70,000 EUR per year")).toMatchObject({ currency: "EUR" });
    expect(findPay("", "£110,000 - £130,000")).toMatchObject({ currency: "GBP" });
  });

  it.each([
    ["We offer a $2,000 - $5,000 sign-on bonus and a base salary of $140,000 - $170,000 per year.", 140000, 170000],
    ["Relocation $1,500 - $3,000 | Salary $120,000 - $150,000", 120000, 150000],
    ["Signing bonus €2.000 - €5.000, salary €60.000 - €70.000", 60000, 70000],
  ])("reads the salary in %s after a range that isn't pay (#1205)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it.each([
    ["Annual bonus target $30,000 - $45,000\nThe base pay range is $160,000 - $200,000", 160000, 200000],
    ["Signing bonus: $25,000 - $50,000. Salary $150,000 - $180,000", 150000, 180000],
    ["Relocation assistance of $20,000 - $30,000\nSalary range: $140,000 - $170,000", 140000, 170000],
    ["Equity: $100,000 - $400,000 over 4 years\nBase salary $180,000 - $220,000", 180000, 220000],
    ["$25,000 - $50,000 signing bonus, and a salary of $150,000 - $180,000", 150000, 180000],
    ["Base salary plus bonus: $150,000 - $180,000", 150000, 180000],
  ])("skips a bonus, equity or relocation range above $20k in %s (#1238)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it.each([
    ["Total compensation $300k-$400k (base $200k-$250k)", 200000, 250000],
    ["Total rewards: $210k-$260k, including base salary of $180k-$220k", 180000, 220000],
    ["OTE: $300,000 - $350,000. Base salary: $180,000 - $200,000", 180000, 200000],
    ["On-target earnings $250,000 - $300,000\nSalary range: $150,000 - $180,000", 150000, 180000],
    ["$300,000 - $400,000 total compensation, with a base of $200,000 - $250,000", 200000, 250000],
    ["Total target cash: $260,000 - $300,000\nThe base pay range is $200,000 - $230,000", 200000, 230000],
    ["Total comp $300k - $400k. Base salary: $210,000", 210000, 210000],
  ])("reads base pay after a total pay range in %s (#2030)", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it("keeps a total pay range when the page gives no base (#2030)", () => {
    expect(findPay("", "Total compensation: $300,000 - $400,000")).toMatchObject({ min: 300000, max: 400000 });
    expect(findPay("", "OTE $250,000 - $300,000 (60/40 split)")).toMatchObject({ min: 250000, max: 300000 });
    // "Total base" names base pay.
    expect(findPay("", "Total base compensation $180,000 - $220,000. Salary range $150,000 - $170,000")).toMatchObject({ min: 180000, max: 220000 });
  });

  it("keeps a range when a bonus comes later on the line (#1238)", () => {
    expect(findPay("", "$140,000 - $170,000 per year plus an annual bonus")).toMatchObject({ min: 140000, max: 170000 });
    expect(findPay("", "Annual bonus target $30,000 - $45,000")).toBeNull();
  });

  it.each([
    "Salary: $150,000 - $180,000, equity and full benefits",
    "$150,000 - $180,000 (bonus eligible)",
    "$150,000 - $180,000, bonus eligible",
    "Base salary: $150,000 - $180,000, equity, 401k",
    "$150,000 - $180,000 (Stock options included)",
    "This role is eligible for bonus and equity. The expected range is $150,000 - $180,000.",
    "In addition to equity, the annual range for this role is $150,000 - $180,000.",
  ])("keeps the salary in %s when extras are listed around it (#1247)", (text) => {
    expect(findPay("", text)).toMatchObject({ min: 150000, max: 180000, currency: "USD" });
  });

  it("still skips a range named by the word right after it (#1247)", () => {
    expect(findPay("", "$25,000 - $50,000 signing bonus")).toBeNull();
    expect(findPay("", "$30,000 - $45,000 annual bonus")).toBeNull();
  });

  it("still reads a code right after the range (#811)", () => {
    expect(findPay("", "$150,000 - $200,000 CAD per year")).toMatchObject({ currency: "CAD" });
    expect(findPay("", "$150,000 - $200,000 a year (AUD), plus super")).toMatchObject({ currency: "AUD" });
  });

  it.each([
    ["$150,000 - $180,000 SGD per year", "SGD"],
    ["$120,000 - $150,000 NZD", "NZD"],
    ["S$150,000 - S$180,000", "SGD"],
    ["NZ$120,000 - NZ$150,000", "NZD"],
    ["HK$800,000 - HK$1,000,000", "HKD"],
    ["$150,000 - $180,000 USD", "USD"],
    ["$150,000 - $180,000 plus equity", "USD"],
  ])("reads the currency of %s as %s (#883)", (text, currency) => {
    expect(findPay("", text)).toMatchObject({ currency });
  });

  it.each([
    ["Salary: SGD $120,000 - $150,000 per annum", 120000, 150000, "SGD"],
    ["NZD $110,000 - $130,000", 110000, 130000, "NZD"],
    ["HKD $600,000 - $800,000", 600000, 800000, "HKD"],
    ["Salary: AU$140,000 – AU$170,000", 140000, 170000, "AUD"],
    ["MX$900,000 - MX$1,100,000 per year", 900000, 1100000, "MXN"],
    ["SGD 120,000 - 150,000", 120000, 150000, "SGD"],
    ["180,000 - 220,000 NZD", 180000, 220000, "NZD"],
    ["CAD $120,000 - $150,000", 120000, 150000, "CAD"],
  ])("reads %s in its own currency (#905)", (text, min, max, currency) => {
    expect(findPay("", text)).toMatchObject({ min, max, currency });
  });

  it("keeps an hourly range hourly when a yearly word follows it (#646)", () => {
    expect(findPay("", "$25.00 - $35.00 per hour, plus an annual bonus")).toMatchObject({ min: 52000, max: 72800 });
    expect(findPay("", "$40 - $55/hr. Eligible for yearly raises")).toMatchObject({ min: 83200, max: 114400 });
  });

  it.each([
    ["$150-200K", 150000, 200000],
    ["$150 - $200K per year", 150000, 200000],
    ["$95/hr - $110/hr", 197600, 228800],
    ["$95/hour - $110/hour", 197600, 228800],
    ["$95 an hour - $110 an hour", 197600, 228800],
    ["$8,000/month - $10,000/month", 96000, 120000],
  ])("reads %s (#682)", (text, min, max) => {
    expect(findPay("", `Pay: ${text}. Benefits included.`)).toMatchObject({ min, max });
  });

  it.each([
    ["The salary for this role is between $150,000 and $180,000 annually.", 150000, 180000, "USD"],
    ["Base pay range: US$120,000 - US$150,000", 120000, 150000, "USD"],
    ["$120,000 USD - $150,000 USD", 120000, 150000, "USD"],
    ["CA$120,000 - CA$150,000", 120000, 150000, "CAD"],
    ["A$140,000 - A$160,000", 140000, 160000, "AUD"],
    ["$110,000 CAD - $130,000 CAD", 110000, 130000, "CAD"],
  ])("reads %s (#686)", (text, min, max, currency) => {
    expect(findPay("", text)).toEqual({ min, max, currency, source: "text" });
  });

  it.each([
    ["CAD $120,000 - $150,000", "CAD"],
    ["Salary: CAD$120,000 - CAD$150,000", "CAD"],
    ["AUD $120,000 - $150,000", "AUD"],
    ["USD $120,000 - $150,000", "USD"],
    ["Earn a $120,000 - $150,000 salary", "USD"],
  ])("reads the code before the dollar sign in %s (#709)", (text, currency) => {
    expect(findPay("", text)).toEqual({ min: 120000, max: 150000, currency, source: "text" });
  });

  it('joins with "and" only after "between", and keeps page order (#686)', () => {
    expect(findPay("", "A $5,000 signing bonus and $10,000 relocation")).toBeNull();
    expect(findPay("", "Get $5,000 and $120,000 - $150,000 base")).toMatchObject({ min: 120000, max: 150000 });
    expect(findPay("", "Pay is $130,000 - $160,000. Offers are between $140,000 and $150,000.")).toMatchObject({ min: 130000, max: 160000 });
  });

  it("ignores amounts that aren't a salary range", () => {
    expect(findPay("", "We raised $50,000,000 in 2024 and serve 2,000 - 3,000 customers")).toBeNull();
    expect(findPay("", "401k match up to $5,000 - $6,000")).toBeNull();
  });

  it("reads pay from raw HTML: entities decoded, scripts skipped (#742)", () => {
    const pay = { min: 150000, max: 200000, currency: "USD", source: "text" };
    expect(findPay("<p>Pay: $150,000&ndash;$200,000 per year</p>")).toEqual(pay);
    expect(findPay("<p>Pay: &#36;150,000 - &#x24;200,000</p>")).toEqual(pay);
    expect(findPay('<script>var x = {"a": "$1,000 - $2,000 a month"}</script><p>Pay: $150,000 - $200,000</p>')).toEqual(pay);
  });

  it("reads the unit from the label before a range (#945)", () => {
    const t = (text: string) => findPay("", text);
    expect(t("Hourly rate: $45.00 - $55.00")).toMatchObject({ min: 93600, max: 114400 });
    expect(t("Hourly pay range: $30 - $40")).toMatchObject({ min: 62400, max: 83200 });
    expect(t("Monthly salary: $8,000 - $10,000")).toMatchObject({ min: 96000, max: 120000 });
    expect(t("Hourly Pay Range\n$60 - $75 USD")).toMatchObject({ min: 124800, max: 156000 });
    // A yearly-looking range keeps its own reading; the label is only a fallback.
    expect(t("Hourly employees welcome. Salary: $120,000 - $150,000")).toMatchObject({ min: 120000, max: 150000 });
    // A label far up the page or a pay schedule is not the unit.
    expect(t("Paid monthly.\n\nRange: $45 - $55")).toBeNull();
  });
  it("reads a range in pounds or euros from the page text (#1186)", () => {
    const t = (text: string) => findPay("", text);
    expect(t("Salary: £60,000 - £70,000 per annum")).toEqual({ min: 60000, max: 70000, currency: "GBP", source: "text" });
    expect(t("€50k – €60k plus bonus")).toMatchObject({ min: 50000, max: 60000, currency: "EUR" });
    expect(t("between £55,000 and £65,000")).toMatchObject({ min: 55000, max: 65000, currency: "GBP" });
    expect(findPay("<p>Pay: &pound;60,000 &ndash; &pound;70,000</p>")).toMatchObject({ min: 60000, max: 70000, currency: "GBP" });
    // A dollar range still reads as dollars.
    expect(t("$150,000 - $180,000")).toMatchObject({ currency: "USD" });
  });

  it("reads euro and pound pay written the European way (#1199)", () => {
    const t = (text: string) => findPay("", text);
    expect(t("Gehalt: €60.000 - €70.000 brutto")).toEqual({ min: 60000, max: 70000, currency: "EUR", source: "text" });
    expect(t("Salaire : 60 000 € - 70 000 € par an")).toEqual({ min: 60000, max: 70000, currency: "EUR", source: "text" });
    expect(t("Salary: 60.000 € – 70.000 €")).toMatchObject({ min: 60000, max: 70000, currency: "EUR" });
    expect(t("Salary: 60.000 - 70.000 EUR per year")).toMatchObject({ min: 60000, max: 70000, currency: "EUR" });
    expect(t("€55.000,00 bis €65.000,00")).toMatchObject({ min: 55000, max: 65000, currency: "EUR" });
    expect(t("Salary €60\u00a0000 – €70\u00a0000")).toMatchObject({ min: 60000, max: 70000, currency: "EUR" });
    expect(t("Salary: £45.000 - £55.000")).toMatchObject({ min: 45000, max: 55000, currency: "GBP" });
    expect(t("€4.000 - €5.000 per month")).toMatchObject({ min: 48000, max: 60000, currency: "EUR" });
    // Dollars and cents and plain thousands marks read as before.
    expect(t("$55.50 - $65.00 per hour")).toMatchObject({ min: 115440, max: 135200, currency: "USD" });
    expect(t("€60,000 - €70,000")).toMatchObject({ min: 60000, max: 70000, currency: "EUR" });
    // A bare range with no sign or code still doesn't count.
    expect(t("Team of 60.000 - 70.000 people")).toBeNull();
  });

  it("reads a day rate as 260 working days (#1187)", () => {
    const t = (text: string) => findPay("", text);
    expect(t("Pay: $600 - $800 per day")).toEqual({ min: 156000, max: 208000, currency: "USD", source: "text" });
    expect(t("$650/day - $750/day, 6 month contract")).toMatchObject({ min: 169000, max: 195000 });
    expect(t("Day rate: $500 - $700")).toMatchObject({ min: 130000, max: 182000 });
    // Hours worked a day are not the unit.
    expect(t("$70 - $90 per hour, 8 hours a day")).toMatchObject({ min: 145600, max: 187200 });
    expect(t("$150,000 - $180,000, in the office one day a week")).toMatchObject({ min: 150000, max: 180000 });
    const ld = { "@type": "JobPosting", baseSalary: { "@type": "MonetaryAmount", currency: "USD", value: { minValue: 600, maxValue: 800, unitText: "DAY" } } };
    expect(findPay(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`)).toMatchObject({ min: 156000, max: 208000, source: "structured data" });
  });
});

describe("findPay: a unit word after a comma or bracket (#1373)", () => {
  it.each([
    ["$95,000 - $115,000, monthly bonus eligible", 95000, 115000],
    ["$95,000 - $115,000 (monthly bonus eligible)", 95000, 115000],
    ["$100,000 - $130,000 (daily standups, hybrid)", 100000, 130000],
  ])("keeps %s yearly", (text, min, max) => {
    expect(findPay("", text)).toMatchObject({ min, max });
  });

  it("still reads a monthly range by a unit in brackets", () => {
    expect(findPay("", "$8,000 - $10,000 (monthly)")).toMatchObject({ min: 96000, max: 120000 });
  });
});

describe("foreignPayOnly (#1709)", () => {
  it.each([
    "Gehalt: 70-90k € brutto pro Jahr",
    "70k - 90k € per year",
    "¥8,000,000 - ¥12,000,000 per year",
    "JPY 8,000,000 - 12,000,000",
    "₹25,00,000 - ₹40,00,000 per annum",
    "INR 2,500,000 - 4,000,000",
    "CHF 120'000 - 140'000",
    "18 000 - 24 000 PLN gross per month",
    "SEK 50 000 - 60 000 per month",
    "R$ 15.000 - R$ 20.000 por mês",
  ])("is true for pay in another currency: %s", (t) => {
    expect(foreignPayOnly(t)).toBe(true);
  });
  it("is true for pay the reader still can't parse", () => {
    const t = "연봉 ₩50,000,000 - ₩70,000,000";
    expect(foreignPayOnly(t)).toBe(true);
    expect(findPay(`<p>${t}</p>`)).toBeNull();
  });
  it("is false for dollar pay, or a page with no pay", () => {
    expect(foreignPayOnly("Salary: $120,000 - $150,000 per year")).toBe(false);
    expect(foreignPayOnly("Salary: 120,000 - 150,000 USD; our Berlin office pays in €")).toBe(false);
    expect(foreignPayOnly("We have offices in London and Berlin. Founded 2014.")).toBe(false);
  });
});

describe("one posted amount (#1725)", () => {
  it.each([
    ["Salary: $150,000", 150_000, "USD"],
    ["Base pay up to $180,000.", 180_000, "USD"],
    ["Starting at $130,000 per year (base salary)", 130_000, "USD"],
    ["The base salary for this role is $165,000.", 165_000, "USD"],
    ["Compensation: $120K", 120_000, "USD"],
    ["Salary: $150K+", 150_000, "USD"],
    ["Base salary: $140,000 USD plus bonus", 140_000, "USD"],
    ["Annual base salary of $155,000, plus equity and benefits.", 155_000, "USD"],
    ["Salary\n$150,000", 150_000, "USD"],
    ["Salary: £65,000", 65_000, "GBP"],
    ["Pay: CA$120,000", 120_000, "CAD"],
  ])("reads %j as one yearly amount", (t, n, currency) => {
    expect(findPay("", t)).toEqual({ min: n, max: n, currency, source: "text" });
  });

  it.each([
    ["Hourly rate: $45", 93_600],
    ["Pay: $45/hour", 93_600],
    ["Pay rate: $1,500/week", 78_000],
    // The verb names pay as well as the noun (#2262).
    ["This role pays $140,000 annually.", 140_000],
    ["The position is paying $140,000 per year", 140_000],
    ["You will earn $45 per hour", 93_600],
    ["Engineers here earn $150,000 a year, plus equity.", 150_000],
  ])("turns %j into a year by its unit", (t, n) => {
    expect(findPay("", t)).toMatchObject({ min: n, max: n });
  });

  it.each([
    "We raised $5M from investors",
    "401(k) match up to $6,000",
    "We pay up to $5,000 of tuition each year",
    "A $2,000 learning budget",
    "Referral bonus of $10,000",
    "Relocation pay up to $15,000",
    "Salary: competitive. Signing bonus of $20,000.",
    "Compensation: $250,000 including equity",
    "Revenue of $40,000,000",
    "Funding: $20,000,000 Series B. Salary: competitive",
    // No unit and too small for a year.
    "Pay: $45",
    // The ends of a range the reader turned down are not amounts of their own.
    "Salary range: $10 - $12",
    "Base salary $150,000 - $1,000",
    // The verb is no salary when the money is for something else (#2262).
    "We pay up to $5,000 in tuition each year",
    "Earn a $10,000 referral bonus",
    "The company pays a $1,500 home office stipend",
    "You will earn $45",
  ])("leaves %j out", (t) => {
    expect(findPay("", t)).toBeNull();
  });

  it("lets a range win over one amount on the same page", () => {
    expect(findPay("", "Salary: $150,000 at Level 3.\nThe range is $140,000 - $190,000.")).toMatchObject({ min: 140_000, max: 190_000 });
  });

  it("reads it from the HTML alone, the way discovery calls it", () => {
    expect(findPay("<div><h3>Compensation</h3><p>Base salary: $172,000</p></div>")).toMatchObject({ min: 172_000, max: 172_000 });
  });

  it("writes one amount once in the pay line", () => {
    expect(payLine({ min: 150_000, max: 150_000, currency: "USD", source: "text" })).toBe("PAY ON PAGE (text): USD 150,000 a year");
    expect(payLine({ min: 140_000, max: 190_000, currency: "USD", source: "text" })).toBe("PAY ON PAGE (text): USD 140,000 to 190,000 a year");
  });
});

describe("pay in other currencies (#1709)", () => {
  it.each([
    ["Gehalt: 70-90k € brutto pro Jahr", 70000, 90000, "EUR"],
    ["70k - 90k € per year", 70000, 90000, "EUR"],
    ["60-75k £ per annum", 60000, 75000, "GBP"],
    ["¥8,000,000 - ¥12,000,000 per year", 8000000, 12000000, "JPY"],
    ["JPY 8,000,000 - 12,000,000", 8000000, 12000000, "JPY"],
    ["₹25,00,000 - ₹40,00,000 per annum", 2500000, 4000000, "INR"],
    ["INR 2,500,000 - 4,000,000", 2500000, 4000000, "INR"],
    ["CHF 120'000 - 140'000", 120000, 140000, "CHF"],
    ["120'000 - 140'000 CHF", 120000, 140000, "CHF"],
    ["18 000 - 24 000 PLN gross per month", 216000, 288000, "PLN"],
    ["SEK 50 000 - 60 000 per month", 600000, 720000, "SEK"],
    ["R$ 15.000 - R$ 20.000 por mês", 180000, 240000, "BRL"],
    ["Gehalt 5.000 - 6.000 € pro Monat", 60000, 72000, "EUR"],
  ])("reads %s in its own currency", (text, min, max, currency) => {
    expect(findPay(`<p>${text}</p>`)).toMatchObject({ min, max, currency });
  });

  it("does not read R$ as US dollars", () => {
    expect(findPay("", "R$15,000 - 20,000 per month")).toMatchObject({ min: 180000, max: 240000, currency: "BRL" });
  });

  it("does not take yen or rupee amounts too small for a year's pay", () => {
    expect(findPay("", "¥1,000 - ¥2,000 per year")).toBeNull();
    expect(findPay("", "₹50,000 - ₹80,000 per year")).toBeNull();
  });

  it("keeps dollar ranges as they were", () => {
    expect(findPay("", "$150,000 - $200,000 per year")).toMatchObject({ min: 150000, max: 200000, currency: "USD" });
    expect(findPay("", "150,000 - 180,000 USD")).toMatchObject({ currency: "USD" });
    expect(findPay("", "€60.000 - €70.000")).toMatchObject({ min: 60000, max: 70000, currency: "EUR" });
  });
});

describe("dollar pay with a space or a dot between thousands (#1919)", () => {
  it.each([
    ["Salaire : 90 000 $ à 110 000 $ par année", 90000, 110000, "USD"],
    ["Échelle salariale : 90 000 $ – 110 000 $", 90000, 110000, "USD"],
    ["Salaire : 90 000,00 $ à 110 000,00 $", 90000, 110000, "USD"],
    ["Salaire : 7 500 $ à 9 000 $ par mois", 90000, 108000, "USD"],
    ["Salary: 90 000 $ CAD - 110 000 $", 90000, 110000, "CAD"],
    ["Salary range: CAD 150 000 - 170 000", 150000, 170000, "CAD"],
    ["Annual salary: 150 000 – 170 000 CAD", 150000, 170000, "CAD"],
    ["Salary: AUD 150 000 – 170 000", 150000, 170000, "AUD"],
    ["Salary: CA$150 000 - CA$170 000", 150000, 170000, "CAD"],
    ["Salary: $150 000 - $170 000", 150000, 170000, "USD"],
    ["Salary: $150.000 - $180.000", 150000, 180000, "USD"],
    ["Salario: 150.000 a 180.000 USD", 150000, 180000, "USD"],
    ["Salary: USD 150.000 - 180.000", 150000, 180000, "USD"],
  ])("reads %s", (text, min, max, currency) => {
    expect(findPay(`<p>${text}</p>`)).toMatchObject({ min, max, currency });
  });

  it("still reads no pay from years, small amounts or plain grouped numbers", () => {
    expect(findPay("", "From 2 010 to 2 020 we grew")).toBeNull();
    expect(findPay("", "Budget: $1.500 - $2.000")).toBeNull();
    expect(findPay("", "We serve 150 000 - 170 000 riders a day")).toBeNull();
  });

  it("keeps comma ranges and other currencies as they were", () => {
    expect(findPay("", "$150,000 - $180,000 per year")).toMatchObject({ min: 150000, max: 180000, currency: "USD" });
    expect(findPay("", "€60.000 - €70.000")).toMatchObject({ min: 60000, max: 70000, currency: "EUR" });
    expect(findPay("", "SEK 50 000 - 60 000 per month")).toMatchObject({ min: 600000, max: 720000, currency: "SEK" });
    expect(findPay("", "R$ 15.000 - R$ 20.000 por mês")).toMatchObject({ currency: "BRL" });
    expect(findPay("", "60 000 € - 70 000 €")).toMatchObject({ min: 60000, max: 70000, currency: "EUR" });
  });
});

describe("a job site's own estimate is not posted pay (#1662)", () => {
  it("skips a range marked as an estimate on the next line or in its label", () => {
    expect(findPay("", "Distribution Center Operations Manager\nPosted 3d ago\n$95k - $140k\n\nSite estimate, not employer-provided\n\nDetails")).toBeNull();
    expect(findPay("", "Estimated salary: $95,000 - $140,000 a year")).toBeNull();
    expect(findPay("", "Estimated pay: $120,000 per year")).toBeNull();
  });
  it("keeps pay with an unrelated 'estimated' nearby", () => {
    expect(findPay("", "Salary: $100,000 - $120,000\nEstimated start date: January")).toMatchObject({ min: 100000, max: 120000 });
  });
  it("still reads posted pay further down the page", () => {
    expect(findPay("", "$95k - $140k\nSite estimate, not employer-provided\n\nSalary range: $105,000 - $130,000 per year")).toMatchObject({ min: 105000, max: 130000 });
  });
  it("skips an estimate label on the line above the range", () => {
    expect(findPay("", "Estimated salary\n$95,000 - $140,000 a year")).toBeNull();
    expect(findPay("", "Pay estimate:\n$95,000 - $140,000")).toBeNull();
  });
  it("reads an employer's own sentence that calls its range estimated (#2213)", () => {
    const palantir =
      "Salary\nThe estimated salary range for this position is estimated to be $135,000 - $200,000/year. Total compensation for this position may also include Restricted Stock units, sign-on bonus and other potential future incentives.";
    expect(findPay("", palantir)).toMatchObject({ min: 135000, max: 200000, currency: "USD" });
    expect(findPay("", "Our estimated pay range for this role is $120,000 - $150,000 per year.")).toMatchObject({ min: 120000, max: 150000 });
    expect(findPay("", "The estimated base salary for this role is $140,000 per year.")).toMatchObject({ min: 140000, max: 140000 });
  });
});

describe("equity as fairness is not stock (#2054)", () => {
  it.each([
    "We are committed to pay equity and transparency: the range for this role is $150,000 - $180,000 per year.",
    "In the interest of pay equity the expected range for this role is $150,000 - $180,000.",
    "As part of our commitment to diversity, equity and inclusion, the range for this role is $150,000 - $180,000.",
  ])("reads the range in %s", (text) => {
    expect(findPay("", text)).toMatchObject({ min: 150000, max: 180000, currency: "USD" });
  });
  it("reads one amount in a pay equity sentence", () => {
    expect(findPay("", "We believe in pay equity. Base salary for this role: $165,000 per year.")).toMatchObject({ min: 165000, max: 165000 });
    expect(findPay("", "In line with our pay equity policy, the base salary is $165,000 per year.")).toMatchObject({ min: 165000, max: 165000 });
  });
  it("still skips a range named as stock equity", () => {
    expect(findPay("", "Equity grant of $50,000 - $80,000 over four years.")).toBeNull();
  });

  it("reads Ashby's pay summary when its JSON-LD has no salary, as with several ranges (#2204)", () => {
    const ashby = (summary: string) =>
      `<html><script type="application/ld+json">{"@type":"JobPosting","title":"Designer"}</script><script>window.__appData={"posting":{"compensationTierSummary":"x • Multiple Ranges","scrapeableCompensationSalarySummary":${JSON.stringify(summary)}}}</script></html>`;
    expect(findPay(ashby("$160K - $225K"))).toEqual({ min: 160000, max: 225000, currency: "USD", source: "pay range" });
    expect(findPay(ashby("€110K - €195.5K"))).toEqual({ min: 110000, max: 195500, currency: "EUR", source: "pay range" });
    expect(findPay(ashby("CA$145K - CA$190K"))).toEqual({ min: 145000, max: 190000, currency: "CAD", source: "pay range" });
    expect(findPay(ashby("$45 - $60 per hour"))).toEqual({ min: 93600, max: 124800, currency: "USD", source: "pay range" });
    expect(findPay(ashby(""))).toBeNull();
    // A JSON-LD salary still comes first.
    const both = ashby("$160K - $225K").replace('"title":"Designer"', '"title":"Designer","baseSalary":{"currency":"USD","value":{"minValue":170000,"maxValue":200000,"unitText":"YEAR"}}');
    expect(findPay(both)).toEqual({ min: 170000, max: 200000, currency: "USD", source: "structured data" });
  });
});

describe("one amount per place under a pay heading (#2211)", () => {
  const page = (lines: string[]) => `<div>${lines.map((l) => `<p>${l}</p>`).join("")}</div>`;

  it("reads the Rippling list as a range", () => {
    const html = page(["The pay range for this role is:", "Office Based (New York): $160,000/year OTE", "Remote: $150,000/year OTE", "Apply now"]);
    expect(findPay(html)).toMatchObject({ min: 150000, max: 160000, currency: "USD" });
  });

  it.each([
    [["Compensation:", "New York: $180,000 per year", "Remote: $165,000 per year"], 165000, 180000],
    [["Salary", "San Francisco: $200,000", "Austin: $175,000"], 175000, 200000],
    [["Base salary", "Tier 1: $150,000"], 150000, 150000],
    [["Hourly pay", "Chicago: $45/hour", "Remote: $40/hour"], 83200, 93600],
  ])("reads %j", (lines, min, max) => expect(findPay(page(lines))).toMatchObject({ min, max }));

  it("passes the readable text the same way pageToText gives it", () => {
    const text = "Benefits\n The pay range for this role is: \n Office Based (New York): $160,000/year OTE \n Remote: $150,000/year OTE \n Sales";
    expect(findPay("", text)).toMatchObject({ min: 150000, max: 160000 });
  });

  it.each([
    [["Compensation and benefits:", "Signing bonus: $10,000", "Learning budget: $2,000 per year"]],
    [["Perks:", "Remote: $150,000"]],
    [["Our funding", "Series B: $40,000,000"]],
    [["Relocation pay:", "New York: $15,000"]],
  ])("leaves %j alone", (lines) => expect(findPay(page(lines))).toBeNull());

  it("stops at the list: a later amount elsewhere does not join it", () => {
    const html = page(["Salary:", "New York: $180,000", "Remote: $170,000", "About us", "Our base pay for interns: $60,000"]);
    expect(findPay(html)).toMatchObject({ min: 170000, max: 180000 });
  });

  it("a range under the heading still wins over the list reader", () => {
    expect(findPay(page(["The pay range for this role is:", "181,200 - 252,000 USD per year (US Tier 1)"]))).toMatchObject({ min: 181200, max: 252000 });
  });
});

describe("a labeled range with no currency, on a page that names its country (#2215)", () => {
  const us = '<meta itemprop="addressCountry" content="United States">';
  const text = (line: string) => `Full-time\nJob Type (exemption status): Exempt position\n ${line}\nBusiness Function: R&D Engineering`;
  it("reads it in the page's own currency", () => {
    expect(findPay(us, text("Salary Range: 242,900.00-323,800.00"))).toEqual({ min: 242900, max: 323800, currency: "USD", source: "text" });
    expect(findPay(us, text("Base salary: 120,000 to 150,000 per year"))).toMatchObject({ min: 120000, max: 150000, currency: "USD" });
    const ld = '<script type="application/ld+json">{"@type":"JobPosting","jobLocation":{"address":{"addressCountry":{"@type":"Country","name":"Canada"}}}}</script>';
    expect(findPay(ld, text("Pay range: 95,000 - 115,000"))).toMatchObject({ min: 95000, max: 115000, currency: "CAD" });
  });
  it("skips it when the country is unknown, foreign or mixed", () => {
    expect(findPay("", text("Salary Range: 242,900.00-323,800.00"))).toBeNull();
    expect(findPay('<meta itemprop="addressCountry" content="United Kingdom">', text("Salary Range: 50,000-60,000"))).toBeNull();
    expect(findPay(`${us}"addressCountry":"IN"`, text("Salary Range: 1,200,000-1,800,000"))).toBeNull();
  });
  it("still skips a bare range that isn't on its own labeled line (#753)", () => {
    expect(findPay(us, text("We hired 120,000 - 150,000 people"))).toBeNull();
    expect(findPay(us, text("Salary Range: 242,900.00-323,800.00 plus a 10,000 - 20,000 bonus"))).toBeNull();
    expect(findPay(us, text("Pay range: 2019 - 2024"))).toBeNull();
  });
  it("a signed range on the page still wins", () => {
    expect(findPay(us, `Salary Range: 242,900.00-323,800.00\nThe range for this role is $200,000 - $250,000`)).toMatchObject({ min: 200000, max: 250000 });
  });
});

describe("pay in the JSON-LD description (#2223)", () => {
  const ld = (posting: Record<string, unknown>) =>
    `<html><head><script type="application/ld+json">${JSON.stringify({ "@context": "http://schema.org", "@type": "JobPosting", title: "AI Engineer", ...posting })}</script></head><body><div id="root"></div></body></html>`;

  it("reads a range written only in the description, as on a Netflix posting", () => {
    const html = ld({ description: "Netflix is one of the world's leading entertainment services.\nThe range for this role is $500,000.00 - $860,000.00.\nAt Netflix..." });
    expect(findPay(html)).toEqual({ min: 500000, max: 860000, currency: "USD", source: "text" });
  });

  it("reads escaped HTML in the description", () => {
    expect(findPay(ld({ description: "&lt;p&gt;Pay range: &lt;b&gt;$150,000 &amp;ndash; $200,000&lt;/b&gt;&lt;/p&gt;" }))).toMatchObject({ min: 150000, max: 200000 });
  });

  it("reads a description inside @graph", () => {
    const html = `<script type="application/ld+json">${JSON.stringify({ "@graph": [{ "@type": "Organization", description: "Pay: $1 - $2" }, { "@type": "JobPosting", description: "<p>Salary range: $120,000 - $140,000</p>" }] })}</script>`;
    expect(findPay(html)).toMatchObject({ min: 120000, max: 140000 });
  });

  it("prefers the page text, then baseSalary, over the description", () => {
    const desc = { description: "The range for this role is $500,000 - $860,000." };
    expect(findPay(`${ld(desc)}<p>Salary range: $150,000 - $200,000</p>`)).toMatchObject({ min: 150000, max: 200000 });
    const salaried = ld({ ...desc, baseSalary: { currency: "USD", value: { minValue: 100000, maxValue: 120000, unitText: "YEAR" } } });
    expect(findPay(salaried)).toMatchObject({ min: 100000, max: 120000, source: "structured data" });
  });

  it("ignores descriptions on other types and broken JSON", () => {
    expect(findPay(`<script type="application/ld+json">${JSON.stringify({ "@type": "Organization", description: "Salary range: $150,000 - $200,000" })}</script>`)).toBeNull();
    expect(findPay(`<script type="application/ld+json">{"@type": "JobPosting", "description": "Salary range: $150,000 - </script>`)).toBeNull();
    expect(findPay(ld({ description: "No pay here." }))).toBeNull();
  });
});

describe("a range given as labeled minimum and maximum amounts (#2244)", () => {
  const page = (lines: string[]) => `<div>${lines.map((l) => `<p>${l}</p>`).join("")}</div>`;
  it.each([
    [["Pay Range Minimum:", "$95,000.00", "Pay Range Maximum:", "$125,000.00"], 95000, 125000],
    [["Salary Range Minimum: $95,000 Salary Range Maximum: $125,000"], 95000, 125000],
    [["Pay Range: Minimum $95,000 Maximum $125,000"], 95000, 125000],
    [["Minimum pay: $22.00/hour Maximum pay: $28.00/hour"], 45760, 58240],
    [["Hiring Range Min: $95,000 Max: $125,000"], 95000, 125000],
    [["Compensation: $95,000 (min) - $125,000 (max)"], 95000, 125000],
    [["Minimum Salary: $95,000.00", "Maximum Salary: $125,000.00"], 95000, 125000],
    [["Salary range", "Minimum: £50,000", "Maximum: £60,000"], 50000, 60000],
  ])("reads %j as both ends", (lines, min, max) => expect(findPay(page(lines))).toMatchObject({ min, max }));

  it("keeps the currency", () => {
    expect(findPay(page(["Pay Range Minimum: CAD $95,000 Pay Range Maximum: CAD $125,000"]))).toMatchObject({ currency: "CAD" });
  });

  it("leaves amounts that aren't named as pay alone", () => {
    expect(findPay(page(["Minimum order: $95,000 Maximum order: $125,000"]))).toBeNull();
    expect(findPay(page(["Signing bonus minimum $20,000, maximum $30,000"]))).toBeNull();
  });

  it("does not join an amount past another number", () => {
    expect(findPay(page(["Base salary minimum: $95,000", "Team of 12. Maximum budget: $125,000"]))).toMatchObject({ min: 95000, max: 95000 });
  });

  it("a plain range on the page still reads as before", () => {
    expect(findPay(page(["Salary: $120,000 - $150,000", "Minimum 5 years of experience"]))).toMatchObject({ min: 120000, max: 150000 });
  });
});

describe('a range joined by "up to" (#2245)', () => {
  const page = (line: string) => `<p>${line}</p>`;
  it.each([
    ["Salary range is from $95,000 up to $125,000", 95000, 125000],
    ["Base pay from $40/hour up to $55/hour", 83200, 114400],
    ["Compensation: $95K up to $125K per year", 95000, 125000],
    ["Salary: £50,000 up to £60,000", 50000, 60000],
    ["Pay: USD 95,000 up to 125,000", 95000, 125000],
  ])("reads %j as both ends", (line, min, max) => expect(findPay(page(line))).toMatchObject({ min, max }));

  it("a lone up to stays one amount (#1725)", () => {
    expect(findPay(page("Base pay up to $180,000"))).toMatchObject({ min: 180000, max: 180000 });
  });
});

describe("a labeled range in thousands with a k and no currency (#2246)", () => {
  const us = '<meta itemprop="addressCountry" content="United States">';
  const text = (line: string) => `Full-time\n ${line}\nAbout us`;
  it.each([
    ["Salary Range: 110k-130k", 110000, 130000],
    ["Base salary: 110K - 130K", 110000, 130000],
    ["Compensation: 110k to 130k per year", 110000, 130000],
    ["Salary range: 110-130k", 110000, 130000],
    ["Pay: 112.5k - 130k", 112500, 130000],
  ])("reads %j in the page's currency", (line, min, max) => expect(findPay(us, text(line))).toMatchObject({ min, max, currency: "USD" }));

  it("still needs the page's country, its own label line, and a k on the second end", () => {
    expect(findPay("", text("Salary Range: 110k-130k"))).toBeNull();
    expect(findPay(us, text("We grew from 110k-130k users"))).toBeNull();
    expect(findPay(us, text("Salary range: 110-130"))).toBeNull();
    expect(findPay(us, text("Pay range: 2019 - 2024"))).toBeNull();
  });
});

describe("a range with the period after each end (#2288)", () => {
  const page = (line: string) => `<p>${line}</p>`;
  it.each([
    ["Pay: $120,000 per annum to $140,000 per annum", 120000, 140000, "USD"],
    ["Pay: $120,000 annually to $140,000 annually", 120000, 140000, "USD"],
    ["Pay: $120,000 yearly - $140,000 yearly", 120000, 140000, "USD"],
    ["Pay: $120,000 USD per year to $140,000 USD per year", 120000, 140000, "USD"],
    ["Pay: $150,000 CAD per year - $170,000 CAD per year", 150000, 170000, "CAD"],
    ["Pay: $50 hourly to $60 hourly", 104000, 124800, "USD"],
  ])("reads %j as both ends", (line, min, max, currency) => expect(findPay(page(line))).toMatchObject({ min, max, currency }));

  it("ranges that already read stay the same", () => {
    expect(findPay(page("Pay: $120,000 per year to $140,000 per year"))).toMatchObject({ min: 120000, max: 140000 });
    expect(findPay(page("Pay: $60 an hour - $75 an hour"))).toMatchObject({ min: 124800, max: 156000 });
  });
});

describe("currencyCode (#1130, #2046, #2678)", () => {
  it("reads codes in any case, trimmed", () => {
    for (const [x, code] of [["USD", "USD"], ["usd", "USD"], [" eur ", "EUR"], ["Gbp", "GBP"], ["CHF", "CHF"], ["inr", "INR"]]) expect(currencyCode(x), x).toBe(code);
  });

  it("reads symbols and the country dollars as their own currency", () => {
    const want: Record<string, string> = {
      $: "USD", US$: "USD", "us$": "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR", R$: "BRL",
      CA$: "CAD", C$: "CAD", A$: "AUD", AU$: "AUD", NZ$: "NZD", S$: "SGD", SG$: "SGD", HK$: "HKD", MX$: "MXN", NT$: "TWD",
    };
    for (const [x, code] of Object.entries(want)) expect(currencyCode(x), x).toBe(code);
  });

  it("reads anything that isn't a code as USD, so page text never reaches the find", () => {
    for (const x of [undefined, null, 120000, {}, "", "dollars", "EURO", "US", "<script>", "  "]) expect(currencyCode(x), String(x)).toBe("USD");
  });
});
