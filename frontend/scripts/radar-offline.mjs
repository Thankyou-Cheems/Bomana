import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export function radarOffline(source) {
  const read = (file) => readFileSync(resolve(source, file), "utf8");
  const data = (file) => read(file).replaceAll("<", "\\u003c");
  const policy =
    "default-src 'none'; connect-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src data:; worker-src blob:; img-src data: blob:; form-action 'none'; base-uri 'none'";
  const css = (file) => {
    let text = read(file);
    if (file === "fonts/instruments.css") {
      text = text.replace(/url\("\.\/([^"]+\.woff2)"\)/g, (_, name) => {
        const bytes = readFileSync(resolve(source, "fonts", name));
        return "url(data:font/woff2;base64," + bytes.toString("base64") + ")";
      });
      text +=
        "\n/*\n" +
        ["rajdhani", "ibm-plex-mono"]
          .map((font) => read("fonts/" + font + "-OFL.txt"))
          .join("\n") +
        "\n*/";
    }
    return "<style>" + text + "</style>";
  };
  const air = read("air-model.mjs")
    .split("function rotateToward")[0]
    .replace(/^import .*$/m, "")
    .replaceAll("export function", "function");
  const payload = `window.localDenmark=${data("radar-denmark.json")};
window.localEncounter=(()=>{
${air}
return [${data("radar-data.json")},{encounterGeometry,guidanceCommand,guidanceModulation,loftLookup,motorAt,advanceFlight,passWindow,axialFactor,flightAir}];
})();`;
  return read("radar-lab.html")
    .replace(
      "<title>",
      '<meta http-equiv="Content-Security-Policy" content="' +
        policy +
        '" />\n  <title>离线版 · ',
    )
    .replace(/<link rel="stylesheet" href="([^"]+)"\s*\/>/g, (_, file) =>
      css(file),
    )
    .replace(/<script src="(radar-[a-z]+\.js)"><\/script>/g, (_, file) => {
      const script =
        (file === "radar-app.js" ? payload + "\n" : "") + read(file);
      return (
        "<script>" + script.replaceAll("</script", "<\\/script") + "</script>"
      );
    })
    .replace(
      /<a id="getOffline"[^>]*>[^<]*<\/a>/,
      '<strong class="offline-mark">离线版 · 可在断网时使用</strong>',
    );
}
