import { describe, expect, it } from "vitest";
import { askCurrency, askPer, asksBase, asksOnlyPay, asksThousands, isSalaryQuestion, rangeBasis, suggestSalary } from "./salary";

describe("suggestSalary", () => {
  it("leaves a non-USD range blank and asks, showing it in its own currency (#914)", () => {
    const r = suggestSalary({ floor: "90000", min: 80000, max: 100000, currency: "GBP" })!;
    expect(r.amount).toBeNull();
    expect(r.note).toContain("80,000 – 100,000 GBP");
    expect(r.note).not.toContain("$");
    expect(r.question).toMatch(/in GBP\?$/);
    // Per-period and thousands asks don't turn the blank into a number.
    expect(suggestSalary({ floor: "90000", min: 80000, max: 100000, currency: "EUR", per: "month", thousands: true })!.amount).toBeNull();
  });

  it("still answers a USD range as before (#914)", () => {
    expect(suggestSalary({ floor: "120000", min: 100000, max: 140000, currency: "USD" })!.amount).toBe("$130,000");
  });

  // Quill's criteria 1 and 3 first: these are the cases where a wrong number looks confident.
  it("asks in the top quarter of 100-140 with a floor of 120, never above 140", () => {
    const r = suggestSalary({ floor: "120000", min: 100000, max: 140000 })!;
    expect(r.amount).toBe("$130,000");
    expect(r.note).toMatch(/Top quarter/);
    expect(r.question).toBeUndefined();
  });

  it("reads a floor typed as \"150\" as $150,000 (#761)", () => {
    expect(suggestSalary({ floor: "150", min: 100000, max: 140000 })!.amount).toBeNull();
    expect(suggestSalary({ floor: "135", min: 100000, max: 140000 })!.amount).toBe("$135,000");
  });

  it("never undercuts a floor inside the top quarter", () => {
    expect(suggestSalary({ floor: "135000", min: 100000, max: 140000 })!.amount).toBe("$135,000");
  });

  it("gives no number and says why when the floor is above their max (Impiricus)", () => {
    const r = suggestSalary({ floor: "220000", target: "260000", min: 180000, max: 200000 })!;
    expect(r.amount).toBeNull();
    expect(r.note).toMatch(/above their posted max/);
    expect(r.note).toMatch(/may not meet your minimum/);
    expect(r.question).toMatch(/Decide/);
  });

  it("uses the target when it sits inside the range", () => {
    expect(suggestSalary({ floor: "220000", target: "255k", min: 230000, max: 260000 })!.amount).toBe("$255,000");
    expect(suggestSalary({ floor: "100000", target: "110k", min: 100000, max: 140000 })!.amount).toBe("$110,000");
  });

  it("asks the top quarter when the target is above their range (Eric's rule, not their max)", () => {
    expect(suggestSalary({ floor: "200000", target: "300000", min: 230000, max: 260000 })!.amount).toBe("$255,000");
  });

  it("never asks below the posted min when rounding steps out of a narrow range (#507)", () => {
    const r = suggestSalary({ min: 101000, max: 102000 })!;
    expect(r.amount).toBe("$101,000");
    expect(r.note).toMatch(/Top quarter of their range \(\$101,000\)/);
    expect(suggestSalary({ min: 201000, max: 203000 })!.amount).toBe("$203,000");
    expect(suggestSalary({ floor: "90000", min: 151000, max: 152000 })!.amount).toBe("$151,000");
  });

  it("never goes above the posted max, even for a floor near it", () => {
    expect(suggestSalary({ floor: "259000", min: 230000, max: 260000 })!.amount).toBe("$259,000");
  });

  it("does not answer a base question with a total-cash range (Red Ventures)", () => {
    const r = suggestSalary({ floor: "220,000", min: 230000, max: 260000, basis: "total", asksBase: true })!;
    expect(r.amount).toBeNull();
    expect(r.note).toMatch(/total cash, but this question asks for base/);
    expect(r.question).toMatch(/base salary/);
  });

  it("answers a total-cash range when the question doesn't ask base", () => {
    const r = suggestSalary({ floor: "220,000", min: 230000, max: 260000, basis: "total" })!;
    // 230k + 75% of the 30k spread = 252.5k, rounded to the nearest 5k.
    expect(r.amount).toBe("$255,000");
    expect(r.note).toMatch(/total cash including bonus/);
  });

  it("says when it can't tell base from total cash, without picking one", () => {
    const r = suggestSalary({ min: 230000, max: 260000, basis: null, asksBase: true })!;
    expect(r.note).toMatch(/doesn't say whether this range is base or total cash/);
    expect(r.question).toMatch(/base or total cash/);
    expect(suggestSalary({ min: 230000, max: 260000, basis: "base", asksBase: true })!.question).toBeUndefined();
  });

  it("explains why a minimum question still gets an in-range answer (Understood)", () => {
    const r = suggestSalary({ floor: "220000", min: 235000, max: 250000, asksMinimum: true })!;
    expect(r.amount).toBe("$245,000");
    expect(r.note).toMatch(/Minimum question/);
  });

  it("asks the target, not the starting pay, when the posting gives only a starting pay (#2026)", () => {
    const r = suggestSalary({ floor: "140000", target: "180000", min: 150000, max: null, currency: "USD" })!;
    expect(r.amount).toBe("$180,000");
    expect(r.note).toContain("their pay starts at $150,000+, with no top posted");
    expect(r.note).not.toMatch(/max|\$150,000 – \$150,000/);
    // A floor above the starting pay is no reason to leave it blank: there is no max to be above.
    const f = suggestSalary({ floor: "160000", min: 150000, max: null })!;
    expect(f.amount).toBe("$160,000");
    expect(f.question).toBeUndefined();
    // Never below where their pay starts, and their number when the person gave none.
    expect(suggestSalary({ floor: "120000", target: "130000", min: 150000, max: null })!.amount).toBe("$150,000");
    expect(suggestSalary({ min: 150000, max: null })!.amount).toBe("$150,000");
    // Per-period asks divide the same yearly number.
    expect(suggestSalary({ target: "180000", min: 150000, max: null, per: "month" })!.amount).toBe("$15,000");
    // Base or total cash still gets checked.
    expect(suggestSalary({ target: "180000", min: 150000, max: null, asksBase: true })!.question).toMatch(/base or total cash/);
    expect(suggestSalary({ target: "180000", min: 150000, max: null, basis: "total", asksBase: true })!.amount).toBeNull();
  });

  it("caps the ask at a lone top and words it 'up to' (#2026)", () => {
    const r = suggestSalary({ floor: "140000", target: "200000", min: null, max: 180000 })!;
    expect(r.amount).toBe("$180,000");
    expect(r.note).toContain("their range: up to $180,000");
    expect(suggestSalary({ floor: "190000", min: null, max: 180000 })!.note).toContain("above their posted max (up to $180,000)");
  });

  it("states one number without a range, and never invents one", () => {
    const r = suggestSalary({ floor: "220000", target: "260000" })!;
    expect(r.amount).toBe("$260,000");
    expect(r.note).not.toMatch(/–|-\s*\$/);
    expect(suggestSalary({ floor: "220000" })!.amount).toBe("$220,000");
    expect(suggestSalary({})).toBeNull();
  });
});

describe("rangeBasis", () => {
  it("reads what the posted range covers", () => {
    expect(rangeBasis("Total cash compensation: $230k-$260k")).toBe("total");
    expect(rangeBasis("The range includes a target bonus.")).toBe("total");
    expect(rangeBasis("Base salary range: $100,000 - $140,000")).toBe("base");
    expect(rangeBasis("Salary: $100,000 - $140,000")).toBeNull();
  });

  it("reads 'inclusive of bonus' as total and 'exclusive of bonus' as base (#2546)", () => {
    expect(rangeBasis("The salary range for this role is $150,000 - $180,000, inclusive of bonus.")).toBe("total");
    expect(rangeBasis("Pay range: $150,000 - $180,000 (inclusive of commission).")).toBe("total");
    expect(rangeBasis("The salary range for this role is $150,000 - $180,000, exclusive of bonus.")).toBe("base");
    expect(rangeBasis("The salary range is $150,000 - $180,000 and is not inclusive of bonus.")).toBe("base");
    expect(rangeBasis("Salary: $150,000 - $180,000. Our offices are exclusive of pets.")).toBeNull();
  });

  it("reads 'Bonus is included in this range' as total cash (#1566)", () => {
    expect(rangeBasis("Salary range: $150,000 - $180,000. Bonus is included in this range.")).toBe("total");
    expect(rangeBasis("The pay range is $150,000 - $180,000. Commission is included in the range.")).toBe("total");
    expect(rangeBasis("$150k-$180k. Incentive pay is also reflected in the posted pay range.")).toBe("total");
    expect(rangeBasis("Base salary range: $150,000 - $180,000. Bonus is not included in this range.")).toBe("base");
    expect(rangeBasis("Base salary range: $150,000 - $180,000. Bonus is included in our total rewards package.")).toBe("base");
  });

  it("reads a range that doesn't include bonus as base, not total cash (#650)", () => {
    expect(rangeBasis("The base salary range is $150,000-$180,000. This range does not include bonus or equity.")).toBe("base");
    expect(rangeBasis("Base pay: $150k-$180k. The pay range doesn't include a bonus.")).toBe("base");
    expect(rangeBasis("Base salary $150k-$180k, excluding bonus")).toBe("base");
  });

  it("ignores a bonus in a benefits list (#650)", () => {
    expect(rangeBasis("Base pay range: $150k-$180k. Our total rewards include a bonus program.")).toBe("base");
    expect(rangeBasis("Perks include bonus eligibility and 401(k).")).toBeNull();
  });

  it("ignores a package or benefits line that lists base salary and bonus (#815)", () => {
    expect(rangeBasis("Our total rewards package includes base salary, bonus and equity. The base salary range is $150k-$180k.")).toBe("base");
    expect(rangeBasis("Benefits include a competitive salary, annual bonus and 401(k). Base pay range: $150k-$180k.")).toBe("base");
    expect(rangeBasis("Our compensation package includes a bonus and equity. Salary: $150k-$180k.")).toBeNull();
    expect(rangeBasis("The package range shown includes base salary and bonus.")).toBe("total");
  });

  it.each([
    "Our salary ranges include base salary and target bonus.",
    "This range includes base pay plus bonus.",
    "The pay range includes base salary and on-target commission.",
    "The range above reflects base salary plus target incentive.",
    "The range shown includes base salary, bonus and equity.",
    "The range is base + bonus.",
    "On-target earnings: $150,000 - $200,000",
    "Total compensation range: $200,000 - $250,000",
    "Total target compensation: $180,000 - $220,000",
  ])("reads %s as total cash (#690)", (posting) => {
    expect(rangeBasis(posting)).toBe("total");
  });

  it("reads total cash when the add-on words are about equity, not the bonus (#937)", () => {
    expect(rangeBasis("The salary range for this position is $200,000 - $250,000. This range includes base salary and target bonus, in addition to equity and a comprehensive benefits package.")).toBe("total");
    expect(rangeBasis("This range includes base salary and target bonus; equity is granted separately.")).toBe("total");
    expect(rangeBasis("The range includes base and bonus, on top of equity.")).toBe("total");
  });

  it("keeps a bonus the posting puts outside the range as base (#937)", () => {
    expect(rangeBasis("In addition to the base salary range above, this role includes a bonus.")).toBe("base");
    expect(rangeBasis("The base salary range is $150k-$180k; commissions are paid separately.")).toBe("base");
    expect(rangeBasis("Base pay range $150k-$180k, separate from any bonus.")).toBe("base");
  });

  it("keeps a bonus paid on top of the range as base (#690)", () => {
    expect(rangeBasis("Base salary range: $150k-$180k. This role is eligible for a bonus in addition to base salary.")).toBe("base");
    expect(rangeBasis("The base salary range is $150k-$180k, and the bonus is paid separately.")).toBe("base");
    expect(rangeBasis("Base pay range: $150k-$180k. The range does not reflect bonus or commission.")).toBe("base");
    expect(rangeBasis("Base salary range: $150k-$180k. We offer competitive total compensation and great benefits.")).toBe("base");
  });

  it.each([
    "Base salary range: $150K - $180K + bonus + equity.",
    "The base salary range is $150k-$180k plus bonus and equity.",
    "Salary range: $150,000 - $180,000 base + bonus + equity",
    "Pay: $150k-$180k base plus commission.",
  ])("reads %s as base: the bonus is added after the range (#1425)", (posting) => {
    expect(rangeBasis(posting)).toBe("base");
  });

  it.each([
    "Salary range: $150,000 - $180,000 + bonus",
    "Pay: $150k-$180k plus commission.",
    "Compensation: $150k - $180k + annual bonus + equity",
    "$150,000-$180,000 plus a performance bonus",
    // A comma, a period word or a currency code between the amount and the plus (#1602).
    "The salary range for this role is $150,000 - $180,000 per year, plus bonus and equity.",
    "Pay: $150k-$180k, plus bonus.",
    "$150,000 - $180,000 annually + bonus",
    "$150,000 - $180,000 USD + annual bonus",
    "$150k-$180k/yr + commission",
  ])("reads %s as base: the bonus is added after the amount, word base or not (#1528)", (posting) => {
    expect(rangeBasis(posting)).toBe("base");
  });

  it.each([
    "Salary range: $150,000 - $180,000 + 15% bonus",
    "Salary range: $150,000 - $180,000 plus 20% target bonus",
    "Salary: $150,000 - $180,000 plus an annual performance bonus",
    "Pay range: $70/hr - $90/hr + bonus",
    "Pay: $70 - $90 per hour plus commission",
  ])("reads %s as base: a percent, two describing words or an hourly period before the bonus (#2362)", (posting) => {
    expect(rangeBasis(posting)).toBe("base");
  });

  it("still reads total cash wording first, and a bonus in a benefits list says nothing (#1528)", () => {
    expect(rangeBasis("On-target earnings: $150k + commission")).toBe("total");
    expect(rangeBasis("Salary: $150k-$180k. Benefits include a bonus plus 401(k).")).toBeNull();
    expect(rangeBasis("Salary: $150k-$180k per year. Plus bonus eligibility is reviewed later.")).toBeNull();
    expect(rangeBasis("Salary: $150k-$180k, plus great benefits.")).toBeNull();
  });

  it("keeps a bonus the role is also eligible for as base (#1074)", () => {
    expect(rangeBasis("The base salary range for this role is $150,000 - $180,000. You will also be eligible for additional compensation, including an annual bonus and equity.")).toBe("base");
    expect(rangeBasis("Base salary range: $150k-$180k. This position is eligible for incentive compensation, including an annual bonus.")).toBe("base");
    expect(rangeBasis("Base pay range: $150k-$180k. Other compensation may include a performance bonus.")).toBe("base");
    expect(rangeBasis("Salary: $150k-$180k. You may also be eligible for compensation including a bonus.")).toBeNull();
    expect(rangeBasis("The range also includes a target bonus.")).toBe("total");
    expect(rangeBasis("Total compensation of $200,000 - $250,000 also includes a target bonus.")).toBe("total");
  });

  it("reads a total compensation line about the whole offer as not naming the range (#927)", () => {
    expect(rangeBasis("The base salary range for this role is $150,000 - $200,000. Total compensation also includes an annual bonus and equity.")).toBe("base");
    expect(rangeBasis("Base pay range: $150k-$180k. Total pay includes a performance bonus.")).toBe("base");
    expect(rangeBasis("Total compensation of $200,000 - $250,000 includes a target bonus.")).toBe("total");
    expect(rangeBasis("The total compensation range includes a target bonus.")).toBe("total");
  });

  it.each([
    "Base Salary Range: $150,000 to $180,000. Total target compensation includes bonus.",
    "Base pay range: $150,000 - $180,000. Total target cash compensation includes an annual bonus.",
    "The base salary range is $150,000 - $180,000. Your total target compensation will include a bonus.",
  ])("reads %s as base: total target compensation is the whole offer (#1438)", (posting) => {
    expect(rangeBasis(posting)).toBe("base");
  });

  it("still reads total target compensation with the amount as total (#1438)", () => {
    expect(rangeBasis("Total target compensation of $200,000-$250,000 includes base and bonus.")).toBe("total");
    expect(rangeBasis("Total target compensation range of $200,000-$250,000 includes bonus.")).toBe("total");
  });

  it("reads total cash or OTE only where it names the range (#795)", () => {
    expect(rangeBasis("The base salary range for this role is $150,000 - $180,000. Beyond base pay, this role is eligible for an annual bonus, so total cash compensation may be higher.")).toBe("base");
    expect(rangeBasis("The base salary range is $150,000 - $180,000. This range is not OTE.")).toBe("base");
    expect(rangeBasis("Base salary range: $150k-$180k. Total cash isn't capped for top performers.")).toBe("base");
    expect(rangeBasis("OTE $200,000 - $250,000")).toBe("total");
    expect(rangeBasis("Total cash range is $230k to $260k.")).toBe("total");
    expect(rangeBasis("Total Cash\n$200,000 - $250,000")).toBe("total");
    expect(rangeBasis("Compensation (OTE): $180k - $220k")).toBe("total");
  });
});

describe("asksBase", () => {
  it("is base only when the question doesn't add bonus or commission (#650)", () => {
    expect(asksBase("Expected base salary")).toBe(true);
    expect(asksBase("Expected annual compensation (base + bonus)")).toBe(false);
    expect(asksBase("Desired base plus commission")).toBe(false);
    expect(asksBase("Salary expectations")).toBe(false);
  });
  it.each(["What are your base salary and bonus expectations?", "Expected base salary plus commission (OTE)", "Desired base pay + bonus"])(
    "a word between base and the bonus still means total pay: %s (#1060)",
    (q) => expect(asksBase(q)).toBe(false),
  );
  it.each([
    "What are your total compensation expectations (base, bonus)?",
    "Expected base salary, bonus and equity",
    "What are your salary expectations (base/bonus)?",
    "Base salary / bonus expectations",
  ])("a comma or slash between base and the bonus means total pay too: %s (#1704)", (q) => expect(asksBase(q)).toBe(false));
  it("still reads base when the comma leads somewhere else (#1704)", () => {
    expect(asksBase("Expected base salary, in USD")).toBe(true);
    expect(asksBase("Desired base salary (annual, before bonus)")).toBe(true);
  });
  it.each([
    "What are your OTE expectations (base + variable)?",
    "Expected base plus incentive",
    "Desired base salary including bonus",
    "Expected base salary, including bonus",
    "Base pay (incl. bonus) expectations",
    "Base and variable compensation expectations",
  ])("incentive, variable pay and 'including' mean total pay too: %s (#1713)", (q) => expect(asksBase(q)).toBe(false));
  it("still reads base when bonus is left out (#1713)", () => {
    expect(asksBase("Desired base salary, excluding bonus")).toBe(true);
    expect(asksBase("Expected base salary before incentive")).toBe(true);
    expect(asksBase("Expected base salary (variable pay is separate)")).toBe(true);
  });
  it.each([
    "Desired base pay, bonus not included",
    "Expected base salary, commission separate",
    "Expected base salary, bonus excluded",
    "Base salary expectations, bonus excluded",
    "Desired base salary, bonus is paid separately",
    "Expected base pay (bonus aside)",
  ])("a bonus the next words leave out is still a base ask: %s (#2060)", (q) => expect(asksBase(q)).toBe(true));
  it("still reads total pay when the left-out word belongs to something else (#2060)", () => {
    expect(asksBase("Expected base and bonus, excluding equity")).toBe(false);
    expect(asksBase("Expected base salary, bonus and equity")).toBe(false);
  });
  it("keeps the #650 guard for a 'bonus not included' question against a total-cash range (#2060)", () => {
    const q = "Desired base pay, bonus not included";
    const r = suggestSalary({ min: 200000, max: 250000, basis: "total", asksBase: asksBase(q) })!;
    expect(r.amount).toBeNull();
  });
  it("leaves the field filled for a base + variable question against a total-cash range (#1713)", () => {
    const q = "What are your OTE expectations (base + variable)?";
    const r = suggestSalary({ min: 200000, max: 250000, basis: "total", asksBase: asksBase(q) })!;
    expect(r.amount).toBe("$240,000");
  });
  it("leaves the field filled for a base, bonus question against a total-cash range (#1704)", () => {
    const q = "What are your total compensation expectations (base, bonus)?";
    const r = suggestSalary({ floor: "180,000", target: "230,000", min: 200000, max: 250000, basis: "total", asksBase: asksBase(q) })!;
    expect(r.amount).not.toBeNull();
  });
});

describe("isSalaryQuestion", () => {
  it.each([
    "What pay range are you targeting?",
    "Pay range you're seeking",
    "What base pay are you targeting?",
    "What range are you targeting for base pay?",
    "Target pay",
    "What's your ideal pay?",
    "What is your pay range?",
  ])("reads %s as a salary ask (#1437)", (q) => expect(isSalaryQuestion(q)).toBe(true));

  it.each([
    "Describe how you pay attention to detail.",
    "What is your current base pay?",
    "Does the posted pay range work for you?",
    "Describe your experience setting pay ranges for a sales team.",
    "What are you looking for in your next role (team, growth, pay)?",
  ])("does not read %s as a salary ask (#1437)", (q) => expect(isSalaryQuestion(q)).toBe(false));

  it.each([
    "Comp expectations",
    "Desired comp",
    "Total comp expectations",
    "What's your target comp?",
    "What are your comp expectations for this role?",
    "What's your ideal base?",
    "Target base",
    "Current comp expectations",
  ])("reads %s as a salary ask (#2257)", (q) => {
    expect(isSalaryQuestion(q)).toBe(true);
    expect(asksOnlyPay(q)).toBe(true);
  });

  it.each([
    "What is your current comp?",
    "Do you expect comp time for weekend on-call?",
    "Describe your experience administering workers' comp claims.",
    "What comp plans have you designed for sales teams?",
    "Comp history",
    "Does the posted comp range work for you?",
  ])("does not read %s as a salary ask (#2257)", (q) => expect(isSalaryQuestion(q)).toBe(false));

  it("knows salary asks, not salary history", () => {
    expect(isSalaryQuestion("What is your desired base salary?")).toBe(true);
    expect(isSalaryQuestion("What is your base salary expectation?")).toBe(true);
    expect(isSalaryQuestion("What is your current salary?")).toBe(false);
  });

  it("still sees the ask when the prompt mentions history or a current range (#640)", () => {
    expect(isSalaryQuestion("What are your salary expectations? We do not ask about salary history.")).toBe(true);
    expect(isSalaryQuestion("What is your expected salary? Our range is listed in the current posting.")).toBe(true);
    expect(isSalaryQuestion("Expected salary (our current range is in the posting)")).toBe(true);
    expect(isSalaryQuestion("What are your compensation expectations?\nLast day to apply is Friday.")).toBe(true);
  });

  it("still sees the ask when the prompt says it doesn't need past pay (#652)", () => {
    expect(isSalaryQuestion("Desired salary (we do not need your current salary)")).toBe(true);
    expect(isSalaryQuestion("Expected salary (current salary not required)")).toBe(true);
    expect(isSalaryQuestion("What are your salary expectations? Please don't include your current compensation.")).toBe(true);
    expect(isSalaryQuestion("Desired compensation, we won't ask for your previous salary")).toBe(true);
    expect(isSalaryQuestion("What is your current salary? This is optional.")).toBe(false);
  });

  it("leaves out questions about the person's own past pay (#640)", () => {
    for (const q of ["Salary history", "What was your previous base salary?", "What is your most recent compensation?", "What was your salary at your last job?", "Please share your compensation history."])
      expect(isSalaryQuestion(q)).toBe(false);
  });

  it("reads current salary expectations or requirements as an ask, not past pay (#1297)", () => {
    for (const q of ["What are your current salary expectations?", "What are your current compensation expectations for this role?", "Please share your current salary requirements.", "What are your current base salary expectations?"])
      expect(isSalaryQuestion(q), q).toBe(true);
    for (const q of ["What is your current salary?", "What is your current base salary? We also ask about expectations below."]) expect(isSalaryQuestion(q), q).toBe(false);
  });

  it("leaves out yes/no questions about their posted range (#687)", () => {
    for (const q of [
      "Are you comfortable with the posted salary range for this role?",
      "Is the compensation range listed acceptable to you?",
      "Does the salary range above work for you?",
      "Do you agree the stated pay range meets your needs?",
    ])
      expect(isSalaryQuestion(q)).toBe(false);
  });

  it("still sees asks phrased as a yes/no or with other words (#687)", () => {
    for (const q of ["Would you share your salary expectations?", "Can you tell us your desired compensation?", "Wage expectations", "How much do you expect to earn?", "What is your expected salary range?"])
      expect(isSalaryQuestion(q)).toBe(true);
    expect(isSalaryQuestion("What is your current hourly wage?")).toBe(false);
  });

  it("leaves out questions that only mention pay (#712)", () => {
    for (const q of [
      "Describe a time you negotiated compensation for your team.",
      "Do you have experience designing compensation tools?",
      "Have you ever filed a workers' compensation claim?",
      "Are you willing to relocate? This role's salary is set for NYC.",
      "How did you hear about this role? (Salary transparency note: range $X-$Y)",
    ])
      expect(isSalaryQuestion(q)).toBe(false);
  });

  it("still sees short labels and asks for their own number (#712)", () => {
    for (const q of ["Salary", "Salary (USD)", "Compensation", "Please share your compensation range.", "What salary are you looking for?", "Annual salary you are seeking"])
      expect(isSalaryQuestion(q)).toBe(true);
  });
});

describe("isSalaryQuestion (#813)", () => {
  it.each([
    "What are you hoping to make in this role?",
    "How much would you like to earn?",
    "What are you looking to earn annually?",
    "How much do you want to make in your next role?",
    "What do you need to make to accept an offer?",
  ])("reads %s as a salary ask", (q) => {
    expect(isSalaryQuestion(q)).toBe(true);
  });

  it.each([
    "What impact do you hope to make in your first 90 days?",
    "What difference do you want to make here?",
    "We are looking to make a hire quickly. When can you start?",
    "What change would you like to make to our design system?",
    "Are you hoping to make a move into management?",
  ])("leaves %s alone", (q) => {
    expect(isSalaryQuestion(q)).toBe(false);
  });
});

describe("isSalaryQuestion (#1069)", () => {
  it.each([
    "What matters most to you in a compensation package besides salary?",
    "What questions do you have about compensation?",
    "What motivates you more: compensation or mission?",
    "What are you looking for in your next role? (team, compensation, growth)",
  ])("leaves %s to the written answer", (q) => {
    expect(isSalaryQuestion(q)).toBe(false);
  });

  it.each([
    "What salary are you looking for?",
    "What compensation are you seeking?",
    "What salary would you need to make a move?",
    "What salary range would you accept?",
    "Target base salary",
    "What are you looking for in terms of base salary?",
  ])("still reads %s as a salary ask", (q) => {
    expect(isSalaryQuestion(q)).toBe(true);
  });
});

describe("isSalaryQuestion (#1192)", () => {
  it.each([
    "How much do you expect to be paid?",
    "How much do you expect to get paid in this role?",
    "What would you need to be paid to accept an offer?",
    "What pay are you looking for?",
    "What hourly rate would you accept?",
    "What rate are you seeking for this contract?",
  ])("reads %s as a salary ask", (q) => {
    expect(isSalaryQuestion(q)).toBe(true);
  });

  it.each([
    "Do you expect to be paid for the take-home assignment?",
    "Are you comfortable being paid on a biweekly schedule?",
    "What do you think about pay transparency laws?",
    "What rate of growth have you driven in past roles?",
    "We are looking for someone who can pay close attention to detail. Describe your process.",
    "Would you expect to be paid weekly or monthly?",
  ])("leaves %s alone", (q) => {
    expect(isSalaryQuestion(q)).toBe(false);
  });

  it("reads the period from the new wordings", () => {
    expect(askPer("What hourly rate would you accept?")).toBe("hour");
    expect(askPer("How much do you expect to be paid per month?")).toBe("month");
  });
});

describe("isSalaryQuestion (#718)", () => {
  it("leaves out yes/no range checks that mention expectations", () => {
    for (const q of ["Does the salary range of $120k-$150k meet your expectations?", "Is your salary expectation within the posted range?", "Do your compensation expectations align with the range above?"])
      expect(isSalaryQuestion(q), q).toBe(false);
  });

  it("leaves out What questions about pay work", () => {
    for (const q of ["What compensation tools have you built?", "What is your experience with compensation benchmarking?", "What experience do you have running payroll and salary reviews?", "What is your compensation philosophy as a manager?"])
      expect(isSalaryQuestion(q), q).toBe(false);
  });

  it("still sees asks that mention experience or a range", () => {
    for (const q of ["Based on your experience, what are your salary expectations?", "What salary would you expect, given your experience?", "Can you provide your expected salary range?", "What salary are you seeking for this role?", "Minimum salary you would accept", "Lowest base salary you would consider"])
      expect(isSalaryQuestion(q), q).toBe(true);
  });
});

describe("salary note wording", () => {
  it("states the three rules with why, using the real numbers (Understood)", () => {
    const r = suggestSalary({ floor: "220000", target: "260000", min: 235000, max: 250000, asksMinimum: true })!;
    expect(r.amount).toBe("$245,000");
    expect(r.note).toBe(
      [
        "How Lookout picked $245,000 (their range: $235,000 – $250,000)",
        "• Top quarter of their range ($245,000). You start high, and they still have room to come down to a number you'd take.",
        "• Your target, if it's inside their range. It's your number, and they can afford it.",
        "• Never below your floor ($220,000) or above their max ($250,000). Your walk-away number isn't your ask, and asking over budget gets you screened out.",
        "• Minimum question: still answered inside their range. Naming less than they budgeted leaves money on the table.",
      ].join("\n"),
    );
  });
});

describe("hourly and monthly salary questions (#949)", () => {
  it.each([
    ["What are your hourly wage expectations?", "hour"],
    ["Expected salary (per hour)", "hour"],
    ["Desired pay rate ($/hr)", "hour"],
    ["Salary expectations (hourly)", "hour"],
    ["What is your desired monthly salary?", "month"],
    ["Expected salary per month", "month"],
    ["Weekly pay expectations", "week"],
    ["Desired salary", null],
    ["Desired annual salary (paid monthly)", null],
    ["Salary expectations, paid bi-weekly", null],
    // "Annual" on a bonus, 13th month or hours is not the pay period (#1565).
    ["What is your expected monthly salary (excluding annual bonus)?", "month"],
    ["Expected monthly gross salary, including annual 13th month?", "month"],
    ["Desired hourly rate (W2, about 2,000 hours annually)", "hour"],
    ["Expected monthly salary? We also pay an annual bonus.", "month"],
    ["Hourly rate expected (1,800 annual hours)", "hour"],
    ["Expected salary per month, before the annual raise", "month"],
    ["Annual salary expectation (we pay monthly)", null],
    ["Expected salary, including annual bonus", null],
  ])("%s asks per %s", (q, per) => {
    expect(askPer(q)).toBe(per);
  });

  it("divides the yearly ask down and shows where it came from", () => {
    const r = suggestSalary({ floor: "150k", min: 160000, max: 200000, per: "hour" });
    expect(r?.amount).toBe("$91");
    expect(r?.note).toContain("$190,000 a year divided by 2,080 working hours: $91 per hour");
    expect(suggestSalary({ floor: "150k", min: 160000, max: 200000, per: "month" })?.amount).toBe("$15,833");
    expect(suggestSalary({ target: "156k", per: "week" })?.amount).toBe("$3,000");
    // #2582
    const f = suggestSalary({ floor: "150k", min: 160000, max: 200000, per: "fortnight" });
    expect(f?.amount).toBe("$7,308");
    expect(f?.note).toContain("$190,000 a year divided by 26 fortnights: $7,308 per fortnight");
  });

  it("never rounds a rate under the floor or over their max (#2077)", () => {
    const atFloor = suggestSalary({ floor: "150000", min: 120000, max: 150000, per: "hour" });
    expect(atFloor?.amount).toBe("$73");
    expect(atFloor?.note).toContain("rounded up to stay at or above your floor ($150,000)");
    const atMax = suggestSalary({ target: "185000", min: 100000, max: 185000, per: "hour" });
    expect(atMax?.amount).toBe("$88");
    expect(atMax?.note).toContain("rounded down to stay within their max ($185,000)");
    // Weekly, and the floor with no posted range.
    expect(suggestSalary({ floor: "150010", per: "week" })?.amount).toBe("$2,885");
    // Nothing to fix: plain rounding stays.
    expect(suggestSalary({ floor: "150k", min: 160000, max: 200000, per: "hour" })?.note).not.toContain("rounded");
  });

  it("keeps a blank answer blank and a yearly question yearly", () => {
    expect(suggestSalary({ floor: "250k", min: 160000, max: 200000, per: "hour" })?.amount).toBeNull();
    expect(suggestSalary({ floor: "150k", min: 160000, max: 200000 })?.amount).toBe("$190,000");
  });

  it("names the converted amount in the base-or-total question", () => {
    const r = suggestSalary({ min: 160000, max: 200000, asksBase: true, per: "hour" });
    expect(r?.question).toContain("$91 per hour as base");
  });
});

describe("rate wording is a salary ask (#953)", () => {
  it.each(["Desired hourly rate", "What is your expected hourly rate?", "Hourly rate expectation", "Expected rate per hour", "Rate expectations (USD/hour)"])(
    "%s is answered per hour",
    (q) => {
      expect(askPer(q)).toBe("hour");
      expect(isSalaryQuestion(q)).toBe(true);
      expect(suggestSalary({ floor: "150k", min: 160000, max: 200000, per: askPer(q) })?.amount).toBe("$91");
    },
  );
  it("a yes/no check on the posted rate is still not an ask", () => {
    expect(isSalaryQuestion("Are you comfortable with the posted hourly rate?")).toBe(false);
  });
});

describe("a negated period is not the ask's period (#974)", () => {
  it.each(["Desired salary (this role is salaried, not hourly)", "Expected compensation (non-hourly)", "Salary expectations, not per hour", "Desired pay (non-monthly)"])("%s is a year", (q) => {
    expect(askPer(q)).toBeNull();
  });
  it("still reads a real period", () => {
    expect(askPer("Desired hourly rate (not salaried)")).toBe("hour");
  });
});

describe("a period negated with a word between is not the ask's period (#2058)", () => {
  it.each([
    "What are your salary expectations? This is a salaried role, not paid hourly.",
    "Desired salary (this position is not paid hourly)",
    "Expected salary (this is not an hourly role)",
    "Desired annual salary, rather than hourly",
  ])("%s is a year", (q) => {
    expect(askPer(q)).toBeNull();
  });
  it("still reads an hourly ask that rules out a salary", () => {
    expect(askPer("Desired hourly rate (not a monthly salary)")).toBe("hour");
  });
});

describe("words about hours or contract length are not the pay period (#1002)", () => {
  it.each([
    ["What are your salary expectations for this full-time, 40 hours per week role?", null],
    ["Expected salary (full-time, 40 hours a week)", null],
    ["Desired salary (37.5 hrs/week)", null],
    ["Salary expectations for a 5 days a week, on-site role", null],
    ["What is your desired hourly rate? This contract is expected to last a year.", "hour"],
    ["Hourly rate for a contract lasting about a year", "hour"],
    ["What is your expected semi-monthly salary?", null],
    ["Expected semimonthly pay", null],
    // #2564
    ["Desired salary? We pay twice a month.", null],
    ["Desired salary? Paid twice-monthly.", null],
    // #2582
    ["Expected pay per fortnight", "fortnight"],
    ["What is your expected fortnightly salary?", "fortnight"],
    ["Salary expectations (AUD, before tax, per fortnight)", "fortnight"],
    ["Desired pay ($/fortnight)", "fortnight"],
    ["Desired salary? We pay fortnightly.", null],
    ["Salary expectations, paid every fortnight", null],
    ["What are your salary expectations? You can start in a fortnight.", null],
    ["Expected annual salary? We need a fortnight's notice of your start.", null],
    ["Desired salary? Payroll runs twice monthly.", null],
    ["Desired annual salary? Paid twice per month.", null],
    ["Desired monthly salary? We pay twice a month.", "month"],
    ["Weekly pay for a role of 40 hours per week", "week"],
    ["Desired monthly salary for a contract that runs for a year", "month"],
    // #1156
    ["What is your desired hourly rate, based on 2,080 hours per year?", "hour"],
    ["Desired hourly rate (full time is 2,080 hours a year)", "hour"],
    ["Hourly rate (2080 hrs/yr)", "hour"],
    ["Expected salary for a full-time role (2,080 hours per year)", null],
    // #1248
    ["Desired hourly rate (6 month contract, may extend to a year)", "hour"],
    ["Hourly rate? The contract could run a year.", "hour"],
    ["Desired monthly rate (3 months, renewable a year at a time)", "month"],
    ["What are your salary expectations per year?", null],
    ["Expected pay, $ a year", null],
  ])("%s asks per %s", (q, per) => {
    expect(askPer(q)).toBe(per);
  });

  it("asks the yearly amount when the question only mentions working hours", () => {
    const q = "What are your salary expectations for this full-time, 40 hours per week role?";
    expect(suggestSalary({ floor: "150k", min: 160000, max: 200000, per: askPer(q) })?.amount).toBe("$190,000");
  });
});

describe("a year-end bonus or a year-long contract is not a yearly ask (#1060)", () => {
  it.each(["Expected hourly rate (plus a year-end bonus)", "What hourly rate do you want? This is a year-long contract."])("%s", (q) => {
    expect(askPer(q)).toBe("hour");
  });
  it("still reads a plain yearly ask", () => {
    expect(askPer("Desired salary, a year")).toBeNull();
    expect(askPer("What hourly rate, or what pay a year?")).toBeNull();
  });
});

describe('"/yr" after a space or "(" is a yearly ask (#1121)', () => {
  it.each(["Salary expectations (/yr) - paid monthly", "Salary expectations /year (we pay hourly for overtime)", "Desired base / yr, paid per month"])("%s", (q) => {
    expect(askPer(q)).toBeNull();
  });
  it("asks the yearly amount, not a twelfth of it", () => {
    expect(suggestSalary({ floor: "150k", min: 150000, max: 190000, per: askPer("Salary expectations (/yr) - paid monthly") })?.amount).toBe("$180,000");
  });
});

describe("day rate questions (#1194)", () => {
  it.each([
    ["Daily rate expectations", "day"],
    ["Rate expectations (daily)", "day"],
    ["Desired day rate (USD)", "day"],
    ["What is your expected rate per day?", "day"],
    ["Expected rate /day", "day"],
  ])("reads %s as a day rate ask", (q, per) => {
    expect(isSalaryQuestion(q)).toBe(true);
    expect(askPer(q)).toBe(per);
  });

  it.each([
    "Desired salary. This role is 8 hours a day, 5 days a week.",
    "What are your salary expectations? Describe your day-to-day as a design lead in another answer.",
    "Desired salary (this role is salaried, not daily)",
  ])("keeps %s a yearly ask", (q) => {
    expect(askPer(q)).toBe(null);
  });

  it("an hourly ask stays hourly", () => {
    expect(askPer("Desired hourly rate")).toBe("hour");
  });

  it("divides the yearly ask by 260 working days", () => {
    const r = suggestSalary({ min: 130000, max: 130000, per: "day" });
    expect(r?.amount).toBe("$500");
    expect(r?.note).toContain("260 working days");
  });
});

describe("askPer reads the period from the ask, not a side sentence (#1136)", () => {
  it.each([
    ["What is your desired hourly rate? Rates are reviewed once a year.", "hour"],
    ["What are your salary expectations? We will get back to you in a week.", null],
    ["What are your salary expectations? Please give an hourly figure.", "hour"],
    ["Desired salary. We pay monthly.", "month"],
    ["What are your salary expectations? This role is about 40 hours per week.", null],
    // A short instruction about the answer counts with no pay word (#1245).
    ["What are your salary expectations? Please answer monthly.", "month"],
    ["Desired salary? Monthly, before tax.", "month"],
    ["What are your salary expectations? Hourly is fine.", "hour"],
    ["What are your salary expectations? We review applications weekly and reply to everyone.", null],
    // "Per month" in an answer instruction (#1601).
    ["What is your expected salary? Please answer in USD per month.", "month"],
    ["What are your salary expectations? Answer per hour.", "hour"],
    ["What are your salary expectations? Enter the number in USD/month.", "month"],
    ["What are your salary expectations? Please answer in USD per year.", null],
    ["What are your salary expectations? The team meets once per week.", null],
    ["What are your salary expectations? Expect to work 20 hours per week.", null],
  ] as const)("%s", (q, per) => {
    expect(askPer(q)).toBe(per);
  });
});

describe("asks in thousands (#1188)", () => {
  it.each([
    ["Desired salary (in thousands, e.g. 150)", true],
    ["Salary expectations in K", true],
    ["What are your salary expectations in $K?", true],
    ["Expected base salary ($000s)", true],
    ["Desired annual compensation (thousands)", true],
    ["What are your salary expectations? We offer a 401(k) match.", false],
    ["What are your salary expectations?", false],
    ["Tell us about your thousands of users", false],
    // Other ways forms write the unit (#1488).
    ["Salary expectations (in 1000s)", true],
    ["Expected annual salary (thousands USD)", true],
    ["Desired salary (USD, thousands)", true],
    ["Salary expectation (£'000)", true],
    ["Desired salary in thousand USD", true],
    ["Desired salary ($ in thousands)", true],
    ["Desired salary (USD)", false],
    ["Do you have 401(k) experience?", false],
    // "K-12" is school grades, not thousands (#1557).
    ["What are your salary expectations for this role in K-12 education?", false],
    ["Desired salary for a teaching role in K–12", false],
    ["Salary expectations in K12 schools", false],
    ["Salary expectations in K, please", true],
    // A bare "000" in brackets (#1712).
    ["Expected salary ($000)", true],
    ["Salary expectations (£000)", true],
    ["Desired base (000)", true],
    ["Salary (USD 000)", true],
    ["Salary (000 USD)", true],
    ["Desired salary (e.g. 150000)", false],
    ["Salary expectations (100000-150000)", false],
    // A currency between "in" and the unit, and German forms' "TEUR" (#2399).
    ["Expected compensation in $000s", true],
    ["Expected salary in £000s", true],
    ["Expected salary in £'000", true],
    ["Expected salary in EUR k", true],
    ["Desired salary in USD thousands", true],
    ["Gross annual salary expectation (TEUR)", true],
    ["Salary expectation in T€", true],
    ["Expected salary in EUR", false],
    ["Expected salary in USD, e.g. 150000", false],
    ["Salary expectations in EUR kindly in full", false],
    // A k glued to the currency (#2404).
    ["Salary expectation in kEUR", true],
    ["Expected salary in kUSD", true],
    ["Expected salary (kCHF)", true],
    ["Expected salary (k USD, gross)", true],
    ["Prétentions salariales (k€ brut annuel)", true],
    ["Desired salary (k$)", true],
    ["Expected salary in k£", true],
    ["Expected 50k$ salary", false],
    ["Salary expectations, please include kcal", false],
    // A year after the unit, inside the brackets (#2603).
    ["Desired salary ($K, annual)", true],
    ["Desired salary ($K/yr)", true],
    ["Salary expectations (K/year)", true],
    ["Expected base (USD 000s per year)", true],
    ["Desired salary (annual)", false],
    ["Desired salary (USD/yr)", false],
  ])("%j -> %s", (prompt, want) => expect(asksThousands(prompt)).toBe(want));

  it.each([
    ["Salary expectation in kEUR", "EUR"],
    ["Expected salary (kCHF)", "CHF"],
    ["Expected salary in kGBP", "GBP"],
    ["Expected salary in kUSD", "USD"],
    ["Desired salary (k$)", "USD"],
  ])("%j asks in %s (#2404)", (prompt, want) => expect(askCurrency(prompt)).toBe(want));

  it("gives a yearly ask in thousands", () => {
    const r = suggestSalary({ floor: "150k", min: 160000, max: 180000, thousands: true });
    expect(r?.amount).toBe("175");
    expect(r?.note).toContain("asks in thousands, so $175,000 is entered as 175");
  });

  it("rounds down at their max and up at the floor (#2356)", () => {
    // $172,500 is 172.5 thousand: 173 would be over their max.
    const top = suggestSalary({ target: "172,500", min: 127500, max: 172500, thousands: true });
    expect(top?.amount).toBe("172");
    expect(top?.note).toContain("rounded down to stay within their max ($172,500)");
    // $152,400 is 152.4 thousand: 152 would be under the floor.
    const low = suggestSalary({ floor: "152,400", min: 120000, max: 160000, thousands: true });
    expect(low?.amount).toBe("153");
    expect(low?.note).toContain("rounded up to stay at or above your floor ($152,400)");
  });

  it("uses thousands for the floor or target when there is no range", () => {
    expect(suggestSalary({ target: "165k", thousands: true })?.amount).toBe("165");
  });

  it("leaves an hourly ask and a blank ask alone", () => {
    expect(suggestSalary({ min: 160000, max: 200000, per: "hour", thousands: true })?.amount).toBe("$91");
    expect(suggestSalary({ floor: "250k", min: 160000, max: 200000, thousands: true })?.amount).toBeNull();
  });

  it("names the number in thousands in the base check question", () => {
    const r = suggestSalary({ min: 160000, max: 200000, asksBase: true, thousands: true });
    expect(r?.amount).toBe("190");
    expect(r?.question).toContain("190 (thousands)");
  });
});

describe("salary asks with a period word before 'pay', and rates written p/h (#1376)", () => {
  it.each([
    ["Desired hourly pay", "hour"],
    ["Expected hourly pay", "hour"],
    ["Desired annual pay", null],
    ["Desired monthly pay", "month"],
    ["Desired weekly pay", "week"],
  ])("%s is a salary ask per %s (null is a year)", (p, per) => {
    expect(isSalaryQuestion(p)).toBe(true);
    expect(askPer(p)).toBe(per);
  });

  it.each(["Expected rate (p/h)", "Desired rate, $/h"])("%s asks per hour", (p) => {
    expect(isSalaryQuestion(p)).toBe(true);
    expect(askPer(p)).toBe("hour");
  });
});

describe("askPer: 'per mo' and 'per wk' (#1395)", () => {
  it.each([
    ["Salary expectations (per mo)", "month"],
    ["Desired pay per mth", "month"],
    ["Desired pay per wk", "week"],
    ["Expected salary, not per mo", null],
  ])("%s -> %s", (prompt, per) => {
    expect(askPer(prompt)).toBe(per);
  });
});

describe("askPer: short forms like 'p.m.', 'pcm' and 'p/d' (#1909)", () => {
  it.each([
    ["Expected salary (p.m.)", "month"],
    ["Expected salary in EUR p.m.", "month"],
    ["Expected salary p.m. gross", "month"],
    ["Expected salary (pcm)", "month"],
    ["Expected salary (p/m)", "month"],
    ["Expected salary /mth", "month"],
    ["Expected salary in EUR, like 5000 p.m.", "month"],
    ["Expected rate (p.h.)", "hour"],
    ["Expected rate (p/d)", "day"],
    ["Expected rate (p.d.)", "day"],
    ["Expected rate (p.w.)", "week"],
    ["Expected rate (p/w)", "week"],
    ["Expected salary (p.a.)", null],
    // A clock time, a degree and working hours are not the pay period.
    ["Interviews are at 3 p.m. What are your salary expectations?", null],
    ["Interviews are at 10:30 p.m. What are your salary expectations?", null],
    ["Expected salary (Ph.D. holders)", null],
    ["Expected salary, 40 hours p.w.", null],
  ])("%s -> %s", (prompt, per) => {
    expect(askPer(prompt)).toBe(per);
  });
});

describe("rangeBasis: base only, not bonus, is base (#1487)", () => {
  it.each([
    "The salary range for this role is $150,000 - $180,000. This range includes base salary only, not bonus or equity.",
    "This range reflects base pay only, not commission or bonus.",
    "Base salary range: $150,000 - $180,000. The range reflects base pay only and not bonus or equity.",
    "The pay range includes base salary; bonus and equity are separate.",
    "The pay range covers base salary; bonus, equity and benefits are separate.",
  ])("reads %s as base", (posting) => {
    expect(rangeBasis(posting)).toBe("base");
  });

  it("still reads a range that includes the bonus as total", () => {
    expect(rangeBasis("This range includes base salary and target bonus; equity is granted separately.")).toBe("total");
    expect(rangeBasis("The range includes base salary and bonus only, not equity.")).toBe("total");
  });

  it("gives a base question an amount on a base-only range", () => {
    const basis = rangeBasis("The salary range for this role is $150,000 - $180,000. This range includes base salary only, not bonus or equity.");
    expect(suggestSalary({ min: 150_000, max: 180_000, basis, asksBase: asksBase("What is your desired base salary?") })?.amount).not.toBeNull();
  });
});

describe("rangeBasis: a range that leaves the bonus out is base (#1411)", () => {
  it("reads a range that does not include or excludes bonus as base", () => {
    expect(rangeBasis("The salary range for this role is $150,000 to $180,000 and does not include bonus or equity.")).toBe("base");
    expect(rangeBasis("This range excludes commission. $120,000 - $140,000.")).toBe("base");
    expect(rangeBasis("Pay range: $150,000 - $180,000. This range doesn't include incentive pay.")).toBe("base");
  });

  it("still reads total and unknown the same", () => {
    expect(rangeBasis("The range of $200,000 - $250,000 includes base and bonus.")).toBe("total");
    expect(rangeBasis("Salary: $150,000 - $180,000.")).toBe(null);
    // A bonus left out of a benefits list, not the pay, says nothing about the range.
    expect(rangeBasis("Salary: $150,000 - $180,000. Our perks don't include a company car.")).toBe(null);
  });
});

describe("rangeBasis: a total compensation package heading over benefits is not total cash (#1556)", () => {
  const base = "The base salary range for this position is $150,000 - $180,000.";
  it.each([
    "Our total compensation package: medical, dental, 401(k) match and paid time off.",
    "Total compensation package: medical, dental, vision.",
    "Total rewards and benefits: medical, dental.",
    "Total compensation: our package covers medical and dental.",
  ])("reads base when a benefits line says %s", (benefits) => {
    expect(rangeBasis(`${base}\n${benefits}`)).toBe("base");
    expect(rangeBasis(`${benefits}\n${base}`)).toBe("base");
  });
  it("still reads a total heading that gives the amount", () => {
    expect(rangeBasis("Total compensation package: $200,000 - $250,000")).toBe("total");
    expect(rangeBasis("Total compensation range: $200,000 - $250,000")).toBe("total");
    expect(rangeBasis(`Total compensation: $200,000 - $250,000.\n${base}`)).toBe("total");
    expect(rangeBasis("Total compensation:\n$200,000 - $250,000")).toBe("total");
  });
  it("fills a base-salary question from the base range", () => {
    const posting = `${base}\nOur total compensation package: medical, dental, 401(k).`;
    const r = suggestSalary({ floor: "140,000", min: 150000, max: 180000, basis: rangeBasis(posting), asksBase: asksBase("Desired base salary") })!;
    expect(r.amount).not.toBeNull();
    expect(r.note).not.toMatch(/total cash/);
  });
});

describe("salary asks: OTE, on-target earnings and weekly or monthly rates (#1722)", () => {
  it.each([
    "Expected OTE",
    "What are your OTE expectations?",
    "OTE expectations (USD)",
    "Desired on-target earnings",
    "What are your on target earnings expectations?",
    "Desired weekly rate",
    "Expected monthly rate",
    "Annual rate expectations",
  ])("reads %s as a salary ask", (q) => {
    expect(isSalaryQuestion(q)).toBe(true);
  });
  it.each([
    "What is your current OTE?",
    "What was your OTE in your last role?",
    "Previous on-target earnings",
    "What is your rate?",
    "Do you vote in local elections?",
    "Describe your experience building OTE plans for a sales team.",
  ])("does not read %s as an ask for the person's number", (q) => {
    expect(isSalaryQuestion(q)).toBe(false);
  });
  it("reads the period of a weekly or monthly rate", () => {
    expect(askPer("Desired weekly rate")).toBe("week");
    expect(askPer("Expected monthly rate")).toBe("month");
  });
});

describe("salary asks: remuneration and CTC (#1753)", () => {
  it.each([
    "Remuneration expectations",
    "Expected remuneration",
    "What remuneration are you seeking?",
    "Desired remuneration package",
    "What is your expected CTC?",
    "Expected CTC (INR)",
    "Expected CTC in lakhs per annum",
  ])("reads %s as a salary ask", (q) => {
    expect(isSalaryQuestion(q)).toBe(true);
  });
  it.each([
    "Current remuneration",
    "What is your current CTC?",
    "Current CTC (INR)",
    "What was your remuneration in your last role?",
    "Describe your experience building remuneration frameworks.",
    "Remuneration history",
  ])("does not read %s as an ask for the person's number", (q) => {
    expect(isSalaryQuestion(q)).toBe(false);
  });
});

describe("askCurrency (#1796)", () => {
  it.each([
    ["What are your salary expectations in GBP?", "GBP"],
    ["Expected annual salary (€)", "EUR"],
    ["Desired salary (£'000)", "GBP"],
    ["Expected base salary in euros", "EUR"],
    ["Salary expectation (CHF)", "CHF"],
    ["Desired salary (C$)", "CAD"],
    ["Expected salary in AU$", "AUD"],
    ["Expected CTC in INR", "INR"],
    ["Salary expectations (SEK)", "SEK"],
    ["Expected salary (USD)", "USD"],
    ["Desired salary ($000)", "USD"],
    ["Expected salary, in USD or EUR", "USD"],
    ["What are your salary expectations?", null],
    ["Expected salary for this European role", null],
    // #1907
    ["Expected salary (MYR)", "MYR"],
    ["Salary expectations in KRW", "KRW"],
    ["Expected salary (THB)", "THB"],
    ["Expected salary (TWD)", "TWD"],
    ["Desired salary (IDR)", "IDR"],
    ["Expected salary (RON)", "RON"],
    ["Expected salary in TRY", "TRY"],
    ["Expected monthly salary (PHP)", "PHP"],
    ["Salary expectations (SAR)", "SAR"],
    ["Desired salary in zł", "PLN"],
    ["Salary expectations (₪)", "ILS"],
    ["Salary expectations (₩)", "KRW"],
    ["Expected salary in won", "KRW"],
    ["Expected salary (₺)", "TRY"],
    ["Expected salary (₦)", "NGN"],
    ["Expected salary (R$)", "BRL"],
    ["Expected salary in reais", "BRL"],
    ["Salary expectations in yuan", "CNY"],
    ["Expected salary in rand", "ZAR"],
    ["Expected salary (kronor)", "KRONOR"],
    ["Salary expectation in kr", "KR"],
    ["Salary expectations in pesos", "PESOS"],
    // A "$" beside another dollar code is that currency (#2044).
    ["Salary expectations ($CAD)", "CAD"],
    ["Expected salary in CAD $", "CAD"],
    ["Desired salary (AUD $)", "AUD"],
    ["Expected base salary ($ AUD)", "AUD"],
    ["Salary expectations (MXN $)", "MXN"],
    ["Expected salary in $NZD", "NZD"],
    ["Expected salary ($SGD)", "SGD"],
    ["Desired pay (USD $)", "USD"],
    ["Expected rate ($ per hour)", "USD"],
    ["Expected salary ($CAD or USD)", "USD"],
    // Words, not currencies.
    ["Please try to give your expected salary", null],
    ["Expected salary for a PHP developer role", null],
    ["What salary have you won in negotiations before?", null],
    ["Your real salary expectations", null],
  ])("%s asks in %s", (q, code) => {
    expect(askCurrency(q)).toBe(code);
  });
});

describe("suggestSalary: a question in another currency (#1796)", () => {
  const me = { floor: "150k", target: "170k" };
  it("leaves the dollar target out of a GBP question, and asks", () => {
    const r = suggestSalary({ ...me, min: null, max: null, currency: null, asksIn: "GBP" });
    expect(r?.amount).toBeNull();
    expect(r?.question).toContain("What do you want to ask for, in GBP?");
  });

  it("leaves it out with a dollar range posted too, and in thousands", () => {
    expect(suggestSalary({ ...me, min: 150_000, max: 190_000, currency: "USD", asksIn: "EUR" })?.amount).toBeNull();
    expect(suggestSalary({ ...me, min: null, max: null, currency: null, asksIn: "GBP", thousands: true })?.amount).toBeNull();
  });

  it("a range posted in the same other currency keeps its own note, with the range", () => {
    const r = suggestSalary({ ...me, min: 80_000, max: 95_000, currency: "GBP", asksIn: "GBP" });
    expect(r?.amount).toBeNull();
    expect(r?.note).toContain("not in US dollars");
  });

  it("a question in dollars, or naming none, is answered as before", () => {
    expect(suggestSalary({ ...me, min: null, max: null, currency: null, asksIn: "USD" })?.amount).toBe("$170,000");
    expect(suggestSalary({ ...me, min: null, max: null, currency: null, asksIn: null })?.amount).toBe("$170,000");
  });

  it("with no floor, target or range there is still nothing to suggest", () => {
    expect(suggestSalary({ min: null, max: null, currency: null, asksIn: "GBP" })).toBeNull();
  });
});

describe("asksOnlyPay (#2112)", () => {
  it.each(["What are your salary expectations?", "Desired salary", "Salary expectations (base). We do not ask about salary history.", "How much do you expect to earn?"])("%s asks only for pay", (q) => {
    expect(asksOnlyPay(q)).toBe(true);
  });
  it.each(["Why do you want to work here, and what are your salary expectations?", "What are your salary expectations? Also, why are you leaving your current role?", "Tell us about yourself and what you expect to be paid."])("%s asks something else too", (q) => {
    expect(asksOnlyPay(q)).toBe(false);
  });
});

describe("asksOnlyPay in the form's own language (#2689)", () => {
  it.each([
    "Warum möchten Sie bei uns arbeiten und was ist Ihre Gehaltsvorstellung?",
    "Warum möchten Sie bei uns arbeiten? Was ist Ihre Gehaltsvorstellung?",
    "Beschreiben Sie Ihre Erfahrung und nennen Sie Ihre Gehaltsvorstellung.",
    "Was ist Ihre Gehaltsvorstellung und wie sehen Sie Ihre Rolle im Team?",
    "Pourquoi souhaitez-vous nous rejoindre et quelles sont vos prétentions salariales ?",
    "Quelles sont vos prétentions salariales et comment voyez-vous votre rôle ?",
    "Décrivez votre parcours et indiquez vos prétentions salariales.",
    "¿Por qué quieres trabajar aquí y cuál es tu pretensión salarial?",
    "¿Cuál es tu expectativa salarial y cómo te ves en el equipo?",
    "Describa su experiencia e indique su pretensión salarial.",
    "Por que você quer trabalhar aqui e qual é a sua pretensão salarial?",
    "Perché vuoi lavorare con noi e quali sono le tue aspettative economiche?",
    "Waarom wil je bij ons werken en wat is je salarisindicatie?",
    "Wat is je salarisindicatie en hoe zie je je rol?",
    "Varför vill du jobba hos oss och vad är ditt löneanspråk?",
    "Hvorfor vil du arbejde hos os, og hvad er dine lønforventninger?",
    "Hvorfor vil du jobbe hos oss og hva er dine lønnsforventninger?",
    "Dlaczego chcesz u nas pracować i jakie są Twoje oczekiwania finansowe?",
  ])("%s asks something else too", (q) => {
    expect(isSalaryQuestion(q)).toBe(true);
    expect(asksOnlyPay(q)).toBe(false);
  });
  it.each([
    "Was ist Ihre Gehaltsvorstellung?",
    "Wie hoch ist Ihre Gehaltsvorstellung?",
    "Gehaltsvorstellung (brutto, wie im Vertrag)",
    "Quelles sont vos prétentions salariales ?",
    "¿Cuál es tu pretensión salarial?",
    "Indique su pretensión salarial como monto bruto anual.",
    "Quali sono le tue aspettative economiche? Indica la RAL come importo lordo.",
    "Wat is je salarisindicatie?",
    "Hoe hoog is je salarisverwachting?",
    "Vad är ditt löneanspråk?",
    "Jakie są Twoje oczekiwania finansowe?",
  ])("%s asks only for pay", (q) => {
    expect(asksOnlyPay(q)).toBe(true);
  });
});

describe("askCurrency: lakhs, LPA, crores and Rs. are rupees (#2159)", () => {
  it.each(["Expected CTC (in LPA)", "Expected CTC in lakhs per annum", "Expected salary (Rs.)", "Current CTC in lacs", "Expected CTC (Rs. in lakhs)", "Expected package in crores"])(
    "%s asks in INR and leaves the dollar target out",
    (q) => {
      expect(askCurrency(q)).toBe("INR");
      expect(suggestSalary({ target: "$165,000", asksIn: askCurrency(q) })?.amount).toBeNull();
    },
  );

  it.each(["Desired salary (USD)", "Years of experience with HR systems", "Expected salary"])("%s is not INR", (q) => {
    expect(askCurrency(q)).not.toBe("INR");
  });
});

describe("askCurrency: dollars, pesos and kronor named with their country (#2269)", () => {
  it.each([
    ["Salary expectations (Singapore dollars)", "SGD"],
    ["Expected salary in Hong Kong dollars", "HKD"],
    ["Desired salary in New Zealand dollars", "NZD"],
    ["Expected monthly salary (New Taiwan dollars)", "TWD"],
    ["Salary in NIS", "ILS"],
    ["Expected salary in Mexican pesos", "MXN"],
    ["Expected salary in Colombian pesos", "COP"],
    ["Salary expectations in Swedish kronor", "SEK"],
    ["Desired salary in Norwegian kroner", "NOK"],
    ["Salary (Danish kroner)", "DKK"],
    ["Expected salary in Hungarian forints", "HUF"],
    ["Expected salary in Czech koruna", "CZK"],
  ])("%s is %s", (q, code) => {
    expect(askCurrency(q)).toBe(code);
  });
  it("still reads US dollars and plain pesos as before", () => {
    expect(askCurrency("Expected salary (US dollars)")).toBe("USD");
    expect(askCurrency("Expected salary in pesos")).toBe("PESOS");
    expect(askCurrency("Salary in this position")).toBeNull();
  });
  it("leaves a Singapore dollar question blank instead of filling the US dollar target", () => {
    const r = suggestSalary({ floor: "150000", target: "180000", asksIn: askCurrency("Salary expectations (Singapore dollars)") });
    expect(r?.amount).toBeNull();
    expect(r?.question).toMatch(/SGD/);
  });
});

describe("askCurrency: won, rupiah, riyals, shillings and other currencies named in words (#2313)", () => {
  it.each([
    ["Expected salary in Korean won", "KRW"],
    ["Expected salary (South Korean won)", "KRW"],
    ["Salary expectations in Indonesian rupiah", "IDR"],
    ["Desired salary in Saudi riyals", "SAR"],
    ["Expected salary in Qatari riyal", "QAR"],
    ["Salary expectations in Kenyan shillings", "KES"],
    ["Expected salary in Vietnamese dong", "VND"],
    ["Expected salary in Ukrainian hryvnia", "UAH"],
    ["Expected salary in Romanian lei", "RON"],
    ["Expected salary in Bulgarian lev", "BGN"],
    ["Expected salary in Ghanaian cedi", "GHS"],
    ["Expected salary in Peruvian soles", "PEN"],
    ["Expected salary in Egyptian pounds", "EGP"],
    ["Expected salary in Pakistani rupees", "PKR"],
    ["Expected salary in Sri Lankan rupees", "LKR"],
    ["Expected salary in Moroccan dirhams", "MAD"],
  ])("%s is %s", (q, code) => {
    expect(askCurrency(q)).toBe(code);
  });
  it("still reads pounds, rupees and dirhams alone as before", () => {
    expect(askCurrency("Expected salary in pounds")).toBe("GBP");
    expect(askCurrency("Expected salary in Indian rupees")).toBe("INR");
    expect(askCurrency("Expected salary in dirhams")).toBe("AED");
    expect(askCurrency("Expected salary (USD or Korean won)")).toBe("USD");
  });
  it("leaves a Korean won question blank instead of filling the US dollar target", () => {
    const r = suggestSalary({ floor: "150000", target: "180000", asksIn: askCurrency("Expected salary in Korean won") });
    expect(r?.amount).toBeNull();
    expect(r?.question).toMatch(/KRW/);
  });
});

describe("askCurrency: a dollar sign after the country's name, NT$ and RM (#2570)", () => {
  it.each([
    ["Expected salary in Canadian $?", "CAD"],
    ["Expected salary in Australian $?", "AUD"],
    ["Expected salary (Singapore $)", "SGD"],
    ["Expected salary in New Zealand $", "NZD"],
    ["Expected salary in Hong Kong $", "HKD"],
    ["Expected salary in Mexican $", "MXN"],
    ["Expected salary in NT$?", "TWD"],
    ["Expected monthly salary (NT$)", "TWD"],
    ["Expected salary in RM?", "MYR"],
    ["Expected salary (RM)", "MYR"],
    ["Expected salary in Canadian $ or USD", "USD"],
  ])("%s asks in %s", (q, code) => {
    expect(askCurrency(q)).toBe(code);
  });
  it("leaves the US dollar target out of a Canadian $ question", () => {
    expect(suggestSalary({ target: "$165,000", asksIn: askCurrency("Expected salary in Canadian $?") })?.amount).toBeNull();
  });
  it("a bare $ and the word rm stay as before", () => {
    expect(askCurrency("Expected salary ($)")).toBe("USD");
    expect(askCurrency("Please rm any symbols from your expected salary")).toBeNull();
    expect(askCurrency("Expected salary for a role in Canada")).toBeNull();
  });
});

describe("askPer: 'per calendar month' and 'day-rate' (#2571)", () => {
  it.each([
    ["Expected compensation per calendar month?", "month"],
    ["Salary expectations (per calendar month, gross)", "month"],
    ["What is your expected day-rate?", "day"],
    ["Expected day-rate (GBP)", "day"],
    ["Desired pay-rate per hour", "hour"],
  ])("%s asks per %s", (q, per) => {
    expect(isSalaryQuestion(q)).toBe(true);
    expect(askPer(q)).toBe(per);
  });
  it("a monthly or day-rate ask gets the yearly target divided down", () => {
    expect(suggestSalary({ target: "$120,000", per: askPer("Expected salary per calendar month?") })?.amount).toBe("$10,000");
    expect(suggestSalary({ target: "$130,000", per: askPer("What is your expected day-rate?") })?.amount).toBe("$500");
  });
  it("day-to-day and a yearly ask stay as before", () => {
    expect(askPer("Expected salary? You will own the day-to-day of the team.")).toBeNull();
    expect(askPer("Expected annual salary, paid per calendar month")).toBeNull();
  });
});

describe("isSalaryQuestion: an ask in the form's own language (#2684)", () => {
  it("reads German, French, Spanish, Portuguese, Italian, Dutch, Nordic and Polish asks", () => {
    for (const q of [
      "Gehaltsvorstellung",
      "Gehaltsvorstellungen (brutto/Jahr)",
      "Was ist Ihre Gehaltsvorstellung?",
      "Gehaltswunsch",
      "Wunschgehalt (EUR)",
      "Prétentions salariales",
      "Quelles sont vos prétentions salariales ?",
      "Salaire souhaité",
      "Rémunération souhaitée (brut annuel)",
      "Pretensión salarial",
      "Expectativas salariales",
      "Pretensão salarial",
      "Aspettative economiche (RAL)",
      "RAL desiderata",
      "Salarisindicatie",
      "Wat is je salarisverwachting?",
      "Gewenst bruto salaris",
      "Löneanspråk",
      "Lønforventning",
      "Lønnsforventning (NOK)",
      "Oczekiwania finansowe",
    ])
      expect(isSalaryQuestion(q), q).toBe(true);
  });
  it("leaves current pay and other questions alone", () => {
    for (const q of ["Aktuelles Gehalt", "Salaire actuel", "Salario actual", "Huidig salaris", "Nuvarande lön", "Wohnort", "Kündigungsfrist", "Gehalt"])
      expect(isSalaryQuestion(q), q).toBe(false);
  });
});

describe("askPer: month and year words in the form's own language (#2688)", () => {
  it("reads a monthly ask in German, French, Spanish, Portuguese, Italian, Dutch, Nordic and Polish", () => {
    for (const q of [
      "Gehaltsvorstellung pro Monat",
      "Gehaltsvorstellung (brutto, monatlich)",
      "Prétentions salariales (brut par mois)",
      "Salaire souhaité mensuel",
      "Pretensión salarial (bruto mensual)",
      "Expectativas salariales al mes",
      "Pretensão salarial (por mês)",
      "Aspettative economiche (lordo mensile)",
      "Salarisindicatie per maand",
      "Salarisverwachting (bruto maandsalaris)",
      "Löneanspråk per månad",
      "Lønforventning pr. måned",
      "Lønnsforventning (månedlig)",
      "Oczekiwania finansowe (brutto/mies.)",
      "Oczekiwania finansowe miesięcznie",
    ])
      expect(askPer(q), q).toBe("month");
  });
  it("keeps a yearly ask yearly", () => {
    for (const q of [
      "Gehaltsvorstellungen (brutto/Jahr)",
      "Gehaltsvorstellung (Jahresgehalt, inkl. 13. Monatsgehalt)",
      "Gehaltsvorstellung (inkl. 13. Monatsgehalt)",
      "Rémunération souhaitée (brut annuel)",
      "Pretensión salarial anual",
      "Pretensão salarial (por ano)",
      "RAL desiderata (lordo annuo)",
      "Salarisindicatie per jaar",
      "Löneanspråk (årslön)",
      "Oczekiwania finansowe (brutto/rok)",
      "Wat is je salarisverwachting?",
    ])
      expect(askPer(q), q).toBeNull();
  });
  it("turns a monthly ask into the monthly number", () => {
    expect(suggestSalary({ target: "$180,000", per: askPer("Gehaltsvorstellung pro Monat") })?.amount).toBe("$15,000");
    expect(suggestSalary({ target: "$180,000", per: askPer("Oczekiwania finansowe (brutto/mies.)") })?.amount).toBe("$15,000");
  });
  it("leaves English asks as before", () => {
    expect(askPer("Desired salary per month")).toBe("month");
    expect(askPer("Desired salary (a/an annual figure)")).toBeNull();
    expect(askPer("Expected salary? Paid per annum.")).toBeNull();
  });
});
