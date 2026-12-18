import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";

// Only the label rules are under test here: no database, no browser.
vi.mock("@/lib/db", () => ({ db: {}, schema: {} }));
vi.mock("playwright-core", () => ({ chromium: { launch: vi.fn() } }));

const { isPhoneCountry, labelHas, labelIs } = await import("./submit");

describe("labelIs: the label is the question (#698, #1150, #1253)", () => {
  it.each([
    ["First Name", "First Name"],
    ["First Name", "  first name  "],
    ["First Name", "First Name *"],
    ["First Name", "First Name*"],
    ["First Name", "First Name ✱"],
    ["First Name", "First Name (required)"],
    ["First Name", "First Name (Optional)"],
    ["First Name", "First\n  Name"],
    ["Salary expectations ($)?", "Salary expectations ($)? *"],
  ])("%s is %j", (prompt, label) => expect(labelIs(prompt).test(label)).toBe(true));

  it.each([
    ["Website", "Portfolio Website"],
    ["Name", "Preferred Name"],
    ["First Name", "First Name of your referrer"],
    ["First Name", "First Name (as on your passport)"],
    ["Salary ($)", "Salary $"],
  ])("%s is not %j", (prompt, label) => expect(labelIs(prompt).test(label)).toBe(false));
});

describe("labelHas: the label holds the question as whole words (#1253)", () => {
  it.each([
    ["City", "Current City"],
    ["City", "City/Town"],
    ["City", "Town, City *"],
    ["C++", "Years of C++ experience"],
    ["Résumé", "Upload your résumé"],
    ["Do you need sponsorship?", "Do you need sponsorship? (now or in the future)"],
  ])("%s is in %j", (prompt, label) => expect(labelHas(prompt).test(label)).toBe(true));

  it.each([
    ["City", "Ethnicity"],
    ["City", "Citizenship"],
    ["Name", "Username"],
    ["Phone", "Telephone"],
  ])("%s is not in %j", (prompt, label) => expect(labelHas(prompt).test(label)).toBe(false));
});

describe("isPhoneCountry: the picker beside a phone is not the Country question (#1498, #1505)", () => {
  const first = (html: string, selector = "#c") => new JSDOM(`<form>${html}</form>`).window.document.querySelector(selector)!;

  it("is the Country picker right before a phone input", () => {
    expect(isPhoneCountry(first(`<label for="c">Country</label><input id="c" role="combobox"><label for="p">Phone</label><input id="p" type="tel">`))).toBe(true);
  });

  it("is the Country picker right after a phone input, with a required mark", () => {
    expect(isPhoneCountry(first(`<label for="p">Mobile phone</label><input id="p"><label for="c">Country *</label><select id="c"></select>`))).toBe(true);
  });

  // Any mark labelIs takes, so the Country question never lands in the phone's picker (#2697).
  it.each(["Country ✱", "Country (required)", "Country (Optional)", "Country*"])("is the picker labeled %j beside a phone", (label) => {
    expect(isPhoneCountry(first(`<label for="c">${label}</label><input id="c" role="combobox"><label for="p">Phone</label><input id="p" type="tel">`))).toBe(true);
  });

  it("is not a Country control with other words in brackets", () => {
    expect(isPhoneCountry(first(`<label for="c">Country (of residence)</label><input id="c"><input id="p" type="tel" aria-label="Phone">`))).toBe(false);
  });

  it("reads a label given by aria-labelledby", () => {
    expect(isPhoneCountry(first(`<span id="l">Country</span><input id="c" aria-labelledby="l"><input id="p" type="tel" aria-label="Phone">`))).toBe(true);
  });

  it("skips hidden inputs between the picker and the phone", () => {
    expect(isPhoneCountry(first(`<label for="c">Country</label><input id="c"><input type="hidden" name="cc"><label for="p">Phone number</label><input id="p">`))).toBe(true);
    // react-select's hidden required input on a required Greenhouse phone (#2699).
    expect(isPhoneCountry(first(`<label for="c">Country *</label><input id="c" role="combobox"><input required tabindex="-1" aria-hidden="true" class="requiredInput"><label for="p">Phone *</label><input id="p" type="tel">`))).toBe(true);
    expect(isPhoneCountry(first(`<label for="c">Country</label><input id="c" role="combobox"><input required tabindex="-1" aria-hidden="true"><label for="s">State</label><input id="s">`))).toBe(false);
  });

  it("is not the employer's Country question beside other fields", () => {
    expect(isPhoneCountry(first(`<label for="e">Email</label><input id="e"><label for="c">Country</label><input id="c"><label for="s">State</label><input id="s">`))).toBe(false);
  });

  it("is not a control named something other than Country", () => {
    expect(isPhoneCountry(first(`<label for="c">Country of residence</label><input id="c"><input id="p" type="tel" aria-label="Phone">`))).toBe(false);
  });

  it("is not a phone question two fields away", () => {
    expect(isPhoneCountry(first(`<label for="c">Country</label><input id="c"><label for="x">City</label><input id="x"><input id="p" type="tel" aria-label="Phone">`))).toBe(false);
  });

  it("is false for an element outside the form's controls", () => {
    expect(isPhoneCountry(first(`<label id="c">Country</label><input type="tel" aria-label="Phone">`))).toBe(false);
  });
});
