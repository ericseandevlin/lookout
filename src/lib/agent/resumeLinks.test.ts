import { describe, expect, it } from "vitest";
import { checkLinks } from "./resumeLinks";

describe("checkLinks (#2456)", () => {
  it("takes the address the text wraps over two lines when the model dropped a letter", () => {
    const text = "Dana Okafor\nPittsburgh, PA | dana@example.com | github.com/dokafo\nr-example\n\nExperience";
    expect(checkLinks(["github.com/dokafo-example"], text)).toEqual(["github.com/dokafor-example"]);
    expect(checkLinks(["https://github.com/dokafo-example"], text)).toEqual(["https://github.com/dokafor-example"]);
  });

  it("keeps a link the text holds, wrapped or not", () => {
    const text = "Jane Doe | https://www.jane.design | github.com/jdoe\nSenior Engineer";
    expect(checkLinks(["https://jane.design", "github.com/jdoe"], text)).toEqual(["https://jane.design", "github.com/jdoe"]);
    expect(checkLinks(["github.com/dokafor-example"], "github.com/dokafo\nr-example")).toEqual(["github.com/dokafor-example"]);
  });

  it("keeps the model's link when the text has nothing close on that site", () => {
    expect(checkLinks(["behance.net/jdoe"], "Portfolio on Behance")).toEqual(["behance.net/jdoe"]);
    expect(checkLinks(["github.com/jdoe"], "github.com/someone-else")).toEqual(["github.com/jdoe"]);
    expect(checkLinks(["github.com/jdoe"], "github.com")).toEqual(["github.com/jdoe"]);
  });
});
