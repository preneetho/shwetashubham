/* Resilience tests for the sheet layer. Run: node test-failures.js */
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const dir = __dirname;
const tpl = path.join(dir, "sheet-template");
const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
const cfgSrc = fs.readFileSync(path.join(dir, "config.js"), "utf8");
const contentSrc = fs.readFileSync(path.join(dir, "content.js"), "utf8");

function makeDom(fetchImpl, tweak) {
  const dom = new JSDOM(html, { runScripts: "dangerously", url: "http://localhost/" });
  const w = dom.window;
  w.eval(cfgSrc);
  w.SS_CONFIG.SHEET_ID = "TEST";
  w.SS_CONFIG.CACHE_MINUTES = 0;
  if (tweak) tweak(w);
  if (fetchImpl) w.fetch = fetchImpl;
  w.eval(contentSrc);
  return w;
}
const serve = over => url => {
  const tab = decodeURIComponent((String(url).match(/[?&]sheet=([^&]*)/) || [])[1] || "");
  if (over && Object.prototype.hasOwnProperty.call(over, tab)) {
    const v = over[tab];
    if (v === null) return Promise.reject(new Error("network"));
    return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(v) });
  }
  const f = path.join(tpl, tab + ".csv");
  if (!fs.existsSync(f)) return Promise.resolve({ ok: false, status: 404 });
  return Promise.resolve({ ok: true, status: 200, text: () => Promise.resolve(fs.readFileSync(f, "utf8")) });
};
const wait = () => new Promise(r => setTimeout(r, 400));
const results = [];
const check = (name, pass, detail) => { results.push([name, pass, detail]); };

(async () => {
  /* 1. sheet entirely unreachable -> static content intact */
  {
    const w = makeDom(() => Promise.reject(new Error("offline")));
    await wait();
    const d = w.document;
    check("offline keeps static guidelines",
      d.querySelectorAll("#acclist details.acc").length === 12,
      d.querySelectorAll("#acclist details.acc").length + " accordions");
    check("offline shows warning note",
      /Could not reach/.test(d.getElementById("sheetStatus").textContent),
      JSON.stringify(d.getElementById("sheetStatus").textContent));
  }

  /* 2. no SHEET_ID -> engine is inert */
  {
    const dom = new JSDOM(html, { runScripts: "dangerously", url: "http://localhost/" });
    dom.window.eval(cfgSrc);
    dom.window.SS_CONFIG.SHEET_ID = ""; // do not depend on the shipped value
    dom.window.fetch = () => { throw new Error("should not be called"); };
    dom.window.eval(contentSrc);
    await wait();
    check("blank SHEET_ID never fetches", true, "no throw");
    check("blank SHEET_ID leaves status empty",
      dom.window.document.getElementById("sheetStatus").textContent === "", "");
  }

  /* 2b. Google must never be left to guess where the headings stop */
  {
    const seen = [];
    const w = makeDom(url => { seen.push(String(url)); return serve({})(url); });
    await wait();
    check("every tab is asked for with the heading row pinned",
      seen.length > 0 && seen.every(u => /[?&]headers=1(&|$)/.test(u)),
      seen.length + " requests, " +
      seen.filter(u => !/[?&]headers=1(&|$)/.test(u)).length + " unpinned");
    check("pinning the heading row does not disturb the tab name",
      seen.some(u => /[?&]sheet=helplines(&|$)/.test(u)),
      seen[0] || "none");
    check("the pinned request still returns every row",
      w.document.querySelectorAll("#helpGrid .hl").length ===
      (fs.readFileSync(path.join(tpl, "helplines.csv"), "utf8")
        .trim().split(/\r?\n/).length - 1),
      w.document.querySelectorAll("#helpGrid .hl").length + " cards");
  }

  /* 2c. the memories archive works without a sheet and can be relinked there */
  {
    const archive = "https://sites.google.com/view/ssmemories/home";
    let w = makeDom(() => Promise.reject(new Error("offline")));
    await wait();
    let d = w.document;
    const section = d.getElementById("memories");
    const links = [].slice.call(d.querySelectorAll('[data-ss="memories_url"]'));
    check("the memories card follows latest events",
      d.getElementById("events").nextElementSibling === section, "section order");
    check("memories stay visible without a sheet or latest events",
      !section.hidden && d.getElementById("events").hidden, "archive card available");
    check("the card and footer both open the existing memories archive",
      links.length === 2 && links.every(a => a.href === archive) &&
      !!d.querySelector('#memories a[data-ss="memories_url"]') &&
      !!d.querySelector('footer a[data-ss="memories_url"]'), links.length + " links");
    check("the archive opens safely in a new tab with an accessible hint",
      links.every(a => a.target === "_blank" && a.relList.contains("noopener") &&
        a.relList.contains("noreferrer") && /opens in a new tab/.test(a.textContent)),
      "portal stays open");
    const photo = section.querySelector("img");
    const photoPath = path.join(dir, photo.getAttribute("src"));
    check("the memories card uses the supplied community collage",
      photo.getAttribute("src") ===
        "images/memories/community-celebration-collage.jpg" &&
      fs.existsSync(photoPath) && fs.statSync(photoPath).size > 100000 && !!photo.alt &&
      photo.getAttribute("width") === "1523" &&
      photo.getAttribute("height") === "1015",
      photo.getAttribute("src"));
    check("the archive is linked, not embedded inside the portal",
      !section.querySelector("iframe"), "no nested site");

    w = makeDom(serve({ settings: "key,value\r\nsociety_short_name,Test Society\r\n" }));
    await wait();
    check("an existing settings tab needs no new row for memories to work",
      [].every.call(w.document.querySelectorAll('[data-ss="memories_url"]'),
        a => a.href === archive), "built-in archive retained");

    const changed = "https://sites.google.com/view/ssmemories/events";
    w = makeDom(serve({ settings: "key,value\r\nmemories_url," + changed + "\r\n" }));
    await wait();
    d = w.document;
    check("one sheet edit updates both memories links without changing their labels",
      [].every.call(d.querySelectorAll('[data-ss="memories_url"]'),
        a => a.href === changed && a.target === "_blank") &&
      /Explore our memories/.test(d.querySelector("#memories a").textContent) &&
      /Memories/.test(d.querySelector('footer [data-ss="memories_url"]').textContent),
      "card and footer updated");
  }

  /* 2d. the folded menu covers every main section, including memories */
  {
    const w = makeDom(serve({}));
    await wait();
    const d = w.document;
    const nav = d.getElementById("nav");
    const links = [...nav.querySelectorAll("a[href]")];
    const targets = links.map(a => a.getAttribute("href"));
    const sections = [...d.querySelectorAll("main > section[id], #downloads")];
    const missing = sections.filter(s => targets.indexOf("#" + s.id) === -1);
    check("every main section is reachable from the folded menu",
      missing.length === 0, missing.map(s => s.id).join(", ") || "all covered");
    check("every menu shortcut points to an existing section",
      links.every(a => !!d.getElementById(a.getAttribute("href").slice(1))),
      links.length + " valid targets");
    check("the menu has no duplicate section links",
      new Set(targets).size === targets.length, targets.length + " distinct sections");
    check("Our Amenities opens the existing amenities photographs",
      nav.querySelector('a[href="#gallery"]').textContent === "Our Amenities",
      "amenities label, existing section");
    check("the footer keeps its logo without repeating the long subtitle",
      !!d.querySelector("footer .brand img") &&
      d.querySelector("footer .brand").textContent.trim() === "" &&
      /A safe, clean and harmonious/.test(d.querySelector("footer").textContent),
      "logo and tagline retained");
    const memories = nav.querySelector('a[href="#memories"]');
    check("memories has a shortcut to the archive card",
      !!memories && memories.textContent === "Memories" && !memories.hidden,
      memories ? memories.getAttribute("href") : "missing");
    const extras = [...nav.querySelectorAll(".nav-secondary")];
    check("the desktop row keeps its existing eleven shortcuts",
      links.length - extras.length === 11, links.length - extras.length + " primary links");

    const button = d.getElementById("menuBtn");
    button.click();
    check("the menu button opens the full list",
      nav.classList.contains("open") && button.getAttribute("aria-expanded") === "true",
      "menu expanded");
    memories.click();
    check("choosing memories closes the menu",
      !nav.classList.contains("open") && button.getAttribute("aria-expanded") === "false",
      "menu collapsed");
    button.click();
    d.dispatchEvent(new w.KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    check("Escape closes the longer menu and returns focus to its button",
      !nav.classList.contains("open") && d.activeElement === button,
      "keyboard dismissal preserved");
  }

  /* 3. one tab broken, others fine */
  {
    const w = makeDom(serve({ committee: "!!! not,csv\nat,,,all\n\n" }));
    await wait();
    const d = w.document;
    check("broken tab does not stop others",
      d.querySelectorAll("#acclist details.acc").length === 12 &&
      d.querySelectorAll("#gal figure").length === 8, "");
  }

  /* 3b. live society status is controlled entirely by committee submissions */
  {
    const head = "timestamp,action,service,status,resident message,valid for,valid until\r\n";
    let w = makeDom(serve({
      status_updates: head +
        "2026-10-18 08:00,Disable Society Status on website,,,,,\r\n" +
        "2026-10-18 08:05,Update a service,Lifts,Maintenance,Block C lift under repair,Until resolved,\r\n"
    }));
    await wait();
    let d = w.document;
    check("the committee disable flag keeps Society Status off",
      d.getElementById("society-status").hidden &&
      d.getElementById("statusNavLink").hidden, "panel and menu hidden");

    w = makeDom(serve({
      status_updates: head +
        "2026-10-18 08:00,Enable Society Status on website,,,,,\r\n" +
        "2026-10-18 08:05,Update a service,Lifts,Maintenance,Block C lift under repair,Until resolved,\r\n" +
        "2026-10-18 08:06,Update a service,Swimming pool,Disrupted,<img src=x onerror=alert(1)>,,2099-10-18 20:00\r\n"
    }));
    await wait();
    d = w.document;
    const panel = d.getElementById("society-status");
    const cards = [...d.querySelectorAll("#statusGrid .status-card")];
    check("the enable flag reveals the status panel and its menu shortcut",
      !panel.hidden && !d.getElementById("statusNavLink").hidden,
      cards.length + " service cards");
    check("the resident view always shows the five essential services",
      cards.length === 5 &&
      cards.map(c => c.getAttribute("data-service")).join("|") ===
        "water|power|lifts|pool|gates",
      cards.map(c => c.getAttribute("data-service")).join("|"));
    check("a committee update changes only the selected service",
      d.querySelector('[data-service="lifts"]').getAttribute("data-tone") === "maintenance" &&
      /Block C lift under repair/.test(d.querySelector('[data-service="lifts"]').textContent) &&
      d.querySelector('[data-service="water"]').getAttribute("data-tone") === "normal",
      d.querySelector('[data-service="lifts"]').textContent.trim());
    check("a disruption changes the overall summary",
      d.getElementById("statusOverall").getAttribute("data-tone") === "disrupted" &&
      d.getElementById("statusOverall").textContent === "Service disruption",
      d.getElementById("statusOverall").textContent);
    check("a status message is escaped before residents see it",
      !panel.querySelector("img") &&
      /&lt;img/.test(d.querySelector('[data-service="pool"]').innerHTML),
      d.querySelector('[data-service="pool"]').innerHTML);
    check("the Google Sheet UTC timestamp is converted to IST",
      /18 Oct 2026.*1:36 PM IST/.test(d.getElementById("statusUpdated").textContent),
      d.getElementById("statusUpdated").textContent);

    w = makeDom(serve({
      status_updates: head +
        "2026-10-18T02:36:00Z,Enable Society Status on website,,,,,\r\n"
    }));
    await wait();
    d = w.document;
    check("explicit UTC status timestamps convert to IST",
      /18 Oct 2026.*8:06 AM IST/.test(d.getElementById("statusUpdated").textContent),
      d.getElementById("statusUpdated").textContent);

    w = makeDom(serve({
      status_updates: head +
        "2026-10-18 08:00,Enable Society Status on website,,,,,\r\n" +
        "2026-10-18 08:05,Update a service,Water supply,Disrupted,Supply interrupted,,2000-01-01 00:00\r\n"
    }));
    await wait();
    d = w.document;
    check("an expired alert returns to normal automatically",
      d.querySelector('[data-service="water"]').getAttribute("data-tone") === "normal" &&
      /Operating normally/.test(d.querySelector('[data-service="water"]').textContent),
      d.querySelector('[data-service="water"]').textContent.trim());

    w = makeDom(serve({
      status_updates: head +
        "2026-10-18 08:00,Enable Society Status on website,,,,,\r\n" +
        "2026-10-18 08:05,Update a service,Water supply,Disrupted,Supply interrupted,,04/03/2000 10:00\r\n"
    }));
    await wait();
    d = w.document;
    check("Google Form day-first timestamps expire correctly",
      d.querySelector('[data-service="water"]').getAttribute("data-tone") === "normal",
      d.querySelector('[data-service="water"]').textContent.trim());

    w = makeDom(serve({
      status_updates: head +
        "2026-10-18 08:00,Enable Society Status on website,,,,,\r\n" +
        "2026-10-18 08:05,Update a service,Gate access,Advisory,Gate 5 closed,Until resolved,\r\n" +
        "2026-10-18 08:10,Mark everything normal,,,,,\r\n"
    }));
    await wait();
    d = w.document;
    check("Everything normal clears every earlier alert in one submission",
      [...d.querySelectorAll("#statusGrid .status-card")].every(c =>
        c.getAttribute("data-tone") === "normal") &&
      d.getElementById("statusOverall").textContent === "All services normal",
      d.getElementById("statusOverall").textContent);

    w = makeDom(serve({
      status_updates: head +
        "2026-10-18 08:00,Enable Society Status on website,,,,,\r\n" +
        "2026-10-18 08:05,Disable Society Status on website,,,,,\r\n"
    }));
    await wait();
    d = w.document;
    check("the latest visibility flag wins",
      d.getElementById("society-status").hidden &&
      d.getElementById("statusNavLink").hidden, "disabled last");
  }

  /* 4. empty tab -> static fallback for that section only */
  {
    const w = makeDom(serve({ festivals: "name\n" }));
    await wait();
    const d = w.document;
    check("empty tab keeps that section static",
      d.querySelectorAll("#festRows tr").length === 14,
      d.querySelectorAll("#festRows tr").length + " rows");
  }

  /* 5. a real edit propagates */
  {
    const w = makeDom(serve({
      notices: 'tag,colour,title,body\nUrgent,red,Water tanker on Sunday,**Bring** your own [form](#contact).\n'
    }));
    await wait();
    const d = w.document;
    const html2 = d.getElementById("noticeList").innerHTML;
    check("edited notice renders", /Water tanker on Sunday/.test(html2), "");
    check("only one notice now", d.querySelectorAll("#noticeList > div").length === 1,
      d.querySelectorAll("#noticeList > div").length + "");
    check("**bold** becomes <b>", /<b>Bring<\/b>/.test(html2), "");
    check("[link](url) becomes anchor", /<a href="#contact">form<\/a>/.test(html2), "");
    check("red colour applied", /pill-red/.test(html2), "");
  }

  /* 6. HTML injection is neutralised */
  {
    const w = makeDom(serve({
      festivals: 'name\n"<img src=x onerror=alert(1)>"\n'
    }));
    await wait();
    const d = w.document;
    const chips = d.getElementById("festRows").innerHTML;
    check("script/img injection escaped",
      !/<img/i.test(chips) && /&lt;img/.test(chips), chips.slice(0, 70));
  }

  /* 7. #book anchor survives re-render (Quick Actions links to it) */
  {
    const w = makeDom(serve());
    await wait();
    const d = w.document;
    check("#book anchor preserved", !!d.getElementById("book"),
      d.getElementById("book") ? d.getElementById("book").querySelector("summary").textContent.trim() : "missing");
    const qa = Array.prototype.slice.call(d.querySelectorAll("#qaGrid a"))
      .map(a => a.getAttribute("href"));
    check("every quick-action target exists",
      qa.every(h => h === "#" || d.querySelector(h)), qa.join(" "));
  }

  /* 8. interactive widgets still work after re-render */
  {
    const w = makeDom(serve());
    await wait();
    const d = w.document;

    const box = d.querySelector("#checklist input");
    box.checked = true;
    box.dispatchEvent(new w.Event("change", { bubbles: true }));
    check("checklist progress updates after re-render",
      d.getElementById("bar").style.width === (100 / 8) + "%",
      d.getElementById("bar").style.width);

    const s = d.getElementById("gsearch");
    s.value = "pets";
    s.dispatchEvent(new w.Event("input", { bubbles: true }));
    const vis = d.querySelectorAll("#acclist details.acc:not(.hidden)").length;
    check("search filters re-rendered accordions", vis > 0 && vis < 12,
      vis + " of 12 match 'pets'");

    check("committee numbers from the sheet can be dialled",
      d.querySelectorAll("#coreRows td.ph a[href^='tel:+91']").length ===
        d.querySelectorAll("#coreRows td.ph").length,
      d.querySelector("#coreRows td.ph").innerHTML);

    d.querySelector("#gal figure").dispatchEvent(new w.Event("click", { bubbles: true }));
    check("lightbox opens on sheet figures",
      d.getElementById("lb").classList.contains("open"),
      d.getElementById("lbCap").textContent);
  }

  /* 9. resolutions and records filters after re-render */
  {
    const w = makeDom(serve());
    await wait();
    const d = w.document;
    const res = () => Array.prototype.slice.call(d.querySelectorAll("#resList .res"));
    const recs = () => Array.prototype.slice.call(d.querySelectorAll("#recList .rec"));
    const vis = els => els.filter(e => !e.hidden);

    check("Latest shows only the five newest resolutions",
      res().length === 8 && vis(res()).length === 5,
      vis(res()).length + " of " + res().length);

    const dates = vis(res()).map(e => e.getAttribute("data-date"));
    check("Latest picks the newest dates",
      dates.every(x => x >= "2025-01-04"), dates.join(" "));

    const order = res().slice()
      .sort((a, b) => Number(a.style.order) - Number(b.style.order))
      .map(e => e.getAttribute("data-date"));
    check("resolutions are ordered newest first",
      order.join() === order.slice().sort().reverse().join(), order[0] + " -> " + order[order.length - 1]);

    d.querySelector('[data-res="all"]').dispatchEvent(new w.Event("click", { bubbles: true }));
    check("All shows every resolution", vis(res()).length === 8,
      d.getElementById("resCount").textContent);
    check("All button becomes selected",
      d.querySelector('[data-res="all"]').getAttribute("aria-selected") === "true" &&
      d.querySelector('[data-res="latest"]').getAttribute("aria-selected") === "false", "aria in sync");

    d.querySelector('[data-rec="mom"]').dispatchEvent(new w.Event("click", { bubbles: true }));
    check("records filter keeps only minutes",
      vis(recs()).length > 0 && vis(recs()).every(e => e.getAttribute("data-type") === "mom"),
      d.getElementById("recCount").textContent);

    d.querySelector('[data-rec="all"]').dispatchEvent(new w.Event("click", { bubbles: true }));
    check("records filter resets to all", vis(recs()).length === 8,
      d.getElementById("recCount").textContent);
  }

  /* 10. empty tabs -> empty-state messages, no crash */
  {
    const w = makeDom(serve({
      resolutions: "ref,date,title,summary,status,link\n",
      records: "type,date,title,note,link\n"
    }));
    await wait();
    const d = w.document;
    check("empty resolutions tab keeps the static list",
      d.querySelectorAll("#resList .res").length === 8, "unchanged");

    d.querySelector('[data-rec="circular"]').dispatchEvent(new w.Event("click", { bubbles: true }));
    d.querySelector('[data-rec="mom"]').dispatchEvent(new w.Event("click", { bubbles: true }));
    check("record empty-state hidden when matches exist",
      d.getElementById("recEmpty").hidden, "hidden");
  }

  /* 11. injection through the new tabs is escaped */
  {
    const w = makeDom(serve({
      records: 'type,date,title,note,link\nmom,2025-01-01,"<img src=x onerror=alert(1)>","ok","javascript:alert(1)"\n'
    }));
    await wait();
    const row = w.document.querySelector("#recList .rec");
    check("record title injection escaped",
      !/<img/i.test(row.innerHTML) && /&lt;img/.test(row.innerHTML),
      row.querySelector(".rec-main b").textContent.slice(0, 40));
    check("javascript: link rejected", row.getAttribute("href") === "#contact",
      row.getAttribute("href"));
  }

  /* 12. the settings tab actually reaches the page */
  {
    const w = makeDom(serve({
      settings: "key,value\n" +
        "society_short_name,Test Society\n" +
        "hero_title,A test tagline.\n" +
        "manager_phone,90000 11111\n" +
        "footer_note,Test footer\n"
    }));
    await wait();
    const d = w.document;
    check("settings changes the hero name",
      d.querySelector('[data-ss="society_short_name"]').textContent === "Test Society",
      d.querySelector('[data-ss="society_short_name"]').textContent);
    check("settings changes the tagline",
      d.querySelector('[data-ss="hero_title"]').textContent === "A test tagline.",
      d.querySelector('[data-ss="hero_title"]').textContent);
    const ph = d.querySelector('[data-ss="manager_phone"]');
    check("settings rewrites a phone number and its tel: link",
      ph.textContent === "90000 11111" && ph.getAttribute("href") === "tel:+919000011111",
      ph.getAttribute("href"));
    check("settings changes the footer note",
      d.querySelector('[data-ss="footer_note"]').textContent === "Test footer",
      d.querySelector('[data-ss="footer_note"]').textContent);
  }

  /* 13. SHEET_ID pasted as a full browser address still works */
  {
    const seen = [];
    const w = makeDom(url => { seen.push(String(url)); return serve()(url); }, win => {
      win.SS_CONFIG.SHEET_ID =
        "https://docs.google.com/spreadsheets/d/1q5g835WiZntkqVduc4kMhLitrrsXT3ddp4ttI3AaiTs/edit?usp=sharing";
    });
    await wait();
    check("full sheet URL is reduced to the bare ID",
      seen.length > 0 && seen.every(u =>
        u.indexOf("/spreadsheets/d/1q5g835WiZntkqVduc4kMhLitrrsXT3ddp4ttI3AaiTs/gviz/") !== -1),
      seen[0] ? seen[0].slice(0, 78) : "no fetch happened");
    check("full sheet URL still renders content",
      w.document.querySelectorAll("#acclist details.acc").length === 12,
      w.document.querySelectorAll("#acclist details.acc").length + " accordions");
  }

  /* 14. a sheet ID with surrounding whitespace is tolerated */
  {
    const seen = [];
    const w = makeDom(url => { seen.push(String(url)); return serve()(url); }, win => {
      win.SS_CONFIG.SHEET_ID = "  1q5g835WiZntkqVduc4kMhLitrrsXT3ddp4ttI3AaiTs  ";
    });
    await wait();
    check("whitespace around the ID is trimmed",
      seen.length > 0 && seen.every(u => u.indexOf(" ") === -1 && u.indexOf("%20") === -1),
      seen[0] ? seen[0].slice(0, 78) : "no fetch happened");
  }

  /* 15. a mis-pasted resolutions tab must not blank the section */
  {
    /* Reproduces a real incident: a whole column of values was pasted into
       each header cell, so every column was renamed and no row matched. */
    const bad =
      '"ref GBM/2025/01 MC/2025/04","date 2025-04-26 2025-03-12",' +
      '"title Guidelines adopted Penalty schedule","summary First one. Second one.",' +
      '"status Passed Passed","link "\r\n' +
      '"AGBM/2026/SEP","9/27/2026","Water Fund Utilization","The fund pays for tankers.","",""\r\n';
    const w = makeDom(serve({ resolutions: bad }));
    await wait();
    const arts = w.document.querySelectorAll("#resList article.res");
    check("corrupted resolutions tab keeps the built-in list",
      arts.length === 8, arts.length + " cards");
    check("corrupted resolutions tab renders no empty card",
      [].every.call(arts, a => a.querySelector("b").textContent.trim() !== ""),
      "an empty card was rendered");
  }

  /* 16. a healthy resolutions tab still replaces the built-in list */
  {
    const w = makeDom(serve());
    await wait();
    const arts = w.document.querySelectorAll("#resList article.res");
    const titles = [].map.call(arts, a => a.querySelector("b").textContent.trim());
    check("valid resolutions tab still renders every row",
      arts.length === 8 && titles.every(t => t !== ""),
      arts.length + " cards");
    check("valid resolutions tab keeps sheet content",
      titles.indexOf("Society Guidelines v1.0 adopted") !== -1,
      titles.slice(0, 2).join(" | "));
  }

  /* 17. with no sheet posters there is nothing to show */
  {
    /* gviz answers an unknown sheet name with the FIRST sheet and status 200,
       so the renderer receives the help tab rather than a 404. */
    const helpTab =
      '"HOW TO USE THIS SHEET",""\r\n' +
      '"This workbook controls the Shweta Shubham website.",""\r\n' +
      '"Edit a cell, wait a few minutes, refresh the website - the change is live.",""\r\n';
    const w = makeDom(serve({ posters: helpTab }));
    await wait();
    const figs = w.document.querySelectorAll("#posGrid figure");
    const builtIn = (html.split('id="posGrid"')[1].split("</section>")[0].match(/<figure/g) || []).length;
    check("the page carries no posters of its own",
      builtIn === 0 && figs.length === 0, builtIn + " built in, " + figs.length + " rendered");
    check("a wrong sheet for posters leaves the section and its menu entry hidden",
      w.document.getElementById("posters").hasAttribute("hidden") &&
      w.document.getElementById("posLink").hasAttribute("hidden"),
      "section hidden=" + w.document.getElementById("posters").hasAttribute("hidden"));
  }

  /* 18. sheet file names resolve into their own section folder */
  {
    const csv = "title,file,caption\r\n" +
      "Water saving,https://example.com/a/water.jpg,Save water\r\n" +
      "Fire safety,fire.jpg,Know your exits\r\n" +
      "Archive,old/legacy.jpg,Filed somewhere else\r\n" +
      "Copied path,images/posters/copied.jpg,Pasted straight out of the repo\r\n" +
      "From Drive,https://drive.google.com/file/d/CCCCCCCCCCCC/view?usp=sharing,Shared folder\r\n" +
      "From OneDrive,https://1drv.ms/i/s!AbCdEfGhIjKl?e=1234,Shared file\r\n";
    const w = makeDom(serve({ posters: csv }));
    await wait();
    const src = [].map.call(w.document.querySelectorAll("#posGrid img"),
      i => i.getAttribute("src"));
    check("a full URL poster is not prefixed with images/",
      src[0] === "https://example.com/a/water.jpg", src[0]);
    check("a bare poster name is served from images/posters/",
      src[1] === "images/posters/fire.jpg", src[1]);
    check("a poster name with a folder stays relative to images/",
      src[2] === "images/old/legacy.jpg", src[2]);
    check("a poster path copied from the repo is not doubled up",
      src[3] === "images/posters/copied.jpg", src[3]);
    check("a Drive share link is turned into a poster",
      src[4] === "https://lh3.googleusercontent.com/d/CCCCCCCCCCCC=w1600", src[4]);
    check("a poster keeps the other Drive hosts to fall back on",
      ([].slice.call(w.document.querySelectorAll("#posGrid img"))[4]
        .getAttribute("data-alt") || "").split("|").length === 2,
      [].slice.call(w.document.querySelectorAll("#posGrid img"))[4].getAttribute("data-alt"));
    check("a OneDrive share link is turned into a poster image",
      src[5] === "https://api.onedrive.com/v1.0/shares/u!aHR0cHM6Ly8xZHJ2Lm1zL2kvcyFBYkNkRWZHaElqS2w_ZT0xMjM0/root/content",
      src[5]);
    check("the posters ask Google for no referrer",
      [].every.call(w.document.querySelectorAll("#posGrid img"),
        i => i.getAttribute("referrerpolicy") === "no-referrer"), "all set");

    const g = makeDom(serve({
      gallery: "title,file,caption,colour1,colour2\r\nClub House,clubhouse.jpeg,The hall,#14564a,#0b3a32\r\n" +
        "Gym,gym.jpeg,The gym,#3d3a52,#1b1a2c\r\n" +
        "Pool,pool.jpg,The pool,#111,#222\r\n" +
        "Holi,https://drive.google.com/file/d/DDDDDDDDDDDD/view?usp=sharing,Colours,,\r\n" +
        "OneDrive Hall,https://1drv.ms/i/s!MnOpQrStUvWx?e=5678,Remote photo,,\r\n"
    }));
    await wait();
    const gi = [].slice.call(g.document.querySelectorAll("#gal img"));
    check("the legacy clubhouse file name resolves to the replacement photo",
      gi[0].getAttribute("src") === "images/gallery/clubhouse-hall.jpeg",
      gi[0].getAttribute("src"));
    check("the legacy gym file name resolves to the replacement photo",
      gi[1].getAttribute("src") === "images/gallery/gym-fitness-centre.jpeg",
      gi[1].getAttribute("src"));
    check("gallery titles remain available but are not overlaid on the photos",
      gi.every(i => {
        const caption = i.parentNode.querySelector("figcaption");
        return !!caption && g.getComputedStyle(caption).display === "none";
      }), gi.length + " captions hidden");
    check("the obsolete placeholder artwork notice is removed",
      !/Placeholder artwork is shown/.test(g.document.body.textContent),
      "notice absent");
    check("a bare gallery name is served from images/gallery/",
      gi[2].getAttribute("src") === "images/gallery/pool.jpg",
      gi[2].getAttribute("src"));
    check("a Drive share link is turned into a gallery photo",
      gi[3].getAttribute("src") === "https://lh3.googleusercontent.com/d/DDDDDDDDDDDD=w1600",
      gi[3].getAttribute("src"));
    check("a gallery photo keeps the other Drive hosts to fall back on",
      (gi[3].getAttribute("data-alt") || "").split("|").length === 2,
      gi[3].getAttribute("data-alt"));
    check("a OneDrive share link is turned into a gallery image",
      gi[4].getAttribute("src") === "https://api.onedrive.com/v1.0/shares/u!aHR0cHM6Ly8xZHJ2Lm1zL2kvcyFNbk9wUXJTdFV2V3g_ZT01Njc4/root/content",
      gi[4].getAttribute("src"));
    check("the gallery asks Google for no referrer",
      gi.every(i => i.getAttribute("referrerpolicy") === "no-referrer"), "all set");
    check("a gallery photo still carries its placeholder colours",
      gi[2].getAttribute("data-c1") === "#111" && gi[2].getAttribute("data-c2") === "#222",
      gi[2].getAttribute("data-c1") + " " + gi[2].getAttribute("data-c2"));
  }

  /* 19. the carousel dots track whatever the sheet renders */
  {
    const csv = "title,file,caption\r\n" +
      "One,a.jpg,First\r\n" +
      "Two,b.jpg,Second\r\n" +
      "Three,c.jpg,Third\r\n";
    const w = makeDom(serve({ posters: csv }));
    await wait();
    const figs = w.document.querySelectorAll("#posGrid figure");
    const dots = w.document.getElementById("posDots");
    const nav = w.document.getElementById("posNav");
    check("the sheet is the only source of posters",
      figs.length === 3 &&
      !/poster-portal-launch/.test(w.document.getElementById("posGrid").innerHTML),
      figs.length + " figures, nothing built in left over");
    check("carousel builds one dot per sheet poster",
      figs.length === 3 && dots.children.length === 3,
      figs.length + " figures, " + dots.children.length + " dots");
    check("sheet posters bring the section and its menu entry back",
      !w.document.getElementById("posters").hasAttribute("hidden") &&
      !w.document.getElementById("posLink").hasAttribute("hidden"),
      "section hidden=" + w.document.getElementById("posters").hasAttribute("hidden"));
    check("carousel controls are shown for more than one poster",
      !nav.hasAttribute("hidden"), "hidden=" + nav.hasAttribute("hidden"));
  }

  /* 20. a lone poster needs no carousel controls */
  {
    const csv = "title,file,caption\r\nOnly,a.jpg,Solo\r\n";
    const w = makeDom(serve({ posters: csv }));
    await wait();
    const nav = w.document.getElementById("posNav");
    const dots = w.document.getElementById("posDots");
    check("a single poster hides the carousel controls",
      nav.hasAttribute("hidden") && dots.children.length === 1,
      "hidden=" + nav.hasAttribute("hidden") + " dots=" + dots.children.length);
  }

  /* 20b. sharing a poster from a phone */
  {
    const csv = "title,file,caption\r\n" +
      "Balcony safety,https://example.com/b.jpg,Keep it clear\r\n" +
      "Fire drill,fire.jpg,Know your exits\r\n";

    /* A browser that cannot share must not be offered a button that does
       nothing, and opening a poster must still work. */
    let w = makeDom(serve({ posters: csv }));
    await wait();
    let d = w.document;
    d.querySelectorAll("#posGrid figure")[0].dispatchEvent(
      new w.MouseEvent("click", { bubbles: true }));
    check("a poster still opens where there is nothing to share with",
      d.getElementById("lb").classList.contains("open"), "viewer open");
    check("no share button where the browser cannot share",
      d.getElementById("lbShare").hidden, "hidden");

    /* Given a phone that can share, the button appears and hands over the
       picture itself rather than a link to it. */
    const sent = [];
    const withPictures = u => /[?&]sheet=/.test(String(u))
      ? serve({ posters: csv })(u)
      : Promise.resolve({ ok: true, status: 200,
          blob: () => Promise.resolve(new w.Blob(["x"], { type: "image/jpeg" })) });
    w = makeDom(withPictures, win => {
      win.navigator.share = payload => { sent.push(payload); return Promise.resolve(); };
      win.navigator.canShare = () => true;
    });
    await wait();
    d = w.document;
    d.querySelectorAll("#posGrid figure")[0].dispatchEvent(
      new w.MouseEvent("click", { bubbles: true }));
    check("a phone that can share is offered the button",
      !d.getElementById("lbShare").hidden, "shown");
    await wait();
    d.getElementById("lbShare").dispatchEvent(new w.MouseEvent("click", { bubbles: true }));
    await wait();
    const shared = sent[0] || {};
    const sentFile = (shared.files || [])[0];
    check("sharing a poster hands over the picture, not a link",
      sent.length === 1 && !!sentFile && !shared.url,
      JSON.stringify(Object.keys(shared)));
    check("the shared picture is named after the poster",
      !!sentFile && sentFile.name === "balcony-safety.jpg",
      sentFile ? sentFile.name : "no file sent");
    check("the shared picture carries the poster title",
      /Balcony safety/.test(shared.text || ""), shared.text || "nothing sent");
  }

  /* 21. the map embed only ever accepts a Google address */
  {
    const set = v => "key,value\r\nmap_embed," + v + "\r\n";
    const src = w => w.document.getElementById("mapFrame").getAttribute("src");
    const hidden = w => w.document.getElementById("mapWrap").hasAttribute("hidden");
    const builtIn = makeDom(serve({ settings: "key,value\r\nsociety_name,X\r\n" }));
    await wait();
    const original = src(builtIn);
    check("a settings tab with no map_embed leaves the built-in map",
      !hidden(builtIn) && /^https:\/\/maps\.google\.com\/maps\?/.test(original), original);

    const good = "https://maps.google.com/maps?q=Somewhere&output=embed";
    let w = makeDom(serve({ settings: set(good) }));
    await wait();
    check("a google embed url from the sheet is used", src(w) === good, src(w));

    w = makeDom(serve({ settings: set('"<iframe src=""' + good + '"" loading=""lazy""></iframe>"') }));
    await wait();
    check("a whole iframe pasted from google maps is accepted",
      src(w) === good, src(w));

    w = makeDom(serve({ settings: set("https://evil.example.com/maps?output=embed") }));
    await wait();
    check("a non-google embed url is refused",
      src(w) === original, src(w));

    w = makeDom(serve({ settings: set('"<iframe src=""javascript:alert(1)""></iframe>"') }));
    await wait();
    check("a javascript: src is refused", src(w) === original, src(w));

    w = makeDom(serve({ settings: set("off") }));
    await wait();
    check("map_embed=off hides the map", hidden(w), "hidden=" + hidden(w));
  }

  /* 22. helplines — grouping, dialling and bad input */
  {
    const head = "group,icon,name,number,note\r\n";
    const cards = w => w.document.querySelectorAll("#helpGrid a.hl");
    const hrefs = w => Array.from(cards(w)).map(a => a.getAttribute("href"));

    let w = makeDom(serve({
      helplines: head +
        "Emergency,X,Fire,101,Call the gate too\r\n" +
        "Society,Y,Manager,97042 85706,Weekdays\r\n"
    }));
    await wait();
    check("helplines render from the sheet", cards(w).length === 2, cards(w).length + " cards");
    check("a short code is dialled as-is",
      hrefs(w)[0] === "tel:101", hrefs(w)[0]);
    check("a 10-digit mobile gets +91",
      hrefs(w)[1] === "tel:+919704285706", hrefs(w)[1]);

    /* 1800 numbers are 11 digits — prepending +91 would misdial them. */
    w = makeDom(serve({
      helplines: head +
        "Utility,X,BGL,1800 599 6991,Piped gas\r\n" +
        "Utility,X,Office,040 23234701,Landline\r\n" +
        "Society,X,Manager,+91 97042 85706,Already has the code\r\n"
    }));
    await wait();
    check("a toll-free number is dialled as-is",
      hrefs(w)[0] === "tel:18005996991", hrefs(w)[0]);
    check("a landline is dialled as-is",
      hrefs(w)[1] === "tel:04023234701", hrefs(w)[1]);
    check("a number that already has +91 is left alone",
      hrefs(w)[2] === "tel:+919704285706", hrefs(w)[2]);

    w = makeDom(serve({
      helplines: head +
        "Emergency,X,Fire,101,Call the gate too\r\n" +
        "Society,Y,Manager,97042 85706,Weekdays\r\n"
    }));
    await wait();
    check("the emergency group is styled as urgent",
      cards(w)[0].classList.contains("sos") && !cards(w)[1].classList.contains("sos"),
      cards(w)[0].className + " | " + cards(w)[1].className);
    check("the group sets the pill colour",
      !!cards(w)[0].querySelector(".pill-red") && !!cards(w)[1].querySelector(".pill-gold"),
      cards(w)[0].innerHTML.slice(0, 80));

    /* an admin inventing a group must not produce an unstyled card */
    w = makeDom(serve({ helplines: head + "Plumbing,Z,Plumber,98765 43210,On call\r\n" }));
    await wait();
    check("an unknown group falls back to society",
      !!cards(w)[0].querySelector(".pill-gold") && !cards(w)[0].classList.contains("sos"),
      cards(w)[0].className);

    /* Counted rather than pinned, so adding a helpline to the page does
       not break these checks. */
    const builtInHelp = (html.split('id="helpGrid"')[1].split("</section>")[0]
      .match(/class="card hl/g) || []).length;

    /* half-filled rows are the most likely admin mistake */
    w = makeDom(serve({ helplines: head + "Society,Z,,,\r\nSociety,Z,Lift AMC,,\r\n" }));
    await wait();
    check("rows with no number are dropped, keeping the built-in list",
      builtInHelp > 0 && cards(w).length === builtInHelp,
      cards(w).length + " of " + builtInHelp + " cards");

    /* Google returns an empty cell for text in a numeric column, which would
       silently delete a helpline. The built-in list must survive that. */
    w = makeDom(serve({
      helplines: head +
        "Emergency,X,Fire,101,Short code survived\r\n" +
        "Society,Y,Maintenance Manager,,Number was lost by the sheet\r\n"
    }));
    await wait();
    check("one unreadable number keeps the whole built-in list",
      cards(w).length === builtInHelp, cards(w).length + " of " + builtInHelp + " cards");

    w = makeDom(serve({ helplines: head }));
    await wait();
    check("an empty helplines tab keeps the built-in numbers",
      cards(w).length === builtInHelp, cards(w).length + " of " + builtInHelp + " cards");

    /* the note is the only free-text field, so it must still be escaped */
    w = makeDom(serve({
      helplines: head + 'Society,Z,Plumber,98765 43210,"<img src=x onerror=alert(1)>"\r\n'
    }));
    await wait();
    check("html in a helpline note is escaped",
      !w.document.querySelector("#helpGrid img"),
      w.document.querySelector("#helpGrid small").innerHTML.slice(0, 60));
  }

  /* 23. festivals — the optional date column */
  {
    const head = "name,date\r\n";
    const rows = w => w.document.querySelectorAll("#festRows tr");
    const cell = (w, i, n) => rows(w)[i].querySelectorAll("td")[n].textContent;

    let w = makeDom(serve({ festivals: head + "Ugadi,7 Apr 2027\r\nHoli,23 Mar 2027\r\n" }));
    await wait();
    check("festival dates render from the sheet",
      rows(w).length === 2 && cell(w, 0, 1) === "7 Apr 2027",
      rows(w)[0].innerHTML);

    /* most of the list is lunar, but a few society events have no fixed day */
    w = makeDom(serve({ festivals: head + "Ugadi,7 Apr 2027\r\nYearly Recognitions,\r\n" }));
    await wait();
    check("a festival with no date is still listed",
      rows(w).length === 2 && cell(w, 1, 0) === "Yearly Recognitions" &&
      cell(w, 1, 1) === "",
      rows(w)[1].innerHTML);

    /* a date is free text, so it is a script injection point like any other */
    w = makeDom(serve({ festivals: head + 'Holi,"<img src=x onerror=alert(1)>"\r\n' }));
    await wait();
    check("html in a festival date is escaped",
      !w.document.querySelector("#festRows img"),
      rows(w)[0].innerHTML.slice(0, 80));

    w = makeDom(serve({ festivals: head + ",7 Apr 2027\r\n" }));
    await wait();
    check("a nameless row never becomes a blank line",
      rows(w).length === 14, rows(w).length + " rows");

    w = makeDom(serve({ festivals: head }));
    await wait();
    check("an empty festivals tab keeps the built-in list",
      rows(w).length === 14, rows(w).length + " rows");
  }

  /* 24. records — the default category and links that leave the page */
  {
    const head = "type,date,title,note,link\r\n";
    const recs = w => Array.prototype.slice.call(w.document.querySelectorAll("#recList .rec"));
    const vis = w => recs(w).filter(e => !e.hidden);

    let w = makeDom(serve());
    await wait();
    check("records open on Minutes of Meeting",
      vis(w).length > 0 && vis(w).every(e => e.getAttribute("data-type") === "mom"),
      w.document.getElementById("recCount").textContent);
    check("the Minutes chip is the selected one",
      w.document.querySelector('[data-rec="mom"]').getAttribute("aria-selected") === "true" &&
      w.document.querySelector('[data-rec="all"]').getAttribute("aria-selected") === "false",
      "aria in sync");

    w = makeDom(serve({
      records: head + "mom,2025-04-26,April GBM,Minutes,https://example.org/mom.pdf\r\n"
    }));
    await wait();
    check("a document link opens in its own tab",
      recs(w)[0].getAttribute("target") === "_blank" &&
      recs(w)[0].getAttribute("rel") === "noopener",
      recs(w)[0].getAttribute("href"));

    /* the placeholder is an anchor on this same page — a new tab would be wrong */
    w = makeDom(serve({ records: head + "mom,2025-04-26,April GBM,Minutes,\r\n" }));
    await wait();
    check("a placeholder link stays in the page",
      recs(w)[0].getAttribute("href") === "#contact" && !recs(w)[0].getAttribute("target"),
      recs(w)[0].getAttribute("href"));

    /* opening on a category that holds nothing would look like a broken page */
    w = makeDom(serve({
      records: head + "notice,2025-04-02,Dues reminder,Pay by the 15th,\r\n" +
        "circular,2025-03-20,Move-in timings,9 to 6,\r\n"
    }));
    await wait();
    check("no minutes on file falls back to showing everything",
      vis(w).length === 2 &&
      w.document.querySelector('[data-rec="all"]').getAttribute("aria-selected") === "true",
      w.document.getElementById("recCount").textContent);

    /* but a category the resident picked must be left alone, even when empty */
    w = makeDom(serve({
      records: head + "notice,2025-04-02,Dues reminder,Pay by the 15th,\r\n"
    }));
    await wait();
    w.document.querySelector('[data-rec="circular"]')
      .dispatchEvent(new w.Event("click", { bubbles: true }));
    check("a chosen category is never overridden",
      vis(w).length === 0 && !w.document.getElementById("recEmpty").hidden,
      w.document.getElementById("recCount").textContent);
  }

  /* 25. the society email  the sheet holds an address, not a link */
  {
    const head = "key,value\r\n";
    const mail = w => w.document.querySelector('[data-ss="society_email"]');

    let w = makeDom(serve());
    await wait();
    check("the built-in email is a working mailto link",
      mail(w).getAttribute("href") === "mailto:shwetashubhamsociety.macs@gmail.com",
      mail(w).getAttribute("href"));

    w = makeDom(serve({ settings: head + "society_email,office@example.org\r\n" }));
    await wait();
    check("a bare address from the sheet becomes a mailto link",
      mail(w).getAttribute("href") === "mailto:office@example.org" &&
      mail(w).textContent === "office@example.org",
      mail(w).getAttribute("href"));

    /* an admin who does type the scheme should not end up with mailto:mailto: */
    w = makeDom(serve({ settings: head + "society_email,mailto:office@example.org\r\n" }));
    await wait();
    check("an address typed with mailto: is left alone",
      mail(w).getAttribute("href") === "mailto:office@example.org",
      mail(w).getAttribute("href"));

    /* anything that is not an address must not be turned into a link */
    w = makeDom(serve({ settings: head + "society_email,ask at the office\r\n" }));
    await wait();
    check("a note instead of an address does not become a link",
      mail(w).getAttribute("href") === "mailto:shwetashubhamsociety.macs@gmail.com" &&
      mail(w).textContent === "ask at the office",
      mail(w).getAttribute("href"));
  }

  /* 26. "New" badges  what has appeared since the resident's last visit */
  {
    const KEY = "ss-seen-v1";
    /* the badge pass waits for the renders to stop, so give it longer */
    const settle = () => new Promise(r => setTimeout(r, 1700));
    const badged = (w, sel) => w.document.querySelectorAll(sel + ".is-new").length;
    const count = (w, sel) => {
      const t = w.document.querySelector(sel + " .newcount");
      return t ? t.textContent : "";
    };
    const forget = keys => makeDom(serve(), win =>
      win.localStorage.setItem(KEY, JSON.stringify(keys)));

    let w = makeDom(serve());
    await settle();
    const seen = JSON.parse(w.localStorage.getItem(KEY) || "[]");
    check("a first visit badges nothing and just remembers the page",
      seen.length > 0 && w.document.querySelectorAll(".is-new").length === 0,
      seen.length + " entries remembered");

    /* a returning resident, with one record and one resolution added since */
    const rec = seen.find(k => k.indexOf("r|") === 0);
    const res = seen.find(k => k.indexOf("s|") === 0);
    w = forget(seen.filter(k => k !== rec && k !== res));
    await settle();
    check("an entry added since the last visit is badged",
      badged(w, "#recList .rec") === 1 && badged(w, "#resList .res") === 1,
      badged(w, "#recList .rec") + " record, " + badged(w, "#resList .res") + " resolution");
    check("the menu says how many are new",
      count(w, '#nav a[href="#records"]') === "1" &&
      count(w, '#nav a[href="#resolutions"]') === "1",
      count(w, '#nav a[href="#records"]') + " / " + count(w, '#nav a[href="#resolutions"]'));
    /* both of those are on screen already, so a chip count would just repeat
       the badge sitting next to the title */
    check("a new row already on screen is not counted on a chip",
      count(w, '#recFilter [data-rec="all"]') === "" &&
      count(w, '#resFilter [data-res="all"]') === "",
      "no chip counts");

    /* the list opens on Minutes, so a new notice is behind a filter the
       resident has no reason to press unless it says so */
    const titles = Array.prototype.map.call(
      w.document.querySelectorAll('#recList .rec[data-type="notice"]'),
      e => e.querySelector(".rec-main b").textContent.trim());
    const notice = seen.find(k => titles.some(t => k === "r|" + k.split("|")[1] + "|" + t));
    w = forget(seen.filter(k => k !== notice));
    await settle();
    check("a new notice is announced on the chip that hides it",
      count(w, '#recFilter [data-rec="notice"]') === "1" &&
      count(w, '#recFilter [data-rec="all"]') === "1" &&
      count(w, '#recFilter [data-rec="mom"]') === "",
      "notice " + count(w, '#recFilter [data-rec="notice"]') +
      ", all " + count(w, '#recFilter [data-rec="all"]'));

    /* and pressing that chip reveals it, so the count has done its job */
    w.document.querySelector('[data-rec="notice"]')
      .dispatchEvent(new w.Event("click", { bubbles: true }));
    check("the count clears once that filter is showing",
      count(w, '#recFilter [data-rec="notice"]') === "" &&
      count(w, '#nav a[href="#records"]') === "1",
      "chip cleared, menu still says 1");

    /* nothing new means no leftover counts cluttering the menu */
    w = forget(seen);
    await settle();
    check("a resident who is up to date sees no badges",
      w.document.querySelectorAll(".is-new, .newcount").length === 0,
      w.document.querySelectorAll(".is-new, .newcount").length + " left over");

    /* the badge is drawn by CSS, so it must stay out of the indexed text */
    check("the badge is not part of the list text",
      w.document.getElementById("recList").textContent.indexOf("New") === -1,
      "clean");
  }

  /* 27. the events carousel */
  {
    const csv = "name,date,details,photo\r\n" +
      "Holi,2026-03-14,Colours in the garden,https://drive.google.com/file/d/AAAAAAAAAAAA/view?usp=sharing\r\n" +
      "Ganesh Chaturthi,2026-09-14,Three days of bhajans,https://drive.google.com/open?id=BBBBBBBBBBBB\r\n" +
      "Diwali,2026-11-08,No picture yet,\r\n" +
      ",2026-01-01,Nobody to attach this to,https://drive.google.com/file/d/CCCCCCCCCCCC/view\r\n" +
      "Sports day,2026-02-02,Held in the amphitheatre,sports.jpg\r\n";
    const w = makeDom(serve({ events: csv }));
    await wait();
    const d = w.document;
    const figs = [...d.querySelectorAll("#evTrack figure")];
    const src = figs.map(f => f.querySelector("img").getAttribute("src"));
    const names = figs.map(f => f.querySelector(".ev-name").textContent);

    check("an event needs both a name and a photograph",
      figs.length === 3, figs.length + " of 5 rows shown");
    check("the newest event is shown first",
      names.join(" | ") === "Ganesh Chaturthi | Holi | Sports day",
      names.join(" | "));
    check("a Drive share link is turned into a picture",
      src[0] === "https://lh3.googleusercontent.com/d/BBBBBBBBBBBB=w1600", src[0]);
    check("the remaining Drive hosts are kept to fall back on",
      (figs[0].querySelector("img").getAttribute("data-alt") || "").split("|").length === 2,
      figs[0].querySelector("img").getAttribute("data-alt"));
    check("a plain file name is served from images/events/",
      src[2] === "images/events/sports.jpg", src[2]);
    check("the photographs ask Google for no referrer",
      figs.every(function (f) {
        return f.querySelector("img").getAttribute("referrerpolicy") === "no-referrer";
      }), "all " + figs.length + " set");
    check("the section is revealed once there are events",
      d.getElementById("events").hasAttribute("hidden") === false, "shown");
    check("events reveal both the mobile menu shortcut and footer link",
      !d.getElementById("evNavLink").hidden && !d.getElementById("evLink").hidden,
      "both links shown");
    check("a photograph is not mistaken for a film",
      figs.every(f => !f.getAttribute("data-video")), "no players on photo slides");

    /* a film in the events tab */
    const vcsv = "name,date,details,photo,video\r\n" +
      "Road sanctioned,2026-05-01,The MLA at Gate 5,,https://drive.google.com/file/d/DDDDDDDDDDDD/view?usp=sharing\r\n" +
      "Sports day,2026-02-02,Clip from the ground,sports.jpg,sports.mp4\r\n" +
      "Republic Day,2026-01-26,Flag hoisting,,https://youtu.be/EEEEEEEEEEE\r\n";
    const v = makeDom(serve({ events: vcsv }));
    await wait();
    const vf = [...v.document.querySelectorAll("#evTrack figure")];

    check("an event with only a film is still shown",
      vf.length === 3, vf.length + " of 3 rows shown");
    check("a Drive film is played through the Drive viewer",
      vf[0].getAttribute("data-video") ===
      "https://drive.google.com/file/d/DDDDDDDDDDDD/preview",
      vf[0].getAttribute("data-video"));
    check("a film with no still of its own borrows a frame from Drive",
      vf[0].querySelector("img").getAttribute("src") ===
      "https://lh3.googleusercontent.com/d/DDDDDDDDDDDD=w1600",
      vf[0].querySelector("img").getAttribute("src"));
    check("a film slide carries a play button",
      vf[0].querySelector(".shot .ev-play") !== null, "badge present");
    check("a film we host ourselves plays in the browser's own player",
      vf[1].getAttribute("data-vkind") === "file" &&
      vf[1].getAttribute("data-video") === "images/events/sports.mp4",
      vf[1].getAttribute("data-vkind") + " " + vf[1].getAttribute("data-video"));
    check("a row with both keeps its own photograph as the still",
      vf[1].querySelector("img").getAttribute("src") === "images/events/sports.jpg",
      vf[1].querySelector("img").getAttribute("src"));
    check("a YouTube link is turned into one that may be framed",
      vf[2].getAttribute("data-video") === "https://www.youtube-nocookie.com/embed/EEEEEEEEEEE",
      vf[2].getAttribute("data-video"));
    check("a film is announced as a film to a screen reader",
      vf[0].querySelector("img").getAttribute("alt") === "Road sanctioned (video)",
      vf[0].querySelector("img").getAttribute("alt"));

    /* an empty tab must leave no trace of the section */
    const e = makeDom(serve({ events: "name,date,details,photo\r\n" }));
    await wait();
    check("an empty events tab leaves the section hidden",
      e.document.getElementById("events").hasAttribute("hidden") &&
      e.document.getElementById("evLink").hasAttribute("hidden") &&
      e.document.getElementById("evNavLink").hasAttribute("hidden"),
      "hidden");
  }

  /* 28. infrastructure & facilities created by SSMACS */
  {
    const csv = "title,category,year,details\r\n" +
      "Amphitheater,Community spaces,2024,An open-air stage\r\n" +
      "Yoga room,,2025,A quiet indoor room\r\n" +
      "Gate 5 opened,Access & parking,,\r\n" +
      ",Safety & security,2026,A row with no title\r\n";
    const w = makeDom(serve({ improvements: csv }));
    await wait();
    const cards = [...w.document.querySelectorAll("#builtGrid .built-card")];

    check("an improvement needs a title to be listed",
      cards.length === 3, cards.length + " of 4 rows shown");
    check("the sheet order is kept, newest last is the committee's choice",
      cards.map(c => c.querySelector("h3").textContent).join(" | ") ===
      "Amphitheater | Yoga room | Gate 5 opened",
      cards.map(c => c.querySelector("h3").textContent).join(" | "));
    check("an improvement with no category shows no chip",
      !cards[1].querySelector(".chip"), "no chip");
    check("an improvement with no details shows no paragraph",
      !cards[2].querySelector("p"), "no paragraph");
    check("an improvement with no details still shows its title",
      cards[2].querySelector("h3").textContent === "Gate 5 opened",
      cards[2].querySelector("h3").textContent);
    check("an ampersand in a category is not double escaped",
      cards[2].querySelector(".chip").textContent === "Access & parking",
      cards[2].querySelector(".chip").textContent);
    check("an improvement shows the year the sheet gives it",
      cards[0].querySelector(".built-year").textContent === "2024",
      cards[0].querySelector(".built-year").textContent);
    check("an improvement with no category still shows its year",
      cards[1].querySelector(".built-year").textContent === "2025",
      cards[1].querySelector(".built-year").textContent);
    check("an improvement with no year shows no year badge",
      !cards[2].querySelector(".built-year"), "no year badge");
    /* an empty tab must leave the built-in cards alone */
    const e = makeDom(serve({ improvements: "title,category,year,details\r\n" }));
    await wait();
    check("an empty improvements tab keeps the cards already on the page",
      e.document.querySelectorAll("#builtGrid .built-card").length === 18,
      e.document.querySelectorAll("#builtGrid .built-card").length + " cards kept");
  }

  /* 29. forms & downloads — files kept elsewhere must not steal the tab */
  {
    const head = "title,note,url\r\n";
    const links = w => Array.prototype.slice.call(w.document.querySelectorAll("#dlList a"));

    /* the guidelines now live in Google Drive, so the link must leave for a new tab */
    let w = makeDom(serve());
    await wait();
    const g = links(w)[0];
    check("the built-in guidelines link points at Google Drive",
      /^https:\/\/drive\.google\.com\/file\/d\//.test(g.getAttribute("href")),
      g.getAttribute("href"));
    check("the built-in guidelines link opens in its own tab",
      g.getAttribute("target") === "_blank" && g.getAttribute("rel") === "noopener" &&
      !g.hasAttribute("download"),
      "target=_blank, no download");
    const p = links(w)[1];
    check("the built-in owner and tenant proforma downloads the PDF",
      p.getAttribute("href") === "forms/owner-tenant-signoff-proforma.pdf" &&
      p.hasAttribute("download"),
      p.getAttribute("href"));
    const v = links(w)[2];
    check("the built-in vehicle registration form downloads the PDF",
      v.getAttribute("href") === "forms/vehicle-registration-form.pdf" &&
      v.hasAttribute("download"),
      v.getAttribute("href"));
    const n = links(w)[3];
    check("the built-in NOC request downloads the PDF",
      n.getAttribute("href") === "forms/noc-request-resale-move-in-move-out.pdf" &&
      n.hasAttribute("download") &&
      /move-in/.test(n.textContent) &&
      /Aadhaar/.test(n.textContent),
      n.getAttribute("href"));
    const pet = links(w)[4];
    check("the built-in pet vaccination form downloads the PDF",
      pet.getAttribute("href") === "forms/pet-vaccination-certificate-submission.pdf" &&
      pet.hasAttribute("download"),
      pet.getAttribute("href"));

    w = makeDom(serve({
      downloads: head + "Guidelines,Version 2,https://drive.google.com/file/d/abc/view\r\n" +
        "Owner & tenant sign-off proforma,Collect from the society office,#contact\r\n" +
        "Vehicle registration form,Required for Gate 2 boom barrier access,#contact\r\n" +
        "NOC request — resale / move-out,Issued by the society office,#contact\r\n" +
        "Pet vaccination certificate submission,To be submitted regularly to the society office,#contact\r\n" +
        "Other form,Ask at the office,\r\n" +
        "Other local form,Fill and return,forms/other.pdf\r\n"
    }));
    await wait();
    const a = links(w);
    check("a Drive link from the sheet opens in its own tab",
      a[0].getAttribute("target") === "_blank" && a[0].getAttribute("rel") === "noopener" &&
      !a[0].hasAttribute("download"),
      a[0].getAttribute("href"));
    check("the live sheet placeholder resolves to the downloadable proforma",
      a[1].getAttribute("href") === "forms/owner-tenant-signoff-proforma.pdf" &&
      a[1].hasAttribute("download") &&
      /Download, print, sign/.test(a[1].textContent),
      a[1].textContent.trim());
    check("the live sheet vehicle placeholder resolves to the downloadable form",
      a[2].getAttribute("href") === "forms/vehicle-registration-form.pdf" &&
      a[2].hasAttribute("download") &&
      /RC copy/.test(a[2].textContent),
      a[2].textContent.trim());
    check("the live sheet NOC placeholder resolves to the downloadable form",
      a[3].getAttribute("href") === "forms/noc-request-resale-move-in-move-out.pdf" &&
      a[3].hasAttribute("download") &&
      /move-in/.test(a[3].textContent) &&
      /Aadhaar/.test(a[3].textContent),
      a[3].textContent.trim());
    check("the live sheet pet placeholder resolves to the downloadable form",
      a[4].getAttribute("href") === "forms/pet-vaccination-certificate-submission.pdf" &&
      a[4].hasAttribute("download") &&
      /current vaccination certificate/.test(a[4].textContent),
      a[4].textContent.trim());
    check("a row with no link still points at the office",
      a[5].getAttribute("href") === "#contact" && !a[5].hasAttribute("target"),
      a[5].getAttribute("href"));
    check("a file sitting beside the page is still downloaded, not opened",
      a[6].hasAttribute("download") && !a[6].hasAttribute("target"),
      a[6].getAttribute("href"));

    /* a pasted link must never be able to run anything */
    w = makeDom(serve({
      downloads: head + 'Bad,note,"javascript:alert(1)"\r\n'
    }));
    await wait();
    check("a javascript: link is not treated as an outside file",
      !links(w)[0].hasAttribute("target"),
      links(w)[0].getAttribute("href"));
  }

  /* 30. gate access — one cell per gate, however many periods it has */
  {
    const head = "gate,timing,access\r\n";
    const rows = w => Array.prototype.slice.call(w.document.querySelectorAll("#gateRows tr"));

    let w = makeDom(serve());
    await wait();
    check("the built-in gate table lists every gate period",
      rows(w).length === 9, rows(w).length + " rows");
    check("a gate with two periods is written once, spanning both",
      rows(w)[0].cells[0].getAttribute("rowspan") === "2" &&
      rows(w)[1].cells.length === 2,
      rows(w)[0].cells[0].textContent);

    w = makeDom(serve({
      gates: head + "Gate 2,6 AM to 11 PM,Owners only\r\n" +
        "Gate 2,11 PM to 6 AM,Entry & exit\r\n" +
        "Gate 4,All day,Closed\r\n"
    }));
    await wait();
    const r = rows(w);
    check("the sheet replaces the built-in gate rows",
      r.length === 3, r.length + " rows");
    check("rows naming the same gate share one cell",
      r[0].cells[0].getAttribute("rowspan") === "2" && r[1].cells.length === 2,
      r[0].cells[0].textContent);
    check("a gate with a single period needs no span",
      !r[2].cells[0].hasAttribute("rowspan") && r[2].cells.length === 3,
      r[2].cells[0].textContent);
    check("a closed gate is flagged, not just worded",
      !!r[2].querySelector(".pill-red") &&
      r[2].cells[2].textContent.trim() === "Closed",
      r[2].cells[2].textContent.trim());
    check("an open gate is not flagged as closed",
      !r[0].querySelector(".pill-red"),
      r[0].cells[2].textContent.trim());
    check("an ampersand in the access column is not double escaped",
      r[1].cells[1].textContent === "Entry & exit",
      r[1].cells[1].textContent);

    /* two gates that happen to be next to each other must stay apart */
    w = makeDom(serve({
      gates: head + "Gate 1,All day,Open\r\nGate 3,All day,Exit only\r\n"
    }));
    await wait();
    check("different gates are never merged",
      rows(w).every(e => e.cells.length === 3 && !e.cells[0].hasAttribute("rowspan")),
      rows(w).length + " separate rows");

    /* an empty tab must leave the built-in table alone */
    w = makeDom(serve({ gates: head }));
    await wait();
    check("an empty gates tab keeps the table already on the page",
      rows(w).length === 9, rows(w).length + " rows kept");

    w = makeDom(serve({
      gates: head + '"<img src=x onerror=alert(1)>",All day,"<b>Closed</b>"\r\n'
    }));
    await wait();
    check("a script pasted into the gate table cannot run",
      w.document.querySelectorAll("#gateRows img").length === 0,
      rows(w)[0].cells[0].textContent.slice(0, 40));
  }

  let fails = 0;
  results.forEach(([n, ok, det]) => {
    if (!ok) fails++;
    console.log((ok ? "  PASS  " : "  FAIL  ") + n + (det ? "   [" + det + "]" : ""));
  });
  console.log("\n" + (results.length - fails) + "/" + results.length + (fails ? "  <-- FAILURES" : "  all good"));
})();
