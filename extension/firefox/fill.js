/* Lookout Autofill: runs in every frame of the job page. Same field logic as Lookout's server worker (src/lib/application/submit.ts). */
(() => {
  if (window.__lookoutFill) return;
  window.__lookoutFill = true;

  const THANKS = /(?<!\b(?:once|after|when|if|before|until|upon)\b[^.!?\n]{0,40})(?<!\b(?:could(?:n['’]t| not)|can(?:['’]t|not)|(?:unable|failed) to)\s+(?:confirm|verify|tell|determine|check|ensure|guarantee)\b[^.!?\n]{0,40})(?:thank(?:s|[ -]?you)(?: (?:so (?:very )?much|very much|again))? for (?:applying|your application|submitting|your submission)|(?<!\bno\s+)(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)(?:application|submission|candidacy) (?:has (?:successfully |now )?been |was )?(?:successfully )?(?:received|submitted|sent)\b(?!\s+unsuccessfully\b)|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)(?:application|submission|candidacy) is (?:now )?(?:successfully )?(?:received|submitted|sent)\b(?!\s+(?:unsuccessfully|only|once|when|after|until|if)\b)|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)application (?:for|to|with) (?:[^.!?\n]|\.(?=\S)|(?<=\b(?:sr|jr|inc|co|corp|ltd|llc|mgr|assoc|asst|st|dept))\.){1,80}? (?:has (?:successfully |now )?been|was) (?:successfully )?(?:received|submitted|sent)\b(?!\s+unsuccessfully\b)|we(?:'ve|’ve| have)? (?:successfully )?(?:received|got) your (?:application|submission)|you(?:'ve|’ve| have) (?:successfully )?submitted your (?:application|submission)\b|(?<!(?:\bnot|\bnever|n't|n’t)\s+(?:(?:be|been|yet)\s+){0,2})\bsuccessfully (?:applied|submitted)\b|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)\b(?:application|submission) (?:is |has been |was )?(?:now |successfully )?completed?(?: successfully)?(?=\s*(?:[.!\n]|$))|(?<!(?:\bnot|\bnever|n't|n’t)\s+(?:(?:be|been|yet)\s+){0,2})\bapplied successfully\b|you(?:'ve|’ve| have) successfully completed (?:the|your) application\b|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?)\byour application is in(?=\s*(?:[.!\n]|$))|(?:r[eé]sum[eé]|cv) (?:has been|was) (?:successfully )?submitted\b|you(?:'ve|’ve| have) (?:successfully |now )?applied(?: (?:to|for) (?![^.!?\n]*\b(?:before|previously|already)\b)[^.!?\n]{1,80}?)?(?=\s*(?:[.!\n]|$))|(?<!\b(?:sure|ensure|check|confirm|verify)\s+(?:that\s+)?(?:your\s+|the\s+)?)application (?:for|to|with) (?:[^.!?\n]|\.(?=\S)|(?<=\b(?:sr|jr|inc|co|corp|ltd|llc|mgr|assoc|asst|st|dept))\.){1,80}? (?:is|has been|was) (?:now |successfully )?completed?(?: successfully)?(?=\s*(?:[.!\n]|$))|(?<=(?:^|[.!?\n])\s*)you applied (?:to|for) (?![^.!?\n]*\b(?:before|previously|already)\b)[^.!?\n]{1,80}?(?=\s*(?:[.!\n]|$))|\byour application is (?:now )?on its way\b|(?:^|\n)\s*applied!(?=\s*(?:\n|$)))/i;
  // Lever marks required questions with "✱", others with "*": neither is part of the question (#1150). Curly quotes
  // match straight ones: "I don't wish to answer" is "I don’t wish to answer" (#1255). An en or em dash, spaced or not, is
  // a hyphen: "Yes - I am authorized" is "Yes – I am authorized" (#ISSUE).
  // Latin accents don't count: "Sao Paulo" is "São Paulo", "Montreal" is "Montréal" (#2737).
  // A flag is not part of it: "Ireland" is "🇮🇪 Ireland" (#2741).
  const norm = (t) => (t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").normalize("NFC").replace(/[*✱\u{1F1E6}-\u{1F1FF}]/gu, "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s*[‐‑‒–—―-]\s*/g, " - ").replace(/\s+/g, " ").trim().toLowerCase();
  /**
   * A heading without a trailing "(required)" or "(optional)": "How did you hear about us? (required)" is that question
   * (#1150), and so is "... (optional)", as Submit for me's labelIs takes it (#2120).
   */
  const bare = (t) => t.replace(/\s*\((?:required|optional)\)$/, "");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  /** Does a sibling branch at any level between `descendant` and `container` have the key text? (#913) */
  function siblingHas(container, descendant, key) {
    let cur = descendant.parentElement;
    while (cur && cur !== container) {
      for (const sibling of [...cur.parentElement.children].filter((c) => c !== cur)) {
        const t = norm(sibling.textContent);
        if (!t.includes(key)) continue;
        // The field's own label beside the input's wrapper ("Cover Letter" over <div><input type=file></div>)
        // names this input, not another branch (#1067). A sentence that only mentions it still blocks (#913).
        if (t.startsWith(key) && !sibling.querySelector("input, textarea, select, button")) continue;
        return true;
      }
      cur = cur.parentElement;
    }
    return false;
  }

  /**
   * A label's own words, with a space between its elements. React writes no whitespace between tags, so textContent reads
   * "<span>Website</span><span>Include https://</span>" as "websiteinclude https://" (#1397). A <select>, <textarea> or
   * <datalist> inside it adds its options and text, not words of the label (#1398).
   */
  function ownText(node) {
    if (!node) return "";
    const out = [];
    const walk = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) if (!t.parentElement?.closest("select, textarea, datalist")) out.push(t.nodeValue);
    return out.join(" ");
  }

  /** The words a control is labeled with: <label for>, a wrapping label, aria-labelledby, aria-label. */
  function labelOf(el) {
    const parts = [];
    // aria-labelledby first, in its own order, as a screen reader reads it: "q ly" is the question, then the option's
    // <label for>. Labels first read "yes can you work onsite?" and the question never matched (#1408).
    const by = el.getAttribute("aria-labelledby");
    if (by) for (const id of by.split(/\s+/)) parts.push(ownText(document.getElementById(id)));
    if (el.labels) for (const l of el.labels) parts.push(ownText(l));
    parts.push(el.getAttribute("aria-label") || "");
    // Greenhouse labels a field twice (<label for> and aria-labelledby with the same text); count it once.
    return [...new Set(parts.map(norm).filter(Boolean))].join(" ");
  }

  /** What a real click sends. React pickers ignore a lone synthetic mousedown but open on the full sequence. */
  function press(el) {
    const r = el.getBoundingClientRect();
    const o = { bubbles: true, cancelable: true, composed: true, button: 0, buttons: 1, clientX: r.x + 5, clientY: r.y + 5, view: window };
    const p = { ...o, pointerId: 1, pointerType: "mouse", isPrimary: true };
    el.dispatchEvent(new PointerEvent("pointerdown", p));
    el.dispatchEvent(new MouseEvent("mousedown", o));
    if (typeof el.focus === "function") el.focus();
    el.dispatchEvent(new PointerEvent("pointerup", { ...p, buttons: 0 }));
    el.dispatchEvent(new MouseEvent("mouseup", { ...o, buttons: 0 }));
    el.dispatchEvent(new MouseEvent("click", { ...o, buttons: 0 }));
  }

  /**
   * What a "question + option" label says past the question and a "(required)" or "(optional)" mark ("*" and "✱" are
   * already gone) (#1160, #1179, #1769).
   */
  function optionAfter(label, prompt) {
    return label.slice(norm(prompt).length).replace(/^\s*\((?:required|optional)\)/, "").trim();
  }

  function sameText(a, b) {
    const x = norm(a), y = norm(b);
    if (!x || !y) return false;
    return x === y || x.startsWith(y.slice(0, 80)) || y.startsWith(x.slice(0, 80));
  }

  /**
   * The control labeled with the question: the exact label first, then a label that holds the question, same as the worker
   * (#698). A shorter label the question only starts with is another field: "Location" is not "Location: can you work
   * onsite?" (#888). Long labels (80+ characters) match on their first 80, as in pickOne. A "(required)" or "(optional)"
   * mark is not part of the label, and a label holds the question only as whole words: "City" is not in "Ethnicity" (#1253).
   */
  function labeledBy(all, prompt, nth = 0) {
    const q = norm(prompt);
    const own = (el) => labelOf(el).replace(/\s*\((?:required|optional)\)$/, "");
    const word = new RegExp(`(?:^|[^\\p{L}\\p{N}])${q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u");
    const long = (el) => Math.min(labelOf(el).length, q.length) >= 80 && sameText(labelOf(el), prompt);
    // Two controls with the question's own label: the phone's Country picker is not the "Country" question (#1498).
    const exact = all.filter((el) => own(el) === q);
    // The second "If yes, please explain" is the second box with that label, same as the worker (#2084).
    if (nth) return exact[nth] || all.filter((el) => word.test(labelOf(el)))[nth] || null;
    return (exact.length > 1 && exact.find((el) => !isPhoneCountry(el))) || exact[0] || all.find((el) => word.test(labelOf(el))) || all.find(long) || null;
  }

  /**
   * Greenhouse's phone field has its own "Country" picker right beside the number. A "Country" control next to the phone
   * input is that picker, not a question the employer asked (#1498).
   */
  function isPhoneCountry(el) {
    // "Country (required)" and "(optional)" too, as the worker reads it (#2697); norm already drops "*" and "✱".
    if (bare(labelOf(el)) !== "country") return false;
    // A hidden helper input is no neighbor: react-select puts one between a required phone's picker and the number (#2699).
    const all = [...document.querySelectorAll("input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=reset]):not([type=image]), select, textarea, [role=combobox]")].filter(
      (c) => c === el || (c.getAttribute("aria-hidden") !== "true" && c.getAttribute("tabindex") !== "-1"),
    );
    const i = all.indexOf(el);
    const phone = (c) => !!c && c !== el && (c.type === "tel" || /^(?:(?:mobile|cell(?:ular)?|home|primary) )?phone\b/.test(labelOf(c)));
    return i >= 0 && (phone(all[i - 1]) || phone(all[i + 1]));
  }

  /** A dropdown opened by a button: Workday's selects are <button aria-haspopup="listbox"> with no combobox role (#1420). */
  const listButton = (el) => el.tagName === "BUTTON" && el.getAttribute("aria-haspopup") === "listbox";

  // A button input ("Apply with LinkedIn") is not a field: typing into it overwrites its caption (#1399).
  function controlFor(prompt, nth = 0) {
    const input = "input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=reset]):not([type=image])";
    return labeledBy([...document.querySelectorAll(`${input}, textarea, select, [role=combobox], button[aria-haspopup=listbox]`)], prompt, nth);
  }

  /** A lone checkbox labeled with the question itself ("I agree to the privacy policy", #669). */
  function checkboxFor(prompt) {
    const all = [...document.querySelectorAll("input[type=checkbox]")];
    const q = norm(prompt);
    // Several boxes each labeled "question + option" are a group, not one consent box: the first would be "No" (#1091).
    if (!all.some((el) => labelOf(el) === q) && all.filter((el) => labelOf(el).includes(q)).length > 1) return null;
    return labeledBy(all, prompt);
  }

  /** A group's own question: its <legend>, else its aria-labelledby or aria-label. */
  function groupName(g) {
    const legend = [...g.children].find((c) => c.tagName === "LEGEND");
    return legend ? norm(ownText(legend)) : labelOf(g);
  }

  /** A "select any that apply" or radio question: one heading over several boxes. */
  function groupFor(prompt) {
    const key = norm(prompt).slice(0, 60);
    // A group named by aria-labelledby can have its question outside it, as the worker reads it (#951).
    const groups = [...document.querySelectorAll("fieldset, [role=group], [role=radiogroup]")].filter((g) => (norm(g.textContent).includes(key) || groupName(g).includes(key)) && g.querySelector("input[type=checkbox], input[type=radio]"));
    // The group named by the question itself first: "Do you require sponsorship?" is not the later
    // "Do you require sponsorship? (now or in the future)", which also contains its text (#720).
    // Next a group whose own name starts with the question: "Do you require sponsorship? (required)" beats a later group
    // that only quotes it ("If you answered Yes to "Do you require sponsorship?", which visa?") (#1044).
    const q = norm(prompt);
    // A group with no name of its own is named by the words before its first box: "... about relocation" is not the later
    // "... about relocation benefits too", which also holds its first 60 characters. Of those that hold the question, the
    // shortest is the closest (#1409).
    const lead = (g) => {
      const first = g.querySelector("input[type=checkbox], input[type=radio]");
      const label = first.closest("label");
      const r = document.createRange();
      r.setStart(g, 0);
      r.setEndBefore(label && g.contains(label) ? label : first);
      return bare(norm(r.toString()));
    };
    const unnamed = groups
      .filter((g) => !groupName(g))
      .map((g) => ({ g, text: lead(g) }))
      .filter((u) => u.text.includes(q))
      .reverse() // on a tie the later group still wins, as before
      .sort((a, b) => a.text.length - b.text.length);
    return (
      groups.filter((g) => groupName(g) === q).pop() ||
      groups.filter((g) => groupName(g).startsWith(q)).pop() ||
      unnamed[0]?.g ||
      groups.pop() ||
      null
    );
  }

  /**
   * The boxes that answer the question inside its group. A section fieldset ("Additional questions") can hold several
   * questions, each a heading and boxes with no fieldset of its own: take the boxes right after the question, never the
   * first "No" or "Other" in the section, which belongs to an earlier question (#1044, #1111).
   */
  function boxesFor(group, prompt) {
    const boxes = [...group.querySelectorAll("input[type=checkbox], input[type=radio]")];
    const q = norm(prompt);
    const key = q.slice(0, 60);
    if (groupName(group).includes(key)) return boxes;
    // The question's own text, not a box's wrapper: the heading that is the prompt, then one that starts with it, then
    // the first that holds it. A later question that quotes it ("If you answered Yes to ...") is not it (#1111).
    const texts = [...group.querySelectorAll("*")].filter((el) => !el.querySelector("input") && norm(el.textContent).includes(key));
    const question = texts.find((el) => norm(el.textContent) === q) || texts.find((el) => norm(el.textContent).startsWith(q)) || texts[0];
    if (!question) return boxes;
    const after = (b) => question.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING;
    const next = boxes.find(after);
    if (!next) return boxes;
    if (next.type === "radio") return boxes.filter((b) => b.type === "radio" && b.name === next.name);
    // Checkboxes: the ones after the question in the nearest block that holds them, so "Other" is this question's.
    let scope = question.parentElement;
    while (scope && scope !== group && !scope.contains(next)) scope = scope.parentElement;
    return boxes.filter((b) => b.type === "checkbox" && after(b) && (!scope || scope.contains(b)));
  }

  /**
   * Boxes under a plain heading with no fieldset or group role: Lever writes a question as a text div over a list of
   * labeled radios or checkboxes (#1419). The block is the nearest ancestor of the heading that holds any field, and
   * only if those fields are boxes, so a heading never borrows the next question's boxes from further up the form.
   */
  function blockFor(prompt) {
    const q = norm(prompt);
    const heads = [...document.querySelectorAll("body *")].filter((el) => !el.querySelector("input, select, textarea, button") && bare(norm(ownText(el))) === q);
    for (const h of heads) {
      let n = h.parentElement;
      while (n && n !== document.body && !n.querySelector("input:not([type=hidden]), select, textarea")) n = n.parentElement;
      if (n && n !== document.body && n.querySelector("input[type=checkbox], input[type=radio]")) return n;
    }
    return null;
  }

  /** Radios labeled with the question and their option ("Can you work onsite? No"), no group around them (#773). */
  function radiosFor(prompt) {
    const q = norm(prompt) + " ";
    return [...document.querySelectorAll("input[type=radio]")].filter((el) => labelOf(el).startsWith(q));
  }

  /** Checkboxes labeled with the question and their option ("Are you 18 or older? Yes"), no group around them (#1369). */
  function optionBoxesFor(prompt) {
    const q = norm(prompt) + " ";
    return [...document.querySelectorAll("input[type=checkbox]")].filter((el) => labelOf(el).startsWith(q));
  }

  /**
   * The text matched only in another branch of this container that holds its own upload box: a section with a shallow
   * Cover Letter box and a deeper Resume box must not hand the resume to the cover letter's input (#1085).
   */
  function otherBoxHas(container, input, key) {
    for (let cur = input; cur.parentElement && cur !== container; cur = cur.parentElement)
      for (const sibling of cur.parentElement.children)
        if (sibling !== cur && sibling.querySelector("input[type=file]") && norm(sibling.textContent).includes(key)) return true;
    return false;
  }

  // Uploads this fill already put a file in. A later step that finds the same input (a combined "Resume/Cover Letter"
  // box, a label both prompts hold) would replace that file, so it reports not found instead (#1633).
  let filledUploads = new WeakSet();

  function fileInputFor(prompt, itemKind, labeledOnly = false) {
    const inputs = [...document.querySelectorAll("input[type=file]")];
    const pick = (input) => (input && !filledUploads.has(input) ? input : null);
    const key = norm(prompt).slice(0, 40);
    // Nearest labeled box wins, one level at a time: a section holding both uploads holds both labels (#590).
    // A cover letter's prompt must not match a resume input whose outer ancestor happens to hold the text
    // in a sibling subtree (#913): verify the matching text is in the input's own branch, not a sibling.
    for (let depth = 0; depth < 6; depth++)
      for (const input of inputs) {
        let n = input.parentElement;
        for (let i = 0; n && i < depth; i++) n = n.parentElement;
        if (!n || filledUploads.has(input) || !norm(n.textContent).includes(key)) continue;
        if (depth > 0 && (itemKind === "cover_letter" ? siblingHas(n, input, key) : otherBoxHas(n, input, key))) continue;
        return input;
      }
    if (labeledOnly) return null;
    // Unlabeled, only the resume takes the first upload and the letter the second. Any other upload (writing sample,
    // portfolio) would replace the resume there, so it reports not found instead (#1030).
    // The letter's second upload must not be one that names another document: "Transcript" or "Portfolio" (#2116).
    if (itemKind === "cover_letter") return inputs[1] && namesOtherDoc(uploadText(inputs[1])) ? null : pick(inputs[1]);
    return itemKind === "resume" ? pick(inputs[0]) : null;
  }

  // Same words as OTHER_DOC in src/lib/application/scan.ts (#1937) and in submit.ts (#2116).
  const OTHER_DOC = /portfolio|(?:work|writing) samples?|transcripts?|references?/i;
  const namesOtherDoc = (t) => OTHER_DOC.test(t) && !/cover\s*letter/i.test(t);

  /** What an upload is labeled with: its own labels, then its boxes a few levels up while they hold no other upload (#2116). */
  function uploadText(input) {
    const parts = [labelOf(input)];
    let n = input.parentElement;
    for (let i = 0; n && i < 3 && n.querySelectorAll("input[type=file]").length === 1; i++, n = n.parentElement) parts.push(ownText(n));
    return parts.join(" ");
  }

  /** a starts b and ends on a word boundary there: "no" starts "no, thanks" but not "none" (#632). A blank option starts nothing (#722). */
  const startsWord = (a, b) => !!a && b.startsWith(a) && (b.length === a.length || /[^\w#+]/.test(b[a.length]) || /\W/.test(a[a.length - 1]));

  /**
   * Same rule as pickOptions in src/lib/application/fillPlan.ts: one answer per line, exact text first, then the same
   * text with or without hyphens and spaces (#1518), then a prefix
   * either way, at a word boundary, closest length first.
   */
  /** Same as compactChoice in fillPlan.ts: "Full time" is "Full-time", "Onsite" is "On-site", whole text only (#1518). "1-2" is never "12" (#1549).
   * A last word "degree" is not part of it: "Bachelors" is "Bachelor's Degree" (#2522). "&" is "and" (#2739).
   * A short title word is the long one: "VP" is "Vice President", "Sr. Director" is "Senior Director" (#2744). */
  const compact = (t) => norm(t).replace(/\b(sr|jr|vp|svp|evp|avp)\b\.?/g, (_, w) => ({ sr: "senior", jr: "junior", vp: "vice president", svp: "senior vice president", evp: "executive vice president", avp: "assistant vice president" })[w]).replace(/\s*&\s*/g, " and ").replace(/(\S)\s+degree$/, "$1").replace(/(\d)[\s'".-]+(?=\d)/g, "$1~").replace(/[\s'".-]+/g, "");

  function pickOptions(content, options) {
    // "Contract" does not start "Contract-to-hire", nor "Temp" "Temp-to-perm": an "X-to-Y" name is another answer (#2726).
    const starts = (a, b) => startsWord(a, b) && !b.slice(a.length).startsWith(" - to - ");
    const out = [];
    for (const part of (content || "").split(/\n+/).map((t) => t.trim()).filter(Boolean)) {
      const p = norm(part);
      // An answer that starts two or more options is ambiguous: "London" on "London, England" and "London, Ontario" (#2602).
      const longer = (options || []).filter((o) => norm(o) !== p && starts(p, norm(o)));
      // Unless one of them alone ends the name there: "New York" is "New York, NY" beside "New York Mills, MN" (#2639).
      const ended = longer.filter((o) => /^(?:,| - |\s*\()/.test(norm(o).slice(p.length)));
      const near = (options || [])
        .filter((o) => (longer.length < 2 ? starts(p, norm(o)) : ended.length === 1 && o === ended[0]) || starts(norm(o), p))
        .sort((a, b) => Math.abs(norm(a).length - p.length) - Math.abs(norm(b).length - p.length));
      // "Full-time" is "Full Time (40 hrs)": other spacing plus a bracket note, when one option alone says it (#2660).
      const noted = (options || []).filter((o) => /\)$/.test(norm(o)) && !!compact(part) && compact(norm(o).replace(/\s*\([^()]*\)$/, "")) === compact(part));
      const hit = (options || []).find((o) => norm(o) === p) || (options || []).find((o) => !!compact(o) && compact(o) === compact(part)) || near[0] || (noted.length === 1 ? noted[0] : undefined);
      const label = hit || ((options || []).length ? null : part);
      if (label && !out.includes(label)) out.push(label);
    }
    return out;
  }

  /** Same rule as checksBox in src/lib/application/fillPlan.ts: yes, true or a consent verb (past tense too, #681), alone or leading the answer. */
  function answersBox(answer) {
    const a = norm(answer);
    return !a || checksBox(a) || /^(no|false)\b/.test(a);
  }

  function checksBox(answer) {
    return /^(yes|true|(i(( have|'ve|’ve)? (read|reviewed)(,? underst(?:and|ood),?)?| understand) and |(read|reviewed)(,? underst(?:and|ood),?)? and |i (hereby )?)?(agreed?|acknowledged?|confirm(ed)?|consent(ed)?|certif(y|ied)|accept(ed)?|authori[sz]e[ds]?|attest(ed)?|affirm(ed)?|declared?)|i (hereby )?give (my )?consent|(i(( have|'ve|’ve)? (read|reviewed) and)? |(read|reviewed) and )?underst(and|ood))\b/.test(norm(answer));
  }

  /**
   * The full name of the country or US state an answer or option names, lowercase, or null: "USA" and "US" are "united
   * states", "NY" is "new york". A short form counts only in capitals or with dots. Same list as fillPlan.ts (#2032).
   */
  function placeOf(t) {
    const groups = [
      "united states|us|usa|united states of america", "united kingdom|uk|great britain|britain|gb", "united arab emirates|uae", "south korea|korea republic of|republic of korea|korea south",
      "netherlands|holland", "czechia|czech republic", "russia|russian federation", "vietnam|viet nam", "turkey|turkiye|türkiye",
      "alabama|al", "alaska|ak", "arizona|az", "arkansas|ar", "california|ca", "colorado|co", "connecticut|ct", "delaware|de", "florida|fl", "georgia|ga", "hawaii|hi",
      "idaho|id", "illinois|il", "indiana|in", "iowa|ia", "kansas|ks", "kentucky|ky", "louisiana|la", "maine|me", "maryland|md", "massachusetts|ma", "michigan|mi",
      "minnesota|mn", "mississippi|ms", "missouri|mo", "montana|mt", "nebraska|ne", "nevada|nv", "new hampshire|nh", "new jersey|nj", "new mexico|nm", "new york|ny",
      "north carolina|nc", "north dakota|nd", "ohio|oh", "oklahoma|ok", "oregon|or", "pennsylvania|pa", "rhode island|ri", "south carolina|sc", "south dakota|sd",
      "tennessee|tn", "texas|tx", "utah|ut", "vermont|vt", "virginia|va", "washington|wa", "west virginia|wv", "wisconsin|wi", "wyoming|wy",
      "district of columbia|dc|washington dc",
      "alberta|ab", "british columbia|bc", "manitoba|mb", "new brunswick|nb", "newfoundland and labrador|nl|newfoundland", "nova scotia|ns", "ontario|on",
      "prince edward island|pe|pei", "quebec|qc|pq|québec", "saskatchewan|sk", "northwest territories|nt", "nunavut|nu", "yukon|yt|yukon territory",
    ];
    // A flag and a dial code are not part of it: "🇺🇸 United States (+1)" is United States (#2741).
    const raw = String(t || "").replace(/[*✱\u{1F1E6}-\u{1F1FF}]/gu, "").trim().replace(/^\(?\+\d{1,4}\)?\s+|\s*\(?\+\d{1,4}\)?$/g, "");
    const key = raw.toLowerCase().replace(/\./g, "").replace(/[,()]/g, " ").replace(/^the\s+/, "").replace(/\s+/g, " ").trim();
    if (key.length <= 3 && !raw.includes(".") && raw !== raw.toUpperCase()) return null;
    const group = groups.find((g) => g.split("|").includes(key));
    return group ? group.split("|")[0] : null;
  }

  /** The full name to type into a list that loads its options as you type: "USA" is "United States" (#2032). */
  function placeName(t) {
    const p = placeOf(t);
    return p && p.replace(/\b(?!(?:of|and)\b)\w/g, (c) => c.toUpperCase());
  }

  /** Same rule as inRange in fillPlan.ts: the one option whose range holds a plain number answer, "7 years" is "6-9 years" (#2282). */
  function inRange(answer, labels) {
    const UNIT = /\b(years?|yrs?|months?|mos?|weeks?|wks?|days?|hours?|hrs?|percent)\b/;
    // Months and weeks in a year, to read a number against a band in another of these units (#2517). Days and weeks convert
    // exactly, so "14 days" is "2 weeks" (#2523), but days never become years. Hours and percent never convert. Between
    // months and weeks a month is 4 weeks, as notice-period lists count it, so "1 month" is "4 weeks" and "4 weeks" is "1 month"
    // (#2560), and between days and months a month is 30 days, so "30 days" is "1 month" and "2 months" is "60 days" (#2708).
    const PER_YEAR = { y: 1, m: 12, w: 52 };
    const per = (from, to) =>
      from === "d" && to === "w" ? 1 / 7 : from === "w" && to === "d" ? 7 : from === "m" && to === "w" ? 4 : from === "w" && to === "m" ? 1 / 4 : from === "d" && to === "m" ? 1 / 30 : from === "m" && to === "d" ? 30 : PER_YEAR[from] && PER_YEAR[to] ? PER_YEAR[to] / PER_YEAR[from] : 0;
    // Pay bands: "$150,000", "$125k" and "150000 USD" are plain numbers, so "$150,000" is "$150,000 - $199,999" (#2322).
    // Pounds, euros and Canadian and Australian dollars read the same way, and the currency is kept to compare (#2332).
    const CURRENCIES = [
      ["cad", /\bcad\b\s?|\bca?\$\s?/g],
      ["aud", /\baud\b\s?|\bau?\$\s?/g],
      ["gbp", /\bgbp\b\s?|£\s?/g],
      ["eur", /\beur\b\s?|€\s?/g],
      ["usd", /\busd\b\s?|(?:\bus)?\$\s?/g],
    ];
    const money = (t) => {
      let cur = null;
      for (const [code, re] of CURRENCIES)
        t = t.replace(re, () => {
          cur = cur || code;
          return "";
        });
      // Euros write a dot between thousands and a comma before cents: "€70.000", "70.000,00 €" (#2332).
      if (cur === "eur") t = t.replace(/(\d)\.(?=\d{3}\b)/g, "$1").replace(/(\d),(?:00|-{1,2})(?!\d)/g, "$1");
      const text = t
        .replace(/(\d),(?=\d{3}\b)/g, "$1")
        // "$100-125k" is 100k to 125k: a "k" on the top end only counts for both (#2386).
        .replace(/(?<![\d.])(\d+(?:\.\d+)?)(\s?(?:-|–|to|and)\s?)(?=\d+(?:\.\d+)?\s?k\b)/g, "$1k$2")
        .replace(/(\d+(?:\.\d+)?)\s?k\b/g, (_, d) => String(Math.round(Number(d) * 1000)))
        .replace(/(\d)\.0+\b/g, "$1");
      return { text, cur };
    };
    // "<1 year", "> $150,000", "≤ 2 years" and "≥ 6 years" are the words less than, more than, at most and at least (#2370).
    const comparator = (t) =>
      t
        .replace(/^(?:<=|=<|≤)\s*/, "at most ")
        .replace(/^(?:>=|=>|≥)\s*/, "at least ")
        .replace(/^<\s*/, "less than ")
        .replace(/^>\s*/, "more than ");
    // "About 4 years", "approximately 7", "~4 years" and "7 years or so" are the number itself (#2487). Not "nearly" or "almost",
    // which sit just under it.
    const hedged = (t) =>
      t.replace(/^(?:about|around|approximately|approx\.?|roughly|circa|ca\.|c\.|~|≈)\s*(?=[$£€]?\d)/, "").replace(/(\d[^,;]*?)\s*,?\s*(?:approx\.?|approximately|or so)$/, "$1");
    // "One to three years", "Five or more years": number words in an option or answer are the number (#2516). "Twenty-five"
    // and "twenty five" are 25.
    // "Less than a year", "Under a year", "An hour": "a" or "an" before a unit is 1 (#2521). Not after a number, so "$60,000 a
    // year" stays a pay per year.
    const ONES = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
    const TENS = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
    const words = (t) =>
      t
        .replace(/(?<!\S*\d\S*\s+)\ban?\s+(?=(?:years?|yrs?|months?|mos?|weeks?|wks?|days?|hours?|hrs?)\b)/g, "1 ")
        .replace(new RegExp(String.raw`\b(${TENS.join("|")})(?:\s*-\s*|\s+)(${ONES.slice(1, 10).join("|")})\b`, "g"), (_, a, b) => String(20 + 10 * TENS.indexOf(a) + ONES.indexOf(b)))
        .replace(new RegExp(String.raw`\b(${[...ONES, ...TENS].join("|")})\b`, "g"), (w) => String(ONES.includes(w) ? ONES.indexOf(w) : 20 + 10 * TENS.indexOf(w)));
    // A level name with its band in brackets, "Senior (8+ years)" or "Entry level (less than a year)", is that band (#2622).
    const bracketed = (t) => ((t.match(/^[^()\d]*\(([^()]*\d[^()]*)\)$/) || [])[1] || t).trim();
    const read = (t) => {
      const { text: raw, cur } = money(comparator(hedged(bracketed(words(norm(t))))).replace(/\s+(?:of\s+)?(?:[a-z]+\s+)?experience$/, "").replace(/(?:'s?)?\s+notice(?:\s+period)?$/, "").replace(/\b(?:per annum|p\.?a\.?|annually|yearly)$/, "per year"));
      // "50%", "50 %" and "50 percent" are 50 with the unit percent, so "50%" is "26-50%" (#2446).
      const s = raw.replace(/\s*%|\bper ?cent(?:age)?\b/g, " percent ");
      const u = (s.match(UNIT) || [])[1];
      return { cur, unit: u ? u[0] : null, text: s.replace(new RegExp(UNIT.source + String.raw`\.?`, "g"), " ").replace(/\s+/g, " ").trim().replace(/\s*(?:per|a|\/)$/, "") };
    };
    const N = String.raw`(\d+(?:\.\d+)?)`;
    // The band a text names: its low and high ends and whether each is in it. "<1" is below 1, "10+" is 10 and up.
    const band = (t) => {
      let m;
      if ((m = t.match(new RegExp(`^(?:between )?${N} ?(?:-|to|and) ?${N}$`)))) return { lo: +m[1], hi: +m[2], loIn: true, hiIn: true };
      if ((m = t.match(new RegExp(`^${N} ?(?:\\+|or more|or above|or over|and (?:above|up|over|more)|plus)$`)))) return { lo: +m[1], hi: Infinity, loIn: true, hiIn: false };
      if ((m = t.match(new RegExp(`^(?:more than|over|greater than|above) ${N}$`)))) return { lo: +m[1], hi: Infinity, loIn: false, hiIn: false };
      if ((m = t.match(new RegExp(`^(?:less than|under|fewer than|below) ${N}$`)))) return { lo: -Infinity, hi: +m[1], loIn: false, hiIn: false };
      if ((m = t.match(new RegExp(`^(?:up to|at most|within) ${N}$`)))) return { lo: -Infinity, hi: +m[1], loIn: false, hiIn: true };
      if ((m = t.match(new RegExp(`^(?:at least|minimum|min) ${N}$`)))) return { lo: +m[1], hi: Infinity, loIn: true, hiIn: false };
      // "1 year or less", "2 years or fewer", "$100,000 and under" (#2331).
      if ((m = t.match(new RegExp(`^${N} ?(?:or|and) (?:less|fewer|under|below)$`)))) return { lo: -Infinity, hi: +m[1], loIn: false, hiIn: true };
      return null;
    };
    const a = read(answer);
    const num = /^\d+(?:\.\d+)?$/.test(a.text);
    const ab = num ? null : band(a.text);
    if (!num && !ab) return -1;
    const n = Number(a.text);
    // An answer that is itself a band picks the option naming the same band: "3 to 5 years" is "3-5 years" (#2447).
    const same = (b, exact) => b.lo === ab.lo && b.hi === ab.hi && (!exact || (b.loIn === ab.loIn && b.hiIn === ab.hiIn));
    // An answer band wholly inside one option's band: "15+ years" and "12-15 years" are "10+ years" (#2486).
    const inside = (b) => (b.lo < ab.lo || (b.lo === ab.lo && (b.loIn || !ab.loIn))) && (ab.hi < b.hi || (ab.hi === b.hi && (b.hiIn || !ab.hiIn)));
    const holds = (label, mode, conv = false) => {
      const l = read(label);
      if (!conv && a.unit && l.unit && a.unit !== l.unit) return null;
      // The second pass: a number in months or weeks on a band in years, or the reverse. "6 months" is 0.5 years (#2517).
      if (conv && !(a.unit && l.unit && a.unit !== l.unit && per(a.unit, l.unit))) return null;
      const v = conv ? n * per(a.unit, l.unit) : n;
      // "$80,000" never lands on a pound band (#2332).
      if (a.cur && l.cur && a.cur !== l.cur) return null;
      const b = band(l.text);
      if (ab) return b && (mode === "inside" ? inside(b) : same(b, mode === "exact")) ? b : null;
      if (!b) return (conv ? l.text !== "" && Number(l.text) === v : l.text === a.text) ? { lo: v, hi: v, loIn: true, hiIn: true } : null;
      return (v > b.lo || (b.loIn && v === b.lo)) && (v < b.hi || (b.hiIn && v === b.hi)) ? b : null;
    };
    const pick = (mode, conv = false) => {
      const hits = labels.flatMap((l, i) => {
        const b = holds(l, mode, conv);
        return b ? [{ i, b }] : [];
      });
      // When bands nest, the tightest wins: "25%" is "Up to 25%", not "Up to 50%" (#2446). Bands that only overlap, or
      // name the same span, still pick nothing, so "10" on "6-10" and "10+" stays blank.
      const inner = hits.filter((h) => hits.every((o) => o.b.lo <= h.b.lo && h.b.hi <= o.b.hi));
      return inner.length === 1 ? inner[0].i : -1;
    };
    const hit = pick(ab ? "exact" : "same");
    // A plain number no option holds in its own unit tries the options in another unit: "18 months" is "1-2 years" (#2517).
    if (!ab) return hit >= 0 ? hit : pick("same", true);
    if (hit >= 0) return hit;
    const loose = pick("same");
    return loose >= 0 ? loose : pick("inside");
  }

  /** Same as degreeOf in fillPlan.ts: the one generic degree level a text names, never an unfinished one (#2626). Named degrees count when named is set (#2682). */
  function degreeOf(t, named = false) {
    const LEVELS = [
      ["highschool", /^(?:highschool|ged)$/],
      ["associate", /^(?:associate'?s?|aa|aas)$/],
      ["bachelor", /^(?:bachelor'?s?|ba|bs|bsc)$/],
      ["master", /^(?:master'?s?|ma|ms|msc)$/],
      ["doctorate", /^(?:doctorate|doctoral|phd|dphil)$/],
    ];
    // Read on the answer side only: "MBA" is master, but an "MBA" option has no level (#2682).
    const NAMED = [
      ["bachelor", /^(?:bfa|bba|beng|barch|bed|bdes|btech|bcom|bmus|bsn)$/],
      ["master", /^(?:mba|mfa|meng|mph|mpa|msw|med|march|mdes|mtech|mps|mhci|mpp|msn)$/],
      ["doctorate", /^(?:edd|psyd|dba|dnp)$/],
    ];
    const known = named ? [...LEVELS, ...NAMED] : LEVELS;
    // "High school", "Secondary school" and "HS diploma" are one word here; "Post-secondary" is not high school (#2645).
    const s = norm(t)
      .replace(/\./g, "")
      .replace(/\bpost ?(?: - )?secondary\b/g, "postsecondary")
      .replace(/\b(?:high ?school|secondary(?: school)?|hs(?= diploma\b))\b/g, "highschool");
    if (/\b(?:candidate|student|pursuing|in progress|incomplete|ongoing|expected|some|currently|enrolled|abd)\b/.test(s)) return null;
    const levels = new Set(s.split(/[^a-z']+/).flatMap((w) => known.filter(([, re]) => re.test(w)).map(([k]) => k)));
    return levels.size === 1 ? [...levels][0] : null;
  }

  /** Same as degreeOption in fillPlan.ts: the one option at the answer's degree level, on a list naming two or more levels (#2626). */
  function degreeOption(answer, labels) {
    const want = degreeOf(answer, true);
    if (!want) return -1;
    const levels = labels.map((l) => degreeOf(l));
    if (new Set(levels.filter(Boolean)).size < 2) return -1;
    const hits = levels.flatMap((l, i) => (l === want ? [i] : []));
    return hits.length === 1 ? hits[0] : -1;
  }

  /** Same as sameMeaning in fillPlan.ts: the one option that says what the answer says in other words (#2632). */
  function sameMeaning(answer, labels) {
    const GROUPS = [
      /^(?:immediate(?:ly)?(?: available| start)?|asap|as soon as possible|right away|now|available (?:immediately|now|right away)|(?:can )?start (?:immediately|now|right away))$/,
      // A decline in any of its words: "Prefer not to say", "I don't wish to answer", "Decline to self-identify", "I'd rather not
      // say", "Choose not to disclose", "Decline" (#2644). EEO questions have their own list in eeo.ts.
      /^(?:(?:i(?:'d| would)? )?(?:prefer not to|rather not|choose not to|(?:do not|don't) (?:wish|want) to|decline to|wish not to)(?: (?:say|answer|disclose|respond|specify|state|share|provide|identify|self ?(?: - )?identify))?(?: this(?: information)?)?|declined?|no answer|undisclosed|not disclosed)$/,
      // Fully remote: "Remote", "Fully remote", "100% remote", "Remote only", "Work from home", "WFH" (#2633).
      /^(?:(?:fully|100 ?%|all|completely) remote|remote(?: only| work)?|work(?:ing)? (?:from|at) home|wfh)$/,
      // In the office: "On-site", "Onsite", "In office", "In-person", "Office-based", "In the office" (#2633).
      /^(?:on ?(?: - )?site|in ?(?: - )?office|in the office|in ?(?: - )?person|office ?(?: - )?based|office)$/,
      // A US time zone in any of its names: "ET", "EST", "Eastern", "Eastern Time (ET)", "Eastern Standard Time", "US/Eastern",
      // "America/New_York", "Eastern (UTC-5)", "(GMT-05:00) Eastern Time (US & Canada)". The same for Central, Mountain, Pacific,
      // Alaska and Hawaii (#2640).
      /^(?:\((?:utc|gmt) ?- ?0?(?:5|4)(?::00)?\) ?)?(?:(?:us ?\/ ?)?eastern(?: (?:standard |daylight )?time)?(?: zone)?|e[sd]?t|america\/new_york)(?: ?\((?:e[sd]?t|(?:utc|gmt) ?- ?0?(?:5|4)(?::00)?|us (?:&|and) canada)\))?$/,
      /^(?:\((?:utc|gmt) ?- ?0?(?:6|5)(?::00)?\) ?)?(?:(?:us ?\/ ?)?central(?: (?:standard |daylight )?time)?(?: zone)?|c[sd]?t|america\/chicago)(?: ?\((?:c[sd]?t|(?:utc|gmt) ?- ?0?(?:6|5)(?::00)?|us (?:&|and) canada)\))?$/,
      /^(?:\((?:utc|gmt) ?- ?0?(?:7|6)(?::00)?\) ?)?(?:(?:us ?\/ ?)?mountain(?: (?:standard |daylight )?time)?(?: zone)?|m[sd]?t|america\/denver)(?: ?\((?:m[sd]?t|(?:utc|gmt) ?- ?0?(?:7|6)(?::00)?|us (?:&|and) canada)\))?$/,
      /^(?:\((?:utc|gmt) ?- ?0?(?:8|7)(?::00)?\) ?)?(?:(?:us ?\/ ?)?pacific(?: (?:standard |daylight )?time)?(?: zone)?|p[sd]?t|america\/los_angeles)(?: ?\((?:p[sd]?t|(?:utc|gmt) ?- ?0?(?:8|7)(?::00)?|us (?:&|and) canada)\))?$/,
      /^(?:\((?:utc|gmt) ?- ?0?(?:9|8)(?::00)?\) ?)?(?:(?:us ?\/ ?)?alaska(?: (?:standard |daylight )?time)?(?: zone)?|ak[sd]?t|america\/anchorage)(?: ?\((?:ak[sd]?t|(?:utc|gmt) ?- ?0?(?:9|8)(?::00)?|us (?:&|and) canada)\))?$/,
      /^(?:\((?:utc|gmt) ?- ?0?(?:10)(?::00)?\) ?)?(?:(?:us ?\/ ?)?hawaii(?:an)?(?: - aleutian)?(?: (?:standard |daylight )?time)?(?: zone)?|h[sd]?t|pacific\/honolulu)(?: ?\((?:h[sd]?t|(?:utc|gmt) ?- ?0?(?:10)(?::00)?|us (?:&|and) canada)\))?$/,
      // A referral in any of its words: "Referral", "Employee referral", "Referred by an employee", "Friend referral" (#2683).
      /^(?:(?:(?:employee|staff|internal|friend|colleague|personal|team member) )?referral(?: (?:from|by) (?:an? |my )?(?:employee|friend|colleague|current employee|team member))?|referred(?: by (?:an? |my )?(?:employee|friend|colleague|current employee|team member))?)$/,
      // The employer's own site: "Company website", "Careers page", "Career site", "Our website", "Corporate website" (#2683).
      /^(?:(?:the |our )?(?:company(?:'s)?|corporate|employer(?:'s)?) (?:website|web site|site|careers? (?:page|site|website|portal))|(?:the |our )?careers? (?:page|site|website|portal)|our (?:website|web site|site))$/,
      // A US citizen in any of its words: "US citizen", "U.S. Citizen", "I am a US citizen", "United States citizen", "American
      // citizen", "Citizen of the United States" (#2720). Not "U.S. Citizen or Permanent Resident", nor "Non-US citizen".
      /^(?:(?:i am|i'm) (?:an? )?)?(?:(?:us|u s|usa|united states|american) citizen(?:ship)?|citizen of the (?:us|u s|usa|united states(?: of america)?))$/,
      // Not applicable in any of its words: "N/A", "Not applicable", "Does not apply" (#2721). A bare "NA" stays out: on a region
      // list it is North America.
      /^(?:n ?\/ ?a|not applicable|(?:does not|doesn't) apply)$/,
      // Contract work in any of its words: "Contract", "Contractor", "Freelance", "Contractor / Freelance", "Contract or freelance",
      // "Independent contractor", "1099" (#2722). Not "Contract-to-hire" or "Temp-to-perm", which are another answer.
      /^(?:contract(?:or)?|freelancer?|independent contractor|(?:contract(?:or)?|freelancer?) ?(?:\/|&| - | or | and ) ?(?:contract(?:or)?|freelancer?)|contract (?:role|position|work|job|basis)|1099(?: contract(?:or)?)?)$/,
    // An internship, a temp job and a permanent one, short or long: "Intern" is "Internship", "Temp" is "Temporary", "Perm" is
    // "Permanent" (#2745). Whole only, so "Permanent" is never "Permanent resident" and "Temp" never "Temp-to-perm".
    /^(?:intern|internship)(?: (?:role|position|program|programme))?$/,
    /^(?:temp|temporary)(?: (?:role|position|job|work|employment|basis))?$/,
    /^(?:perm|permanent)(?: (?:role|position|job|employment|basis))?$/,
    ];
    const plain = (t) => norm(t).replace(/[.!]/g, "").trim();
    const group = GROUPS.find((re) => re.test(plain(answer)));
    if (!group) return -1;
    const hits = labels.flatMap((l, i) => (group.test(plain(l)) ? [i] : []));
    return hits.length === 1 ? hits[0] : -1;
  }

  /** Same as cityKey in fillPlan.ts: the city part, "NYC" and "New York City" as "new york", "SF" as "san francisco" (#2733). */
  function cityKey(t, strict) {
    // A bracket note goes. On the answer (strict), what follows a comma must be a state or country, so "Yes, but not now" is no city.
    const [head, ...tail] = t.replace(/\s*\([^()]*\)\s*$/, "").split(",");
    if (strict && tail.some((x) => !placeOf(x))) return "";
    const c = norm(head).replace(/\./g, "").replace(/\s+/g, " ").trim();
    const m = c === "bay area" ? c : c.replace(/^greater (?=\S)/, "").replace(/(?<=\S) (?:bay area|(?:metropolitan|metro) area|metropolitan|metro|area)$/, "");
    return m
      .replace(/^(?:nyc|new york city)$/, "new york")
      .replace(/^sf$/, "san francisco")
      .replace(/^st (?=\S)/, "saint ")
      .replace(/^ft (?=\S)/, "fort ")
      .replace(/^mt (?=\S)/, "mount ");
  }

  /** Same as cityOption in fillPlan.ts: the one option naming the answer's city, however either writes it (#2733). */
  function cityOption(answer, labels) {
    const a = cityKey(answer, true);
    if (a.length < 3) return -1;
    const hits = labels.flatMap((l, i) => (cityKey(l) === a ? [i] : []));
    return hits.length === 1 ? hits[0] : -1;
  }

  /**
   * Same as listedIn in fillPlan.ts: the one option whose parentheses list the answer as a whole item (#2634), or that
   * names it on one side of a slash outside brackets (#2638).
   */
  function listedIn(answer, labels) {
    const a = norm(answer).replace(/\.$/, "");
    if (a.length < 3 || /^(?:yes|no|other|others|none|n\/a|all|any|both)$/.test(a)) return -1;
    const items = (l) =>
      [...norm(l).matchAll(/\(([^()]*)\)/g)]
        .flatMap((m) => m[1].replace(/^(?:e\.?g\.?|i\.?e\.?|such as|including|incl\.?|like)[\s,:]*/, "").split(/\s*(?:[,;/]|\bor\b|\band\b)\s*/))
        .map((t) => t.replace(/\b(?:etc|and more|and others)\.?$/, "").replace(/\.+$/, "").trim())
        .filter(Boolean);
    const sides = (l) => {
      const parts = norm(l).replace(/\([^()]*\)/g, " ").split("/");
      return parts.length > 1 ? parts.map((t) => t.replace(/\.+$/, "").trim()).filter(Boolean) : [];
    };
    const hits = labels.flatMap((l, i) => (items(l).includes(a) || sides(l).includes(a) ? [i] : []));
    return hits.length === 1 ? hits[0] : -1;
  }

  // The one long consent option a "Yes" or "No" means, or -1 (#2650). Same rule as consentOption in fillPlan.ts.
  function consentOption(answer, labels) {
    const a = norm(answer);
    if (a !== "yes" && a !== "no") return -1;
    // "I have read and agree" and "I have read and understood" too, and a plain "No" when no option says no at length (#2709).
    const longYes = /^(?:i )?(?:(?:have )?read,? and )?(?:agree|accept|consent|acknowledge|understand|understood)\b/;
    const longNo = /^(?:i )?(?:(?:do not|don't) (?:agree|accept|consent|acknowledge|understand)|disagree|decline)\b/;
    const noWord = /^(?:no|n|false|non|nein|nee|nej|n[aã]o|nie|(?:i )?(?:do not|don't) (?:agree|accept|consent|acknowledge|understand)|(?:i )?(?:disagree|decline)|declined)[.!]?$/;
    const long = labels.flatMap((l, i) => (longNo.test(norm(l)) ? [i] : []));
    const no = long.length ? long : labels.flatMap((l, i) => (noWord.test(norm(l)) ? [i] : []));
    const yes = labels.flatMap((l, i) => (longYes.test(norm(l)) && !no.includes(i) ? [i] : []));
    if (yes.length !== 1 || no.length !== 1) return -1;
    return a === "yes" ? yes[0] : no[0];
  }

  /**
   * The index of the one option a dropdown answer means: exact text, then the pickOptions rule, then the long-label
   * match (first 80 characters). A plain prefix put "No" on "None of the above" (#644). Same rule as pickOne in fillPlan.ts (#695).
   */
  function pickOne(answer, labels) {
    const a = norm(answer);
    const exact = labels.findIndex((l) => norm(l) === a);
    if (exact >= 0) return exact;
    // "Yes" and "No" on options "Y" and "N" or "True" and "False" (#2589). Whole options only, so "Y" is never "Yearly".
    // Yes and no in the form's own language count too: "Oui/Non", "Ja/Nein", "Sí/No", "Sim/Não", "Ja/Nee", "Tak/Nie" (#2627).
    const yn =
      a === "yes" || a === "no"
        ? labels.findIndex((l) => (a === "yes" ? /^(?:y|true|oui|ja|s[ií]|s[iì]|sim|tak|(?:i )?(?:agree|accept|consent|acknowledge|understand)|agreed|accepted)[.!]?$/ : /^(?:n|false|non|nein|nee|nej|n[aã]o|nie|(?:i )?(?:do not|don't) (?:agree|accept|consent|acknowledge|understand)|(?:i )?(?:disagree|decline)|declined)[.!]?$/).test(norm(l)))
        : -1;
    if (yn >= 0) return yn;
    // "Yes" on "I consent to X retaining my CV" beside "I do not consent" (#2650). Same rule as consentOption in fillPlan.ts.
    const consent = consentOption(answer, labels);
    if (consent >= 0) return consent;
    // "USA" is "United States", "NY" is "New York", "United States" is "USA": whole options only (#2032).
    const place = placeOf(answer);
    const named = place ? labels.findIndex((l) => placeOf(l) === place) : -1;
    if (named >= 0) return named;
    // A contract answer is never "Contract-to-hire" or "Temp-to-perm" by prefix: that is another answer (#2726). Same as fillPlan.ts.
    const toHire = /^(?:contract|temp(?:orary)?) ?(?: - )?to ?(?: - )?(?:hire|perm(?:anent)?)\b/;
    const contract = /^(?:contract(?:or)?|freelancer?|independent contractor|(?:contract(?:or)?|freelancer?) ?(?:\/|&| - | or | and ) ?(?:contract(?:or)?|freelancer?)|contract (?:role|position|work|job|basis)|1099(?: contract(?:or)?)?)$/;
    const [hit] = pickOptions(answer, contract.test(a.replace(/[.!]/g, "").trim()) ? labels.filter((l) => !toHire.test(norm(l))) : labels);
    if (hit != null) return labels.indexOf(hit);
    // "7 years" is the option "6-9 years" (#2282).
    const ranged = inRange(answer, labels);
    if (ranged >= 0) return ranged;
    // "PhD" is "Doctorate (PhD)", "Bachelor's degree" is "BS/BA" (#2626).
    const degree = degreeOption(answer, labels);
    if (degree >= 0) return degree;
    // "Immediately" is "ASAP" (#2632), "Remote" is "Fully remote" and "On-site" is "In office" (#2633).
    const meant = sameMeaning(answer, labels);
    if (meant >= 0) return meant;
    // "New York, NY" is "New York City" or "NYC", "San Francisco" is "SF Bay Area" (#2733). Same as cityOption in fillPlan.ts.
    const city = cityOption(answer, labels);
    if (city >= 0) return city;
    // "LinkedIn" is "Job board (LinkedIn, Indeed, etc.)" (#2634), "Permanent resident" is "Green Card Holder / Permanent Resident" (#2638).
    const listed = listedIn(answer, labels);
    if (listed >= 0) return listed;
    // "Expert" is "4 - Expert" on a numbered scale (#2731), past a placeholder such as "Select..." (#2735). Same as scaleOption in fillPlan.ts.
    const placeholder = (l) => /^(?:(?:please )?(?:select|choose|pick)(?: (?:one|an? \w+|your \w+(?: \w+)?))?)?$/.test(norm(l).replace(/^[-.…\s]+|[-.…:\s]+$/g, ""));
    const words = labels.map((l) => (placeholder(l) ? null : /^\d{1,2} ?(?:-|[.:)]) ?([a-z].*)$/.exec(norm(l))?.[1]));
    const scale = words.filter((w) => w !== null);
    if (scale.length >= 2 && scale.every(Boolean) && !/^\d/.test(a)) {
      const [scaled] = pickOptions(answer, scale);
      if (scaled != null) return words.indexOf(scaled);
    }
    return labels.findIndex((l) => Math.min(a.length, norm(l).length) >= 80 && sameText(l, answer));
  }

  /** The one option a radio group's answer means: the first line pickOne lands on. Same rule as pickRadio in fillPlan.ts (#2727). */
  function pickRadio(content, options) {
    const lines = (content || "").split(/\n+/).map((t) => t.trim()).filter(Boolean);
    if (!options || !options.length) return lines.slice(0, 1);
    for (const line of lines) {
      const i = pickOne(line, options);
      if (i >= 0) return [options[i]];
    }
    return [];
  }

  /** The answer's first number, same as the worker: "$165k" is 165000 (#1168), "$120-150k" is 120000 (#1254), "$120 K" is 120000 (#1585). */
  function numberAnswer(t) {
    // Dots grouped in threes are thousands: "€90.000" is 90000, same as the worker (#1747).
    // A space or apostrophe between groups of three is thousands too: "150 000 €" and "CHF 150'000" (#1752).
    // A curly apostrophe counts the same, and ",-" after the number is no cents: "CHF 150’000", "€ 90.000,-" (#1773).
    // "1,2 Mio", "1.2 mil", "$1.2MM", "25 lakh", "30L", "1.5 crore", each end of a range scaled: same as the worker (#1863).
    const big = (u) => (/^(?:l|lakhs?|lacs?|lpa)$/i.test(u) ? 1e5 : /^(?:crores?|cr)$/i.test(u) ? 1e7 : 1e6);
    // Zero to ninety-nine written out are digits, not before hundred, thousand, million or grand: same as the worker (#2266).
    const units = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen"];
    const tensW = ["twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"];
    const money = /[$€£¥₹]|\b(?:EUR|CHF|GBP|USD|CAD|AUD|NZD|SEK|NOK|DKK|PLN|CZK|HUF|BRL|MXN|ZAR|INR|JPY|SGD|HKD)\b|\b(?:euros?|francs?|pounds?|dollars?|kr|zł|Kč)(?![\p{L}])/iu.test(String(t || ""));
    const s = String(t || "")
      .replace(
        new RegExp(`\\b(?:(${tensW.join("|")})(?:[\\s-](${units.slice(1, 10).join("|")}))?|(${units.join("|")}))\\b(?![\\s-]+(?:hundred|thousand|million|billion|grand)\\b)`, "gi"),
        (_, tens, unit, alone) => String(tens ? (tensW.indexOf(tens.toLowerCase()) + 2) * 10 + (unit ? units.indexOf(unit.toLowerCase()) : 0) : units.indexOf(alone.toLowerCase())),
      )
      // Halves, dozens and decades: "Two and a half years" is 2.5, "a dozen" 12, "a decade" 10: same as the worker (#2270).
      .replace(/\bhalf an? dozen\b/gi, "6")
      .replace(/\b(?:an?|1) dozen\b/gi, "12")
      .replace(/\b(?:an?|1) decade\b/gi, "10")
      .replace(/(?<![\d.,])(\d{1,2}) decades\b/gi, (_, n) => String(+n * 10))
      .replace(/(?<![\d.,])(\d+)(?:\s+and\s+an?\s+half\b|\s?½)/gi, "$1.5")
      .replace(/(?<![\d.,])½/g, "0.5")
      .replace(/(?<![\d.,/])(\d+)(?:\s+|-)1\/2(?![\d/])/g, "$1.5")
      .replace(/(?<![\w.,/])1\/2(?![\d/])(?=\s+[a-z])/gi, "0.5")
      .replace(/\b(?:one[\s-])?half (?:an?|of an?) (?=[a-z])/gi, "0.5 ")
      .replace(/(?<![\d.,])(?:(\d+(?:[.,]\d{1,2})?)(\s*(?:-|–|—|to|and)\s*))?(\d+(?:[.,]\d{1,2})?)\s?(mio|mil|mn|MM|lakhs?|lacs?|L|LPA|crores?|cr)\.?(?![a-z])/gi, (all, a, sep, b, u) => {
        if ((u.toLowerCase() === "l" && u !== "L") || (u.toLowerCase() === "mm" && u !== "MM")) return all;
        const n = (x) => String(Math.round(Number(x.replace(",", ".")) * big(u)));
        return a ? `${n(a)}${sep}${n(b)}` : n(b);
      })
      // A lone "3.857" with one digit before it and no money in the text is a decimal (a GPA), same as the worker (#2554).
      .replace(/(?<![\d.,])\d{1,3}(?:\.\d{3})+(?:,\d{1,2}|,-{1,2})?(?![\d.,]|\s?[kKmM]\b)/g, (n) =>
        money || n.includes(",") || n.split(".").length > 2 || n.split(".")[0].length > 1 ? n.split(",")[0].replace(/\./g, "") : n)
      // "Low 200s" and "$200s" are 200000, "Mid 170s" 175000, "High 150s" 158000; "late 20s" stays: same as the worker (#2090).
      .replace(/(?:\b(low(?:er)?|mid(?:dle)?|high(?:er)?|upper)[\s-]+(?:the\s+)?)?(\$\s?)?(?<![\d.,])(\d{2,3})['’]?s\b/gi, (all, part, dollar, n) => {
        if (!dollar && n.length < 3) return all;
        const p = (part || "").toLowerCase();
        return String(+n * 1000 + (p.startsWith("mid") ? 5000 : /^(?:high|upper)/.test(p) ? 8000 : 0));
      })
      .replace(/(?<![\d.,'\u2019])\d{1,3}(?:[ \u00a0\u202f'\u2019]\d{3})+(?:,\d{1,2}|,-{1,2})?(?![\d.,'\u2019])/g, (n) => n.split(",")[0].replace(/[ \u00a0\u202f'\u2019]/g, ""))
      // A lone comma before one or two digits is a decimal point: "7,5" is 7.5, same as the worker (#2118).
      .replace(/(?<![\d.,])(\d+),(\d{1,2})(?![\d.,])/g, "$1.$2");
    const m = s.match(/(\d[\d,]*(?:\.\d+)?)((?:\s?(?:[kK]|[tT]housand|[mM]illion)|[mM]|\sM)\b)?(?:\s*(?:-|–|—|to|To|TO|and|And|AND)\s*(?:[$€£¥₹]|[A-Z]{3}\s?)?(\d[\d,]*(?:\.\d+)?)((?:\s?(?:[kK]|[tT]housand|[mM]illion)|[mM]|\sM)\b)?)?/);
    if (!m) return "";
    const n = m[1].replace(/,/g, "");
    const unit = m[2] || (Number(n) < 1000 ? m[4] : undefined);
    if (unit) return String(Math.round(Number(n) * (unit.trim()[0].toLowerCase() === "m" ? 1e6 : 1e3)));
    // A range's second end written out covers a bare first end, as its k does: "$120-150,000" is 120000, same as the worker (#2131).
    const top = m[3] ? Number(m[3].replace(/,/g, "")) : 0;
    return Number(n) < 1000 && top >= 1000 && Number(n) * 1000 <= top && Number(n) * 2000 >= top ? String(Number(n) * 1000) : n;
  }

  // The number in the unit the question asks: "18 months" for a years question is 1.5. Durations only: same as the worker (#2311).
  // "A year and a half" is 1.5 and "8 years and 6 months" 8.5: same as the worker (#2314).
  // "Since 2016" for a years question is the years from then to today, and a lone year is no count: same as the worker (#2315).
  // "Less than 1 year" and "Under one month" name no count, like "Less than a year": same as the worker (#2335).
  function numberIn(t, prompt, now = new Date()) {
    if (/^\W*(?:less than|under|fewer than|below)\s+(?:1|one|an?)\s+(?:years?|yrs?|months?|mos?|weeks?|wks?)\b/i.test(String(t || ""))) return "";
    // No notice is 0 on a notice or start question: same as the worker (#2718).
    if (/\bnotice\b|\bhow soon\b|\bwhen (?:can|could) you (?:start|join|begin)\b/i.test(prompt) && /^\W*(?:immediate(?:ly)?(?: available| start)?|asap|a\.s\.a\.p\.?|as soon as possible|right away|now|none|zero|no notice(?: period| required| needed)?|available (?:immediately|now|right away)|(?:i )?(?:can )?start (?:immediately|now|right away))\W*$/i.test(String(t || ""))) return "0";
    if (!numberAnswer(t)) t = String(t || "").replace(/(?<!\b(?:less|fewer|under|than|per|each|every)\s+)\ban? (year|month|week)( and an? half)?\b/i, (_, u, half) => `${half ? "1.5" : "1"} ${u}`);
    const n = numberAnswer(t);
    const unitOf = (s) => {
      const m = String(s || "").match(/(?<!\b(?:per|a|an|each|every)\s+|\/\s*)\b(years?|yrs?|months?|mos?|weeks?|wks?|days?)\b/i);
      return m ? m[1][0].toLowerCase() : null;
    };
    // A question that asks for a calendar year ("Graduation year", "Year of birth") wants the year itself: same as the worker (#2427).
    const calendarYear = /\b(?:what|which) year\b|\byear (?:of (?:birth|graduation|completion)|you (?:graduated|were born|finished|completed|started))\b|\b(?:graduation|grad|birth|completion|start|starting|degree|class) year\b/i;
    const asked = calendarYear.test(prompt) ? null : unitOf(prompt), given = unitOf(t);
    const perYear = { y: 1, m: 12, w: 52, d: 365 };
    // A closed range is end minus start and a year beside another count is blank: same as the worker (#2319).
    if (asked && n && !/[$€£¥₹]/.test(t)) {
      const mon = "(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?";
      const since = given ? null : t.match(new RegExp(`\\b(?:since|from|start(?:ed|ing)(?: in)?|began(?: in)?|beginning(?: in)?)\\s+(?:${mon}\\s+)?((?:19|20)\\d\\d)\\b`, "i"));
      const until = since ? t.slice(since.index + since[0].length).match(new RegExp(`(?:^\\s*[-–—]\\s*|\\b(?:to|until|till|through|thru|left(?: in)?|end(?:ed|ing)?(?: in)?|stopped(?: in)?)\\s+)(?:${mon}\\s+)?((?:19|20)\\d\\d)\\b`, "i")) : null;
      const month = (m) => (m ? ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"].indexOf(m.slice(0, 3).toLowerCase()) : -1);
      const from = month(since && since[1]), to = until ? month(until[1]) : now.getMonth();
      const years = since ? (until ? +until[2] : now.getFullYear()) - +since[2] + (from >= 0 && to >= 0 ? (to - from) / 12 : 0) : -1;
      if (years >= 0 && years < 80) return String(Math.round(years * perYear[asked] * 10) / 10);
      if (/^(?:19|20)\d\d$/.test(n) && !/^\D*\d+\s*(?:years?|yrs?|months?|mos?|weeks?|wks?)\b/i.test(t)) return "";
    }
    if (!n || !given || /[$€£¥₹]/.test(t) || Number(n) >= 1000) return n;
    const ym = given === "y" ? t.match(/^(.*?(?:years?|yrs?))\b[\s,]*(?:and\s+)?([^\s,]+(?:[\s-][a-z]+)?)\s*(?:months?|mos?)\b/i) : null;
    const months = ym && Number(numberAnswer(ym[1])) === Number(n) ? numberAnswer(ym[2]) : "";
    const to = asked || given;
    if (to === given && !months) return n;
    const total = Number(n) + Number(months || 0) / 12;
    // Days are whole and a week is 7 of them (#2390): "3 weeks" is 21 and "1 month" 30, not 21.1 and 30.4.
    if (to === "d") return String(Math.round(total * { y: 365, m: 365 / 12, w: 7, d: 1 }[given]));
    return String(Math.round((total / perYear[given]) * perYear[to] * 10) / 10);
  }

  /**
   * A date field keeps only yyyy-mm-dd and drops anything else without a word, so "12/01/2026" or "December 1, 2026"
   * is turned into "2026-12-01" first. "ASAP" or "Two weeks after an offer" counts from today and "2026-02-30" is the
   * month's last day; "" only when the answer names no time. Same as the worker (#1242, #2021).
   */
  function dateAnswer(t) {
    const s = String(t || "");
    const months = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
    // A day past the month's end is the month's last day: "2026-02-30" is 2026-02-28 (#2021). No month 13.
    const iso = (y, m, d) =>
      m >= 1 && m <= 12 && d >= 1 && d <= 31
        ? `${y}-${String(m).padStart(2, "0")}-${String(Math.min(d, new Date(Date.UTC(y, m, 0)).getUTCDate())).padStart(2, "0")}`
        : "";
    const mon = (w) => months.indexOf(w.slice(0, 3).toLowerCase()) + 1;
    // Year first with - or / ("2026/12/01"), and month first with a two-digit year ("12/15/26" is 2026) (#1295).
    // Dots too, and dots with the day first: "2026.12.01", "01.12.2026" (#1774).
    let m = s.match(/\b(\d{4})([/.-])(\d{1,2})\2(\d{1,2})(?!\d)/);
    if (m) return iso(+m[1], +m[3], +m[4]);
    m = s.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
    if (m) return iso(+m[3], +m[2], +m[1]);
    // Month first, unless the first number can't be a month: "15/01/2027" is January 15, as UK and EU forms ask (#1862).
    m = s.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4}|\d{2})\b/);
    if (m) {
      const dayFirst = +m[1] > 12 && +m[2] <= 12;
      return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], dayFirst ? +m[2] : +m[1], dayFirst ? +m[1] : +m[2]);
    }
    m = s.match(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i);
    if (m) return iso(+m[3], mon(m[1]), +m[2]);
    // "1-Dec-2026" and "1st of December 2026" too (#1774).
    m = s.match(/\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+of\s+|\s+|-)(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:,?\s+|-)(\d{4})\b/i);
    if (m) return iso(+m[3], mon(m[2]), +m[1]);
    // Part of a month: "Early January" is the 1st, "Mid-January" the 15th, "End of January 2027" its last day. With no year,
    // the next time it comes; this month's start that has passed is today. Same as the worker (#2031).
    const noYearMonth = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may(?!\s+[a-z])|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;
    const nextOf = (mo, d) => {
      const now = new Date();
      const y = now.getFullYear();
      const day = Math.min(d, new Date(Date.UTC(y, mo, 0)).getUTCDate());
      return Date.UTC(y, mo - 1, day) < Date.UTC(y, now.getMonth(), now.getDate()) ? iso(y + 1, mo, d) : iso(y, mo, d);
    };
    const soonest = (mo, d) => {
      const now = new Date();
      const y = now.getFullYear();
      return mo === now.getMonth() + 1 && Math.min(d, new Date(Date.UTC(y, mo, 0)).getUTCDate()) < now.getDate() ? iso(y, mo, now.getDate()) : nextOf(mo, d);
    };
    const partDay = (part) => (/^(?:early|beginning|start)/i.test(part) ? 1 : /^mid/i.test(part) ? 15 : 31);
    // A week of a month: "Second week of January" is the 8th, the last week the 25th: same as the worker (#2433).
    const weekDay = (w) => {
      const n = ["first", "second", "third", "fourth"].findIndex((x, i) => new RegExp(`^(?:${x}|${i + 1}(?:st|nd|rd|th))$`, "i").test(w));
      return n >= 0 ? 1 + 7 * n : 25;
    };
    m = s.match(new RegExp(String.raw`\b(first|1st|second|2nd|third|3rd|fourth|4th|last|final)\s+week\s+(?:of|in)\s+${noYearMonth}(?![a-z])(?:,?\s+(\d{4})\b)?`, "i"));
    if (m) return m[3] ? iso(+m[3], mon(m[2]), weekDay(m[1])) : soonest(mon(m[2]), weekDay(m[1]));
    m = s.match(new RegExp(String.raw`\b(early|beginning\s+of|start\s+of|mid|middle\s+of|late|end\s+of)[\s-]+(?:the\s+)?${noYearMonth}(?![a-z])(?:,?\s+(\d{4})\b)?`, "i"));
    if (m) return m[3] ? iso(+m[3], mon(m[2]), partDay(m[1])) : soonest(mon(m[2]), partDay(m[1]));
    // A month and year with no day, "January 2027", "01/2027" or "2027-01", is the first of that month (#1801).
    m = s.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?:,?\s+|-)(\d{4})\b/i);
    if (m) return iso(+m[2], mon(m[1]), 1);
    m = s.match(/\b(\d{1,2})\/(\d{4})\b/);
    if (m) return iso(+m[2], +m[1], 1);
    m = s.match(/\b(\d{4})-(\d{1,2})\b(?![-/.]?\d)/);
    if (m) return iso(+m[1], +m[2], 1);
    // A day and month with no year, "Dec 1" or "1 December", is the next time that day comes, today included (#1850).
    // "May" followed by a word is the verb.
    const month = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may(?!\s+[a-z])|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?`;
    const next = (mo, d) => {
      const now = new Date();
      const y = now.getFullYear();
      const day = Math.min(d, new Date(Date.UTC(y, mo, 0)).getUTCDate());
      return Date.UTC(y, mo - 1, day) < Date.UTC(y, now.getMonth(), now.getDate()) ? iso(y + 1, mo, d) : iso(y, mo, d);
    };
    m = s.match(new RegExp(String.raw`\b${month}\s+(\d{1,2})(?:st|nd|rd|th)?\b(?![:.]?\d)(?!\s*(?:days?|weeks?|wks?|months?|years?)\b)`, "i"));
    if (m) return next(mon(m[1]), +m[2]);
    m = s.match(new RegExp(String.raw`\b(\d{1,2})(?:st|nd|rd|th)?(?:\s+of\s+|\s+|-)${month}(?![a-z])`, "i"));
    if (m) return next(mon(m[2]), +m[1]);
    // A month and day with no year, "12/1" or "1/15", is the next time that day comes, month first, day first when the
    // first number can't be a month. "1/2 a month" and "24/7" are no date. Same as the worker (#2031).
    m = s.match(/(?<![\d/.])(\d{1,2})\/(\d{1,2})(?![\d/])(?!\s*(?:a\s+)?(?:days?|weeks?|wks?|months?|mos?|years?|yrs?|hours?|hrs?)\b)/i);
    if (m && `${+m[1]}/${+m[2]}` !== "24/7") {
      const dayFirst = +m[1] > 12 && +m[2] <= 12;
      const d = next(dayFirst ? +m[2] : +m[1], dayFirst ? +m[1] : +m[2]);
      if (d) return d;
    }
    // A time from now: "ASAP" is today, "Tomorrow" tomorrow, "2 weeks", "two-week notice" or "1 month notice" that long
    // from today; "5 years in marketing" is no date (#2021).
    const now = new Date();
    const at = (days, months = 0) => {
      const x = new Date(now.getFullYear(), now.getMonth() + months, 1);
      const d = new Date(x.getFullYear(), x.getMonth(), Math.min(now.getDate(), new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate()) + days);
      return iso(d.getFullYear(), d.getMonth() + 1, d.getDate());
    };
    // A quarter, a season, a holiday, a part of next month or a year, as in the worker (#2088): the span's first day still
    // ahead, or today when it has begun; "next" skips one under way; a year names that year's day.
    const yr = now.getFullYear();
    const spanPart = String.raw`(?:(early|beginning\s+of|start\s+of|mid|middle\s+of|late|end\s+of)[\s-]+(?:the\s+)?)?`;
    const spanDay = (mo, d, endM, y, strict) => {
      const today = Date.UTC(yr, now.getMonth(), now.getDate());
      const fits = (yy) => {
        const from = Date.UTC(yy, mo - 1, Math.min(d, new Date(Date.UTC(yy, mo, 0)).getUTCDate()));
        const to = Date.UTC(endM < mo ? yy + 1 : yy, endM, 0);
        return from >= today ? iso(yy, mo, d) : !strict && to >= today ? iso(yr, now.getMonth() + 1, now.getDate()) : "";
      };
      if (y) return fits(y) || iso(y, mo, d);
      return fits(yr - 1) || fits(yr) || fits(yr + 1);
    };
    const partOf = (part, st) => {
      const at3 = (k) => ((st - 1 + k) % 12) + 1;
      const p = (part || "").toLowerCase();
      return p.startsWith("mid") ? [at3(1), 15, at3(2)] : p === "late" ? [at3(2), 1, at3(2)] : p.startsWith("end") ? [at3(2), 31, at3(2)] : [st, 1, at3(2)];
    };
    m = s.match(/\b(early|beginning\s+of|start\s+of|mid|middle\s+of|late|end\s+of)[\s-]+(?:the\s+)?(?:next|coming|following)\s+month\b/i);
    if (m) {
      const nx = new Date(yr, now.getMonth() + 1, 1);
      return iso(nx.getFullYear(), nx.getMonth() + 1, partDay(m[1]));
    }
    m = s.match(new RegExp(String.raw`\b${spanPart}q([1-4])(?:\s*(?:of\s+)?((?:19|20)\d{2}))?\b`, "i"));
    if (m) {
      const [mo, d, endM] = partOf(m[1], 3 * +m[2] - 2);
      return spanDay(mo, d, endM, m[3] ? +m[3] : undefined);
    }
    m = s.match(new RegExp(String.raw`\b${spanPart}(?:(next|this|coming|current)\s+)?quarter\b`, "i"));
    if (m && (m[1] || m[2])) {
      const q = Math.floor(now.getMonth() / 3) + (/^(?:next|coming)$/i.test(m[2] || "") ? 1 : 0);
      const [mo, d, endM] = partOf(m[1], (q % 4) * 3 + 1);
      return spanDay(mo, d, endM, yr + Math.floor(q / 4));
    }
    m = s.match(new RegExp(String.raw`\b${spanPart}(?:(this|next|coming)\s+)?(spring|summer|fall|autumn|winter)(?![a-z])(?:\s+(?:of\s+)?((?:19|20)\d{2}))?`, "i"));
    if (m) {
      const y = m[4] ? +m[4] : undefined;
      const season = m[3].toLowerCase();
      const [mo, d, endM] = partOf(m[1], y && season === "winter" ? 1 : { spring: 3, summer: 6, fall: 9, autumn: 9, winter: 12 }[season]);
      return spanDay(mo, d, endM, y, /^(?:next|coming)$/i.test(m[2] || ""));
    }
    if (/\b(?:after|following|post)\s+(?:the\s+)?(?:holidays?|new\s+year(?:['’]s)?)(?![a-z])/i.test(s)) return spanDay(1, 2, 1);
    if (/\b(?:after|following|post)\s+(?:christmas|xmas)\b/i.test(s)) return spanDay(12, 26, 12);
    if (/\bin\s+the\s+new\s+year\b/i.test(s)) return spanDay(1, 1, 1);
    const words = ["a", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
    const count = String.raw`(\d{1,2}|(?:a\s+)?couple(?:\s+of)?|next|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)`;
    m = s.match(new RegExp(String.raw`\b${count}[\s-]*(?:(?:-|–|—|to|or)\s*(?:\d{1,2}|${words.slice(1).join("|")})\s*)?(days?|weeks?|wks?|fortnights?|months?|mos?)\b(?!\s*(?:of\s+)?(?:experience|ago)\b)`, "i"));
    if (m) {
      const w = m[1].toLowerCase();
      const n = /^\d/.test(w) ? +w : /couple/.test(w) ? 2 : w === "next" || w === "an" ? 1 : words.indexOf(w) || 1;
      const unit = m[2].toLowerCase();
      return unit.startsWith("d") ? at(n) : unit.startsWith("w") ? at(7 * n) : unit.startsWith("f") ? at(14 * n) : at(0, n);
    }
    // After the count, as in the worker: "Two weeks from today" is two weeks on (#2052).
    if (/\b(?:asap|a\.s\.a\.p|as\s+soon\s+as\s+possible|immediate(?:ly)?|right\s+away|straight\s+away|at\s+once|today|(?:available|start|starting|from|right)\s+now)(?![a-z])|^\W*now\W*$/i.test(s)) return at(0);
    if (/\btomorrow\b/i.test(s)) return at(1);
    // A weekday is the next one to come, "This Monday" today; "end of the week" the coming Friday; "end of the month" and
    // "end of the year" their last day; a month alone its 1st, the next time it comes. Same as the worker (#2031).
    const wd = s.match(/\b(?:(this|next|coming|following)\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
    if (wd) {
      const ahead = (["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"].indexOf(wd[2].toLowerCase()) - now.getDay() + 7) % 7;
      return at(ahead === 0 && (wd[1] || "").toLowerCase() !== "this" ? 7 : ahead);
    }
    const end = (s.match(/\bend\s+of\s+(?:the\s+|this\s+)?(week|month|year)\b/i) || [])[1];
    if (end && end.toLowerCase() === "week") return at((5 - now.getDay() + 7) % 7);
    if (end && end.toLowerCase() === "month") return iso(now.getFullYear(), now.getMonth() + 1, 31);
    if (end && end.toLowerCase() === "year") return iso(now.getFullYear(), 12, 31);
    const mo = s.match(new RegExp(String.raw`\b${noYearMonth}(?![a-z])`, "i"));
    if (mo) return soonest(mon(mo[1]), 1);
    // A year with no month, "2027", "Early 2027", "Next year": this year and the next five only (#2088).
    const ym = s.match(new RegExp(String.raw`^\W*(?:(?:available|availability|starting|start|from|in|by|sometime|around|about)\s+)*${spanPart}(next\s+year|(?:19|20)\d{2})\W*$`, "i"));
    if (!ym) return "";
    const y = /^next/i.test(ym[2]) ? yr + 1 : +ym[2];
    if (y < yr || y > yr + 5) return "";
    const p = (ym[1] || "").toLowerCase();
    const [ymo, yd, yend] = p.startsWith("mid") ? [7, 1, 8] : p === "late" ? [10, 1, 12] : p.startsWith("end") ? [12, 31, 12] : p ? [1, 1, 4] : [1, 1, 12];
    return spanDay(ymo, yd, yend, y);
  }

  /** Text for a one-line box: each run of line breaks, with the spaces around it, is one space (#2500). */
  const oneLine = (t) => (/[\r\n]/.test(t) ? t.replace(/[^\S\r\n]*[\r\n]+\s*/g, " ").trim() : t);

  /** Set a value the way typing would, so React and friends notice. */
  function setValue(el, value) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    // A one-line box drops line breaks and runs the words together ("Dear team,I build"): a break is a space there (#2500).
    if (!(el instanceof HTMLTextAreaElement) && typeof value === "string") value = oneLine(value);
    Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  async function waitFor(fn, ms = 2500) {
    for (let t = 0; t < ms; t += 100) {
      const v = fn();
      if (v) return v;
      await sleep(100);
    }
    return null;
  }

  /**
   * Custom dropdowns (react-select on Greenhouse, Ashby's own, intl-tel-input's country list): open with a real-looking
   * click, match against the open list, and type to filter only when the answer isn't showing.
   */
  async function pickFromCombobox(el, answer, matches) {
    const options = () => [...document.querySelectorAll("[role=option], [class*=select__option]")].filter(visible);
    // One line of the answer: open the list, match it, and type it (never the whole answer) when it isn't showing.
    const pickLine = async (line) => {
      const find = () => {
        const opts = options();
        return matches ? opts.find((o) => matches(o.textContent)) : opts[pickOne(line, opts.map((o) => o.textContent))];
      };
      press(el);
      let option = await waitFor(find, 1500);
      const multi = multiSelect(el);
      if (!option && el.tagName === "INPUT") {
        // A list that loads as you type finds "United States", not "USA" (#2032).
        setValue(el, (placeName(line) || line).slice(0, 40));
        option = await waitFor(find, 1500);
      }
      if (!option) {
        el.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
        return { ok: false, how: options().length ? "option not in the list" : "list didn't open" };
      }
      option.scrollIntoView({ block: "nearest" });
      press(option);
      await sleep(200);
      return { ok: true, how: "picked option", multi: multi || multiSelect(el) };
    };
    // Several lines are several choices (#1126): each one on a multi-select, else the first and the rest reported
    // not filled. Picking only the first and saying "picked option" dropped "Remote" from "Boston\nRemote". Same as the worker.
    const lines = matches ? [answer] : (answer || "").split(/\n+/).map((t) => t.trim()).filter(Boolean);
    if (lines.length < 2) {
      const { ok, how } = await pickLine(lines[0] || answer || "");
      return { ok, how };
    }
    for (const [i, line] of lines.entries()) {
      const r = await pickLine(line);
      if (!r.ok) return { ok: false, how: `${r.how}: ${line.slice(0, 60)}` };
      if (i === 0 && !r.multi) return { ok: false, how: `one choice only, not filled: ${lines.slice(1).join(", ").slice(0, 60)}` };
    }
    return { ok: true, how: `picked ${lines.length} options` };
  }

  /** A dropdown that keeps several choices: aria-multiselectable on it or its open list, or react-select's multi value box. */
  function multiSelect(el) {
    return (
      el.getAttribute("aria-multiselectable") === "true" ||
      !!el.closest("[aria-multiselectable=true], [class*=--is-multi]") ||
      [...document.querySelectorAll("[role=listbox][aria-multiselectable=true]")].some(visible)
    );
  }

  async function fillFile(step) {
    // A letter's own text box beats an unlabeled upload: the second upload may be a Portfolio or Transcript (#1635).
    let input = fileInputFor(step.prompt, step.itemKind, true);
    if (!input && step.itemKind === "cover_letter" && (step.content || "").trim()) {
      // A cover letter asked for as text, not a file: type it into the box labeled with the prompt, same as the worker (#860, #1292).
      const box = controlFor(step.prompt);
      if (box && (box.tagName === "TEXTAREA" || (box.tagName === "INPUT" && /^(text)?$/.test(box.getAttribute("type") || "")))) {
        setValue(box, step.content);
        // A value set from script skips maxlength, like any typed answer (#1421): the person shortens the letter (#2104).
        if (box.maxLength > 0 && box.value.length > box.maxLength) return { ok: false, how: `answer is ${box.value.length} characters, the field takes ${box.maxLength}` };
        return { ok: true, how: "typed the letter" };
      }
    }
    if (!input) input = fileInputFor(step.prompt, step.itemKind);
    if (!input || !step.file) return { ok: false, how: step.file ? "upload field not found" : "no file" };
    const bytes = Uint8Array.from(atob(step.file.base64), (c) => c.charCodeAt(0));
    const file = new File([bytes], step.file.name, { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    filledUploads.add(input);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await sleep(300);
    return { ok: true, how: "uploaded .docx" };
  }

  async function fillOne(step) {
    try {
      if (step.kind === "file") return await fillFile(step);
      const found = controlFor(step.prompt, step.nth);
      // A choice whose group is named by the question beats a box whose label only holds it: "How did you hear about us?"
      // is not "If other, how did you hear about us?" (#952). Same as the worker.
      const named = found && step.kind === "choice" && labelOf(found) !== norm(step.prompt) ? groupFor(step.prompt) : null;
      const el = named && bare(groupName(named)) === norm(step.prompt) ? null : found;
      // A lone box labeled with the question is the answer's field for any kind, before the group and radio lookup,
      // same as the worker: a Yes/No question can be one "I consent" box (#940).
      // A box that only mentions the question ("I agree to share my gender for EEO reporting") is not the answer's field
      // when a group or radios are named by the question itself ("Gender") (#1407).
      const lone = el ? null : checkboxFor(step.prompt);
      const q = norm(step.prompt);
      const askedElsewhere = () => {
        const g = groupFor(step.prompt);
        return (g && bare(groupName(g)) === q) || radiosFor(step.prompt).length > 0;
      };
      const box = lone && step.kind === "choice" && labelOf(lone) !== q && askedElsewhere() ? null : lone;
      if (!el && (box || step.kind !== "choice")) {
        if (!box) return { ok: false, how: "field not found" };
        // A box whose label only holds the question is a text answer's field only if the answer is a yes or a no:
        // a LinkedIn URL must not untick "I don't have a LinkedIn profile" (#1112). Same rule as answersBox in fillPlan.ts.
        if (step.kind !== "choice" && labelOf(box) !== norm(step.prompt) && !answersBox(step.content)) return { ok: false, how: "field not found" };
        if (!checksBox(step.content)) {
          if (step.required) return { ok: false, how: "answer is not a yes" };
          // A box the site ticked ahead ("Send me job alerts") goes out the way they answered (#788).
          if (box.checked) box.click();
          return { ok: true, how: "left unchecked" };
        }
        if (!box.checked) box.click();
        return { ok: true, how: "checked" };
      }
      if (!el) {
        // Lever's plain-heading blocks only when nothing else names the question, so every earlier match stays first (#1419).
        const group = groupFor(step.prompt) || (!radiosFor(step.prompt).length && !optionBoxesFor(step.prompt).length ? blockFor(step.prompt) : null);
        if (!group) {
          // Check the radio the answer means, never the first one found, same as the worker (#720, #773).
          const radios = radiosFor(step.prompt);
          if (!radios.length) {
            // Checkboxes, one per option, each labeled with the question: tick the ones the answer means, same as the
            // worker (#1209, #1369).
            const boxes = optionBoxesFor(step.prompt);
            if (!boxes.length) return { ok: false, how: "field not found" };
            const picks = pickOptions(step.content, step.options);
            if (!picks.length) return { ok: false, how: "answer matches no option" };
            for (const label of picks) {
              const box = boxes.find((b) => optionAfter(labelOf(b), step.prompt) === norm(label));
              if (!box) return { ok: false, how: `option not found: ${label.slice(0, 60)}` };
              if (!box.checked) box.click();
            }
            return { ok: true, how: `checked ${picks.length}` };
          }
          const i = step.options && step.options.length ? pickOne(step.content, step.options) : -1;
          if (i < 0) return { ok: false, how: "answer matches no option" };
          // What follows the question, past a "(required)" mark ("*" and "✱" are already gone), is the option (#1160).
          const radio = radios.find((r) => optionAfter(labelOf(r), step.prompt) === norm(step.options[i]));
          if (!radio) return { ok: false, how: `option not found: ${step.options[i].slice(0, 60)}` };
          if (!radio.checked) radio.click();
          return { ok: true, how: "checked 1" };
        }
        // Radios take one answer: the first line pickOne lands on, same as the worker (#2727).
        const boxes = boxesFor(group, step.prompt);
        const picks = boxes.some((b) => b.type === "radio") ? pickRadio(step.content, step.options) : pickOptions(step.content, step.options);
        if (!picks.length) return { ok: false, how: "answer matches no option" };
        for (const label of picks) {
          // Exact label first: the loose match alone puts "None of the above" on the "No" box (#632).
          // A box labeled with the question and its option ("Are you 18 or older? Yes") is that option (#1091).
          const box =
            boxes.find((b) => labelOf(b) === norm(label)) ||
            // Past a "(required)" mark too, as for radios outside a group (#1179).
            boxes.find((b) => labelOf(b).startsWith(norm(step.prompt)) && optionAfter(labelOf(b), step.prompt) === norm(label)) ||
            // A loose match needs a whole-word prefix: "No" is "No (I am not a veteran)", never "None of the above" (#1181).
            // Past 80 characters a label may hold a cut-off answer, so the plain prefix still counts there.
            boxes.find((b) => startsWord(norm(label), labelOf(b)) || startsWord(labelOf(b), norm(label))) ||
            boxes.find((b) => Math.min(labelOf(b).length, norm(label).length) >= 80 && sameText(labelOf(b), label));
          if (!box) return { ok: false, how: `option not found: ${label.slice(0, 60)}` };
          if (!box.checked) box.click();
        }
        return { ok: true, how: `checked ${picks.length}` };
      }
      if (el.tagName === "SELECT") {
        const labels = [...el.options].map((o) => o.textContent);
        // Several lines are several choices, as for custom dropdowns (#1126, #1132): every line on a <select multiple>,
        // else the first and the rest reported not filled. Same as the worker.
        const lines = (step.content || "").split(/\n+/).map((t) => t.trim()).filter(Boolean);
        if (lines.length > 1) {
          const picks = lines.map((l) => pickOne(l, labels));
          if (!el.multiple) {
            const first = el.options[picks[0]];
            if (!first) return { ok: false, how: "option not in the list" };
            el.value = first.value;
            el.dispatchEvent(new Event("change", { bubbles: true }));
            return { ok: false, how: `one choice only, not filled: ${lines.slice(1).join(", ").slice(0, 60)}` };
          }
          const miss = lines.find((_, n) => picks[n] < 0);
          if (miss) return { ok: false, how: `option not in the list: ${miss.slice(0, 60)}` };
          [...el.options].forEach((o, n) => (o.selected = picks.includes(n)));
          el.dispatchEvent(new Event("input", { bubbles: true }));
          el.dispatchEvent(new Event("change", { bubbles: true }));
          return { ok: true, how: `selected ${new Set(picks).size}` };
        }
        const opt = el.options[pickOne(step.content, labels)];
        if (!opt) return { ok: false, how: "option not in the list" };
        el.value = opt.value;
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, how: "selected" };
      }
      if (el.getAttribute("role") === "combobox" || listButton(el) || step.kind === "choice") return await pickFromCombobox(el, step.content);
      // A number field drops "$165,000": fill the first number in the answer, and never call an empty field typed (#1140).
      // A slider takes a number too. It moves a value it can't hold to its middle, an end or a step, so one that moved is
      // not filled: "7 years" on a 0-20 slider was left at 10 and called typed (#2499).
      if (el instanceof HTMLInputElement && (el.type === "number" || el.type === "range")) {
        const n = numberIn(step.content, step.prompt);
        if (!n) return { ok: false, how: "number field, answer has no number" };
        setValue(el, n);
        if (el.value === "" || (el.type === "range" && Number(el.value) !== Number(n))) return { ok: false, how: "field rejected the answer" };
        return { ok: true, how: "typed" };
      }
      // A colour picker turns anything it can't read into black, so an answer it changed is not filled (#2499).
      if (el instanceof HTMLInputElement && el.type === "color") {
        setValue(el, String(step.content || "").trim());
        if (el.value.toLowerCase() !== String(step.content || "").trim().toLowerCase()) return { ok: false, how: "field rejected the answer" };
        return { ok: true, how: "typed" };
      }
      // A month or date-time picker takes the same date cut or padded to its format: "2025-05", "2027-01-15T00:00" (#2498).
      if (el instanceof HTMLInputElement && ["date", "month", "datetime-local"].includes(el.type)) {
        const d = dateAnswer(step.content);
        if (!d) return { ok: false, how: "date field, answer is not a date" };
        setValue(el, el.type === "month" ? d.slice(0, 7) : el.type === "datetime-local" ? `${d}T00:00` : d);
        if (el.value === "") return { ok: false, how: "field rejected the answer" };
        return { ok: true, how: "typed" };
      }
      setValue(el, step.content);
      // Any field that drops what was typed is not filled, so the popup never says "Filled all" over a blank (#1242).
      if ("value" in el && el.value === "" && String(step.content || "").trim()) return { ok: false, how: "field rejected the answer" };
      // A value set from script skips maxlength, and the site's counter then blocks submit: the person shortens it (#1421).
      if (el.maxLength > 0 && el.value.length > el.maxLength) return { ok: false, how: `answer is ${el.value.length} characters, the field takes ${el.maxLength}` };
      return { ok: true, how: "typed" };
    } catch (e) {
      return { ok: false, how: String(e && e.message ? e.message : e).slice(0, 120) };
    }
  }

  /** Greenhouse's phone input has its own Country picker that isn't one of the questions. */
  async function phoneCountry(packet) {
    if (!packet.steps.some((s) => /^phone\b/i.test(s.prompt))) return null;
    const pickers = [...document.querySelectorAll("[role=combobox], select")].filter((c) => bare(labelOf(c)) === "country");
    const country = packet.steps.filter((s) => /^country\b/i.test(s.prompt));
    // With a "Country" question on the form too, only the picker beside the phone, and only if the question went elsewhere (#1498).
    const el = country.length ? pickers.find(isPhoneCountry) : pickers[0];
    if (!el || country.some((s) => controlFor(s.prompt) === el)) return null;
    // The country the phone number dials from (#1794): "United Kingdom +44", never "United States Minor Outlying Islands".
    const want = packet.phoneCountry || "United States";
    // A flag or the dial code may lead: "🇬🇧 United Kingdom", "+44 United Kingdom" (#2741).
    const isWant = (text) => new RegExp(`^\\s*(?:(?:[\\u{1F1E6}-\\u{1F1FF}]{2}|\\(?\\+\\d{1,4}\\)?)\\s*){0,2}${want.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?!\\s*[\\p{L}])`, "iu").test(text);
    if (el.tagName === "SELECT") {
      const opt = [...el.options].find((o) => isWant(o.textContent));
      if (!opt) return { prompt: "Phone country", ok: false, how: `${want} not in the list` };
      el.value = opt.value;
      el.dispatchEvent(new Event("change", { bubbles: true }));
      return { prompt: "Phone country", ok: true, how: "selected" };
    }
    const r = await pickFromCombobox(el, want, isWant);
    return { prompt: "Phone country", ...r };
  }

  function probe(packet) {
    let score = 0;
    for (const s of packet.steps) if (s.kind === "file" ? document.querySelector("input[type=file]") : controlFor(s.prompt) || groupFor(s.prompt) || checkboxFor(s.prompt) || radiosFor(s.prompt).length || optionBoxesFor(s.prompt).length || blockFor(s.prompt)) score++;
    return { score };
  }

  /** After a real Submit click, watch for the thank-you message (pages that don't navigate). Navigations are watched by the background script. */
  function armWatcher(appId) {
    document.addEventListener(
      "click",
      (e) => {
        const b = e.target.closest && e.target.closest("button, input[type=submit]");
        if (!b || !/submit|send application|apply/i.test(b.textContent || b.value || "")) return;
        browser.runtime.sendMessage({ type: "lookout-armed", appId });
        // Posting text on the page can already match, so only a thank-you past the ones there at the click counts (#784).
        const matches = () => document.body.innerText.match(new RegExp(THANKS.source, "gi")) || [];
        // Counted by text, not position: a page that swaps its content drops the old match, so a new thank-you
        // would sit at an index already seen and never be noticed (#1290).
        const count = (list) => list.reduce((c, t) => c.set(t.toLowerCase(), (c.get(t.toLowerCase()) || 0) + 1), new Map());
        const before = count(matches());
        const obs = new MutationObserver(() => {
          const now = matches();
          const after = count(now);
          const m = now.find((t) => after.get(t.toLowerCase()) > (before.get(t.toLowerCase()) || 0));
          if (m) {
            obs.disconnect();
            browser.runtime.sendMessage({ type: "lookout-thanks", appId, url: location.href, text: m });
          }
        });
        obs.observe(document.body, { childList: true, subtree: true, characterData: true });
        setTimeout(() => obs.disconnect(), 120000);
      },
      true,
    );
  }

  browser.runtime.onMessage.addListener(async (msg) => {
    if (msg.type === "lookout-probe") return probe(msg.packet);
    if (msg.type === "lookout-fill") {
      const log = [];
      filledUploads = new WeakSet();
      for (const step of msg.packet.steps) {
        const r = await fillOne(step);
        log.push({ prompt: step.prompt, required: step.required, ok: r.ok, how: r.how });
      }
      const pc = await phoneCountry(msg.packet);
      if (pc) log.push(pc);
      armWatcher(msg.appId);
      return { log };
    }
  });
})();
