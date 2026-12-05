// Unit tests for ../Kcd.js. Run: bun test tests/
import { describe, it, expect } from "bun:test";
import { createRequire } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const Kcd = require("../Kcd.js");

describe("normalizeDevice", () => {
  it("normalizes the lowercase IPC shape", () => {
    expect(
      Kcd.normalizeDevice({
        id: "abc", name: "Pixel", type: "phone",
        state: "PAIRED", connected: true,
      }),
    ).toEqual({
      id: "abc", name: "Pixel", type: "phone", state: "PAIRED",
      connected: true, battery: null, media: null, lastSeen: "",
      signal: null, storageMounted: false,
    });
  });

  it("normalizes the CAPITALIZED kcd --json shape", () => {
    const d = Kcd.normalizeDevice({
      ID: "abc", Name: "Pixel", Type: "phone",
      State: "PAIRED", Connected: true,
    });
    expect(d.id).toBe("abc");
    expect(d.name).toBe("Pixel");
    expect(d.connected).toBe(true);
  });

  it("returns null without an id", () => {
    expect(Kcd.normalizeDevice(null)).toBeNull();
    expect(Kcd.normalizeDevice({})).toBeNull();
    expect(Kcd.normalizeDevice({ id: "" })).toBeNull();
  });

  it("falls back to id for name, phone for type, UNKNOWN for state", () => {
    const d = Kcd.normalizeDevice({ id: "abc" });
    expect(d.name).toBe("abc");
    expect(d.type).toBe("phone");
    expect(d.state).toBe("UNKNOWN");
    expect(d.connected).toBe(false);
  });

  it("isSafeDeviceId admits real ID shapes, rejects shell metacharacters", () => {
    expect(Kcd.isSafeDeviceId("9a5c23ea_7195_4da1_b766_282b7256a02d")).toBe(true);
    expect(Kcd.isSafeDeviceId("abc")).toBe(true);
    expect(Kcd.isSafeDeviceId("phone-1:2.3")).toBe(true);
    expect(Kcd.isSafeDeviceId("x'; rm -rf ~; echo '")).toBe(false);
    expect(Kcd.isSafeDeviceId("a;id")).toBe(false);
    expect(Kcd.isSafeDeviceId("$(id)")).toBe(false);
    expect(Kcd.isSafeDeviceId("`id`")).toBe(false);
    expect(Kcd.isSafeDeviceId("a b")).toBe(false);
    // A "." to ":" character range would quietly admit these.
    expect(Kcd.isSafeDeviceId("a/b")).toBe(false);
    expect(Kcd.isSafeDeviceId("a@b")).toBe(false);
    expect(Kcd.isSafeDeviceId("")).toBe(false);
    expect(Kcd.isSafeDeviceId(null)).toBe(false);
  });

  it("normalizeDevice reads the sftp mount block, absent means not mounted", () => {
    expect(Kcd.normalizeDevice({ id: "a", sftp: { mounted: true, mountPoint: "/mnt/x" } }).storageMounted).toBe(true);
    // The daemon omits the block unless a mount is live.
    expect(Kcd.normalizeDevice({ id: "a" }).storageMounted).toBe(false);
    expect(Kcd.normalizeDevice({ id: "a", sftp: { mounted: false } }).storageMounted).toBe(false);
    expect(Kcd.normalizeDevice({ id: "a", sftp: null }).storageMounted).toBe(false);
    expect(Kcd.normalizeDevice({ id: "a", sftp: "yes" }).storageMounted).toBe(false);
  });

  it("normalizeDevice handles the full device.added summary", () => {
    const d = Kcd.normalizeDevice({
      id: "newphone", name: "Pixel", type: "phone", state: "UNPAIRED",
      last_seen: "2026-10-02T00:00:00Z", connected: false, cert_fp: "",
    });
    expect(d.name).toBe("Pixel");
    expect(d.state).toBe("UNPAIRED");
    expect(d.connected).toBe(false);
    expect(d.lastSeen).toBe("2026-10-02T00:00:00Z");
  });

  it("drops hostile-ID devices at intake", () => {
    expect(Kcd.normalizeDevice({ id: "x'; touch /tmp/pwned; echo '" })).toBeNull();
    expect(Kcd.normalizeDevices([
      { id: "abc", state: "PAIRED", connected: true },
      { id: "x'; touch /tmp/pwned; echo '", state: "PAIRED", connected: true },
    ]).map((d) => d.id)).toEqual(["abc"]);
  });
});

describe("normalizeDevices", () => {
  it("drops entries without ids", () => {
    expect(Kcd.normalizeDevices([{}, { id: "a" }]).map((d) => d.id)).toEqual(["a"]);
  });

  it("rejects non-arrays", () => {
    expect(Kcd.normalizeDevices(null)).toEqual([]);
    expect(Kcd.normalizeDevices({})).toEqual([]);
  });
});

describe("device selection", () => {
  const usable = { id: "u", state: "PAIRED", connected: true };
  const offline = { id: "o", state: "PAIRED", connected: false };
  const stranger = { id: "s", state: "UNPAIRED", connected: true };

  it("isUsableDevice needs paired + connected", () => {
    expect(Kcd.isUsableDevice(usable)).toBe(true);
    expect(Kcd.isUsableDevice(offline)).toBe(false);
    expect(Kcd.isUsableDevice(stranger)).toBe(false);
    expect(Kcd.isUsableDevice(null)).toBe(false);
    expect(Kcd.isUsableDevice({ id: "x", state: "paired", connected: true })).toBe(true);
  });

  it("pickAutoDevice skips strangers and offline phones", () => {
    expect(Kcd.pickAutoDevice([stranger, offline])).toBeNull();
    expect(Kcd.pickAutoDevice([stranger, usable])).toEqual(usable);
    expect(Kcd.pickAutoDevice([])).toBeNull();
  });

  it("pickPairedDevice finds offline-but-paired phones", () => {
    expect(Kcd.pickPairedDevice([stranger, offline])).toEqual(offline);
    expect(Kcd.pickPairedDevice([stranger])).toBeNull();
  });

  it("stickDevice keeps a usable pinned device first", () => {
    const a = { id: "a", state: "PAIRED", connected: true };
    const b = { id: "b", state: "PAIRED", connected: true };
    expect(Kcd.stickDevice([a, b], "b").map((d) => d.id)).toEqual(["b", "a"]);
    expect(Kcd.stickDevice([a, b], "zzz")).toEqual([a, b]);
    expect(Kcd.stickDevice([], "b")).toEqual([]);
  });
});

describe("normalizeBattery", () => {
  it("rounds charge and keeps charging strict", () => {
    expect(Kcd.normalizeBattery({ charge: 69.4, charging: true })).toEqual({ charge: 69, charging: true });
    expect(Kcd.normalizeBattery({ Charge: 43, Charging: 1 })).toEqual({ charge: 43, charging: false });
  });

  it("returns null when absent or invalid", () => {
    expect(Kcd.normalizeBattery(null)).toBeNull();
    expect(Kcd.normalizeBattery({})).toBeNull();
    expect(Kcd.normalizeBattery({ charge: -1 })).toBeNull();
  });
});

describe("media helpers", () => {
  const track = (over = {}) => ({
    player: "spotify", title: "Song", artist: "A", album: "B",
    isPlaying: true, pos: 1000, posAnchorMs: 5, length: 2000,
    ...over,
  });

  it("normalizeTrack keeps canSeek, defaulting to true when absent", () => {
    expect(Kcd.normalizeTrack(track({ canSeek: true })).canSeek).toBe(true);
    expect(Kcd.normalizeTrack(track({ canSeek: false })).canSeek).toBe(false);
    expect(Kcd.normalizeTrack(track()).canSeek).toBe(true);
  });

  it("normalizeTrack needs a title", () => {
    expect(Kcd.normalizeTrack(null)).toBeNull();
    expect(Kcd.normalizeTrack({ player: "x" })).toBeNull();
    expect(Kcd.normalizeTrack(track()).title).toBe("Song");
    expect(Kcd.normalizeTrack({ Title: "T" }).title).toBe("T");
  });

  it("isFreshMedia trusts playing, gates stale paused", () => {
    expect(Kcd.isFreshMedia(track())).toBe(true);
    expect(Kcd.isFreshMedia(track({ isPlaying: false, mediaAgeMs: 5000 }))).toBe(true);
    expect(Kcd.isFreshMedia(track({ isPlaying: false, mediaAgeMs: 60000 }))).toBe(false);
    expect(Kcd.isFreshMedia(null)).toBe(false);
  });

  it("artCacheDir mirrors the daemon's XDG cache default", () => {
    expect(Kcd.artCacheDir("/home/u", "")).toBe("/home/u/.cache/kcd/art");
    expect(Kcd.artCacheDir("/home/u", "/var/cache/u")).toBe("/var/cache/u/kcd/art");
    expect(Kcd.artCacheDir("/home/u", "/var/cache/u/")).toBe("/var/cache/u/kcd/art");
    expect(Kcd.artCacheDir("", "")).toBe("");
  });

  it("isUsableArt only allows re-encoded jpg inside the art cache", () => {
    const dir = "/home/u/.cache/kcd/art";
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/abc.jpg", dir)).toBe(true);
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/ART.JPG", dir)).toBe(true);
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/123.jpg?x=1", dir)).toBe(true);
    expect(Kcd.isUsableArt("file:///home/u%20x/.cache/kcd/art/abc.jpg", "/home/u x/.cache/kcd/art")).toBe(true);
    // Peer-chosen local paths are never decoded, only cache writes are.
    expect(Kcd.isUsableArt("file:///home/u/Pictures/huge.jpg", dir)).toBe(false);
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/../huge.jpg", dir)).toBe(false);
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/sub/abc.jpg", dir)).toBe(false);
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/abc.jpg", "")).toBe(false);
    // Remote URLs render the placeholder: Qt buffers them with no byte limit.
    expect(Kcd.isUsableArt("https://x/y.png", dir)).toBe(false);
    expect(Kcd.isUsableArt("http://x/y.png", dir)).toBe(false);
    // Non-jpg file urls are pre-upgrade raw cache entries the daemon can
    // resolve without re-encoding; only re-encoded .jpg is safe to decode.
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/a.png", dir)).toBe(false);
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/a.gif", dir)).toBe(false);
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/a.webp", dir)).toBe(false);
    // Query or fragment must not hide the real extension.
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/a.png?.jpg", dir)).toBe(false);
    expect(Kcd.isUsableArt("file:///home/u/.cache/kcd/art/a.png#x.jpg", dir)).toBe(false);
    expect(Kcd.isUsableArt("kdeconnect:/artUri?x=1", dir)).toBe(false);
    expect(Kcd.isUsableArt("", dir)).toBe(false);
    expect(Kcd.isUsableArt(null, dir)).toBe(false);
    expect(Kcd.isUsableArt("file ://x", dir)).toBe(false);
  });

  it("positionText and progress", () => {
    expect(Kcd.positionText(62000, 180000)).toBe("1:02 / 3:00");
    expect(Kcd.positionText(0, 0)).toBe("0:00");
    expect(Kcd.progress(30, 120)).toBe(0.25);
    expect(Kcd.progress(5, 0)).toBe(0);
  });
});

describe("parseWatchLine", () => {
  it("skips blanks, acks and garbage", () => {
    expect(Kcd.parseWatchLine("")).toEqual({ skip: true });
    expect(Kcd.parseWatchLine('{"ok":true}')).toEqual({ skip: true });
    expect(Kcd.parseWatchLine("{{{").skip).toBe(true);
  });

  it("returns typed events with defaults", () => {
    expect(Kcd.parseWatchLine('{"type":"battery.update","deviceId":"d","payload":{"charge":80}}')).toEqual({
      event: { type: "battery.update", deviceId: "d", timestamp: "", payload: { charge: 80 } },
    });
  });

  it("carries the string payload device.added sends", () => {
    const r = Kcd.parseWatchLine('{"type":"device.added","deviceId":"d","payload":"Pixel 8"}');
    expect(r.event.type).toBe("device.added");
    expect(r.event.payload).toBe("Pixel 8");
  });

  it("carries the pair.requested verification key", () => {
    const r = Kcd.parseWatchLine('{"type":"pair.requested","deviceId":"d","payload":{"name":"P","type":"phone","verificationKey":"ABCD1234EFGH5678"}}');
    expect(r.event.payload.verificationKey).toBe("ABCD1234EFGH5678");
  });
});

describe("connectivity payload", () => {
  it("normalizeSignal reads a live connectivity.update payload", () => {
    const ev = Kcd.parseWatchLine('{"type":"connectivity.update","deviceId":"d","payload":{"signalStrengths":{"wlan0":{"networkType":"Wi-Fi","networkDetailedType":"Wi-Fi","signalStrength":4}}}}');
    expect(Kcd.normalizeSignal(ev.event.payload).label).toBe("Wi-Fi");
  });
});

describe("command builders", () => {
  it("tileCommand maps tiles and guards ping/ring", () => {
    expect(Kcd.tileCommand("ring", "d")).toEqual(["kcd", "findmyphone", "d"]);
    expect(Kcd.tileCommand("clipboard", "d")).toEqual(["kcd", "clipboard", "d"]);
    expect(Kcd.tileCommand("clipboard", "")).toEqual(["kcd", "clipboard"]);
    expect(Kcd.tileCommand("nope", "d")).toBeNull();
  });

  it("tileCommand no longer resolves removed or script-backed tiles", () => {
    // Ping was removed; "files" goes through kcd-sftp.sh, not execDetached.
    expect(Kcd.tileCommand("ping", "d")).toBeNull();
    expect(Kcd.tileCommand("files", "d")).toBeNull();
  });

  it("watchCommand joins event filters", () => {
    expect(Kcd.watchCommand()).toEqual(["kcd", "watch", "--json"]);
    expect(Kcd.watchCommand(["a", "b"])).toEqual(["kcd", "watch", "--json", "--events", "a,b"]);
  });

  it("mprisCommand and pairCommand", () => {
    expect(Kcd.mprisCommand("next", "d")).toEqual(["kcd", "mpris", "next", "--device", "d"]);
    expect(Kcd.mprisCommand("next", "")).toEqual(["kcd", "mpris", "next"]);
  });

  it("stepVolume refuses unknown levels and boundary no-ops", () => {
    expect(Kcd.stepVolume(31, 5)).toBe(36);
    expect(Kcd.stepVolume(31, -5)).toBe(26);
    expect(Kcd.stepVolume(98, 5)).toBe(100);
    expect(Kcd.stepVolume(2, -5)).toBe(0);
    expect(Kcd.stepVolume(100, 5)).toBeNull();
    expect(Kcd.stepVolume(0, -5)).toBeNull();
    expect(Kcd.stepVolume(-1, 5)).toBeNull();
    expect(Kcd.stepVolume(NaN, 5)).toBeNull();
  });

  it("volumeCommand sets absolute levels with flags first", () => {
    expect(Kcd.volumeCommand("d", 75)).toEqual(
      ["kcd", "mpris", "volume", "--device", "d", "75"]);
    const argv = Kcd.volumeCommand("d", 75);
    expect(argv.indexOf("--device")).toBeLessThan(argv.indexOf("75"));
    // Null must never become 0 (mute by accident); range enforced.
    for (const bad of [["", 75], [null, 75], ["x'; id; echo '", 75], ["d", null], ["d", undefined], ["d", -1], ["d", 101], ["d", NaN]]) {
      expect(Kcd.volumeCommand(bad[0], bad[1])).toBeNull();
    }
  });

  it("pairCommand advertises without accepting anything", () => {
    expect(Kcd.pairCommand()).toEqual(["kcd", "pair", "--advertise-only", "--json"]);
    // Auto-accept would trust whoever asks first on the LAN.
    expect(Kcd.pairCommand()).not.toContain("-y");
    expect(Kcd.pairCommand().join(" ")).not.toMatch(/--yes/);
  });

  it("accept and reject are per-device and id-guarded", () => {
    expect(Kcd.acceptPairCommand("9a5c23ea_7195")).toEqual(["kcd", "pair", "9a5c23ea_7195"]);
    expect(Kcd.rejectPairCommand("9a5c23ea_7195")).toEqual(["kcd", "unpair", "9a5c23ea_7195"]);
    for (const bad of ["", null, "x'; id; echo '"]) {
      expect(Kcd.acceptPairCommand(bad)).toBeNull();
      expect(Kcd.rejectPairCommand(bad)).toBeNull();
    }
  });

  it("parseAdvertiseOutput reads only the advertising transitions", () => {
    expect(Kcd.parseAdvertiseOutput('{"advertising":true}')).toBe(true);
    expect(Kcd.parseAdvertiseOutput('{"advertising":false}')).toBe(false);
    expect(Kcd.parseAdvertiseOutput("")).toBeNull();
    expect(Kcd.parseAdvertiseOutput("not json")).toBeNull();
    expect(Kcd.parseAdvertiseOutput('{"other":true}')).toBeNull();
  });

  it("seekCommand sends signed second offsets with flags first", () => {
    // The CLI has no absolute mode: bare seconds already mean forward.
    expect(Kcd.seekCommand("9a5c23ea_7195", 23000)).toEqual(
      ["kcd", "mpris", "seek", "--device", "9a5c23ea_7195", "+23s"]);
    expect(Kcd.seekCommand("9a5c23ea_7195", -15000)).toEqual(
      ["kcd", "mpris", "seek", "--device", "9a5c23ea_7195", "-15s"]);
    const argv = Kcd.seekCommand("d", 1000);
    expect(argv.indexOf("--device")).toBeLessThan(argv.indexOf("+1s"));
    // Zero (and sub-second) deltas are no-ops, never seek-to-0.
    for (const bad of [["", 1000], [null, 1000], ["x'; id; echo '", 1000], ["d", 0], ["d", 400], ["d", NaN]]) {
      expect(Kcd.seekCommand(bad[0], bad[1])).toBeNull();
    }
  });

  it("unpairCommand builds argv and guards the device id", () => {
    expect(Kcd.unpairCommand("9a5c23ea_7195_4da1")).toEqual(["kcd", "unpair", "9a5c23ea_7195_4da1"]);
    expect(Kcd.unpairCommand("")).toBeNull();
    expect(Kcd.unpairCommand(null)).toBeNull();
    expect(Kcd.unpairCommand("x'; rm -rf ~; echo '")).toBeNull();
  });

  it("mountCommand / unmountCommand build argv and guard the device id", () => {
    expect(Kcd.mountCommand("9a5c23ea_7195_4da1")).toEqual(["kcd", "sftp", "mount", "9a5c23ea_7195_4da1"]);
    expect(Kcd.unmountCommand("9a5c23ea_7195_4da1")).toEqual(["kcd", "sftp", "unmount", "9a5c23ea_7195_4da1"]);
    for (const bad of ["", null, "x'; id; echo '"]) {
      expect(Kcd.mountCommand(bad)).toBeNull();
      expect(Kcd.unmountCommand(bad)).toBeNull();
    }
  });


  it("shareCommand and screenshotShareCommand reject blanks", () => {
    expect(Kcd.shareCommand("d", "/f")).toEqual(["kcd", "share", "d", "/f"]);
    expect(Kcd.shareCommand("", "/f")).toBeNull();
    expect(Kcd.shareCommand("d", "")).toBeNull();
    expect(Kcd.screenshotShareCommand("/s", "d", "n")).toEqual(["bash", "/s", "d", "n"]);
    expect(Kcd.screenshotShareCommand("", "d", "n")).toBeNull();
    expect(Kcd.screenshotShareCommand("/s", "", "n")).toBeNull();
  });

  it("configTomlPath respects XDG then HOME", () => {
    expect(Kcd.configTomlPath("/h", "/x")).toBe("/x/kcd/kcd.toml");
    expect(Kcd.configTomlPath("/h", "")).toBe("/h/.config/kcd/kcd.toml");
    expect(Kcd.configTomlPath("", "")).toBe("~/.config/kcd/kcd.toml");
  });
});

describe("battery + misc display", () => {
  it("batteryText and icons", () => {
    expect(Kcd.batteryText(69, false)).toBe("69%");
    expect(Kcd.batteryText(-1, false)).toBe("--");
    expect(Kcd.batteryLevelIndex(95)).toBe(9);
    expect(Kcd.batteryLevelIndex(-1)).toBe(-1);
    expect(Kcd.batteryIcon(69, true)).not.toBe(Kcd.batteryIcon(69, false));
  });

  it("parseVersionOutput and formatLastSeen", () => {
    expect(Kcd.parseVersionOutput("kcd version v1.17.0 (commit x)")).toBe("v1.17.0");
    expect(Kcd.parseVersionOutput("kcd version 1.18.0 (commit 8126626e4c2c16787f7cfea68e51bae6af42f195, built 2026-09-15T23:05:40Z)")).toBe("v1.18.0");
    expect(Kcd.parseVersionOutput("nothing")).toBeNull();
    expect(Kcd.formatLastSeen("garbage")).toBe("—");
    expect(Kcd.formatLastSeen(new Date().toISOString())).toBe("Now");
  });

  it("isSupportedVersion enforces the 2.0.1 floor", () => {
    expect(Kcd.isSupportedVersion("v2.0.1")).toBe(true);
    expect(Kcd.isSupportedVersion("v2.0.1+20.g6d937f7")).toBe(true);
    expect(Kcd.isSupportedVersion("v2.1.0")).toBe(true);
    expect(Kcd.isSupportedVersion("v10.0.0")).toBe(true);
    expect(Kcd.isSupportedVersion("v2.0.0")).toBe(false);
    expect(Kcd.isSupportedVersion("v2.0.0+2.g4325209")).toBe(false);
    expect(Kcd.isSupportedVersion("v1.99.99")).toBe(false);
    expect(Kcd.isSupportedVersion("")).toBe(false);
    expect(Kcd.isSupportedVersion("garbage")).toBe(false);
    expect(Kcd.isSupportedVersion(null)).toBe(false);
  });

  it("canAcceptPair needs a safe id and an 8 hex code", () => {
    expect(Kcd.canAcceptPair("a1b2c3d4", "A1B2C3D4")).toBe(true);
    expect(Kcd.canAcceptPair("a1b2c3d4", "a1b2c3d4")).toBe(true);
    expect(Kcd.canAcceptPair("a1b2c3d4", "")).toBe(false);
    expect(Kcd.canAcceptPair("a1b2c3d4", "1234")).toBe(false);
    expect(Kcd.canAcceptPair("a1b2c3d4", "ZZZZZZZZ")).toBe(false);
    expect(Kcd.canAcceptPair("a1b2c3d4", "A1B2C3D4E")).toBe(false);
    expect(Kcd.canAcceptPair("a/b", "A1B2C3D4")).toBe(false);
    expect(Kcd.canAcceptPair("", "A1B2C3D4")).toBe(false);
  });

  it("isPairRequestFresh stops inside the daemon's 25s window", () => {
    const now = 1_000_000;
    expect(Kcd.PAIR_REQUEST_TTL_MS).toBe(20000);
    expect(Kcd.isPairRequestFresh(now - 1, now)).toBe(true);
    expect(Kcd.isPairRequestFresh(now - 19999, now)).toBe(true);
    expect(Kcd.isPairRequestFresh(now - 20000, now)).toBe(false);
    expect(Kcd.isPairRequestFresh(now - 25000, now)).toBe(false);
    // A clock that jumped backwards must not extend the window.
    expect(Kcd.isPairRequestFresh(now + 1, now)).toBe(false);
    expect(Kcd.isPairRequestFresh(0, now)).toBe(false);
    expect(Kcd.isPairRequestFresh(NaN, now)).toBe(false);
  });

  it("isPairPending requires the daemon to still hold the request", () => {
    const list = JSON.stringify([
      { id: "aaa", name: "Pixel", state: "PAIR_REQUESTED_BY_PEER" },
      { id: "bbb", name: "Laptop", state: "PAIR_REQUESTED" },
      { id: "ccc", name: "Old", state: "UNPAIRED" },
    ]);
    expect(Kcd.isPairPending(list, "aaa")).toBe(true);
    // An outgoing or expired request must not fall through to an accept.
    expect(Kcd.isPairPending(list, "bbb")).toBe(false);
    expect(Kcd.isPairPending(list, "ccc")).toBe(false);
    expect(Kcd.isPairPending(list, "missing")).toBe(false);
    expect(Kcd.isPairPending(list, "")).toBe(false);
    expect(Kcd.isPairPending("", "aaa")).toBe(false);
    expect(Kcd.isPairPending("not json", "aaa")).toBe(false);
    expect(Kcd.isPairPending("{}", "aaa")).toBe(false);
    expect(Kcd.isPairPending(null, "aaa")).toBe(false);
  });

  it("normalizeSignal reduces to a label", () => {
    expect(Kcd.normalizeSignal({ signalStrengths: { "0": { networkDetailedType: "LTE" } } }).label).toBe("LTE");
    expect(Kcd.normalizeSignal({ signalStrengths: { "0": { networkType: "Unknown" } } })).toBeNull();
    expect(Kcd.normalizeSignal(null)).toBeNull();
  });
});

describe("icon font probe", () => {
  const charsetOf = (argv) => {
    const pattern = argv[argv.length - 1];
    return pattern.slice(pattern.indexOf("charset=") + "charset=".length).split(" ");
  };

  it("prefers the theme family, then any family covering every glyph", () => {
    const argv = Kcd.iconProbeCommand("JetBrainsMono Nerd Font");
    expect(argv[0]).toBe("fc-match");
    expect(argv).toContain("%{family[0]}");
    // The theme family returns unchanged when covering all glyphs, else
    // fontconfig substitutes: bind unconditionally.
    expect(argv[argv.length - 1]).toMatch(/^:family=JetBrainsMono Nerd Font:charset=/);
    expect(new Set(charsetOf(argv))).toEqual(new Set(Kcd.ICON_CODEPOINTS.split(" ")));
  });

  it("defaults to the monospace alias without a theme family", () => {
    expect(Kcd.iconProbeCommand("")[3]).toMatch(/^:family=monospace:charset=/);
    expect(Kcd.iconProbeCommand(null)[3]).toMatch(/^:family=monospace:charset=/);
    expect(Kcd.iconProbeCommand()[3]).toMatch(/^:family=monospace:charset=/);
  });

  it("parseIconProbeOutput trims the first line, empty stays empty", () => {
    expect(Kcd.parseIconProbeOutput("JetBrainsMono Nerd Font\n")).toBe("JetBrainsMono Nerd Font");
    expect(Kcd.parseIconProbeOutput("  Iosevka Nerd Font  ")).toBe("Iosevka Nerd Font");
    expect(Kcd.parseIconProbeOutput("Iosevka Nerd Font\nextra")).toBe("Iosevka Nerd Font");
    expect(Kcd.parseIconProbeOutput("")).toBe("");
    expect(Kcd.parseIconProbeOutput(null)).toBe("");
  });

  it("iconFont falls back to the theme family until the probe lands", () => {
    expect(Kcd.iconFont("Iosevka Nerd Font", "monospace")).toBe("Iosevka Nerd Font");
    expect(Kcd.iconFont("", "monospace")).toBe("monospace");
    expect(Kcd.iconFont(null, "monospace")).toBe("monospace");
  });

  it("barLabelRuns splits the icon glyph from the figures", () => {
    // The space stays with the figures so both Texts measure as one.
    expect(Kcd.barLabelRuns("X 69%")).toEqual({ icon: "X", figures: " 69%" });
    expect(Kcd.barLabelRuns("X --")).toEqual({ icon: "X", figures: " --" });
    expect(Kcd.barLabelRuns("69%")).toEqual({ icon: "", figures: "69%" });
    expect(Kcd.barLabelRuns("")).toEqual({ icon: "", figures: "" });
    expect(Kcd.barLabelRuns(null)).toEqual({ icon: "", figures: "" });
  });

  it("ICON_CODEPOINTS covers every PUA glyph used in the sources", () => {
    // The probe shields only listed glyphs: unlisted new icons silently
    // lose coverage.
    const root = join(dirname(fileURLToPath(import.meta.url)), "..");
    const isPua = (o) =>
      (o >= 0xe000 && o <= 0xf8ff) ||
      (o >= 0xf0000 && o <= 0xffffd) ||
      (o >= 0x100000 && o <= 0x10fffd);
    const used = new Set();
    for (const name of readdirSync(root)) {
      if (!name.endsWith(".qml") && name !== "Kcd.js") continue;
      for (const ch of readFileSync(join(root, name), "utf8")) {
        const o = ch.codePointAt(0);
        if (isPua(o)) used.add(o.toString(16).toUpperCase());
      }
    }
    const covered = new Set(Kcd.ICON_CODEPOINTS.split(" "));
    const missing = [...used].filter((cp) => !covered.has(cp)).sort();
    expect(missing).toEqual([]);
  });
});
