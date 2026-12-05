const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const {test} = require("node:test");

const source = fs.readFileSync(require.resolve("../src/calendar-data.js"), "utf8");
function loadCalendar(initial = {}) {
  const values = new Map(Object.entries(initial));
  const window = {};
  vm.runInNewContext(source, {
    window,
    localStorage: {getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value)},
    CSS: {supports: (property, name) => property === "color" && name === "blue"}
  });
  return window.DDCalendar;
}
function calendar(name, headerColor, title, eventColor = "") {
  return [
    "BEGIN:VCALENDAR", "X-WR-CALNAME:" + name, "X-WR-CALCOLOR:" + headerColor,
    "BEGIN:VEVENT", "DTSTART:20261130T090000Z", eventColor && "COLOR:" + eventColor,
    "SUMMARY:" + title, "END:VEVENT", "END:VCALENDAR"
  ].filter(Boolean).join("\r\n");
}
test("legacy subscription migrates to a list, including an empty saved list", () => {
  const url = "https://example.com/legacy.ics";
  const model = loadCalendar({"dd.cal":url});
  assert.equal(model.feeds()[0].url, url);
  model.save([]);
  assert.equal(model.feeds().length, 0);
});
test("merges subscriptions and retains both calendar and event colors even when one feed fails", async () => {
  const model = loadCalendar();
  model.save([
    {url:"https://example.com/life.ics"},
    {url:"https://example.com/work.ics", name:"仕事", color:"#44aa66"},
    {url:"https://example.com/unavailable.ics"}
  ]);
  const result = await model.read(async (command, {url}) => {
    assert.equal(command, "http_get");
    if(url.endsWith("life.ics")) return calendar("生活", "#f88", "外出");
    if(url.endsWith("work.ics")) return calendar("未使用", "#0090ff", "打ち合わせ", "blue");
    throw Error("Unavailable");
  });
  assert.equal(result.failed, 1);
  assert.equal(result.events.length, 2);
  assert.equal(result.events[0].calendar, "生活");
  assert.equal(result.events[0].color, "#ff8888");
  assert.equal(result.events[1].calendar, "仕事");
  assert.equal(result.events[1].color, "blue");
  assert.equal(model.parse(calendar("仕事", "#aabbcc", "予定"), {color:"#44aa66"})[0].color, "#44aa66");
});
